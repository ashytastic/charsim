import type { Ability, Monster } from "@dnd/schema";
import { rollDice, type Group, type Rng } from "./encounters.ts";

/**
 * The DM's combat tracker (PHB pp. 189-190): initiative order, rounds and turns, monster hit points and conditions.
 * Player characters keep their hit points on their own sheets; the tracker only shows them.
 */
export type Combatant = {
  uid: string;
  /** "lair": the lair's actions on initiative count 20, losing ties (MM p. 11). */
  kind: "monster" | "pc" | "lair";
  name: string;
  monster?: string;
  character?: string;
  /** Initiative total; undefined until rolled or entered. */
  init?: number;
  /** Dexterity modifier: breaks ties (the DM decides between monsters, PHB p. 189; a fixed order keeps it stable). */
  dex: number;
  hp?: number;
  maxHp?: number;
  temp?: number;
  ac?: number;
  conditions: string[];
  /** Rounds a condition has left, counted down at the end of this combatant's turns; at 0 it ends. Absent = until removed. */
  timers?: Record<string, number>;
  /** Legendary actions (MM p. 11): spent ones come back at the start of its turn. */
  legendary?: { max: number; used: number };
  /** Legendary Resistance (x/Day). */
  resist?: { max: number; used: number };
  /** Recharge abilities ("Recharge 5–6" → 5), and those spent: rolled for at the start of its turn (MM p. 11). */
  recharge?: Record<string, number>;
  spent?: string[];
  note?: string;
  /** Hidden from the order (fled, dead, not yet arrived) but kept. */
  out?: boolean;
};
/** log: what the tracker did by itself (recharges, conditions ending), newest last. */
export type CombatState = { round: number; active?: string; combatants: Combatant[]; hpMode: "average" | "roll"; log?: string[] };

export const newCombat = (hpMode: CombatState["hpMode"] = "average"): CombatState => ({ round: 0, combatants: [], hpMode });
const logged = (state: CombatState, lines: string[]): CombatState => (lines.length ? { ...state, log: [...(state.log ?? []), ...lines].slice(-30) } : state);
const mod = (score: number) => Math.floor((score - 10) / 2);
let seq = 0;
const uid = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Monster hit points: the printed average, or its formula rolled (DMG p. 276: "or roll the dice"). */
export function monsterHp(m: Monster, mode: CombatState["hpMode"], rng: Rng): number {
  if (mode === "roll" && m.hp.formula) return Math.max(1, rollDice(m.hp.formula.replace(/−/g, "-"), rng));
  return m.hp.average;
}

/** One combatant per monster ("Goblin 1", "Goblin 2"…), numbered after any already in the fight, initiative rolled. */
export function addMonsters(state: CombatState, groups: Group[], monsters: Map<string, Monster>, rng: Rng): CombatState {
  const added: Combatant[] = [];
  for (const g of groups) {
    const m = monsters.get(g.monster);
    if (!m) continue;
    const already = [...state.combatants, ...added].filter((c) => c.monster === m.id).length;
    const solo = g.count === 1 && already === 0;
    for (let i = 0; i < g.count; i++) {
      const hp = monsterHp(m, state.hpMode, rng);
      const resist = m.traits.find((t) => /^Legendary Resistance/.test(t.name))?.usage?.perDay;
      const recharge = Object.fromEntries([...m.actions, ...m.traits, ...m.reactions].filter((e) => e.usage?.recharge).map((e) => [e.name, e.usage!.recharge!]));
      added.push({
        uid: uid(), kind: "monster", monster: m.id, name: solo ? m.name : `${m.name} ${already + i + 1}`,
        init: rollDice("d20", rng) + mod(m.abilities.dex), dex: mod(m.abilities.dex), hp, maxHp: hp, ac: m.ac[0]?.value, conditions: [],
        ...(m.legendary ? { legendary: { max: m.legendary.count, used: 0 } } : {}),
        ...(resist ? { resist: { max: resist, used: 0 } } : {}),
        ...(Object.keys(recharge).length ? { recharge } : {}),
      });
    }
  }
  return { ...state, combatants: [...state.combatants, ...added] };
}

export function addCharacter(state: CombatState, c: { id: string; name: string; dex: number; init?: number }): CombatState {
  if (state.combatants.some((x) => x.character === c.id)) return state;
  return { ...state, combatants: [...state.combatants, { uid: uid(), kind: "pc", character: c.id, name: c.name, dex: c.dex, init: c.init, conditions: [] }] };
}

/** Lair actions take initiative count 20, losing all ties (MM p. 11). */
export function addLair(state: CombatState, name = "Lair actions"): CombatState {
  if (state.combatants.some((c) => c.kind === "lair")) return state;
  return { ...state, combatants: [...state.combatants, { uid: uid(), kind: "lair", name, init: 20, dex: -99, conditions: [] }] };
}

/** Initiative order: highest first; ties by Dexterity modifier, then characters before monsters, then name. */
export function combatOrder(state: CombatState): Combatant[] {
  return [...state.combatants].sort((a, b) =>
    (b.init ?? -99) - (a.init ?? -99) || b.dex - a.dex || rank(a) - rank(b) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const rank = (c: Combatant) => (c.kind === "pc" ? 0 : c.kind === "monster" ? 1 : 2);

/** End of a turn: its conditions' rounds count down; at 0 they end. */
function endTurn(state: CombatState, id: string | undefined): CombatState {
  const c = state.combatants.find((x) => x.uid === id);
  if (!c?.timers) return state;
  const timers: Record<string, number> = {}, ended: string[] = [];
  for (const [k, n] of Object.entries(c.timers)) (n <= 1 ? ended.push(k) : (timers[k] = n - 1));
  const next = updateCombatant(state, c.uid, (x) => ({ ...x, timers: Object.keys(timers).length ? timers : undefined, conditions: x.conditions.filter((k) => !ended.includes(k)) }));
  return logged(next, ended.map((k) => `${c.name}: ${k} ends`));
}
/** Start of a turn: legendary actions come back, spent recharge abilities roll a d6. */
function startTurn(state: CombatState, rng: Rng): CombatState {
  const c = state.combatants.find((x) => x.uid === state.active);
  if (!c) return state;
  const lines: string[] = [];
  let spent = c.spent;
  if (c.spent?.length && c.recharge) {
    spent = c.spent.filter((name) => {
      const roll = rollDice("d6", rng), back = roll >= (c.recharge![name] ?? 7);
      lines.push(`${c.name}: ${name} ${back ? "recharged" : "not recharged"} (d6: ${roll})`);
      return !back;
    });
  }
  const next = updateCombatant(state, c.uid, (x) => ({ ...x, spent: spent?.length ? spent : undefined, ...(x.legendary ? { legendary: { ...x.legendary, used: 0 } } : {}) }));
  return logged(next, lines);
}

/** Start (round 1, first in order) or move to the next combatant still in the fight; past the last one a new round begins. */
export function nextTurn(state: CombatState, rng: Rng = Math.random): CombatState {
  const live = combatOrder(state).filter((c) => !c.out);
  if (!live.length) return state;
  if (!state.round || !state.active) return startTurn({ ...state, round: Math.max(1, state.round), active: live[0]!.uid }, rng);
  const ended = endTurn(state, state.active);
  const all = combatOrder(ended);
  const at = all.findIndex((c) => c.uid === ended.active);
  for (let i = at + 1; i < all.length; i++) if (!all[i]!.out) return startTurn({ ...ended, active: all[i]!.uid }, rng);
  return startTurn({ ...ended, round: ended.round + 1, active: live[0]!.uid }, rng);
}

export function previousTurn(state: CombatState): CombatState {
  const all = combatOrder(state);
  const at = all.findIndex((c) => c.uid === state.active);
  if (at < 0) return state;
  for (let i = at - 1; i >= 0; i--) if (!all[i]!.out) return { ...state, active: all[i]!.uid };
  if (state.round <= 1) return state;
  const live = all.filter((c) => !c.out);
  return { ...state, round: state.round - 1, active: live[live.length - 1]!.uid };
}

/** Damage to a monster: temporary hit points first, never below 0 (PHB p. 197-198). */
export function damageCombatant(c: Combatant, n: number): Combatant {
  const fromTemp = Math.min(c.temp ?? 0, n);
  return { ...c, temp: (c.temp ?? 0) - fromTemp || undefined, hp: Math.max(0, (c.hp ?? 0) - (n - fromTemp)) };
}
export function healCombatant(c: Combatant, n: number): Combatant {
  return { ...c, hp: Math.min(c.maxHp ?? Infinity, (c.hp ?? 0) + n) };
}

export const updateCombatant = (state: CombatState, id: string, fn: (c: Combatant) => Combatant): CombatState =>
  ({ ...state, combatants: state.combatants.map((c) => (c.uid === id ? fn(c) : c)) });
export const removeCombatant = (state: CombatState, id: string): CombatState => {
  const next = state.active === id ? nextTurn(state) : state;
  return { ...next, active: next.active === id ? undefined : next.active, combatants: next.combatants.filter((c) => c.uid !== id) };
};

// ---------------------------------------------------------------- monster rolls

export type DamagePart = { average: number; dice?: string; type: string };
export type RolledPart = { amount: number; type: string; dice: string };
/** Roll printed damage; a critical hit rolls the dice twice (PHB p. 196), the modifier once. */
export function rollDamage(parts: DamagePart[], rng: Rng, crit = false): RolledPart[] {
  return parts.map((p) => {
    if (!p.dice) return { amount: p.average, type: p.type, dice: String(p.average) };
    const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(p.dice.replace(/\s|−/g, (c) => (c === "−" ? "-" : "")));
    if (!m) return { amount: p.average, type: p.type, dice: p.dice };
    const dice = `${Number(m[1]) * (crit ? 2 : 1)}d${m[2]}${m[3] ?? ""}`;
    return { amount: Math.max(0, rollDice(dice, rng)), type: p.type, dice };
  });
}
export type AttackRoll = { d20: number; other?: number; total: number; crit: boolean; miss: boolean; parts: RolledPart[] };
/** A monster's attack: d20 + to hit (advantage/disadvantage roll two), natural 20 crits, natural 1 misses (PHB p. 194). */
export function rollMonsterAttack(attack: { toHit: number; damage: DamagePart[] }, rng: Rng, mode: "normal" | "advantage" | "disadvantage" = "normal"): AttackRoll {
  const a = rollDice("d20", rng), b = mode === "normal" ? undefined : rollDice("d20", rng);
  const d20 = b === undefined ? a : mode === "advantage" ? Math.max(a, b) : Math.min(a, b);
  const crit = d20 === 20;
  return { d20, ...(b !== undefined ? { other: d20 === a ? b : a } : {}), total: d20 + attack.toHit, crit, miss: d20 === 1, parts: rollDamage(attack.damage, rng, crit) };
}
export type MonsterSave = { ability: Ability; dc: number; damage?: DamagePart[]; half?: boolean };

/** Spend a monster ability: recharge abilities are spent until they recharge; legendary actions use their cost. */
export function useAbility(c: Combatant, name: string, legendaryCost?: number): Combatant {
  let next = c;
  if (c.recharge?.[name] && !c.spent?.includes(name)) next = { ...next, spent: [...(next.spent ?? []), name] };
  if (legendaryCost && next.legendary) next = { ...next, legendary: { ...next.legendary, used: Math.min(next.legendary.max, next.legendary.used + legendaryCost) } };
  return next;
}
