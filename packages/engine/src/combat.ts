import type { Ability, Lair, Monster } from "@cs/schema";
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
  /** Spells it cast, per pool ("slot:3", a per-day use): engine monster-spells.ts. */
  castUsed?: Record<string, number>;
  /** Spells and effects players put on it (combat_events), ended by their caster. */
  effects?: CombatEffect[];
  /**
   * The spell it concentrates on (a monster's own control or buff spell): who it holds and with what. It ends when the
   * monster drops to 0 or fails a Constitution save after damage (PHB p. 203); the tracker then frees its targets.
   */
  concentration?: { name: string; castUid: string; targets: string[]; condition?: string };
  note?: string;
  /** Lair actions used (lairs combatant): "lair-id:option" of last round, and those used since the last full cycle. */
  lairUsed?: { last?: string; round?: number; done: string[] };
  /** Surprised (PHB p. 189): it loses its turn in the first round. */
  surprised?: boolean;
  /** Fired up after the party's failed approach: advantage on its attacks in the first round. */
  edge?: boolean;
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

/**
 * One combatant per monster ("Goblin 1", "Goblin 2"…), numbered after any already in the fight, initiative rolled.
 * A group with a printed name ("Klarg") or hit points ("a leader with 12 hit points") uses them instead.
 */
export function addMonsters(state: CombatState, groups: Group[], monsters: Map<string, Monster>, rng: Rng): CombatState {
  const added: Combatant[] = [];
  for (const g of groups) {
    const m = monsters.get(g.monster);
    if (!m) continue;
    const already = [...state.combatants, ...added].filter((c) => c.monster === m.id && c.name.startsWith(m.name)).length;
    const solo = g.count === 1 && already === 0;
    for (let i = 0; i < g.count; i++) {
      const hp = g.hp ?? monsterHp(m, state.hpMode, rng);
      const resist = m.traits.find((t) => /^Legendary Resistance/.test(t.name))?.usage?.perDay;
      const recharge = Object.fromEntries([...m.actions, ...m.traits, ...m.reactions].filter((e) => e.usage?.recharge).map((e) => [e.name, e.usage!.recharge!]));
      added.push({
        uid: uid(), kind: "monster", monster: m.id, name: g.name ? (g.count > 1 ? `${g.name} ${i + 1}` : g.name) : solo ? m.name : `${m.name} ${already + i + 1}`,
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
/**
 * The next creature's turn. In the first round a surprised creature's turn is skipped (PHB p. 189); from the second
 * round surprise and the first round's advantage are over.
 */
export function nextTurn(state: CombatState, rng: Rng = Math.random): CombatState {
  let s = stepTurn(state, rng);
  for (let guard = 0; guard < s.combatants.length && s.round === 1; guard++) {
    const c = s.combatants.find((x) => x.uid === s.active);
    if (!c?.surprised) break;
    s = stepTurn(logged({ ...s, combatants: s.combatants.map((x) => (x.uid === c.uid ? { ...x, surprised: false } : x)) }, [`${c.name} is surprised and loses its first turn`]), rng);
  }
  if (s.round >= 2 && s.combatants.some((x) => x.surprised || x.edge)) s = { ...s, combatants: s.combatants.map(({ surprised: _s, edge: _e, ...x }) => x) };
  return s;
}
/** How a fight begins after an approach (engine approach.ts fightStart): who is surprised, who is fired up. */
export function applyFightStart(state: CombatState, start: { surprise?: "foes" | "party"; edge?: boolean } | undefined): CombatState {
  if (!start || (!start.surprise && !start.edge)) return state;
  return { ...state, combatants: state.combatants.map((c) => {
    const foe = c.kind === "monster", pc = c.kind === "pc";
    return { ...c, ...((start.surprise === "foes" && foe) || (start.surprise === "party" && pc) ? { surprised: true } : {}), ...(start.edge && foe ? { edge: true } : {}) };
  }) };
}
function stepTurn(state: CombatState, rng: Rng): CombatState {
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
  const hp = Math.max(0, (c.hp ?? 0) - (n - fromTemp));
  const next: Combatant = { ...c, temp: (c.temp ?? 0) - fromTemp || undefined, hp };
  if (hp <= 0 && next.concentration && c.hp !== undefined) delete next.concentration;
  return next;
}
/** Damage on a concentrating monster: a Constitution save, DC 10 or half the damage (PHB p. 203). */
export function concentrationCheck(c: Combatant, m: Monster | undefined, damage: number, rng: Rng): { c: Combatant; line?: string } {
  if (!c.concentration || damage <= 0) return { c };
  const bonus = m ? (m.saves.con ?? mod(m.abilities.con)) : 0;
  const dc = Math.max(10, Math.floor(damage / 2));
  const d20 = rollDice("d20", rng), extra = effectDice(c, "save", rng), total = d20 + bonus + extra.total;
  if (total >= dc) return { c, line: `${c.name} keeps concentrating on ${c.concentration.name} (Constitution save ${total} vs DC ${dc})` };
  const { concentration, ...rest } = c;
  return { c: rest, line: `${c.name} loses concentration on ${concentration.name} (Constitution save ${total} vs DC ${dc})` };
}
export function healCombatant(c: Combatant, n: number): Combatant {
  return { ...c, hp: Math.min(c.maxHp ?? Infinity, (c.hp ?? 0) + n) };
}

/** Monsters still in the fight: not taken out of the order and above 0 hit points (a monster without tracked HP counts). */
export const foesStanding = (state: CombatState): Combatant[] =>
  state.combatants.filter((c) => c.kind === "monster" && !c.out && (c.hp === undefined || c.hp > 0));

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
export function rollMonsterAttack(attack: { toHit: number; damage: DamagePart[] }, rng: Rng, mode: "normal" | "advantage" | "disadvantage" = "normal", extra = 0): AttackRoll {
  const a = rollDice("d20", rng), b = mode === "normal" ? undefined : rollDice("d20", rng);
  const d20 = b === undefined ? a : mode === "advantage" ? Math.max(a, b) : Math.min(a, b);
  const crit = d20 === 20;
  return { d20, ...(b !== undefined ? { other: d20 === a ? b : a } : {}), total: d20 + attack.toHit + extra, crit, miss: d20 === 1, parts: rollDamage(attack.damage, rng, crit) };
}
export type MonsterSave = { ability: Ability; dc: number; damage?: DamagePart[]; half?: boolean };

/** Spend a monster ability: recharge abilities are spent until they recharge; legendary actions use their cost. */
export function useAbility(c: Combatant, name: string, legendaryCost?: number): Combatant {
  let next = c;
  if (c.recharge?.[name] && !c.spent?.includes(name)) next = { ...next, spent: [...(next.spent ?? []), name] };
  if (legendaryCost && next.legendary) next = { ...next, legendary: { ...next.legendary, used: Math.min(next.legendary.max, next.legendary.used + legendaryCost) } };
  return next;
}

// ---------------------------------------------------------------- what players do to monsters (combat_events)

/** A player's buff or debuff on a monster: dice (Bane) are added to its attacks and saves in the tracker. */
export type CombatEffect = {
  castUid: string; name: string; from: string; fromId?: string; concentration?: boolean; summary?: string;
  dice?: { die: string; sign: 1 | -1; on: string[] };
};
/** Damage or healing from a player's sheet, numbers only (the same shape as character_hp_events). */
export type CombatHpEvent = {
  kind: "damage" | "healing"; spell: string;
  parts: { amount: number; type?: string }[];
  full?: boolean;
  save?: { ability: Ability; dc: number; half: boolean };
  attack?: { total: number; crit: boolean };
  /** Spells and magic weapons: "nonmagical attacks" resistances don't apply. */
  magical?: boolean;
  /** A condition it imposes on a failed save (or a hit): a monster's control spell. */
  condition?: string;
};
export type CombatEvent = CombatHpEvent | { kind: "effect"; effect: CombatEffect } | { kind: "effect-end"; castUid: string }
  /** A player ends their character's turn from a page that follows the fight (assisted mode). */
  | { kind: "end-turn" };

const ABILITY_LONG: Record<Ability, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
/** Rolled d20 bonus dice from effects (Bless +1d4, Bane −1d4) on this kind of roll. */
export function effectDice(c: Combatant, on: string, rng: Rng): { total: number; text: string } {
  let total = 0, text = "";
  for (const e of c.effects ?? []) {
    if (!e.dice?.on.includes(on)) continue;
    const r = rollDice(e.dice.die, rng) * e.dice.sign;
    total += r; text += ` ${r < 0 ? "−" : "+"} ${Math.abs(r)} (${e.name})`;
  }
  return { total, text };
}

/** Resistance, immunity, vulnerability (PHB p. 197); groups "from nonmagical attacks" skip magical sources. */
function defenses(m: Monster | undefined, type: string | undefined, magical: boolean): "immune" | "resistant" | "vulnerable" | undefined {
  if (!m || !type) return undefined;
  const has = (groups: Monster["immunities"]) => groups.some((g) => g.types.includes(type as never) && !(magical && /nonmagical/i.test(g.note ?? "")));
  return has(m.immunities) ? "immune" : has(m.resistances) ? "resistant" : has(m.vulnerabilities) ? "vulnerable" : undefined;
}

/**
 * A player's damage or healing on a monster: the attack against its AC, or its own saving throw (with Bless/Bane
 * dice), then resistances, immunities and vulnerabilities, then its hit points. Lines say what happened.
 */
export function applyHpEvent(c: Combatant, m: Monster | undefined, ev: CombatHpEvent, rng: Rng): { c: Combatant; lines: string[] } {
  const who = `${c.name}: ${ev.spell}`;
  if (ev.kind === "healing") {
    const n = ev.full ? (c.maxHp ?? 0) : ev.parts.reduce((t, p) => t + p.amount, 0);
    const next = healCombatant(c, n);
    return { c: next, lines: [`${who} heals ${n} · ${next.hp}/${next.maxHp} HP`] };
  }
  const notes: string[] = [];
  let factor = 1;
  if (ev.attack) {
    const ac = c.ac ?? 10;
    if (!ev.attack.crit && ev.attack.total < ac) return { c, lines: [`${who} misses (${ev.attack.total} against AC ${ac})`] };
    notes.push(ev.attack.crit ? "critical hit" : `hits AC ${ac} with ${ev.attack.total}`);
  }
  if (ev.save) {
    const bonus = m ? (m.saves[ev.save.ability] ?? mod(m.abilities[ev.save.ability])) : 0;
    const d20 = rollDice("d20", rng), extra = effectDice(c, "save", rng);
    const total = d20 + bonus + extra.total, made = total >= ev.save.dc;
    notes.push(`${ABILITY_LONG[ev.save.ability]} save ${total} (d20 ${d20}${bonus ? ` ${bonus < 0 ? "−" : "+"} ${Math.abs(bonus)}` : ""}${extra.text}) vs DC ${ev.save.dc}: ${made ? "made" : "failed"}`);
    if (!made && c.resist && c.resist.used < c.resist.max) notes.push(`Legendary Resistance can turn it into a success (${c.resist.max - c.resist.used} left)`);
    if (made) {
      if (!ev.save.half) return { c, lines: [`${who}: ${notes.join("; ")}, no ${ev.condition ? ev.condition : "damage"}`] };
      factor = 0.5;
    }
  }
  if (ev.condition && !ev.parts.some((p) => p.amount > 0)) {
    const next = c.conditions.includes(ev.condition) ? c : { ...c, conditions: [...c.conditions, ev.condition] };
    return { c: next, lines: [`${who}${notes.length ? `: ${notes.join("; ")}` : ""} · ${ev.condition}`] };
  }
  let total = 0;
  const parts: string[] = [];
  for (const p of ev.parts) {
    let n = Math.floor(p.amount * factor);
    const def = defenses(m, p.type, ev.magical ?? false);
    if (def === "immune") n = 0; else if (def === "resistant") n = Math.floor(n / 2); else if (def === "vulnerable") n *= 2;
    total += n;
    parts.push(`${n}${p.type ? ` ${p.type}` : ""}${def ? ` (${def})` : ""}`);
  }
  let next = damageCombatant(c, total);
  const lines = [`${who}${notes.length ? `: ${notes.join("; ")}` : ""} · ${parts.join(" + ")} damage · ${next.hp}/${next.maxHp} HP${next.hp === 0 ? " (down)" : ""}`];
  if (ev.condition && !next.conditions.includes(ev.condition)) next = { ...next, conditions: [...next.conditions, ev.condition] };
  if (next.hp === 0 && c.concentration) lines.push(`${c.name} loses concentration on ${c.concentration.name}`);
  else { const k = concentrationCheck(next, m, total, rng); next = k.c; if (k.line) lines.push(k.line); }
  return { c: next, lines };
}

/** Apply any combat event to a combat: damage/healing (needs the monster), an effect starting or ending. */
export function applyCombatEvent(state: CombatState, target: string, ev: CombatEvent, monsters: Map<string, Monster>, rng: Rng, from = "a player"): CombatState {
  if (ev.kind === "effect-end") {
    const ended = state.combatants.filter((c) => c.effects?.some((e) => e.castUid === ev.castUid));
    if (!ended.length) return state;
    const name = ended[0]!.effects!.find((e) => e.castUid === ev.castUid)!.name;
    return logged({ ...state, combatants: state.combatants.map((c) => (c.effects?.some((e) => e.castUid === ev.castUid) ? { ...c, effects: c.effects.filter((e) => e.castUid !== ev.castUid) } : c)) },
      [`${name} ends on ${ended.map((c) => c.name).join(", ")}`]);
  }
  if (ev.kind === "end-turn") return state.active === target && state.round ? nextTurn(state, rng) : state;
  const c = state.combatants.find((x) => x.uid === target);
  if (!c) return logged(state, [`${ev.kind === "effect" ? ev.effect.name : ev.spell} from ${from}: its target has left the fight`]);
  if (ev.kind === "effect") {
    return logged(updateCombatant(state, c.uid, (x) => ({ ...x, effects: [...(x.effects ?? []).filter((e) => e.castUid !== ev.effect.castUid), ev.effect] })),
      [`${c.name}: ${ev.effect.name} from ${ev.effect.from}${ev.effect.summary ? ` (${ev.effect.summary})` : ""}`]);
  }
  const r = applyHpEvent(c, c.monster ? monsters.get(c.monster) : undefined, ev, rng);
  return logged(updateCombatant(state, c.uid, () => r.c), r.lines.map((l) => `${from} → ${l}`));
}

/** A monster's saving throw, ability check or skill check, rolled by the tracker. */
export type MonsterTest = { kind: "save" | "check"; ability: Ability; skill?: string };
const SKILL_ABILITY_OF: Record<string, Ability> = {
  athletics: "str", acrobatics: "dex", "sleight-of-hand": "dex", stealth: "dex", arcana: "int", history: "int", investigation: "int", nature: "int",
  religion: "int", "animal-handling": "wis", insight: "wis", medicine: "wis", perception: "wis", survival: "wis", deception: "cha",
  intimidation: "cha", performance: "cha", persuasion: "cha",
};
export const skillAbility = (skill: string): Ability => SKILL_ABILITY_OF[skill] ?? "wis";
/** The bonus for a test: a save's printed bonus, a skill's printed bonus, otherwise the ability modifier. */
export function monsterTestBonus(m: Monster, t: MonsterTest): number {
  if (t.kind === "save") return m.saves[t.ability] ?? mod(m.abilities[t.ability]);
  const printed = t.skill ? (m.skills as Record<string, number | undefined>)[t.skill] : undefined;
  return printed ?? mod(m.abilities[t.skill ? skillAbility(t.skill) : t.ability]);
}
/**
 * Roll it, with what its conditions do (PHB appendix A): paralyzed, petrified, stunned and unconscious fail Strength and
 * Dexterity saves; restrained has disadvantage on Dexterity saves; poisoned and frightened on ability checks.
 * Player buffs and debuffs with dice on saves or checks (Bless, Bane, Guidance) are added.
 */
export function rollMonsterTest(c: Combatant, m: Monster, t: MonsterTest, mode: "normal" | "advantage" | "disadvantage", rng: Rng): { total: number | "fail"; line: string } {
  const ability = t.skill ? skillAbility(t.skill) : t.ability;
  const what = t.kind === "save" ? `${ABILITY_LONG[t.ability]} save` : t.skill ? `${t.skill.split("-").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ")} (${ABILITY_LONG[ability]}) check` : `${ABILITY_LONG[ability]} check`;
  const has = (k: string) => c.conditions.includes(k);
  if (t.kind === "save" && (t.ability === "str" || t.ability === "dex") && ["paralyzed", "petrified", "stunned", "unconscious"].some(has)) {
    return { total: "fail", line: `${c.name}: ${what} fails (${["paralyzed", "petrified", "stunned", "unconscious"].find(has)})` };
  }
  const dis = (t.kind === "save" && t.ability === "dex" && has("restrained")) || (t.kind === "check" && (has("poisoned") || has("frightened")));
  const adv = mode === "advantage", disadv = mode === "disadvantage" || dis;
  const net = adv && disadv ? "normal" : adv ? "advantage" : disadv ? "disadvantage" : "normal";
  const a = rollDice("d20", rng), b = net === "normal" ? a : rollDice("d20", rng);
  const d20 = net === "advantage" ? Math.max(a, b) : net === "disadvantage" ? Math.min(a, b) : a;
  const bonus = monsterTestBonus(m, t);
  const extra = effectDice(c, t.kind, rng);
  const total = d20 + bonus + extra.total;
  const dice = net === "normal" ? `d20 ${d20}` : `d20 ${a}/${b} ${net}`;
  return { total, line: `${c.name}: ${what} ${total} (${dice}${bonus ? ` ${bonus < 0 ? "−" : "+"} ${Math.abs(bonus)}` : ""}${extra.text})${d20 === 20 ? ", natural 20" : d20 === 1 ? ", natural 1" : ""}` };
}

/** The lairs of the creatures in this fight that are still in it (a lair acts only while its creature does). */
export function lairsInFight(state: CombatState, lairs: Lair[]): Lair[] {
  const here = new Set(state.combatants.filter((c) => c.kind === "monster" && !c.out && (c.hp === undefined || c.hp > 0) && c.monster).map((c) => c.monster!));
  return lairs.filter((l) => l.monsters.some((m) => here.has(m)));
}
/** Options a lair may use this round: not last round's (most lairs), and none repeated before all were used (cycle). */
export function lairChoices(l: Lair, used: Combatant["lairUsed"], round: number): number[] {
  const key = (i: number) => `${l.id}:${i}`;
  const lastRound = used?.round === round - 1 ? used.last : undefined;
  const done = l.cycle ? new Set(used?.done ?? []) : new Set<string>();
  const all = l.options.map((_, i) => i);
  if (l.cycle && all.every((i) => done.has(key(i)))) done.clear();
  return all.filter((i) => key(i) !== lastRound && !done.has(key(i)));
}
/** Record a lair option as used this round. */
export function useLair(c: Combatant, l: Lair, option: number, round: number): Combatant {
  const key = `${l.id}:${option}`;
  const prior = c.lairUsed?.done ?? [];
  const cycleDone = l.cycle && l.options.every((_, i) => prior.includes(`${l.id}:${i}`));
  return { ...c, lairUsed: { last: key, round, done: [...(cycleDone ? prior.filter((k) => !k.startsWith(`${l.id}:`)) : prior), key] } };
}
/**
 * The monster AI's lair action: an option that rolls damage first, then one with a save, then anything allowed; the
 * demilich-style d20 gate first. Returns undefined when nothing happens this round.
 */
export function pickLair(lairs: Lair[], used: Combatant["lairUsed"], round: number, rng: Rng): { lair: Lair; option: number; gate?: number } | undefined {
  const l = lairs[0];
  if (!l) return undefined;
  let gate: number | undefined;
  if (l.minRoll) { gate = rollDice("d20", rng); if (gate < l.minRoll) return { lair: l, option: -1, gate }; }
  const can = lairChoices(l, used, round);
  if (!can.length) return undefined;
  const score = (i: number) => (l.options[i]!.damage ? 3 : l.options[i]!.save ? 2 : 1);
  const best = Math.max(...can.map(score));
  const top = can.filter((i) => score(i) === best);
  return { lair: l, option: top[Math.floor(rng() * top.length)]!, ...(gate !== undefined ? { gate } : {}) };
}
/** How many of the party a lair option reaches when the AI aims it (one; an area catches two; everyone). */
export const lairReach = (o: Lair["options"][number], party: number) => (o.reach === "all" ? party : o.reach === "area" ? Math.min(2, party) : Math.min(1, party));
