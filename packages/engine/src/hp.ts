/**
 * Hit points taking a hit or a heal (PHB p. 196–197): an attack against the AC or a saving throw, resistances,
 * temporary hit points, a Wild Shape form, dropping to 0, death saves and concentration. Shared by the character's own
 * sheet (which shows the lines as a toast) and the DM's tracker, which applies a hit itself when no sheet is open to
 * take it (applyHpToCharacter). Works on any state with the fields below (the sheet's has more).
 */
import type { Ability, Monster } from "@cs/schema";
import type { ActiveEffect, CastRecord, CharacterData } from "./character.ts";
import type { Content } from "./content.ts";
import { derive, type Derived } from "./derive.ts";
import { creatureView, type CreatureView, type WildShapeState } from "./forms.ts";
import { ABILITY_NAMES } from "./rules.ts";

/** One line of feedback: a rolled number, a roll to make with real dice (no total), or plain information. */
export type HpLine = { label: string; detail: string; total?: number; crit?: "hit" | "miss"; info?: boolean; note?: string };
/** The d20 roller (the sheet's honours real dice and roll modes; the tracker's rolls digitally). */
export type HpDice = { d20: (label: string, mod: number, kind?: "save") => { line: HpLine; nat?: number } };
export type HpState = {
  hp: number; temp: number; death: { ok: number; fail: number }; conditions: string[];
  concentration?: string; form?: WildShapeState;
  effects: ActiveEffect[]; cast: CastRecord[];
};
const info = (label: string, detail: string): HpLine => ({ label, detail, info: true });
/** Concentration ends: your own concentration buffs on yourself and on others end with it. */
export const dropConc = <P extends HpState>(x: P): P => ({ ...x, concentration: undefined, effects: x.effects.filter((e) => !(e.concentration && e.from === "you")), cast: x.cast.filter((c) => !c.concentration) });

export type HpCtx = { d: Derived; fv?: CreatureView; dice: HpDice };
/** What a hit-point change shows (toast lines) and does (a play-state update). */
export type HpResult<P extends HpState = HpState> = { lines: HpLine[]; apply: (x: P) => P };

/**
 * Damage (PHB p. 197): temporary hit points first, then a Wild Shape form (PHB p. 67: at 0 you revert and the rest carries
 * over), then your own; dropping to 0 or taking damage at 0; a concentration save (DC 10 or half the damage).
 */
export function takeDamage<P extends HpState>(p: P, n: number, { d, fv, dice }: HpCtx): HpResult<P> {
  const fromTemp = Math.min(p.temp, n);
  let rest = n - fromTemp;
  const lines: HpLine[] = [];
  let form = p.form;
  if (form && fv) {
    const toForm = Math.min(form.hp, rest);
    const left = form.hp - toForm;
    rest -= toForm;
    lines.push(info(`${fv.name} form`, `${toForm} damage · ${left}/${fv.hpMax} HP left`));
    if (left === 0) { lines.push(info("You revert", rest ? `${rest} damage carries over to your normal form` : "Back in your normal form")); form = undefined; }
    else form = { ...form, hp: left };
    if (!rest) {
      const dc = Math.max(10, Math.floor(n / 2));
      const r = p.concentration ? dice.d20(`Concentration save (DC ${dc})`, fv.abilities.con.save, "save") : undefined;
      let endConc = false;
      if (r) { if (r.line.total !== undefined) { endConc = r.line.total < dc; r.line.detail += endConc ? ` · failed, ${p.concentration} ends` : " · concentration holds"; } lines.push(r.line); }
      return { lines, apply: (x) => { const y = { ...x, temp: x.temp - fromTemp, form }; return endConc ? dropConc(y) : y; } };
    }
  }
  const hp = Math.max(0, p.hp - rest), overflow = rest - p.hp;
  lines.push(info("Damage taken", `${n}${fromTemp ? ` (${fromTemp} from temporary HP)` : ""} · ${hp}/${d.hp.max} HP left`));
  let endConc = false;
  if (p.hp > 0 && hp === 0 && overflow >= d.hp.max) lines.push(info("Instant death", `${overflow} damage left over is at least your hit point maximum`));
  else if (p.hp > 0 && hp === 0) lines.push(info("Down", "You fall unconscious and start making death saves"));
  else if (p.hp === 0) lines.push(info("Death save failed", "Damage at 0 hit points counts as a failure"));
  if (p.concentration && hp > 0) {
    const dc = Math.max(10, Math.floor(n / 2));
    const r = dice.d20(`Concentration save (DC ${dc})`, d.abilities.con.save, "save");
    if (r.line.total !== undefined) { endConc = r.line.total < dc; r.line.detail += endConc ? ` · failed, ${p.concentration} ends` : " · concentration holds"; }
    lines.push(r.line);
  }
  return {
    lines,
    apply: (x) => {
      // instant death (PHB p. 197) is kept as three failed death saves: dead, as far as the sheet and the DM's tracker know
      const instant = x.hp > 0 && x.hp - rest <= 0 && rest - x.hp >= d.hp.max;
      const death = instant ? { ok: 0, fail: 3 } : x.hp === 0 ? { ...x.death, fail: Math.min(3, x.death.fail + 1) } : x.death;
      const y = { ...x, form: hp === 0 ? undefined : form, temp: x.temp - fromTemp, hp, death };
      return endConc || (hp === 0 && x.concentration) ? dropConc(y) : y;
    },
  };
}

/**
 * Healing: a Wild Shape form heals first; your own hit points reset death saves. A dead character (three failed death
 * saves) isn't healed: only the DM's fate system brings them back (`fate`: "revive" heals them, "stabilize" leaves them
 * stable at 0 hit points).
 */
export function takeHealing<P extends HpState>(p: P, n: number, { d, fv }: HpCtx, fate?: "revive" | "stabilize"): HpResult<P> {
  if (fate === "stabilize") return { lines: [info("Fate", "You cling to life: stable at 0 hit points")], apply: (x) => ({ ...x, hp: 0, death: { ok: 3, fail: 0 } }) };
  if (p.death.fail >= 3 && !fate) return { lines: [info("Dead", "Healing has no effect on the dead")], apply: (x) => x };
  if (p.form && fv) return {
    lines: [info(`${fv.name} form healed`, `${n} · ${Math.min(fv.hpMax, p.form.hp + n)}/${fv.hpMax} HP`)],
    apply: (x) => (x.form ? { ...x, form: { ...x.form, hp: Math.min(fv.hpMax, x.form.hp + n) } } : x),
  };
  return { lines: [info("Healed", `${n} · ${Math.min(d.hp.max, p.hp + n)}/${d.hp.max} HP`)], apply: (x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + n), death: { ok: 0, fail: 0 } }) };
}

/** A spell's damage or healing on one character, as sent between sheets (character_hp_events.event): numbers only. */
export type HpEvent = {
  /** "condition-end": a monster's spell that held them ends (its concentration broke): `condition` goes. */
  kind: "damage" | "healing" | "condition-end"; spell: string;
  parts: { amount: number; type?: string }[];
  /** Healing: every hit point (Power Word Heal). */
  full?: boolean;
  save?: { ability: Ability; dc: number; half: boolean };
  attack?: { total: number; crit: boolean };
  /** Spells and magic weapons (monsters' "nonmagical attacks" resistances don't apply). */
  magical?: boolean;
  /** The DM's fate system: "revive" heals even the dead, "stabilize" leaves the character stable at 0 hit points. */
  fate?: "revive" | "stabilize";
  /** A condition a failed save (or a hit) imposes: a monster's control spell. `note` says how it ends. */
  condition?: string; note?: string;
};
export const sumParts = (e: HpEvent) => e.parts.reduce((n, x) => n + x.amount, 0);

/** Apply a spell to this character: the attack against its AC or its own saving throw, then resistances (PHB p. 197), then the damage. */
export function hpOutcome<P extends HpState>(ev: HpEvent, p: P, ctx: HpCtx): HpResult<P> {
  const { d, fv, dice } = ctx;
  if (ev.kind === "healing") return takeHealing(p, ev.full ? (fv ? fv.hpMax : d.hp.max) : sumParts(ev), ctx, ev.fate);
  const cond = ev.condition;
  if (ev.kind === "condition-end") {
    if (!cond || !p.conditions.includes(cond)) return { lines: [info(ev.spell, "has ended")], apply: (x) => x };
    return { lines: [info(`No longer ${cond}`, `${ev.spell} has ended`)], apply: (x) => ({ ...x, conditions: x.conditions.filter((c) => c !== cond) }) };
  }
  const lines: HpLine[] = [];
  /** The condition lands: unless immune or already so. */
  let gets = !!cond && !d.defenses.conditionImmunities.some((c) => c.toLowerCase() === cond) && !p.conditions.includes(cond);
  if (cond && d.defenses.conditionImmunities.some((c) => c.toLowerCase() === cond)) lines.push(info("Immune", `Can't be ${cond}`));
  let parts = ev.parts.map((x) => ({ ...x }));
  if (ev.attack) {
    const ac = fv ? fv.ac : d.ac.value;
    if (!ev.attack.crit && ev.attack.total < ac) return { lines: [info("Missed", `Attack ${ev.attack.total} against your AC ${ac}`)], apply: (x) => x };
    lines.push(info(ev.attack.crit ? "Critical hit" : "Hit", `Attack ${ev.attack.total} against your AC ${ac}`));
  }
  if (ev.save) {
    const mod = fv ? fv.abilities[ev.save.ability].save : d.abilities[ev.save.ability].save;
    const r = dice.d20(`${ABILITY_NAMES[ev.save.ability]} save (DC ${ev.save.dc})`, mod, "save");
    const total = sumParts(ev);
    if (r.line.total === undefined) {
      r.line.note = total ? (ev.save.half ? `Full damage applied. If you make it, use Heal to give back ${total - Math.floor(total / 2)}` : `Full damage applied. If you make it, use Heal to give back ${total}`) : "";
      if (gets) { r.line.note = `${r.line.note ? `${r.line.note}. ` : ""}If you fail, you are ${cond}: mark it under conditions${ev.note ? ` (${ev.note})` : ""}`; gets = false; }
      lines.push(r.line);
    } else {
      const ok = r.line.total >= ev.save.dc;
      r.line.detail += ok ? (ev.save.half ? " · made it: half damage" : ` · made it: no ${cond && !total ? cond : "damage"}`) : " · failed";
      lines.push(r.line);
      if (ok) { parts = parts.map((x) => ({ ...x, amount: ev.save!.half ? Math.floor(x.amount / 2) : 0 })); gets = false; }
    }
  }
  const has = (list: string[], t: string) => list.some((x) => x.toLowerCase() === t);
  for (const x of parts) {
    if (!x.type || !x.amount) continue;
    if (has(d.defenses.immunities, x.type)) { lines.push(info("Immune", `No ${x.type} damage`)); x.amount = 0; }
    else if (has(d.defenses.resistances, x.type)) { lines.push(info("Resistant", `${x.type} damage ${x.amount} → ${Math.floor(x.amount / 2)}`)); x.amount = Math.floor(x.amount / 2); }
    else if (has(d.defenses.vulnerabilities, x.type)) { lines.push(info("Vulnerable", `${x.type} damage ${x.amount} → ${x.amount * 2}`)); x.amount *= 2; }
  }
  const n = parts.reduce((a, x) => a + x.amount, 0);
  const held = (x: P): P => (gets && !x.conditions.includes(cond!) ? { ...x, conditions: [...x.conditions, cond!] } : x);
  if (gets) lines.push({ ...info(`You are ${cond}`, ev.spell), ...(ev.note ? { note: ev.note } : {}) });
  if (!n) return { lines: sumParts(ev) || !cond ? [...lines, info("No damage", "")] : lines, apply: held };
  const r = takeDamage(p, n, ctx);
  return { lines: [...lines, ...r.lines], apply: (x) => held(r.apply(x)) };
}

/**
 * Apply a hit or a heal straight to a stored character, as their sheet would (the DM's tracker does this when no sheet
 * is open to take it). Saves are rolled digitally with `rng`. Returns the new data, what happened, and the casts that
 * ended (concentration lost): their effects on others are the caller's to end.
 */
export function applyHpToCharacter(data: CharacterData, ev: HpEvent, ctx: {
  content: Content; rng: () => number;
  /** Buffs others put on them (character_effects rows), which can change AC, saves and resistances. */
  remote?: ActiveEffect[];
  /** The beast of a Wild Shape in progress. */
  formMonster?: Monster;
}): { data: CharacterData; lines: HpLine[]; ended: CastRecord[] } {
  const pl = data.play;
  const effects = [...(pl.effects ?? []), ...(ctx.remote ?? [])];
  const d = derive({ ...data, play: { ...pl, effects } }, ctx.content);
  const state: HpState = {
    hp: Math.min(pl.hp ?? d.hp.max, d.hp.max), temp: pl.tempHp ?? 0, death: pl.deathSaves ?? { ok: 0, fail: 0 }, conditions: pl.conditions ?? [],
    concentration: pl.concentration, form: pl.form, effects, cast: pl.cast ?? [],
  };
  const fv = pl.form && ctx.formMonster ? creatureView(ctx.formMonster, { mode: "wild-shape", d }) : undefined;
  const dice: HpDice = {
    d20: (label, mod) => {
      const nat = 1 + Math.floor(ctx.rng() * 20);
      return { line: { label, detail: `${nat}${mod ? ` ${mod < 0 ? "−" : "+"} ${Math.abs(mod)}` : ""} = ${nat + mod}`, total: nat + mod }, nat };
    },
  };
  const r = hpOutcome(ev, state, { d, fv, dice });
  const next = r.apply(state);
  const ended = state.cast.filter((c) => !next.cast.some((x) => x.uid === c.uid));
  return {
    data: { ...data, play: { ...pl, hp: next.hp, tempHp: next.temp, deathSaves: next.death, conditions: next.conditions, concentration: next.concentration, form: next.form,
      effects: next.effects.filter((e) => !e.remoteId), cast: next.cast } },
    lines: r.lines, ended,
  };
}
