/**
 * Approaches: before a fight the party may notice the danger (a Perception roll against the foes' Stealth), and then
 * choose how to meet it: look closer, sneak, scare them off, or simply fight. Each approach is a roll whose high or low
 * result has a fixed effect on what follows: knowing the foes, slipping past or striking first (the foes surprised,
 * PHB p. 189), the foes fleeing, or the party ambushed (surprised, and the foes with advantage on the first round).
 * The catalogue is fixed and mechanical; the words are our own templates (later a language model may add flavour, and
 * new approaches that are mapped onto these same outcomes). Which approaches the engine offers first is learned from
 * what the party picks.
 */
import type { Monster, Skill } from "@cs/schema";
import { rollDice, type Rng } from "./encounters.ts";

export type FoeKind = "goblinoid" | "beast" | "undead" | "giant" | "dragon" | "fiend" | "humanoid" | "creature";
/** What the party is up against, from the stat blocks. */
export type FoeProfile = {
  count: number; kind: FoeKind; names: string[];
  /** The best Stealth bonus among them (they hide as a group). */
  stealth: number;
  /** The best passive Perception among them (sneaking past them). */
  passive: number;
  /** The DC to scare them off: their nerve, from their Wisdom, their strength and their numbers. */
  nerve: number;
  /** Nothing to scare: mindless, or immune to fear. */
  fearless: boolean;
  /** How many fight from range (archers stand back). */
  ranged: number;
};
/** A party member as the approaches see them: the numbers from derive(). */
export type ApproachPc = { id: string; name: string; skills: Record<Skill, number>; passive: number };

export type ApproachId = "investigate" | "sneak" | "intimidate" | "fight";
/** The fixed effects an approach can have. */
export type ApproachOutcome = "reveal" | "nothing" | "slip-past" | "strike-first" | "ambushed" | "ambushed-hyped" | "flee" | "fight";
export type Approach = {
  id: ApproachId; title: string; blurb: string;
  skill?: Skill;
  /** Everyone rolls and half must succeed (PHB p. 175), or the best of the party rolls. */
  group?: boolean;
  dc?: number;
  success: ApproachOutcome[]; failure?: ApproachOutcome;
  /** Chance the roll succeeds (for the card's hint and the engine's ordering). */
  chance?: number;
};
/** What a fight started after an approach begins with (encounters.data.approach). */
export type FightStart = { surprise?: "foes" | "party"; edge?: boolean; note?: string };

const mod = (n: number) => Math.floor((n - 10) / 2);
const KIND_OF = (m: Monster): FoeKind => {
  if (m.tags.includes("goblinoid")) return "goblinoid";
  if (m.type === "humanoid") return "humanoid";
  if (["beast", "undead", "giant", "dragon", "fiend"].includes(m.type)) return m.type as FoeKind;
  return "creature";
};

export function foeProfile(foes: { monster: Monster; count: number }[], partySize: number): FoeProfile {
  const list = foes.filter((f) => f.count > 0);
  const count = list.reduce((n, f) => n + f.count, 0);
  const kinds = new Map<FoeKind, number>();
  for (const f of list) kinds.set(KIND_OF(f.monster), (kinds.get(KIND_OF(f.monster)) ?? 0) + f.count);
  const kind = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "creature";
  const stealth = Math.max(-5, ...list.map((f) => f.monster.skills.stealth ?? mod(f.monster.abilities.dex)));
  const passive = Math.max(1, ...list.map((f) => f.monster.senses.passivePerception));
  const wis = Math.max(-5, ...list.map((f) => f.monster.saves.wis ?? mod(f.monster.abilities.wis)));
  const cr = list.reduce((n, f) => n + f.monster.cr * f.count, 0);
  const outnumber = count >= partySize * 2 ? 2 : count > partySize ? 1 : 0;
  const nerve = Math.max(10, Math.min(25, 11 + wis + Math.min(8, Math.round(cr * 1.5)) + outnumber));
  const fearless = list.every((f) => f.monster.conditionImmunities.includes("frightened") || (f.monster.abilities.int <= 3 && f.monster.type !== "beast"));
  const ranged = list.reduce((n, f) => n + (f.monster.actions.some((a) => a.attack?.kind.startsWith("ranged")) ? f.count : 0), 0);
  return { count, kind, names: list.map((f) => f.monster.name), stealth, passive, nerve, fearless, ranged };
}

const chanceOf = (bonus: number, dc: number) => Math.max(0.05, Math.min(0.95, (21 - (dc - bonus)) / 20));
const best = (pcs: ApproachPc[], skill: Skill) => pcs.reduce((a, b) => (b.skills[skill] > a.skills[skill] ? b : a), pcs[0]!);
/** A group check succeeds when at least half succeed: the chance, roughly, from each member's own. */
function groupChance(chances: number[]): number {
  const need = Math.ceil(chances.length / 2);
  let dist = [1];
  for (const c of chances) { const next = new Array(dist.length + 1).fill(0); dist.forEach((p, k) => { next[k] += p * (1 - c); next[k + 1] += p * c; }); dist = next; }
  return dist.slice(need).reduce((a, b) => a + b, 0);
}

/** Weights the engine learned for each approach (campaign settings "approaches"): picked ones rise. */
export type ApproachWeights = Partial<Record<ApproachId, number>>;

/** The approaches open to the party now, best first (odds, the situation, and what the party tends to pick). */
export function approachOptions(foe: FoeProfile, pcs: ApproachPc[], tried: ApproachId[] = [], w: ApproachWeights = {}): Approach[] {
  if (!pcs.length) return [];
  const out: Approach[] = [];
  const look = best(pcs, "investigation");
  if (!tried.includes("investigate")) out.push({
    id: "investigate", title: "Investigate", blurb: "Creep closer and work out what waits ahead.", skill: "investigation", dc: 10 + foe.stealth,
    success: ["reveal"], failure: "nothing", chance: chanceOf(look.skills.investigation, 10 + foe.stealth),
  });
  if (!tried.includes("sneak")) out.push({
    id: "sneak", title: "Sneak", blurb: "Move quietly: slip past them, or get behind them first.", skill: "stealth", group: true, dc: foe.passive,
    success: ["slip-past", "strike-first"], failure: "ambushed", chance: groupChance(pcs.map((p) => chanceOf(p.skills.stealth, foe.passive))),
  });
  if (!tried.includes("intimidate") && !foe.fearless) out.push({
    id: "intimidate", title: foe.kind === "beast" ? "Scare them off" : "Taunt them", blurb: foe.kind === "beast" ? "Make yourselves big and loud, and drive them away." : "Call them out and make them think twice.",
    skill: "intimidation", dc: foe.nerve, success: ["flee"], failure: "ambushed-hyped", chance: chanceOf(best(pcs, "intimidation").skills.intimidation, foe.nerve),
  });
  // looking first is worth more when there's a lot to learn; leaving is worth more against many foes
  const value = (a: Approach) => (a.chance ?? 0.5) * (a.id === "investigate" ? 0.8 + Math.min(0.6, foe.count * 0.1) : a.id === "sneak" ? 1 : 1.1) + (w[a.id] ?? 0);
  out.sort((a, b) => value(b) - value(a));
  return [...out, { id: "fight", title: "Fight", blurb: "No tricks: meet them head on.", success: ["fight"] }];
}

export type ApproachRoll = { pc: string; name: string; d20: number; total: number; ok: boolean };
/** Roll an approach: the best of the party, or everyone for a group check. */
export function rollApproach(a: Approach, pcs: ApproachPc[], rng: Rng): { rolls: ApproachRoll[]; success: boolean } {
  if (!a.skill || a.dc === undefined) return { rolls: [], success: true };
  const who = a.group ? pcs : [best(pcs, a.skill)];
  const rolls = who.map((p) => { const d20 = rollDice("d20", rng); const total = d20 + p.skills[a.skill!]; return { pc: p.id, name: p.name, d20, total, ok: total >= a.dc! }; });
  const success = a.group ? rolls.filter((r) => r.ok).length >= Math.ceil(rolls.length / 2) : rolls[0]!.ok;
  return { rolls, success };
}
/** The warning: each character's Perception roll (or passive score, if higher) against the foes' hiding. */
export function rollNotice(foe: FoeProfile, pcs: ApproachPc[], rng: Rng): { dc: number; rolls: ApproachRoll[]; noticed: boolean } {
  const dc = 10 + foe.stealth;
  const rolls = pcs.map((p) => { const d20 = rollDice("d20", rng); const total = d20 + p.skills.perception; return { pc: p.id, name: p.name, d20, total, ok: Math.max(total, p.passive) >= dc }; });
  return { dc, rolls, noticed: rolls.some((r) => r.ok) };
}

/**
 * How a fight starts after an outcome. Leniency softens it: "off" plays every ambush in full; "gentle" and "kind" never
 * surprise the party, so a failed approach only gives the foes advantage on the first round ("kind": not even that when
 * the party simply walked into it).
 */
export function fightStart(outcome: ApproachOutcome, leniency: "off" | "gentle" | "kind"): FightStart {
  switch (outcome) {
    case "strike-first": return { surprise: "foes", note: "The foes are surprised: they lose their first turn." };
    case "ambushed": return leniency === "off" ? { surprise: "party", note: "Ambushed: the party loses its first turn." } : leniency === "gentle" ? { edge: true, note: "Caught out: the foes have advantage in the first round." } : {};
    case "ambushed-hyped": return leniency === "off" ? { surprise: "party", edge: true, note: "Ambushed and fired up: the party loses its first turn, and the foes have advantage in the first round." } : { edge: true, note: "Fired up: the foes have advantage in the first round." };
    default: return {};
  }
}

/** The party picked `picked` from `shown`: it rises a little, the ones passed over fall a little (±2). */
export function learnApproach(w: ApproachWeights, shown: ApproachId[], picked: ApproachId): ApproachWeights {
  const out: ApproachWeights = { ...w };
  for (const id of shown) {
    if (id === "fight") continue;
    const v = Math.max(-2, Math.min(2, (out[id] ?? 0) + (id === picked ? 0.15 : -0.05)));
    if (Math.abs(v) < 0.01) delete out[id]; else out[id] = Math.round(v * 100) / 100;
  }
  return out;
}

// ---------------------------------------------------------------- words (our own; a language model may add flavour)

const pick = <T,>(xs: T[], rng: Rng) => xs[Math.floor(rng() * xs.length)]!;
const SOUNDS: Record<FoeKind, string[]> = {
  goblinoid: ["Low muttering ahead, in a harsh, yapping tongue. Someone is waiting, and not quietly enough.", "A snigger, quickly hushed. Small figures are hiding up ahead."],
  beast: ["A rustle, then a low growl. Something is watching you from cover.", "Fresh tracks, and the smell of musk. An animal lies in wait close by."],
  undead: ["The air turns cold and still. Something ahead shuffles without breathing.", "A dry scrape of bone on stone, somewhere just out of sight."],
  giant: ["The ground shudders with heavy steps, then goes quiet. Something big is waiting.", "A boulder-sized shadow shifts behind the rocks ahead."],
  dragon: ["A wash of heat, or a breath of cold, rolls over you. Scales glint in the dark ahead.", "Something huge breathes slowly, very near."],
  fiend: ["A whiff of brimstone, and a whisper that isn't quite words.", "Shadows ahead move against the light."],
  humanoid: ["Hushed voices ahead, and the creak of a drawn bow.", "A cough, quickly stifled. People are waiting in ambush."],
  creature: ["Something moves ahead, keeping out of sight.", "An unnatural quiet falls. You are being watched."],
};
export function warningText(foe: FoeProfile, rng: Rng): string { return pick(SOUNDS[foe.kind], rng); }
export function ambushText(foe: FoeProfile): string { return foe.kind === "beast" ? "Too late: they burst from cover!" : "Too late: they spring their ambush!"; }

/** The outcome in words, for the result card and the journal. */
export function outcomeText(outcome: ApproachOutcome, foe: FoeProfile): string {
  const them = foe.count === 1 ? "it" : "them";
  const formation = foe.ranged && foe.ranged < foe.count ? ` ${foe.ranged} hang back with ranged weapons; the rest wait up front.` : foe.ranged ? " They all carry ranged weapons and keep their distance." : " They mean to fight up close.";
  switch (outcome) {
    case "reveal": return `You spot ${foe.count} ${foe.count === 1 ? "foe" : "foes"}: ${[...new Set(foe.names)].join(", ")}.${formation}`;
    case "nothing": return "You learn nothing more. Whatever is out there stays hidden.";
    case "slip-past": return `You slip past ${them} without a sound. The way on is clear.`;
    case "strike-first": return `You get behind ${them} unseen. Strike now, before they know you're there.`;
    case "ambushed": return `A twig snaps. ${foe.count === 1 ? "It turns" : "They turn"} and come for you.`;
    case "ambushed-hyped": return `${foe.count === 1 ? "It laughs" : "They jeer"} at your threats, and attack, fired up.`;
    case "flee": return `${foe.count === 1 ? "It breaks" : "They break"} and run. The way is yours.`;
    case "fight": return "You meet them head on.";
  }
}
