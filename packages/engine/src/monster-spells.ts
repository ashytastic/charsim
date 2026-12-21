/**
 * A monster's spells, read from its Spellcasting / Innate Spellcasting text ("Cantrips (at will): …", "1st level
 * (4 slots): …", "At will: …", "3/day each: …"), matched to the spell list, and the damage spells it can cast now
 * turned into stat-block style entries ("Fire Bolt": a ranged spell attack; "Fireball": a save in a sphere) so the
 * monster AI and the tracker handle them like its other actions. What it has cast is counted per pool (a slot level,
 * or a per-day use) in the combatant's `castUsed`.
 *
 * Our reading of the rules, kept simple: a spell is cast at its own level with the lowest slot that is left (no
 * upcast damage); cantrips grow at caster levels 5, 11 and 17 (PHB p. 201), more dice or more beams; innate casters
 * have no level and cast them as level 1. Only actions that take effect at once (no concentration, no bonus actions)
 * are planned; the rest are listed for the DM.
 */
import type { Ability, Monster, Spell, SpellDamage, StatEntry } from "@cs/schema";
import type { DamagePart } from "./combat.ts";

export type CastPool = { key: string; label: string; max: number };
export type MonsterSpell = {
  /** As printed (cleaned); spell = the matched spell id. */
  name: string; spell?: string;
  /** Lowest slot level it takes (0 = cantrip or innate use). */
  minSlot: number;
  /** Pools that can pay for it, cheapest first; empty = at will. */
  pools: string[];
  dc?: number; toHit?: number; casterLevel: number;
};
export type MonsterCasting = { spells: MonsterSpell[]; pools: CastPool[] };
/** A damage spell it can cast now, as an entry: `pool` is what casting it spends (none for at-will). */
export type SpellCast = {
  entry: StatEntry; spell: string; pool?: string; slot: number;
  area: boolean; count: number; avg: number;
  /** Single-target saving throw spells (Sacred Flame), and auto-hitting darts (Magic Missile): no attack roll. */
  save?: { ability: Ability; dc: number; half: boolean };
  auto?: boolean;
  /** Feet: touch 5, self areas 0. */
  range: number;
  /** Damage rolled for an auto-hitting spell (no attack, no save). */
  damage: DamagePart[];
};

const WORD_N: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, once: 1, twice: 2 };
const ORD = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();

function editDistance1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/** Spell names to spells: exact, else the one spell a letter away (the text is scanned: "jly" is fly). */
export function spellIndex(spells: Iterable<Spell>) {
  const byName = new Map<string, Spell>();
  for (const s of spells) if (!byName.has(norm(s.name))) byName.set(norm(s.name), s);
  const all = [...byName.entries()];
  return (name: string): Spell | undefined => {
    const n = norm(name);
    const hit = byName.get(n);
    if (hit || n.length < 3) return hit;
    const near = all.filter(([k]) => editDistance1(k, n));
    return near.length === 1 ? near[0]![1] : undefined;
  };
}

const HEAD = /(cantrips\s*\(at will\)|\d+(?:st|nd|rd|th)\s+level\s*\(at will\)|at will|(\d+)(?:st|nd|rd|th)\s*[-–]\s*(\d+)(?:st|nd|rd|th)\s+level\s*\((\d+)\s+(\d+)(?:st|nd|rd|th)[- ]level\s+slots?\)|(\d+)(?:st|nd|rd|th)\s+level\s*\((\d+)\s+slots?\)|(\d+)\s*\/\s*day(\s+each)?)\s*:/gi;

/** Read every spellcasting entry of a stat block. */
export function parseCasting(m: Pick<Monster, "traits" | "actions">, lookup: (name: string) => Spell | undefined): MonsterCasting {
  const spells: MonsterSpell[] = [];
  const pools = new Map<string, CastPool>();
  const slotSpells: { s: MonsterSpell; level: number; fixed?: number }[] = [];
  [...m.traits, ...m.actions].forEach((t, ti) => {
    if (!/spellcasting/i.test(t.name)) return;
    const text = t.text.replace(/\s+/g, " ");
    const dc = /spell save DC (\d+)/i.exec(text)?.[1];
    const toHit = /([+-]\d+) to hit with spell attacks/i.exec(text)?.[1];
    const casterLevel = Number(/(\d+)(?:st|nd|rd|th)\s*-?\s*level spellcaster/i.exec(text)?.[1] ?? 1);
    const heads = [...text.matchAll(HEAD)];
    const base0 = { ...(dc ? { dc: +dc } : {}), ...(toHit ? { toHit: +toHit } : {}), casterLevel };
    if (!heads.length) {
      // one sentence: "It can innately cast fireball (spell save DC 19) at will" / "… up to three times per day" / the
      // daily uses in the entry's name ("Innate Spellcasting (1/Day)")
      const one = /can innately cast ([a-z' ]+?)(?:\s*\([^)]*\))?(?:\s+(at will|up to (\w+) times? per day))?\s*[,.]/i.exec(text);
      const sp = one ? lookup(one[1]!) : undefined;
      if (!one || !sp) return;
      const n = one[3] ? WORD_N[one[3].toLowerCase()] ?? Number(one[3]) : Number(t.usage?.perDay ?? /(\d+)\/day/i.exec(t.name)?.[1] ?? (one[2] ? 0 : 1));
      const s: MonsterSpell = { name: sp.name, spell: sp.id, minSlot: 0, pools: [], ...base0 };
      if (!/at will/i.test(one[2] ?? "") && n > 0) {
        const key = `day:${ti}:${norm(sp.name)}`;
        pools.set(key, { key, label: `${sp.name} ${n}/day`, max: n });
        s.pools = [key];
      }
      spells.push(s);
      return;
    }
    heads.forEach((h, hi) => {
      const body = text.slice(h.index! + h[0].length, hi + 1 < heads.length ? heads[hi + 1]!.index : undefined);
      const names = body.split(/,|;/).map((x) => x.replace(/\([^)]*\)?/g, "").replace(/[*.]/g, "").trim()).filter((x) => x && x.length < 40);
      const base = { ...(dc ? { dc: +dc } : {}), ...(toHit ? { toHit: +toHit } : {}), casterLevel };
      for (const name of names) {
        const sp = lookup(name);
        const s: MonsterSpell = { name: sp?.name ?? name, ...(sp ? { spell: sp.id } : {}), minSlot: 0, pools: [], ...base };
        const head = h[1]!.toLowerCase();
        if (h[2] && h[5]) { // warlock style: "1st–5th level (3 5th-level slots)"
          const lvl = +h[5];
          pools.set(`slot:${lvl}`, { key: `slot:${lvl}`, label: `${ORD(lvl)}-level slots`, max: (pools.get(`slot:${lvl}`)?.max ?? 0) || +h[4]! });
          s.minSlot = sp?.level ?? +h[2];
          if (s.minSlot > 0) slotSpells.push({ s, level: lvl, fixed: lvl });
        } else if (h[6]) {
          const lvl = +h[6];
          pools.set(`slot:${lvl}`, { key: `slot:${lvl}`, label: `${ORD(lvl)}-level slots`, max: +h[7]! });
          s.minSlot = sp?.level ?? lvl;
          slotSpells.push({ s, level: lvl });
        } else if (h[8]) {
          const n = +h[8];
          const key = h[9] ? `day:${ti}:${norm(s.name)}` : `day:${ti}:${hi}`;
          pools.set(key, { key, label: h[9] ? `${s.name} ${n}/day` : `${n}/day (${names.join(", ")})`, max: n });
          s.pools = [key];
        } else if (!head.includes("at will")) continue;
        spells.push(s);
      }
    });
  });
  // slots: any slot at or above the spell's level pays, the lowest first (warlock slots are all one level)
  const slotLevels = [...pools.values()].filter((p) => p.key.startsWith("slot:")).map((p) => +p.key.slice(5)).sort((a, b) => a - b);
  for (const { s, fixed } of slotSpells) s.pools = (fixed ? [fixed] : slotLevels.filter((l) => l >= Math.max(1, s.minSlot))).map((l) => `slot:${l}`);
  return { spells, pools: [...pools.values()].sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })) };
}

const averageOf = (dice: string) => {
  const m = /^(\d+)(?:d(\d+))?(?:\s*\+\s*(\d+))?$/.exec(dice.trim());
  if (!m) return 0;
  return m[2] ? Math.floor((+m[1]! * (+m[2]! + 1)) / 2) + Number(m[3] ?? 0) : +m[1]! + Number(m[3] ?? 0);
};
const scaleDice = (dice: string, k: number) => dice.replace(/^(\d+)d/, (_, n) => `${+n * k}d`);

/** The area a spell fills, as stat-block wording areaOf() reads ("20-foot-radius sphere centered on a point within 150 feet"). */
function areaWords(s: Spell): string | undefined {
  const self = s.range.kind === "self" ? s.range.area ?? "" : "";
  let m: RegExpExecArray | null;
  if ((m = /(\d+)-foot cone/i.exec(self))) return `in a ${m[1]}-foot cone`;
  if ((m = /(\d+)-foot line/i.exec(self))) return `in a ${m[1]}-foot line that is ${/(\d+) feet wide/i.exec(s.text)?.[1] ?? 5} feet wide`;
  if ((m = /(\d+)-foot cube/i.exec(self))) return `in a ${m[1]}-foot cube`;
  if ((m = /(\d+)-foot[- ]radius/i.exec(self))) return `each creature within ${m[1]} feet of it`;
  if (s.range.kind === "ranged" && (m = /(\d+)-foot[- ]radius (sphere|cylinder)/i.exec(s.text))) return `in a ${m[1]}-foot-radius sphere centered on a point within ${s.range.distance ?? 60} feet`;
  return undefined;
}

/**
 * The damage spells it can cast right now (a pool left, or at will), as entries. `used` counts what it cast per pool.
 */
export function castOptions(c: MonsterCasting, used: Record<string, number> | undefined, spells: Map<string, Spell>, damage: Map<string, SpellDamage>): SpellCast[] {
  const out: SpellCast[] = [];
  const left = (key: string) => (c.pools.find((p) => p.key === key)?.max ?? 0) - (used?.[key] ?? 0);
  for (const ms of c.spells) {
    const s = ms.spell ? spells.get(ms.spell) : undefined, d = ms.spell ? damage.get(ms.spell) : undefined;
    if (!s || !d || d.kind !== "damage" || s.castingTime.unit !== "action" || s.duration.kind !== "instantaneous" || s.duration.concentration) continue;
    const pool = ms.pools.find((k) => left(k) > 0);
    if (ms.pools.length && !pool) continue;
    const slot = pool?.startsWith("slot:") ? +pool.slice(5) : 0;
    const tier = s.level === 0 ? 1 + (ms.casterLevel >= 5 ? 1 : 0) + (ms.casterLevel >= 11 ? 1 : 0) + (ms.casterLevel >= 17 ? 1 : 0) : 1;
    const count = (d.count ?? 1) * (d.count && s.level === 0 ? tier : 1);
    const parts = d.parts.map((p) => {
      const dice = s.level === 0 && !d.count ? scaleDice(p.dice, tier) : p.dice;
      return { average: averageOf(dice), dice: dice.replace(/\s+/g, ""), type: p.type ?? "force" };
    });
    const avg = parts.reduce((t, p) => t + p.average, 0);
    const label = `${s.name}${slot ? ` (${ORD(slot)}-level slot)` : pool ? " (per day)" : ""}`;
    const range = s.range.kind === "touch" ? 5 : s.range.kind === "self" ? 0 : s.range.distance ?? 60;
    const hitWords = parts.map((p) => `${p.average} (${p.dice}) ${p.type} damage`).join(" plus ");
    const area = d.save ? areaWords(s) : undefined;
    const base = { spell: s.id, ...(pool ? { pool } : {}), slot, count, avg, range, damage: parts as DamagePart[] };
    if (d.attack && ms.toHit !== undefined) {
      const kind = d.attack === "melee" ? "melee-spell" : "ranged-spell";
      out.push({ ...base, area: false, entry: {
        name: label,
        text: `${d.attack === "melee" ? "Melee" : "Ranged"} Spell Attack: ${ms.toHit >= 0 ? "+" : ""}${ms.toHit} to hit, ${d.attack === "melee" ? "reach 5 ft." : `range ${range} ft.`}, one target${count > 1 ? ` (${count} times)` : ""}. Hit: ${hitWords}.`,
        attack: { kind, toHit: ms.toHit, ...(d.attack === "melee" ? { reach: 5 } : { range: { normal: range, long: range } }), target: "one target", damage: parts },
      } });
    } else if (d.save && ms.dc !== undefined) {
      const ability = d.save.ability;
      out.push({ ...base, area: !!area, save: { ability, dc: ms.dc, half: d.save.half }, entry: {
        name: label,
        text: `${area ? `Each creature ${area.startsWith("each") ? area.slice(5) : area}` : `One creature within ${range} feet`} must make a DC ${ms.dc} ${ability.toUpperCase()} saving throw, taking ${hitWords} on a failed save${d.save.half ? ", or half as much damage on a successful one" : ""}.`,
        save: { ability, dc: ms.dc, damage: parts, half: d.save.half },
      } });
    } else if (!d.attack && !d.save) {
      out.push({ ...base, area: false, auto: true, entry: {
        name: label,
        text: `${count} dart${count > 1 ? "s" : ""}, each hitting a creature within ${range} feet automatically for ${hitWords}.`,
      } });
    }
  }
  return out;
}
