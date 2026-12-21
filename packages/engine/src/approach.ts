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

export type ApproachId = "investigate" | "sneak" | "intimidate" | "fight" | `custom:${string}`;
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
  /** A player's own idea (learned, or just proposed): its own words for the results. */
  custom?: CustomApproach;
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
export type ApproachWeights = Record<string, number>;

/** The approaches open to the party now, best first (odds, the situation, and what the party tends to pick). */
export function approachOptions(foe: FoeProfile, pcs: ApproachPc[], tried: ApproachId[] = [], w: ApproachWeights = {}, learned: CustomApproach[] = []): Approach[] {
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
  // ideas the party had before against this kind of foe: up to two, the most used first
  const mine = learned.filter((c) => c.kind === foe.kind && !tried.includes(`custom:${c.id}`) && (c.success !== "flee" || !foe.fearless))
    .sort((a, b) => (b.uses + (w[`custom:${b.id}`] ?? 0)) - (a.uses + (w[`custom:${a.id}`] ?? 0))).slice(0, 2);
  for (const c of mine) out.push(customApproach(c, foe, pcs));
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
export function learnApproach(w: ApproachWeights, shown: string[], picked: string): ApproachWeights {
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

// ---------------------------------------------------------------- the party's own ideas ("Something else…")

/** What a success may do, and what a failure may do: the same fixed catalogue as the stock cards. */
export const SUCCESS_OUTCOMES = ["reveal", "slip-past", "strike-first", "flee"] as const satisfies ApproachOutcome[];
export const FAILURE_OUTCOMES = ["nothing", "ambushed", "ambushed-hyped", "fight"] as const satisfies ApproachOutcome[];
export type SuccessOutcome = (typeof SUCCESS_OUTCOMES)[number];
export type FailureOutcome = (typeof FAILURE_OUTCOMES)[number];
/** Short words for the card: what each result does. */
export const OUTCOME_LABEL: Record<ApproachOutcome, string> = {
  reveal: "you learn where they are", nothing: "nothing comes of it", "slip-past": "you get past without a fight", "strike-first": "you catch them by surprise",
  ambushed: "they ambush you", "ambushed-hyped": "they attack, fired up", flee: "they flee", fight: "it comes to a fight",
};

/** An idea of the party's, made into a roll; kept (FlowProgress.learned) and offered again against the same kind of foe. */
export type CustomApproach = {
  id: string;
  /** The players' words. */
  idea: string;
  title: string; skill: Skill; group?: boolean;
  success: SuccessOutcome; failure: FailureOutcome;
  successText?: string; failureText?: string;
  kind: FoeKind;
  /** Who made the idea into a roll: the engine's own rules, or the AI writer (checked against the catalogue). */
  by: "engine" | "writer";
  model?: string;
  /** Times the party went for it. */
  uses: number;
};

/** The difficulty the engine sets by what a success would do; a writer's DC may move it by 3 at most. */
export function baseDc(success: SuccessOutcome, skill: Skill, foe: FoeProfile): number {
  switch (success) {
    case "reveal": return 10 + foe.stealth;
    case "slip-past": return skill === "stealth" ? foe.passive : Math.max(foe.passive, foe.nerve - 1);
    case "strike-first": return foe.passive + 2;
    case "flee": return foe.nerve;
  }
}
const clampDc = (dc: number, base: number) => Math.max(5, Math.min(30, Math.max(base - 3, Math.min(base + 3, Math.round(dc)))));

type Rule = { re: RegExp; skill: Skill; title: string; success: SuccessOutcome; failure: FailureOutcome; ok: string; bad: string; only?: FoeKind[]; group?: boolean };
/** The engine's own reading of an idea, by its words (first match wins). */
const RULES: Rule[] = [
  { re: /\b(pray|holy|divine|sacred|blessing|turn(ing)? (the )?undead)/, only: ["undead", "fiend"], skill: "religion", title: "Call on the divine", success: "flee", failure: "ambushed-hyped", ok: "Holy words ring out, and they shrink back and flee.", bad: "Your words ring hollow. They come on, emboldened." },
  { re: /\b(food|meat|feed|bait|soothe|calm|tame|whistle)/, only: ["beast"], skill: "animal-handling", title: "Calm the beasts", success: "flee", failure: "ambushed", ok: "They sniff, lose interest, and slink away.", bad: "They're not fooled, and they're hungry." },
  { re: /\b(lie|lying|trick|bluff|disguis|pretend|decoy|distract|lure|fake|feint|throw (a |some )?(rock|stone|pebble))/, skill: "deception", title: "Trick them", success: "slip-past", failure: "ambushed", ok: "They fall for it and look the other way while you pass.", bad: "They see through it, and come for you." },
  { re: /\b(talk|parley|negotiat|persuad|reason|bribe|offer|trade|gold|coins?|deal|surrender|peace|friend)/, skill: "persuasion", title: "Talk your way past", success: "slip-past", failure: "fight", ok: "After some haggling, they let you through.", bad: "Talk gets you nowhere. Weapons come out." },
  { re: /\b(illusion|spell|magic|arcane|cantrip|conjur)/, skill: "arcana", title: "A trick of magic", success: "slip-past", failure: "ambushed", ok: "Your magic draws their eyes away, and you pass unseen.", bad: "The magic fizzles, and every head turns your way." },
  { re: /\b(scare|shout|roar|threat|intimidat|taunt|yell|frighten|warn)/, skill: "intimidation", title: "Scare them off", success: "flee", failure: "ambushed-hyped", ok: "They lose their nerve and run.", bad: "They jeer at you, and attack, fired up." },
  { re: /\b(climb|tree|jump|leap|swing|push|roll|boulder|cart|log|charge|rush|drop on|tackle|collapse)/, skill: "athletics", title: "A bold move", success: "strike-first", failure: "ambushed", ok: "It works: they're thrown into confusion before they can act.", bad: "It goes wrong, and they're on you." },
  { re: /\b(sneak|hide|creep|quiet|shadows?|around|bypass|avoid|tiptoe|crawl)/, skill: "stealth", group: true, title: "Find another way", success: "slip-past", failure: "ambushed", ok: "You find a way round, unseen.", bad: "A misstep gives you away." },
  { re: /\b(look|scout|search|study|track|listen|peek|spy|observe|watch|count)/, skill: "perception", title: "Scout ahead", success: "reveal", failure: "nothing", ok: "You get a good look at them.", bad: "You can't make anything out." },
  { re: /\b(trap|snare|tripwire|ambush them|set up|lay in wait|wait for them)/, skill: "survival", title: "Turn the tables", success: "strike-first", failure: "ambushed", ok: "They walk right into it.", bad: "They spot your trap, and you." },
];
const STOP = new Set(["the", "and", "them", "they", "with", "into", "then", "that", "this", "their", "from", "over", "some", "while", "what", "when", "where", "will", "would", "could", "should", "just", "have", "about", "our", "your", "you", "we", "us", "a", "an", "to", "of", "at", "on", "in", "it", "is", "be", "by", "or", "so", "up", "out", "try", "let", "lets", "let's"]);
export const ideaWords = (s: string) => [...new Set(s.toLowerCase().replace(/[^a-z\s']/g, " ").split(/\s+/).map((w) => w.replace(/'s$|s$/, "")).filter((w) => w.length >= 3 && !STOP.has(w)))];
/** A learned idea close enough to this one: most of the shorter one's words shared. */
export function sameIdea(a: string, b: string): boolean {
  const x = ideaWords(a), y = new Set(ideaWords(b));
  const shared = x.filter((w) => y.has(w)).length;
  return shared >= 2 || (shared >= 1 && shared >= Math.min(x.length, y.size) * 0.6);
}

/** The engine's own answer to an idea, at once: something learned, else its rules, else a plain test of nerve and skill. */
export function guessApproach(idea: string, foe: FoeProfile, learned: CustomApproach[] = []): CustomApproach {
  const known = learned.find((c) => c.kind === foe.kind && sameIdea(idea, c.idea));
  if (known) return { ...known, idea };
  const text = idea.toLowerCase();
  const r = RULES.find((x) => x.re.test(text) && (!x.only || x.only.includes(foe.kind))) ?? { skill: "athletics" as Skill, title: "Your own plan", success: "strike-first" as const, failure: "ambushed" as const, ok: "", bad: "" };
  return {
    id: Math.random().toString(36).slice(2, 10), idea, title: r.title, skill: r.skill, ...("group" in r && r.group ? { group: true } : {}), success: r.success, failure: r.failure,
    ...(r.ok ? { successText: r.ok, failureText: r.bad } : {}), kind: foe.kind, by: "engine", uses: 0,
  };
}
/** An idea as a card: the DC from the foes, the odds from the party. */
export function customApproach(c: CustomApproach, foe: FoeProfile, pcs: ApproachPc[], dc?: number): Approach {
  const base = baseDc(c.success, c.skill, foe);
  const d = dc === undefined ? base : clampDc(dc, base);
  const chance = c.group ? groupChance(pcs.map((p) => chanceOf(p.skills[c.skill], d))) : chanceOf(best(pcs, c.skill).skills[c.skill], d);
  return { id: `custom:${c.id}`, title: c.title, blurb: `“${c.idea}”`, skill: c.skill, ...(c.group ? { group: true } : {}), dc: d, success: [c.success], failure: c.failure, chance, custom: c };
}

/** What the AI writer is asked: the idea and the scene as game state, and the catalogue to answer from (JSON). */
export function writerApproachPrompt(idea: string, foe: FoeProfile, scene: string, pcs: ApproachPc[]): { system: string; task: string } {
  return {
    system: "You are the referee of a fantasy tabletop game. Players describe what they try; you decide which skill they roll and what success and failure lead to, choosing only from the given lists. Answer with one JSON object and nothing else. Refer to characters by name or as \"you\", never as he or she.",
    task: [
      `Scene: ${scene}. Hidden foes: ${foe.count} (${[...new Set(foe.names)].map((n) => n.toLowerCase()).join(", ")}). The party: ${pcs.map((p) => p.name).join(", ")}.`,
      `The players' idea: "${idea.replace(/"/g, "'")}"`,
      `skill: one of ${SKILLS_LIST.join(", ")}.`,
      `success: one of ${SUCCESS_OUTCOMES.map((o) => `"${o}" (${OUTCOME_LABEL[o]})`).join(", ")}.`,
      `failure: one of ${FAILURE_OUTCOMES.map((o) => `"${o}" (${OUTCOME_LABEL[o]})`).join(", ")}.`,
      "difficulty: \"easy\", \"medium\" or \"hard\" for this idea against these foes.",
      "title: 2 to 4 words naming the approach. success_text and failure_text: one short sentence each, second person, describing that result; add no new creatures or items.",
      'Example: {"title": "Roll the cart", "skill": "athletics", "difficulty": "medium", "success": "strike-first", "failure": "ambushed", "success_text": "The cart crashes into them and scatters their line.", "failure_text": "The cart sticks in the mud, and they spot you."}',
    ].join("\n"),
  };
}
const SKILLS_LIST: Skill[] = ["acrobatics", "animal-handling", "arcana", "athletics", "deception", "history", "insight", "intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion", "religion", "sleight-of-hand", "stealth", "survival"];
const one = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().replace(/^["']|["']$/g, "").slice(0, max) : "");
/**
 * The writer's answer, checked: the first JSON object in it, a skill and outcomes from the catalogue only (anything
 * else: null, the engine's answer stands). Difficulty moves the engine's DC by 3 at most.
 */
export function parseWriterApproach(raw: string, base: CustomApproach, foe: FoeProfile): { c: CustomApproach; dc: number } | null {
  const m = raw.match(/\{[\s\S]*?\}/);
  if (!m) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(m[0].replace(/[\u201c\u201d]/g, '"').replace(/,\s*\}/, "}")) as Record<string, unknown>; } catch { return null; }
  const skill = one(j.skill, 30).toLowerCase().replace(/\s+/g, "-") as Skill;
  const success = one(j.success, 20).toLowerCase() as SuccessOutcome, failure = one(j.failure, 20).toLowerCase() as FailureOutcome;
  if (!SKILLS_LIST.includes(skill) || !SUCCESS_OUTCOMES.includes(success) || !FAILURE_OUTCOMES.includes(failure)) return null;
  if (success === "flee" && foe.fearless) return null;
  const title = one(j.title, 40) || base.title;
  const c: CustomApproach = {
    ...base, title: title[0]!.toUpperCase() + title.slice(1), skill, success, failure, by: "writer",
    ...(skill === "stealth" ? { group: true } : { group: undefined }),
    successText: one(j.success_text, 220) || undefined, failureText: one(j.failure_text, 220) || undefined,
  };
  if (!c.group) delete c.group;
  if (!c.successText) delete c.successText;
  if (!c.failureText) delete c.failureText;
  const b = baseDc(success, skill, foe), diff = one(j.difficulty, 10).toLowerCase();
  return { c, dc: clampDc(b + (diff === "easy" ? -3 : diff === "hard" ? 3 : 0), b) };
}

/** What came of a player's idea, in plain words that fit any idea (the stock lines describe sneaking and taunting). */
export function ideaOutcomeText(o: ApproachOutcome, foe: FoeProfile): string {
  switch (o) {
    case "reveal": return outcomeText("reveal", foe);
    case "nothing": return "It comes to nothing, and they're none the wiser.";
    case "slip-past": return "It works: the way on is clear, and no blood is spilled.";
    case "strike-first": return "It works: they're caught off guard and lose their first turn.";
    case "flee": return `It works: ${foe.count === 1 ? "it breaks and runs" : "they break and run"}.`;
    case "ambushed": return "It goes wrong, and they're on you.";
    case "ambushed-hyped": return "It goes badly wrong: they attack, fired up.";
    case "fight": return "It doesn't work. It comes to a fight.";
  }
}

/** Keep an idea the party went for (new, or one more use of a learned one); at most 40, the least used dropped. */
export function rememberIdea(learned: CustomApproach[], c: CustomApproach): CustomApproach[] {
  const same = learned.find((x) => x.id === c.id || (x.kind === c.kind && sameIdea(x.idea, c.idea)));
  const next = same ? learned.map((x) => (x === same ? { ...c, id: same.id, idea: same.idea, uses: same.uses + 1, ...(same.by === "writer" && c.by === "engine" ? { by: "writer" as const } : {}) } : x)) : [...learned, { ...c, uses: 1 }];
  return next.sort((a, b) => b.uses - a.uses).slice(0, 40);
}
