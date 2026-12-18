/**
 * Encounter building (DMG pp. 81–85) and treasure (DMG pp. 133–139).
 * The DMG tables come from the content (`tables` collection), never from this file.
 */
import type { AdventureGroup, AdventureTable, Monster, RollTable } from "@dnd/schema";
import type { CharacterData, Coins, InventoryItem } from "./character.ts";
import { magicItemView, type Content } from "./content.ts";
import { newUid } from "./equipment.ts";

export type Tier = "easy" | "medium" | "hard" | "deadly";
export const TIERS: Tier[] = ["easy", "medium", "hard", "deadly"];
/** What the DM picks. Risk of death pushes it one step up: difficult + death = deadly. */
export type Choice = "easy" | "moderate" | "difficult";
export const CHOICES: Record<Choice, string> = { easy: "Easy", moderate: "Moderate", difficult: "Difficult" };
export const TIER_NAMES: Record<Tier | "trivial", string> = { trivial: "Trivial", easy: "Easy", medium: "Medium", hard: "Hard", deadly: "Deadly" };

export function targetTier(choice: Choice, death: boolean): Tier {
  const i = { easy: 0, moderate: 1, difficult: 2 }[choice] + (death ? 1 : 0);
  return TIERS[i]!;
}

export type Rng = () => number;
const num = (s: string) => Number(s.replace(/[^\d.]/g, ""));

/** XP thresholds for one character level (DMG p. 82). */
export function levelThresholds(tables: RollTable[], level: number): Record<Tier, number> {
  const t = tables.find((x) => x.id === "xp-thresholds-by-character-level");
  if (!t) throw new Error("XP Thresholds table missing");
  const row = t.rows.find((r) => r.min === Math.max(1, Math.min(20, level)))!;
  return { easy: num(row.cells[1]!), medium: num(row.cells[2]!), hard: num(row.cells[3]!), deadly: num(row.cells[4]!) };
}

/** Steps of the Encounter Multipliers table, plus the ×0.5 and ×5 the Party Size rule adds (DMG pp. 82–83). */
function multiplierSteps(tables: RollTable[]) {
  const t = tables.find((x) => x.id === "encounter-multipliers");
  if (!t) throw new Error("Encounter Multipliers table missing");
  return t.rows.map((r) => ({ min: r.min!, max: r.max ?? Infinity, mult: num(r.cells[1]!) }));
}
export function multiplierFor(tables: RollTable[], count: number, partySize: number): number {
  if (count <= 0) return 1;
  const steps = multiplierSteps(tables);
  const i = steps.findIndex((s) => count >= s.min && count <= s.max);
  if (partySize < 3) return i + 1 < steps.length ? steps[i + 1]!.mult : 5;
  if (partySize >= 6) return i > 0 ? steps[i - 1]!.mult : 0.5;
  return steps[i]!.mult;
}

/** A party member as the generator sees them. */
export type PartyMember = { id: string; name: string; level: number; magicPoints: number; magicItems: string[] };

/** Consumables don't make a character stronger for long. */
const CONSUMABLE = /^(potion|scroll)$/i;
const RARITY_POINTS: Record<string, number> = { common: 0, uncommon: 1, rare: 2, "very rare": 3, legendary: 4, artifact: 4 };
/** +5% to a character's thresholds per point, at most +25% (uncommon 1, rare 2, very rare 3, legendary 4). */
export const MAGIC_STEP = 0.05, MAGIC_CAP = 0.25, WORN_DOWN = 0.75;

/** Permanent magic items a character has equipped or attuned, scored by rarity. */
export function magicStrength(content: Content, ch: CharacterData): { points: number; items: string[] } {
  let points = 0;
  const items: string[] = [];
  for (const inv of ch.inventory) {
    if (!inv.magic || !(inv.equipped || inv.attuned)) continue;
    const v = magicItemView(content, inv);
    if (!v || CONSUMABLE.test(v.item.type) || /ammunition/i.test(v.item.subtype ?? "")) continue;
    if (v.attunement && !inv.attuned) continue;
    const p = RARITY_POINTS[v.rarity] ?? 0;
    if (!p) continue;
    points += p;
    items.push(`${v.name} (${v.rarity})`);
  }
  return { points, items };
}

export type Budget = {
  tier: Tier;
  /** Party thresholds as printed (sum of the characters'). */
  printed: Record<Tier, number>;
  /** After magic items and "worn down". */
  adjusted: Record<Tier, number>;
  magicFactor: number;
  wornDown: boolean;
  /** Generator aims for adjusted XP in [low, high). */
  low: number; high: number;
};

export function partyBudget(tables: RollTable[], party: PartyMember[], tier: Tier, wornDown: boolean, override?: number): Budget {
  const printed = { easy: 0, medium: 0, hard: 0, deadly: 0 } as Record<Tier, number>;
  const adjusted = { easy: 0, medium: 0, hard: 0, deadly: 0 } as Record<Tier, number>;
  for (const m of party) {
    const t = levelThresholds(tables, m.level);
    const f = (1 + Math.min(MAGIC_CAP, MAGIC_STEP * m.magicPoints)) * (wornDown ? WORN_DOWN : 1);
    for (const k of TIERS) { printed[k] += t[k]; adjusted[k] += Math.round(t[k] * f); }
  }
  const sumPrinted = TIERS.reduce((s, k) => s + printed[k], 0) || 1;
  const magicFactor = TIERS.reduce((s, k) => s + adjusted[k], 0) / sumPrinted / (wornDown ? WORN_DOWN : 1);
  let low = adjusted[tier];
  let high = tier === "deadly" ? Math.round(adjusted.deadly * 1.4) : adjusted[TIERS[TIERS.indexOf(tier) + 1]!];
  if (override && override > 0) { const ratio = high / Math.max(1, low); low = override; high = Math.round(override * ratio); }
  return { tier, printed, adjusted, magicFactor, wornDown, low, high };
}

/** Monsters of one kind; adventure encounters may give the one creature a printed name and hit points. */
export type Group = { monster: string; count: number; name?: string; hp?: number };
export type Evaluation = {
  raw: number; counted: number; multiplier: number; adjusted: number;
  rating: Tier | "trivial";
  /** Monster ids left out of the multiplier count (far weaker than the strongest). */
  ignored: string[];
};

/** DMG p. 82, step 4: monsters "significantly below" the others don't count. Here: under a tenth of the strongest one's XP. */
export const WEAK_RATIO = 0.1;

export function evaluate(tables: RollTable[], groups: Group[], byId: (id: string) => Monster | undefined, partySize: number, thresholds: Record<Tier, number>): Evaluation {
  const rows = groups.map((g) => ({ g, m: byId(g.monster) })).filter((r): r is { g: Group; m: Monster } => !!r.m && r.g.count > 0);
  const raw = rows.reduce((s, r) => s + r.m.xp * r.g.count, 0);
  const top = Math.max(0, ...rows.map((r) => r.m.xp));
  const ignored = rows.filter((r) => r.m.xp < top * WEAK_RATIO).map((r) => r.g.monster);
  const counted = rows.filter((r) => !ignored.includes(r.g.monster)).reduce((s, r) => s + r.g.count, 0);
  const multiplier = multiplierFor(tables, counted, partySize);
  const adjusted = Math.round(raw * multiplier);
  let rating: Tier | "trivial" = "trivial";
  for (const k of TIERS) if (adjusted >= thresholds[k]) rating = k;
  return { raw, counted, multiplier, adjusted, rating, ignored };
}

const DANGER = /petrif|hit point maximum|level drain|drains?|paralyz|swallow|instantly|is reduced to 0 hit points|dies\b|disintegrat|frightened|stunned|charmed/i;
/** Lethal tricks the risk-of-death toggle leans towards. */
export function isDangerous(m: Monster): boolean {
  return [...m.traits, ...m.actions, ...m.reactions, ...(m.legendary?.actions ?? [])].some((e) => DANGER.test(e.text));
}

export type GenerateOptions = {
  pool: Monster[]; tables: RollTable[]; party: PartyMember[]; budget: Budget; death: boolean; rng?: Rng;
};

const pickWeighted = <T,>(items: T[], weight: (t: T) => number, rng: Rng): T | undefined => {
  const total = items.reduce((s, t) => s + weight(t), 0);
  if (!total) return undefined;
  let r = rng() * total;
  for (const t of items) { r -= weight(t); if (r < 0) return t; }
  return items[items.length - 1];
};
const randInt = (lo: number, hi: number, rng: Rng) => lo + Math.floor(rng() * (hi - lo + 1));

/** Highest CR worth throwing at this party (DMG p. 82 sidebar warns about CRs above the party's level). */
export function crCap(party: PartyMember[], death: boolean): number {
  const avg = party.reduce((s, m) => s + m.level, 0) / Math.max(1, party.length);
  return Math.max(1, Math.round(avg) + (death ? 4 : 2));
}

/** Monsters the generator may use. */
export function eligible(pool: Monster[], party: PartyMember[], death: boolean): Monster[] {
  const cap = crCap(party, death);
  return pool.filter((m) => m.xp > 0 && m.cr <= cap);
}

/**
 * Builds an encounter whose adjusted XP lands in [budget.low, budget.high): tries random shapes (a lone monster,
 * a pair, a pack, a leader with followers, two kinds) and keeps the first that fits.
 */
export function generate(o: GenerateOptions): Group[] {
  const rng = o.rng ?? Math.random;
  const pool = eligible(o.pool, o.party, o.death);
  if (!pool.length) return [];
  const byId = (id: string) => pool.find((m) => m.id === id);
  const thresholds = o.budget.adjusted;
  const weight = (m: Monster) => (o.death && isDangerous(m) ? 3 : 1);
  const n = o.party.length;
  const fits = (groups: Group[]) => { const e = evaluate(o.tables, groups, byId, n, thresholds); return e.adjusted >= o.budget.low && e.adjusted < o.budget.high; };
  const within = (lo: number, hi: number, below = Infinity) => pool.filter((m) => m.xp >= lo && m.xp < hi && m.xp < below);
  let best: { groups: Group[]; miss: number } | undefined;
  const consider = (groups: Group[]) => {
    const e = evaluate(o.tables, groups, byId, n, thresholds);
    const miss = e.adjusted < o.budget.low ? o.budget.low - e.adjusted : e.adjusted >= o.budget.high ? e.adjusted - o.budget.high + 1 : 0;
    if (!best || miss < best.miss) best = { groups, miss };
  };
  const shapes = ["solo", "pair", "pack", "horde", "leader", "mixed"] as const;
  for (let attempt = 0; attempt < 400; attempt++) {
    const shape = shapes[Math.floor(rng() * shapes.length)]!;
    let groups: Group[] = [];
    if (shape === "solo" || shape === "pair" || shape === "pack" || shape === "horde") {
      const count = shape === "solo" ? 1 : shape === "pair" ? 2 : shape === "pack" ? randInt(3, 6, rng) : randInt(7, 12, rng);
      const m = multiplierFor(o.tables, count, n);
      const c = pickWeighted(within(o.budget.low / (count * m), o.budget.high / (count * m)), weight, rng);
      if (c) groups = [{ monster: c.id, count }];
    } else {
      const k = randInt(2, shape === "leader" ? 6 : 4, rng);
      const a = shape === "leader" ? 1 : randInt(2, 3, rng);
      const m = multiplierFor(o.tables, a + k, n);
      const lo = o.budget.low / m, hi = o.budget.high / m;
      const share = 0.35 + rng() * 0.3;
      const lead = pickWeighted(within((share * lo) / a * 0.6, (share * hi) / a * 1.2), weight, rng);
      if (lead) {
        const rest = (x: number) => (x - lead.xp * a) / k;
        const other = pickWeighted(within(rest(lo), rest(hi), shape === "leader" ? lead.xp : Infinity).filter((x) => x.id !== lead.id), weight, rng);
        if (other) groups = [{ monster: lead.id, count: a }, { monster: other.id, count: k }];
      }
    }
    if (!groups.length) continue;
    if (fits(groups)) return groups;
    consider(groups);
  }
  return best?.groups ?? [];
}

/** Swap one group's monster for another of similar XP, keeping the encounter in its band if possible. */
export function rerollGroup(o: GenerateOptions & { groups: Group[]; index: number }): Group[] {
  const rng = o.rng ?? Math.random;
  const pool = eligible(o.pool, o.party, o.death);
  const all = [...o.pool];
  const byId = (id: string) => all.find((m) => m.id === id);
  const g = o.groups[o.index]!;
  const others = o.groups.filter((_, i) => i !== o.index);
  const candidates = pool.filter((m) => m.id !== g.monster && !others.some((x) => x.monster === m.id));
  const tryWith = (m: Monster) => o.groups.map((x, i) => (i === o.index ? { monster: m.id, count: x.count } : x));
  const ok = candidates.filter((m) => { const e = evaluate(o.tables, tryWith(m), byId, o.party.length, o.budget.adjusted); return e.adjusted >= o.budget.low && e.adjusted < o.budget.high; });
  const weight = (m: Monster) => (o.death && isDangerous(m) ? 3 : 1);
  const pick = pickWeighted(ok, weight, rng);
  if (pick) return tryWith(pick);
  const cur = byId(g.monster)?.xp ?? 0;
  const near = [...candidates].sort((a, b) => Math.abs(a.xp - cur) - Math.abs(b.xp - cur)).slice(0, 5);
  const fallback = near[Math.floor(rng() * near.length)];
  return fallback ? tryWith(fallback) : o.groups;
}

// ------------------------------------------------------------------ treasure

export type RewardItem = {
  uid: string; name: string; qty: number;
  /** Catalogue item / magic item ids, so the item works on the sheet. */
  item?: string; magic?: string; variant?: string;
  /** Gems and art objects: value each in gp. */
  valueGp?: number;
  note?: string;
  /** Character id it goes to. */
  to?: string;
};
export type Rewards = { coins: Coins; items: RewardItem[]; xp: number };
export const emptyCoins = (): Coins => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 });
const COIN_KEYS = ["cp", "sp", "ep", "gp", "pp"] as const;

export function rollDice(expr: string, rng: Rng = Math.random): number {
  const m = /^(\d*)d(\d+)\s*(?:([+-])\s*(\d+))?$/.exec(expr.trim());
  if (!m) return Number(expr) || 0;
  let t = 0;
  for (let i = 0; i < Number(m[1] || 1); i++) t += 1 + Math.floor(rng() * Number(m[2]));
  return t + (m[3] ? (m[3] === "-" ? -1 : 1) * Number(m[4]) : 0);
}
type Qty = { dice: string; multiplier?: number } | { count: number };
const qty = (q: Qty, rng: Rng) => ("count" in q ? q.count : rollDice(q.dice, rng) * (q.multiplier ?? 1));

/** The row a roll lands on; a roll in a printed gap uses the next row (DMG p. 138 prints no 10 for CR 11–16 hoards). */
function rowFor<R extends { min?: number; max?: number }>(rows: R[], roll: number): R {
  return rows.find((r) => roll >= (r.min ?? 0) && roll <= (r.max ?? r.min ?? 0)) ?? rows.find((r) => (r.min ?? 0) > roll) ?? rows[rows.length - 1]!;
}
const dieSides = (die?: string) => Number(/d(\d+)/.exec(die ?? "d100")?.[1] ?? 100);

/** Treasure table for a challenge rating. */
function tableFor(tables: RollTable[], category: "treasure-individual" | "treasure-hoard", cr: number) {
  return tables.filter((t) => t.category === category).find((t) => cr >= (t.cr?.min ?? 0) && cr <= (t.cr?.max ?? Infinity))!;
}

export type NameOf = (ref: { id: string; variant?: string; detail?: string }) => { name: string; item?: string };

function rollMagicTable(tables: RollTable[], id: string, rng: Rng, nameOf: NameOf): RewardItem | undefined {
  const t = tables.find((x) => x.id === id);
  if (!t) return undefined;
  let row: { item?: { id: string; variant?: string; detail?: string }; cells: string[] } = rowFor(t.rows, 1 + Math.floor(rng() * dieSides(t.die)));
  const sub = (row as (typeof t.rows)[number]).sub;
  if (sub) row = rowFor(sub.rows, 1 + Math.floor(rng() * dieSides(sub.die)));
  if (!row.item) return { uid: newUid(), name: row.cells[0]!, qty: 1 };
  const n = nameOf(row.item);
  return { uid: newUid(), name: n.name, qty: 1, magic: row.item.id, variant: row.item.variant, item: n.item, note: t.name };
}

function rollValuables(tables: RollTable[], kind: "gems" | "art", q: Qty, value: number, rng: Rng): RewardItem[] {
  const t = tables.find((x) => x.id === (kind === "gems" ? `gemstones-${value}-gp` : `art-objects-${value}-gp`));
  const count = qty(q, rng);
  const out = new Map<string, RewardItem>();
  for (let i = 0; i < count; i++) {
    const cell = t ? rowFor(t.rows, 1 + Math.floor(rng() * dieSides(t.die ?? `d${t.rows.length}`))).cells[0]! : kind === "gems" ? "Gemstone" : "Art object";
    const [, name = cell, desc] = /^(.*?)\s*(?:\((.*)\))?$/.exec(cell) ?? [];
    const label = kind === "gems" ? `${name} (${value} gp gemstone)` : `${name} (${value} gp art object)`;
    const cur = out.get(label);
    if (cur) cur.qty++;
    else out.set(label, { uid: newUid(), name: label, qty: 1, valueGp: value, note: desc });
  }
  return [...out.values()];
}

/** Individual Treasure (DMG p. 136): one roll per monster, by its challenge rating. */
export function rollIndividual(tables: RollTable[], crs: number[], rng: Rng = Math.random): Rewards {
  const coins = emptyCoins();
  for (const cr of crs) {
    const t = tableFor(tables, "treasure-individual", cr);
    const row = rowFor(t.rows, 1 + Math.floor(rng() * dieSides(t.die)));
    for (const k of COIN_KEYS) if (row.coins?.[k]) coins[k] += qty(row.coins[k]!, rng);
  }
  return { coins: tidyCoins(coins), items: [], xp: 0 };
}

/** Treasure Hoard (DMG pp. 137–139), by the challenge rating of the strongest monster. */
export function rollHoard(tables: RollTable[], cr: number, nameOf: NameOf, rng: Rng = Math.random): Rewards {
  const t = tableFor(tables, "treasure-hoard", cr);
  const coins = emptyCoins();
  for (const k of COIN_KEYS) if (t.coins?.[k]) coins[k] += qty(t.coins[k]!, rng);
  const row = rowFor(t.rows, 1 + Math.floor(rng() * dieSides(t.die)));
  const items: RewardItem[] = [];
  if (row.gems) items.push(...rollValuables(tables, "gems", row.gems.qty, row.gems.value, rng));
  if (row.art) items.push(...rollValuables(tables, "art", row.art.qty, row.art.value, rng));
  for (const mi of row.magicItems ?? []) {
    const n = qty(mi.qty, rng);
    for (let i = 0; i < n; i++) { const it = rollMagicTable(tables, mi.table, rng, nameOf); if (it) items.push(it); }
  }
  return { coins: tidyCoins(coins), items, xp: 0 };
}

/** Exchanges copper and silver up to the biggest coin they exactly make (10 cp = 1 sp, 10 sp = 1 gp, PHB p. 143). Electrum and platinum stay as they are. */
export function tidyCoins(c: Coins): Coins {
  const sp = c.sp + Math.floor(c.cp / 10);
  return { cp: c.cp % 10, sp: sp % 10, ep: c.ep, gp: c.gp + Math.floor(sp / 10), pp: c.pp };
}

/**
 * Splits coins as evenly as possible: copper, silver and gold by their total value (each share then tidied into the
 * biggest coins), electrum and platinum coin by coin. Anything that doesn't divide goes one coin each to the first names.
 */
export function splitCoins(coins: Coins, n: number): Coins[] {
  const out = Array.from({ length: n }, emptyCoins);
  if (!n) return out;
  const value = coins.cp + coins.sp * 10 + coins.gp * 100;
  const each = Math.floor(value / n), rest = value - each * n;
  out.forEach((c, i) => { c.cp = each + (i < rest ? 1 : 0); });
  for (const k of ["ep", "pp"] as const) {
    const per = Math.floor(coins[k] / n), left = coins[k] - per * n;
    out.forEach((c, i) => { c[k] = per + (i < left ? 1 : 0); });
  }
  return out.map(tidyCoins);
}

/** Adds coins, items and XP to a character (rewards land unequipped and unattuned). */
export function applyRewards(ch: CharacterData, r: { coins?: Coins; items?: RewardItem[]; xp?: number }): CharacterData {
  const coins = { ...ch.coins };
  for (const k of COIN_KEYS) coins[k] = (coins[k] ?? 0) + (r.coins?.[k] ?? 0);
  const added: InventoryItem[] = (r.items ?? []).map((it) => ({
    uid: newUid(), qty: it.qty,
    ...(it.magic ? { magic: it.magic, variant: it.variant, item: it.item } : it.item ? { item: it.item } : { name: it.name }),
  }));
  return { ...ch, coins, inventory: [...ch.inventory, ...added], xp: (ch.xp ?? 0) + (r.xp ?? 0) };
}

/** One roll on an adventure's random encounter table: the row and how many of each of its monsters turn up. */
export function rollAdventureTable(t: AdventureTable, rng: Rng = Math.random): { roll: number; row: AdventureTable["rows"][number]; groups: Group[] } {
  const roll = 1 + Math.floor(rng() * dieSides(t.die));
  const row = rowFor(t.rows, roll);
  const groups = row.groups.map((g) => ({ monster: g.monster, count: Math.max(1, rollDice(g.dice, rng)), ...(g.name ? { name: g.name } : {}) }));
  return { roll, row, groups };
}

/** An adventure area's monsters as encounter groups (printed names and hit points kept). */
export const areaGroups = (groups: AdventureGroup[]): Group[] => groups.map((g) => ({ monster: g.monster, count: g.count, ...(g.name ? { name: g.name } : {}), ...(g.hp ? { hp: g.hp } : {}) }));
