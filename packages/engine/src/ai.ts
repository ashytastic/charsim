/**
 * The AI DM's monster turns (milestone step 3): a proposal for one monster's turn on the battle grid, for the DM to
 * approve. No language model: every square the monster can reach is scored with every option it has (its attacks,
 * Multiattack, area saves such as breath weapons), by expected damage (hit chance against AC + cover, advantage and
 * disadvantage from conditions and range, save chances), opportunity attacks its path provokes, and its role (archers
 * and casters keep their distance, brutes close in). Then leniency: monsters don't finish downed characters, spread
 * damage instead of dropping a character, hold back their big abilities when the party struggles, and flee or
 * surrender when the fight is lost. The weights here are first guesses (our rulings, not book rules); the DM's
 * accept/override is what will tune them later.
 */
import type { Ability, Monster, StatEntry } from "@cs/schema";
import type { Derived } from "./derive.ts";
import type { SpellCast } from "./monster-spells.ts";
import { areaSquares, cover, COVER_BONUS, distanceFt, footprint, movement, opportunityAttacks, SQUARE_FT, type Area, type BattleGrid, type Square, type Token } from "./grid.ts";
import { hitDamage, multiattackPlan } from "./monster-turn.ts";

export type Leniency = "off" | "gentle" | "kind";
export type RollMode = "normal" | "advantage" | "disadvantage";
/** A creature on the grid with what the AI needs to know about it. */
export type Unit = Token & {
  name: string; pc: boolean; hp: number; maxHp: number; ac: number;
  conditions?: string[];
  /** Melee reach in feet (its opportunity attacks), default 5. */
  reach?: number;
  saves?: Partial<Record<Ability, number>>;
  /** Rough damage of one of its attacks, for opportunity-attack risk; default 6. */
  threat?: number;
  /** Fights from the back line (an archer or caster): fightsAtRange / pcFightsAtRange. */
  back?: boolean;
};
export type PlannedAttack = { entry: string; target: string; mode: RollMode; option: number; expected: number; melee: boolean };
export type AreaShape = Area | { shape: "aura"; radius: number };
export type PlannedArea = { entry: string; shape: AreaShape; targets: string[]; allies: string[]; expected: number };
/** A spell that doesn't roll damage at a target: healing allies, a condition on enemies (control), a die on rolls. */
export type PlannedCast = { entry: string; kind: SpellCast["kind"]; targets: string[]; expected: number };
/**
 * What a turn option looks like to the learning (each 0 to about 1): how far it moves, the opportunity attacks it
 * risks, how many enemies can hit it where it ends, how far it ends from the nearest enemy, how much of its damage
 * goes to wounded targets and to the enemy's back line, whether it uses an area ability, and the spell slot it spends
 * (level / 3; at-will spells 0, a daily use 1).
 */
export const TACTIC_FEATURES = ["approach", "risk", "exposed", "distance", "focus", "backline", "area", "spell"] as const;
export type TacticFeature = (typeof TACTIC_FEATURES)[number];
export type Features = Partial<Record<TacticFeature, number>>;
/** Learned weights per feature (campaign settings "tactics"), added to every option's score. */
export type Tactics = Partial<Record<TacticFeature, number>>;
export type TurnChoice = {
  kind: "attack" | "area" | "cast" | "dash" | "flee" | "hold";
  move?: { to: Square; path: Square[]; cost: number; oas: string[]; dash?: boolean; disengage?: boolean };
  attacks: PlannedAttack[];
  area?: PlannedArea;
  cast?: PlannedCast;
  /** A bonus-action spell besides (a healing word on a wounded ally). */
  bonus?: PlannedCast;
  score: number;
  summary: string;
  why: string[];
  features: Features;
};
export type TurnPlan = TurnChoice & { alternatives: TurnChoice[] };
export type TurnInput = {
  grid: BattleGrid; units: Unit[]; me: string; monster: Monster;
  /** Recharge abilities it has spent; feet it already moved this turn. */
  spent?: string[]; moved?: number; leniency?: Leniency;
  /** What the DM's past picks taught it (learnTactics). */
  tactics?: Tactics;
  /** Spells it can cast now (castOptions): damage planned like its attacks and breath, the rest as their own options; a slot or daily use costs a little. */
  casts?: SpellCast[];
  /** The spell it concentrates on: no other concentration spell while it lasts. */
  concentrating?: string;
};

/** How far behind its melee allies an archer likes to stand (our number: one 5-ft square, a point per square short). */
const SCREEN_FT = 5;
/** How far one pick moves the weights, and their bounds, in points of expected damage per unit of a feature. Our numbers. */
export const LEARN_RATE = 1, LEARN_MAX = 6;
/**
 * The DM picked `chosen` over the AI's `proposed`: move each weight toward what the chosen option has more of
 * (a perceptron step), within ±6. Picking the proposal itself changes nothing.
 */
export function learnTactics(t: Tactics, chosen: Features, proposed: Features, rate = LEARN_RATE): Tactics {
  const out: Tactics = { ...t };
  for (const f of TACTIC_FEATURES) {
    const d = (chosen[f] ?? 0) - (proposed[f] ?? 0);
    if (!d) continue;
    const v = clamp((out[f] ?? 0) + rate * d, -LEARN_MAX, LEARN_MAX);
    if (Math.abs(v) < 0.01) delete out[f]; else out[f] = Math.round(v * 100) / 100;
  }
  return out;
}
const TACTIC_WORDS: Record<TacticFeature, [string, string]> = {
  approach: ["move in more readily", "move less and hold their ground"],
  risk: ["risk opportunity attacks more", "avoid opportunity attacks more"],
  exposed: ["end turns in reach of more enemies", "stay out of the enemies' reach"],
  distance: ["keep their distance", "close in"],
  focus: ["finish off wounded targets", "spread their damage"],
  backline: ["go for the archers and casters", "leave the back line alone"],
  area: ["use breath weapons and other areas more", "use areas less"],
  spell: ["spend their spell slots more freely", "save their spell slots"],
};
/** What the learned weights mean, in words, strongest first. */
export const describeTactics = (t: Tactics) =>
  TACTIC_FEATURES.filter((f) => Math.abs(t[f] ?? 0) >= 0.1).sort((a, b) => Math.abs(t[b]!) - Math.abs(t[a]!))
    .map((f) => `${TACTIC_WORDS[f][t[f]! > 0 ? 0 : 1]} (${t[f]! > 0 ? "+" : ""}${t[f]})`);
/** Why the DM dismissed a suggestion: each nudges the weights as if they had picked the turn the reason asks for. */
export const DISMISS_REASONS = {
  reckless: "Too reckless",
  timid: "Too timid",
  target: "Wrong target",
  spell: "Save its spells",
} as const;
export type DismissReason = keyof typeof DISMISS_REASONS;
/** Half a pick's step: a dismissal says less than a chosen alternative. */
export function learnFromDismiss(t: Tactics, reason: DismissReason, proposed: Features, rate = LEARN_RATE / 2): Tactics {
  const p = proposed;
  const wanted: Features =
    reason === "reckless" ? { ...p, risk: 0, exposed: Math.max(0, (p.exposed ?? 0) - 1), approach: (p.approach ?? 0) / 2, distance: (p.distance ?? 0) + 0.5 }
    : reason === "timid" ? { ...p, approach: (p.approach ?? 0) + 0.5, distance: Math.max(0, (p.distance ?? 0) - 0.5) }
    : reason === "target" ? { ...p, focus: 1 - (p.focus ?? 0), backline: 1 - (p.backline ?? 0) }
    : { ...p, spell: 0, area: 0 };
  return learnTactics(t, wanted, p, rate);
}
/** The weights a monster plays by: the campaign's, plus what its own kind learned. */
export const tacticsFor = (all: Tactics | undefined, own: Tactics | undefined): Tactics =>
  Object.fromEntries(TACTIC_FEATURES.flatMap((f) => { const v = (all?.[f] ?? 0) + (own?.[f] ?? 0); return v ? [[f, Math.round(v * 100) / 100]] : []; }));
/** Added to an option's score: every learned weight but "spell", which scales it instead (spellFactor). */
export const learnedValue = (t: Tactics | undefined, f: Features) => TACTIC_FEATURES.reduce((s, k) => (k === "spell" ? s : s + (t?.[k] ?? 0) * (f[k] ?? 0)), 0);
/**
 * Saving spell slots is about how much better the spell must be, so the "spell" weight multiplies a spell's worth:
 * e^(weight × feature / 3), between 0.1 and 2 (our numbers). At −6, a 3rd-level area spell needs a real crowd.
 */
export const spellFactor = (t: Tactics | undefined, f: Features) => clamp(Math.exp(((t?.spell ?? 0) * (f.spell ?? 0)) / 3), 0.1, 2);

/** How much more an attack of its own style is worth to it (brute: melee, archer: ranged). Our weight. */
const ROLE_BONUS = 1.2;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const pct = (p: number) => `${Math.round(p * 100)}%`;
const mod = (score: number) => Math.floor((score - 10) / 2);

/** d20 + toHit ≥ AC; a natural 1 misses and a natural 20 hits (PHB p. 194); advantage/disadvantage roll twice. */
export function hitChance(toHit: number, ac: number, mode: RollMode = "normal"): number {
  const p = clamp((21 - (ac - toHit)) / 20, 0.05, 0.95);
  return mode === "advantage" ? 1 - (1 - p) ** 2 : mode === "disadvantage" ? p * p : p;
}
/** d20 + bonus ≥ DC succeeds (no automatic success or failure on saves). */
export const saveChance = (dc: number, bonus: number) => clamp((21 - dc + bonus) / 20, 0, 1);

const ADV_AGAINST = ["blinded", "paralyzed", "petrified", "restrained", "stunned", "unconscious"];
const DIS_ATTACKER = ["blinded", "frightened", "poisoned", "prone", "restrained"];
/** PHB appendix A: conditions on either side, prone by distance, invisibility; plus extra reasons for disadvantage. */
export function attackMode(attacker: Pick<Unit, "conditions">, target: Pick<Unit, "conditions">, distFt: number, disadvantage = false): RollMode {
  const tc = target.conditions ?? [], ac = attacker.conditions ?? [];
  let adv = tc.some((c) => ADV_AGAINST.includes(c)) || ac.includes("invisible");
  let dis = disadvantage || ac.some((c) => DIS_ATTACKER.includes(c)) || tc.includes("invisible");
  if (tc.includes("prone")) { if (distFt <= SQUARE_FT) adv = true; else dis = true; }
  return adv && !dis ? "advantage" : dis && !adv ? "disadvantage" : "normal";
}

// ---------------------------------------------------------------- what the monster can do

type Weapon = {
  entry: StatEntry; melee: boolean; toHit: number; avg: number; option: number; reach: number; normal: number; long: number;
  /** Spells: a single-target save (Sacred Flame) or darts that always hit (Magic Missile) instead of an attack roll. */
  save?: { ability: Ability; dc: number; half: boolean }; auto?: boolean;
};
/** What spending a spell slot or a daily use is worth, in damage points (our numbers): a big spell waits for a good moment. */
export const spellCost = (c: Pick<SpellCast, "slot" | "pool">) => (c.slot ? 1 + 1.5 * c.slot : c.pool ? 3 : 0);
/** A damage spell as one of its weapons. */
function castWeapons(casts: SpellCast[]): Weapon[] {
  return casts.filter((c) => c.kind === "damage" && !c.area).flatMap((c): Weapon[] => {
    if (c.entry.attack) return weaponsOf([c.entry]);
    const range = c.range || 5;
    return [{ entry: c.entry, melee: false, toHit: 0, avg: c.avg, option: 0, reach: 0, normal: range, long: range, ...(c.save ? { save: c.save } : {}), ...(c.auto ? { auto: true } : {}) }];
  });
}
const sum = (parts: { average: number }[]) => parts.reduce((t, p) => t + p.average, 0);

/** Attack entries as melee and ranged uses, each with the damage alternative that suits it. */
export function weaponsOf(actions: StatEntry[]): Weapon[] {
  const out: Weapon[] = [];
  for (const e of actions) {
    const a = e.attack;
    if (!a) continue;
    const opts = hitDamage(e).options;
    const pick = (want: RegExp | null) => {
      const labelled = want ? opts.findIndex((o) => want.test(o.label)) : -1;
      if (labelled >= 0) return labelled;
      let best = 0;
      opts.forEach((o, i) => { if (!/^at range$|^in melee$/.test(o.label) && sum(o.parts) > sum(opts[best]!.parts)) best = i; });
      return best;
    };
    if (a.kind.includes("melee")) {
      const option = pick(/in melee/);
      out.push({ entry: e, melee: true, toHit: a.toHit, avg: sum(opts[option]!.parts), option, reach: a.reach ?? 5, normal: 0, long: 0 });
    }
    if (a.kind.includes("ranged")) {
      const option = pick(/at range/);
      const normal = a.range?.normal ?? 30;
      out.push({ entry: e, melee: false, toHit: a.toHit, avg: sum(opts[option]!.parts), option, reach: 0, normal, long: a.range?.long ?? normal });
    }
  }
  return out;
}

export type AreaSpec =
  | { shape: "cone"; length: number } | { shape: "line"; length: number; width: number } | { shape: "cube"; size: number }
  | { shape: "aura"; radius: number; choice: boolean } | { shape: "sphere"; radius: number; range: number };
/** The area a save entry's text describes: "60-foot cone", "90-foot line that is 5 feet wide", "each creature within 10 feet of it". */
export function areaOf(text: string): AreaSpec | undefined {
  let m: RegExpExecArray | null;
  if ((m = /(\d+)-foot line that is (\d+) feet wide/i.exec(text))) return { shape: "line", length: +m[1]!, width: +m[2]! };
  if ((m = /(\d+)-foot cone/i.exec(text))) return { shape: "cone", length: +m[1]! };
  if ((m = /(\d+)-foot cube/i.exec(text))) return { shape: "cube", size: +m[1]! };
  if ((m = /(\d+)-foot-radius sphere centered on a point[^.]*?within (\d+) feet/i.exec(text))) return { shape: "sphere", radius: +m[1]!, range: +m[2]! };
  if ((m = /each creature (of [^.]*?choice )?(?:that is )?within (\d+) feet of/i.exec(text))) return { shape: "aura", radius: +m[2]!, choice: !!m[1] };
  return undefined;
}

/** Its best ranged attack is worth at least its best melee one (against a typical AC 14). */
function archerOf(weapons: Weapon[]): boolean {
  const ranged = weapons.filter((w) => !w.melee), melee = weapons.filter((w) => w.melee);
  const bestOf = (ws: Weapon[]) => Math.max(0, ...ws.map((w) => w.avg * hitChance(w.toHit, 14)));
  return ranged.length > 0 && bestOf(ranged) >= bestOf(melee);
}
/**
 * Does this monster fight from the back line (where a fight starts, and how it moves)? Archers, and spellcasters
 * whose melee is weak (a cult fanatic's dagger). Our heuristic.
 */
export function fightsAtRange(m: Monster): boolean {
  const weapons = weaponsOf(m.actions);
  if (archerOf(weapons)) return true;
  const melee = Math.max(0, ...weapons.filter((w) => w.melee).map((w) => w.avg));
  return m.traits.some((t) => /spellcasting/i.test(t.name)) && melee <= 7;
}
const BACK_CLASSES = ["wizard", "sorcerer", "warlock"];
const RANGED_WEAPON = /bow|crossbow|sling|blowgun|dart/i;
/**
 * Does this character fight from the back line? A wizard, sorcerer or warlock by main class, or someone whose ranged
 * weapon hits better than anything they hold in melee (a ranger's longbow ties count). Our heuristic.
 */
export function pcFightsAtRange(d: Derived): boolean {
  const main = [...d.classes].sort((a, b) => b.level - a.level)[0]?.id ?? "";
  if (BACK_CLASSES.includes(main)) return true;
  const weapons = d.attacks.filter((a) => !a.custom && a.uid !== "unarmed");
  const ranged = weapons.filter((a) => RANGED_WEAPON.test(a.name) && a.notes.some((n) => /^range /.test(n)));
  if (!ranged.length) return false;
  const best = (xs: typeof weapons) => Math.max(-99, ...xs.map((a) => a.bonus));
  const r = best(ranged), m = best(weapons.filter((a) => !ranged.includes(a)));
  return r > m || (r === m && main === "ranger");
}

// ---------------------------------------------------------------- planning

type Option = { score: number; summary: string; why: string[]; attacks: PlannedAttack[]; area?: PlannedArea; cast?: PlannedCast; kind: TurnPlan["kind"] };
/** What taking a creature out of the fight for a while is worth, per point of its damage a round (our numbers). */
const CONTROL_WORTH: Record<string, number> = { paralyzed: 2.2, stunned: 2.2, incapacitated: 1.8, restrained: 1, blinded: 1, frightened: 0.8, charmed: 0.6, poisoned: 0.5, prone: 0.4, deafened: 0.05 };
const dieAverage = (die: string) => { const m = /^(\d+)d(\d+)$/.exec(die); return m ? (+m[1]! * (+m[2]! + 1)) / 2 : 0; };
type Spot = { sq: Square; cost: number; path: Square[]; oas: string[]; risk: number };

export function planTurn(input: TurnInput): TurnPlan {
  const { grid, units, monster } = input;
  const leniency = input.leniency ?? "gentle";
  const me = units.find((u) => u.uid === input.me);
  if (!me) throw new Error("planTurn: the monster isn't on the grid");
  const d = grid.diagonals ?? "5";
  const hostiles = units.filter((u) => u.side !== me.side && u.uid !== me.uid);
  const allies = units.filter((u) => u.side === me.side && u.uid !== me.uid);
  const up = (u: Unit) => u.hp > 0;
  const pcs = units.filter((u) => u.pc);
  const struggling = pcs.length > 0 && (pcs.some((u) => !up(u)) || pcs.reduce((t, u) => t + u.hp / Math.max(1, u.maxHp), 0) / pcs.length < 0.4);
  const int = monster.abilities.int;
  const why: string[] = [];

  // ---- flee or surrender when the fight is lost
  const mindless = ["construct", "ooze", "plant", "undead"].includes(monster.type) || int <= 2;
  const alliesUp = allies.filter(up).length, hostilesUp = hostiles.filter(up).length;
  const lost = me.hp <= me.maxHp / 4 && hostilesUp > 0 &&
    (leniency === "kind" || (leniency === "gentle" ? alliesUp < hostilesUp : alliesUp === 0 && hostilesUp >= 2));
  const fly = (me.speeds?.fly ?? 0) > (me.speeds?.walk ?? 0);
  const speed = (fly ? me.speeds?.fly : me.speeds?.walk) ?? 30;
  const moved = input.moved ?? 0;
  const tokens: Token[] = units;
  const reachOf = (t: Token) => units.find((u) => u.uid === t.uid)?.reach ?? 5;
  const threatOf = (uid: string) => units.find((u) => u.uid === uid)?.threat ?? 6;
  const spotsFor = (budget: number, withOas: boolean): Spot[] => {
    const mv = movement(grid, tokens, me, { budget, mode: fly ? "fly" : "walk", crawl: me.conditions?.includes("prone") });
    return [...mv.ends].map(([k, cost]) => {
      const sq = k.split(",").map(Number) as Square;
      const path = mv.path(sq[0], sq[1])!;
      const oas = withOas ? opportunityAttacks(grid, tokens, me, path, reachOf).map((o) => o.uid).filter((u) => up(units.find((x) => x.uid === u)!)) : [];
      return { sq, cost, path, oas, risk: oas.reduce((t, u) => t + threatOf(u) * 0.6, 0) };
    });
  };
  const nearestHostile = (x: number, y: number) => Math.min(...hostiles.filter(up).map((h) => distanceFt({ ...me, x, y }, h, d)));
  const name = (uid: string) => units.find((u) => u.uid === uid)?.name ?? "?";

  if (lost && !mindless) {
    const engaged = hostiles.some((h) => up(h) && !h.incapacitated && distanceFt(me, h, d) <= (h.reach ?? 5));
    const spots = spotsFor(engaged ? speed - moved : speed * 2 - moved, false);
    const best = spots.reduce((a, b) => (nearestHostile(...b.sq) > nearestHostile(...a.sq) || (nearestHostile(...b.sq) === nearestHostile(...a.sq) && b.cost < a.cost) ? b : a));
    const surrender = int >= 6 && monster.type === "humanoid";
    return {
      kind: "flee", attacks: [], score: 0, alternatives: [], features: {},
      move: { to: best.sq, path: best.path, cost: best.cost, oas: [], dash: !engaged, disengage: engaged },
      summary: `Flees: ${engaged ? "Disengage" : "Dash"}, ${best.cost} ft away${surrender ? " (or surrenders)" : ""}`,
      why: [`${me.hp}/${me.maxHp} HP, ${alliesUp} ${alliesUp === 1 ? "ally" : "allies"} standing against ${hostilesUp}: the fight is lost for it (leniency ${leniency}).`,
        ...(surrender ? ["An intelligent humanoid might throw down its weapons and beg for mercy instead."] : [])],
    };
  }

  // ---- what an attack on a target is worth, with leniency
  const dealt = new Map<string, number>();
  const valueOf = (t: Unit, expected: number, notes?: string[]) => {
    if (t.side === me.side) return -expected;
    const before = dealt.get(t.uid) ?? 0;
    if (!up(t)) {
      if (leniency !== "off") { notes?.push(`${t.name} is down: left alone (leniency ${leniency}).`); return 0; }
      return expected * 0.3;
    }
    let v = Math.min(expected, Math.max(1, t.hp - before));
    if (t.pc && before + expected >= t.hp) {
      if (leniency === "off") v += 3;
      else { v *= leniency === "gentle" ? 0.6 : 0.3; notes?.push(`${t.name} would likely drop: damage is spread (leniency ${leniency}).`); }
    } else if (t.pc && leniency === "kind" && t.hp <= t.maxHp / 4) v *= 0.6;
    return v;
  };
  const casts = (input.casts ?? []).filter((c) => !(c.concentration && input.concentrating));
  if (input.concentrating) why.push(`It concentrates on ${input.concentrating}: no other concentration spell.`);
  const castOf = (entry: string) => casts.find((c) => c.entry.name === entry);
  const big = (e: StatEntry) => { const c = castOf(e.name); return c ? c.slot >= 3 || (!!c.pool && !c.slot) : !!(e.usage?.recharge || e.usage?.perDay); };
  const holdBack = (e: StatEntry) => (big(e) && struggling ? (leniency === "kind" ? 0 : leniency === "gentle" ? 0.6 : 1) : 1);

  // ---- attacks from a square: Multiattack (each attack picks its own target) or the best single attack
  const spellWeapons = castWeapons(casts);
  const weapons = [...weaponsOf(monster.actions), ...spellWeapons];
  const multi = monster.actions.find((e) => /^multiattack/i.test(e.name));
  const plan = multi ? multiattackPlan(multi.text, monster.actions) : undefined;
  const ranged = weapons.filter((w) => !w.melee), melee = weapons.filter((w) => w.melee);
  const archer = archerOf(weapons.filter((w) => !w.save && !w.auto)) || (spellWeapons.length > 0 && fightsAtRange(monster));
  if (casts.length) why.push(`Spells it can cast now: ${casts.map((c) => c.entry.name).join(", ")}.`);
  if (archer) why.push(`${monster.name} fights best at range: it keeps its distance.`);

  const attacksFrom = (sq: Square, withCover: boolean): Option => {
    const at: Unit = { ...me, x: sq[0], y: sq[1] };
    const pressed = hostiles.some((h) => up(h) && !h.incapacitated && distanceFt(at, h, d) <= SQUARE_FT);
    let notes: string[] = [];
    const one = (entryName: string): PlannedAttack | undefined => {
      let best: { a: PlannedAttack; v: number } | undefined;
      for (const w of weapons.filter((x) => x.entry.name === entryName)) {
        for (const t of units) {
          if (t.uid === me.uid || t.side === me.side) continue;
          const dist = distanceFt(at, t, d);
          if (w.melee ? dist > w.reach : dist > w.long) continue;
          let ac = t.ac, bonus = 0;
          if (withCover && !w.melee) {
            const c = cover(grid, tokens, at, t);
            if (c === "total") continue;
            ac += COVER_BONUS[c];
            bonus = COVER_BONUS[c];
          }
          if ((w.save || w.auto) && dist > w.normal) continue;
          const mode = w.save || w.auto ? "normal" : attackMode(at, t, dist, !w.melee && (dist > w.normal || pressed));
          let expected: number;
          if (w.auto) expected = w.avg;
          else if (w.save) {
            const ok = saveChance(w.save.dc, (t.saves?.[w.save.ability] ?? 2) + (w.save.ability === "dex" ? bonus : 0));
            expected = w.avg * ((1 - ok) + (w.save.half ? ok / 2 : 0));
          } else expected = w.avg * hitChance(w.toHit, ac, mode);
          // role: brutes would rather swing than throw, archers rather shoot than stab
          const v = valueOf(t, expected) * (w.melee === !archer ? ROLE_BONUS : 1);
          if (!best || v > best.v) best = { a: { entry: w.entry.name, target: t.uid, mode, option: w.option, expected, melee: w.melee }, v };
        }
      }
      if (!best || best.v <= 0) return undefined;
      dealt.set(best.a.target, (dealt.get(best.a.target) ?? 0) + best.a.expected);
      return best.a;
    };
    let attacks: PlannedAttack[] = [];
    let score = 0;
    const tryRoutine = (steps: { name: string; count: number }[]) => {
      dealt.clear();
      const list: PlannedAttack[] = [];
      for (const s of steps) for (let i = 0; i < s.count; i++) { const a = one(s.name); if (a) list.push(a); }
      // value the routine as a whole, in order (the second hit on a target counts against its remaining hit points)
      dealt.clear();
      const ns: string[] = [];
      let v = 0;
      for (const a of list) { v += valueOf(units.find((u) => u.uid === a.target)!, a.expected, ns) * (a.melee === !archer ? ROLE_BONUS : 1); dealt.set(a.target, (dealt.get(a.target) ?? 0) + a.expected); }
      // a spell: what the slot or daily use costs, once per cast; big ones held back while the party struggles
      for (const name of new Set(list.map((a) => a.entry))) {
        const c = castOf(name);
        if (!c) continue;
        v = v * holdBack(c.entry) - spellCost(c);
        ns.push(`${c.entry.name}${c.slot ? ` uses a level ${c.slot} slot` : c.pool ? " uses a daily casting" : " is at will"}${c.slot || c.pool ? ` (counts as ${spellCost(c)} damage)` : ""}.`);
      }
      if (v > score) { score = v; attacks = list; notes = ns; }
    };
    if (plan) tryRoutine(plan);
    for (const w of weapons) tryRoutine([{ name: w.entry.name, count: castOf(w.entry.name)?.count ?? 1 }]);
    for (const t of units) {
      // a downed character next to where it starts or ends its move: say why it doesn't attack them
      if (t.pc && !up(t) && leniency !== "off" && melee.some((w) => distanceFt(at, t, d) <= w.reach || distanceFt(me, t, d) <= w.reach)) notes.push(`${t.name} is down: left alone (leniency ${leniency}).`);
    }
    const summary = attacks.length ? attacks.map((a) => `${a.entry} → ${name(a.target)}${a.mode !== "normal" ? ` (${a.mode})` : ""}`).join(", ") : "";
    return { score, summary: plan && attacks.length > 1 ? `Multiattack: ${summary}` : summary, why: [...new Set(notes)], attacks, kind: "attack" };
  };

  // ---- area saves (breath weapons, auras) from a square
  const areaEntries = [...monster.actions.filter((e) => e.save && !e.attack && !input.spent?.includes(e.name) && areaOf(e.text)), ...casts.filter((c) => c.area && (c.kind === "damage" || c.kind === "control") && areaOf(c.entry.text)).map((c) => c.entry)];
  const areaFrom = (sq: Square): Option | undefined => {
    const at: Unit = { ...me, x: sq[0], y: sq[1] };
    const n = footprint(me.size), cx = sq[0] + n / 2, cy = sq[1] + n / 2;
    let best: Option | undefined;
    for (const e of areaEntries) {
      const spec = areaOf(e.text)!, save = e.save!;
      const dmg = sum(save.damage ?? []);
      const shapes: AreaShape[] = [];
      if (spec.shape === "aura") shapes.push({ shape: "aura", radius: spec.radius });
      else if (spec.shape === "sphere") {
        for (const t of hostiles.filter(up)) {
          const tn = footprint(t.size);
          if (distanceFt(at, t, d) <= spec.range) shapes.push({ shape: "sphere", x: Math.round(t.x + tn / 2), y: Math.round(t.y + tn / 2), radius: spec.radius });
        }
      } else {
        const angles = new Set<number>([0, 45, 90, 135, 180, 225, 270, 315]);
        for (const t of hostiles.filter(up)) {
          const tn = footprint(t.size);
          angles.add(Math.round((Math.atan2(t.y + tn / 2 - cy, t.x + tn / 2 - cx) * 180) / Math.PI));
        }
        for (const ang of angles) {
          const r = (ang * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
          const k = n / 2 / Math.max(Math.abs(dx), Math.abs(dy)); // from the centre to the edge of its space
          const ox = cx + dx * k, oy = cy + dy * k;
          if (spec.shape === "cone") shapes.push({ shape: "cone", x: ox, y: oy, length: spec.length, angle: ang });
          else if (spec.shape === "line") shapes.push({ shape: "line", x: ox, y: oy, length: spec.length, width: spec.width, angle: ang });
          else shapes.push({ shape: "cube", x: Math.round(ox + (dx > 0.3 ? 0 : dx < -0.3 ? -spec.size / SQUARE_FT : -spec.size / SQUARE_FT / 2)), y: Math.round(oy + (dy > 0.3 ? 0 : dy < -0.3 ? -spec.size / SQUARE_FT : -spec.size / SQUARE_FT / 2)), size: spec.size });
        }
      }
      for (const shape of shapes) {
        let hit: Unit[];
        if (shape.shape === "aura") hit = units.filter((u) => u.uid !== me.uid && distanceFt(at, u, d) <= shape.radius && !(spec.shape === "aura" && spec.choice && u.side === me.side));
        else {
          const set = new Set(areaSquares(grid, shape).map(([x, y]) => `${x},${y}`));
          hit = units.filter((u) => u.uid !== me.uid && Array.from({ length: footprint(u.size) ** 2 }, (_, i) => [u.x + (i % footprint(u.size)), u.y + Math.floor(i / footprint(u.size))]).some(([x, y]) => set.has(`${x},${y}`)));
        }
        if (!hit.length) continue;
        dealt.clear();
        let v = 0;
        const notes: string[] = [];
        for (const u of hit) {
          const bonus = u.saves?.[save.ability] ?? 2;
          const ok = saveChance(save.dc, bonus);
          const ctl = castOf(e.name)?.kind === "control" ? castOf(e.name)!.condition! : undefined;
          if (ctl) {
            // a condition: worth what the creature would have done, not hit points
            if (!up(u) || u.conditions?.includes(ctl)) continue;
            const worth = (1 - ok) * (u.threat ?? 6) * (CONTROL_WORTH[ctl] ?? 0.5) * 1.5;
            if (u.side === me.side) v -= worth; else { v += worth * (u.pc && leniency === "kind" ? 0.6 : 1); }
            continue;
          }
          const expected = dmg ? dmg * ((1 - ok) + (save.half ? ok * 0.5 : 0)) : 4 * (1 - ok);
          if (u.side === me.side) v -= expected * (int <= 3 ? 0.3 : 1);
          else if (!up(u) && u.pc && leniency !== "off") { v -= expected; notes.push(`${u.name} is down and would be caught in it.`); }
          else v += valueOf(u, expected, notes);
        }
        const hold = holdBack(e);
        if (hold < 1) notes.push(hold === 0 ? `Holds back ${e.name}: the party is struggling (leniency ${leniency}).` : `${e.name} counts for less while the party struggles (leniency ${leniency}).`);
        v *= hold;
        const spell = castOf(e.name);
        // an area spell on one enemy wastes it: it waits for a crowd (our rule)
        if (spell && hit.filter((u) => u.side !== me.side).length < 2) { v *= 0.5; notes.push(`${e.name} would catch only one enemy: it counts half, better kept for a crowd.`); }
        if (spell) { v -= spellCost(spell); if (spell.slot || spell.pool) notes.push(`${e.name}${spell.slot ? ` uses a level ${spell.slot} slot` : " uses a daily casting"} (counts as ${spellCost(spell)} damage).`); }
        const foes = hit.filter((u) => u.side !== me.side), friends = hit.filter((u) => u.side === me.side);
        if (!best || v > best.score) {
          best = {
            score: v, kind: "area", attacks: [], why: [...new Set(notes)],
            summary: `${e.name} (DC ${save.dc} ${save.ability.toUpperCase()}) on ${foes.map((u) => u.name).join(", ") || "no enemy"}${friends.length ? `, also catching ${friends.map((u) => u.name).join(", ")}` : ""}`,
            area: { entry: e.name, shape, targets: foes.map((u) => u.uid), allies: friends.map((u) => u.uid), expected: v },
          };
        }
      }
    }
    return best;
  };

  // ---- spells that heal, control or bless, aimed from a square
  const supportCasts = casts.filter((c) => !c.area && c.kind !== "damage");
  const supportOf = (c: SpellCast, at: Unit): Option | undefined => {
    const reach = c.range || 5;
    const inRange = (u: Unit) => u.uid === me.uid || distanceFt(at, u, d) <= reach;
    const friends = [me, ...allies].filter((u) => up(u) && inRange(u));
    let picks: { u: Unit; v: number }[];
    // healing: the hit points, and an ally about to drop keeps fighting (another round of its damage)
    if (c.kind === "heal") picks = friends.filter((u) => u.hp < u.maxHp / 2).map((u) => ({ u, v: Math.min(c.avg, u.maxHp - u.hp) * 0.9 + (u.hp <= u.maxHp / 4 ? u.threat ?? 6 : 0) }));
    else if (c.kind === "buff") picks = hostiles.some(up) ? friends.filter((u) => !u.incapacitated).map((u) => ({ u, v: (dieAverage(c.dice!.die) / 20) * (u.threat ?? 6) * 3 })) : [];
    else {
      picks = hostiles.filter((u) => up(u) && !u.incapacitated && inRange(u) && !(c.condition && u.conditions?.includes(c.condition))).map((u) => {
        const fail = 1 - saveChance(c.save!.dc, u.saves?.[c.save!.ability] ?? 2);
        const worth = c.kind === "control" ? (u.threat ?? 6) * (CONTROL_WORTH[c.condition!] ?? 0.5) * 1.5 : (dieAverage(c.dice!.die) / 20) * (u.threat ?? 6) * 3;
        return { u, v: fail * worth * (u.pc && leniency === "kind" ? 0.6 : 1) };
      });
    }
    picks = picks.sort((a, b) => b.v - a.v).slice(0, c.targets ?? 1);
    if (!picks.length) return undefined;
    const notes: string[] = [];
    let v = picks.reduce((t, x) => t + x.v, 0) * holdBack(c.entry) - spellCost(c);
    if (c.slot || c.pool) notes.push(`${c.entry.name}${c.slot ? ` uses a level ${c.slot} slot` : " uses a daily casting"} (counts as ${spellCost(c)} damage).`);
    if (c.concentration) notes.push(`${c.entry.name} needs its concentration.`);
    const names = picks.map((x) => x.u.name).join(", ");
    const what = c.kind === "heal" ? `heals ${names}` : c.kind === "control" ? `${c.condition} on a failed save: ${names}` : c.kind === "buff" ? `blesses ${names}` : `hinders ${names}`;
    v = Math.round(v * 10) / 10;
    return { score: v, kind: "cast", attacks: [], why: notes, summary: `${c.entry.name}: ${what}`, cast: { entry: c.entry.name, kind: c.kind, targets: picks.map((x) => x.u.uid), expected: v } };
  };
  const supportFrom = (sq: Square): Option | undefined => {
    const at: Unit = { ...me, x: sq[0], y: sq[1] };
    let best: Option | undefined;
    for (const c of supportCasts.filter((x) => !x.bonus)) { const o = supportOf(c, at); if (o && (!best || o.score > best.score)) best = o; }
    return best;
  };

  // ---- score every square; ranged cover and areas only on the most promising ones (they cost more to check)
  const spots = spotsFor(speed - moved, true);
  const threatened = (sq: Square) => hostiles.filter((h) => up(h) && !h.incapacitated && distanceFt({ ...me, x: sq[0], y: sq[1] }, h, d) <= (h.reach ?? 5)).length;
  // what the DM's past picks taught it: weights on the features of a square, and of what it does from there
  const tactics = input.tactics;
  const spotFeatures = (s: Spot): Features => ({ approach: s.cost / 30, risk: s.risk / 10, exposed: threatened(s.sq), distance: Math.min(60, nearestHostile(...s.sq)) / 30 });
  const optionFeatures = (o: Option): Features => {
    const hits = o.area ? o.area.targets.map((t) => ({ t, v: 1 })) : o.attacks.map((a) => ({ t: a.target, v: a.expected }));
    const all = hits.reduce((t, h) => t + h.v, 0) || 1;
    const share = (ok: (u: Unit) => boolean) => hits.filter((h) => { const u = units.find((x) => x.uid === h.t); return !!u && ok(u); }).reduce((t, h) => t + h.v, 0) / all;
    const used = [...new Set([...o.attacks.map((a) => a.entry), ...(o.area ? [o.area.entry] : []), ...(o.cast ? [o.cast.entry] : [])])].map(castOf).filter((c): c is SpellCast => !!c);
    const spell = used.reduce((t, c) => t + (c.slot ? c.slot / 3 : c.pool ? 1 : 0), 0);
    return { focus: share((u) => u.hp <= u.maxHp / 2), backline: share((u) => !!u.back), area: o.kind === "area" ? 1 : 0, ...(spell ? { spell } : {}) };
  };
  // an archer keeps behind its allies who fight in melee: the front is the closest one of them stands to the enemy
  const screens = allies.filter((a) => up(a) && !a.incapacitated && !a.back && hostiles.some(up));
  const front = archer && screens.length ? Math.min(...screens.map((a) => Math.min(...hostiles.filter(up).map((h) => distanceFt(a, h, d))))) : Infinity;
  const ahead = (sq: Square) => (front < Infinity ? Math.max(0, front + SCREEN_FT - nearestHostile(...sq)) / 5 : 0);
  if (front < Infinity) why.push(`It fights at range, so it keeps at least ${SCREEN_FT} ft behind its allies in melee (the closest stands ${front} ft from an enemy).`);
  const basePlace = (s: Spot) => -s.risk - s.cost * 0.02 - (archer ? 2 * threatened(s.sq) + ahead(s.sq) : 0) - (int <= 4 ? s.cost * 0.05 : 0);
  const place = (s: Spot) => basePlace(s) + learnedValue(tactics, spotFeatures(s));
  const rough = spots.map((s) => ({ s, o: attacksFrom(s.sq, false) })).sort((a, b) => b.o.score + place(b.s) - (a.o.score + place(a.s)));
  const here = spots.find((s) => s.cost === 0) ?? spots[0]!;
  const near = [...spots].sort((a, b) => nearestHostile(...a.sq) - nearestHostile(...b.sq)).slice(0, 8);
  const shortlist = [...new Set([here, ...rough.slice(0, 25).map((r) => r.s), ...near])];
  const options: { s: Spot; o: Option }[] = [];
  for (const s of shortlist) {
    const o = ranged.length ? attacksFrom(s.sq, true) : rough.find((r) => r.s === s)?.o ?? attacksFrom(s.sq, false);
    if (o.attacks.length) options.push({ s, o });
  }
  for (const s of [here, ...rough.slice(0, 10).map((r) => r.s), ...near].filter((v, i, a) => a.indexOf(v) === i)) {
    const o = areaEntries.length ? areaFrom(s.sq) : undefined;
    if (o && o.score > 0) options.push({ s, o });
    const sp = supportCasts.length ? supportFrom(s.sq) : undefined;
    if (sp && sp.score > 0) options.push({ s, o: sp });
  }
  const total = (x: { s: Spot; o: Option }) => {
    const f = optionFeatures(x.o);
    return (x.o.score > 0 ? x.o.score * spellFactor(tactics, f) : x.o.score) + place(x.s) + learnedValue(tactics, f);
  };
  const untaught = (x: { s: Spot; o: Option }) => x.o.score + basePlace(x.s);
  options.sort((a, b) => total(b) - total(a));
  const featuresOf = (x: { s: Spot; o: Option }): Features => ({ ...spotFeatures(x.s), ...optionFeatures(x.o) });

  const moveOf = (s: Spot, dash = false) => (s.cost ? { move: { to: s.sq, path: s.path, cost: s.cost, oas: s.oas.map(name), ...(dash ? { dash: true } : {}) } } : {});
  const describe = (x: { s: Spot; o: Option }) => `${x.s.cost ? `Move ${x.s.cost} ft, ` : ""}${x.o.summary}`;
  const choice = (x: { s: Spot; o: Option }, lines: string[]): TurnChoice => ({
    kind: x.o.kind, attacks: x.o.attacks, ...(x.o.area ? { area: x.o.area } : {}), ...(x.o.cast ? { cast: x.o.cast } : {}), ...moveOf(x.s),
    score: Math.round(total(x) * 10) / 10, summary: describe(x), why: lines, features: featuresOf(x),
  });
  const alternatives: TurnChoice[] = [];
  // other options worth offering: different summaries, and different ends (another square or another kind of turn)
  for (const x of options.slice(1)) {
    const summary = describe(x);
    if (alternatives.length >= 3 || summary === describe(options[0]!) || alternatives.some((a) => a.summary === summary)) continue;
    alternatives.push(choice(x, [...x.o.why, ...(x.s.oas.length ? [`Moving there provokes an opportunity attack from ${x.s.oas.map(name).join(", ")}.`] : [])]));
  }

  const best = options[0];
  if (best && total(best) > 0) {
    const lines = [...why];
    for (const a of best.o.attacks) {
      const t = units.find((u) => u.uid === a.target)!, w = weapons.find((x) => x.entry.name === a.entry && x.melee === a.melee);
      lines.push(`${a.entry} → ${t.name} (AC ${t.ac}${a.mode !== "normal" ? `, ${a.mode}` : ""}): ${w ? pct(hitChance(w.toHit, t.ac, a.mode)) : "?"} to hit, about ${Math.round(a.expected * 10) / 10} damage expected.`);
    }
    if (best.o.area) lines.push(`Expected value of the area: ${Math.round(best.o.area.expected)} damage on enemies, minus allies caught.`);
    lines.push(...best.o.why);
    if (best.s.oas.length) lines.push(`Moving there provokes an opportunity attack from ${best.s.oas.map(name).join(", ")}.`);
    const plain = options.reduce((a, b) => (untaught(b) > untaught(a) ? b : a));
    if (plain !== best) lines.push(`Your earlier picks changed its mind: without them it would ${describe(plain).replace(/^./, (c) => c.toLowerCase())}.`);
    const out: TurnPlan = { ...choice(best, lines), alternatives };
    // a bonus-action spell besides; with a leveled one, its action spell may only be a cantrip (PHB p. 202)
    const leveledAction = [...best.o.attacks.map((a) => a.entry), ...(best.o.area ? [best.o.area.entry] : []), ...(best.o.cast ? [best.o.cast.entry] : [])].some((n) => { const c = castOf(n); return !!c && (c.slot > 0 || !!c.pool); });
    const at: Unit = { ...me, x: best.s.sq[0], y: best.s.sq[1] };
    let extra: Option | undefined;
    for (const c of supportCasts.filter((x) => x.bonus && !(leveledAction && (x.slot > 0 || x.pool)))) { const o = supportOf(c, at); if (o && o.score > 0 && (!extra || o.score > extra.score)) extra = o; }
    if (extra?.cast) {
      out.bonus = extra.cast;
      out.summary += `; bonus action: ${extra.summary}`;
      out.why.push(`Bonus action: ${extra.summary}.`, ...extra.why);
    }
    return out;
  }

  // ---- nothing to attack this turn: Dash toward the nearest enemy it may attack
  const targets = hostiles.filter((h) => up(h) || leniency === "off");
  if (!targets.length) return { kind: "hold", attacks: [], score: 0, summary: "Holds its position: no enemy to fight", why: [...why, "No enemy left standing that it would attack."], features: {}, alternatives };
  const want = archer ? Math.max(...ranged.map((w) => w.normal)) : Math.max(5, ...melee.map((w) => w.reach));
  const dashSpots = spotsFor(speed * 2 - moved, true);
  const gap = (s: Spot) => Math.max(0, Math.min(...targets.map((t) => distanceFt({ ...me, x: s.sq[0], y: s.sq[1] }, t, d))) - want);
  const go = dashSpots.reduce((a, b) => (gap(b) - b.risk < gap(a) - a.risk || (gap(b) === gap(a) && b.cost < a.cost) ? b : a));
  return {
    kind: "dash", attacks: [], score: 0, ...moveOf(go, true), features: spotFeatures(go),
    summary: go.cost ? `Dash ${go.cost} ft toward ${targets.reduce((a, b) => (distanceFt({ ...me, x: go.sq[0], y: go.sq[1] }, b, d) < distanceFt({ ...me, x: go.sq[0], y: go.sq[1] }, a, d) ? b : a)).name}` : "Holds its position: no way closer",
    why: [...why, "No enemy is in reach or range from anywhere it can move this turn, so it Dashes.", ...(go.oas.length ? [`The path provokes an opportunity attack from ${go.oas.map(name).join(", ")}.`] : [])],
    alternatives,
  };
}

/** A monster's saves: printed ones, else its ability modifier. */
export const monsterSaves = (m: Monster): Partial<Record<Ability, number>> =>
  Object.fromEntries((["str", "dex", "con", "int", "wis", "cha"] as Ability[]).map((a) => [a, m.saves[a] ?? mod(m.abilities[a])]));

/** A legendary action the monster takes at the end of another creature's turn (MM p. 11): what it uses, on whom. */
export type LegendaryChoice = {
  /** The legendary action's name, its cost, and the stat block entry it rolls (itself, or the action it names). */
  legendary: string; cost: number; use: StatEntry;
  attacks: PlannedAttack[]; area?: PlannedArea; summary: string; expected: number;
};
/** The action a legendary action stands for: its own attack or save, or the action it names ("makes a tail attack"). */
export function legendaryUse(m: Monster, e: StatEntry): StatEntry | undefined {
  if (e.attack || e.save) return e;
  const named = /makes? (?:a|an|one) ([a-z' -]+?) attack/i.exec(e.text)?.[1] ?? /uses? (?:its )?([A-Z][\w' -]+?)[.(]/.exec(e.text)?.[1];
  if (!named) return undefined;
  const want = named.toLowerCase().trim();
  return m.actions.find((a) => a.name.toLowerCase() === want) ?? m.actions.find((a) => (a.attack || a.save) && a.name.toLowerCase().startsWith(want.split(" ")[0]!));
}
/**
 * Its best legendary action from where it stands, with `left` actions left this round: damage per action spent, the
 * same targeting and leniency as its turns. Undefined when nothing is worth it (nothing in reach, only utility).
 */
export function planLegendary(input: Omit<TurnInput, "moved" | "casts"> & { left: number }): LegendaryChoice | undefined {
  const { monster } = input;
  let best: (LegendaryChoice & { per: number }) | undefined;
  for (const e of monster.legendary?.actions ?? []) {
    const cost = e.usage?.cost ?? 1;
    if (cost > input.left) continue;
    const use = legendaryUse(monster, e);
    if (!use || input.spent?.includes(use.name)) continue;
    // a monster that only has this one thing, standing still
    const units = input.units.map((u) => (u.uid === input.me ? { ...u, speeds: { walk: 0 } } : u));
    let p: TurnPlan;
    try { p = planTurn({ ...input, units, monster: { ...monster, actions: [use], legendary: undefined }, moved: 0 }); } catch { continue; }
    if ((p.kind !== "attack" && p.kind !== "area") || p.move || p.score <= 0) continue;
    const expected = p.area ? p.area.expected : p.attacks.reduce((t, a) => t + a.expected, 0);
    const per = p.score / cost;
    if (!best || per > best.per) best = { legendary: e.name, cost, use, attacks: p.attacks, ...(p.area ? { area: p.area } : {}), summary: `${e.name}: ${p.summary}`, expected, per };
  }
  if (!best) return undefined;
  const { per: _per, ...choice } = best;
  return choice;
}
