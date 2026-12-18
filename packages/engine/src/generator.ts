import type { Ability, Background } from "@dnd/schema";
import { emptyCharacter, type CharacterData } from "./character.ts";
import type { Content } from "./content.ts";
import { ABILITIES, derive, type ChoiceSlot, type Derived } from "./derive.ts";
import { anyOfSlots, applyStartingEquipment, equipmentLines } from "./equipment.ts";
import { STANDARD_ARRAY } from "./rules.ts";
import type { AbilityMethod } from "./settings.ts";
import { rollDice, type Rng } from "./encounters.ts";
import { spellOptions } from "./spells.ts";
import type { RollTable } from "@dnd/schema";
import { rollName } from "./names.ts";
import { lifeGold, lifeStoryText, rollLifeStory, type LifeStory } from "./life.ts";


/** Seeded RNG for tests and repeatable rolls. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
export function shuffle<T>(rng: Rng, list: readonly T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
const rollDie = (rng: Rng, sides: number) => 1 + Math.floor(rng() * sides);

export type CharacterGenOptions = {
  /** Character level (default: the campaign's starting level). */
  level?: number;
  /** Fix any of these; the rest is rolled. */
  race?: string;
  subrace?: string;
  class?: string;
  subclass?: string;
  background?: string;
  method?: AbilityMethod;
  /** Ideals tagged "Evil" (and the alignments that go with them) are skipped unless this is set. */
  allowEvil?: boolean;
  /** XGE "This Is Your Life" tables (category "life"); when given, a life story is rolled into the backstory. */
  lifeTables?: RollTable[];
};

export type Generated = {
  data: CharacterData;
  /** What was rolled, in order, for the preview ("Race: Hill Dwarf"…). */
  log: string[];
  life?: LifeStory;
  /** Rolled from the race's name lists (absent for races without printed names). */
  name?: string;
};

/**
 * Ability priorities per class: one or more orders; the first three are kept, the rest shuffled.
 * Our heuristic (the books only name each class's primary ability, PHB p. 45 "Quick Build" sections).
 */
const PRIORITIES: Record<string, Ability[][]> = {
  artificer: [["int", "con", "dex"]],
  barbarian: [["str", "con", "dex"]],
  bard: [["cha", "dex", "con"]],
  cleric: [["wis", "con", "str"], ["wis", "dex", "con"]],
  druid: [["wis", "con", "dex"]],
  fighter: [["str", "con", "dex"], ["dex", "con", "wis"]],
  monk: [["dex", "wis", "con"]],
  paladin: [["str", "cha", "con"]],
  ranger: [["dex", "wis", "con"]],
  rogue: [["dex", "con", "int"], ["dex", "cha", "con"]],
  sorcerer: [["cha", "con", "dex"]],
  warlock: [["cha", "con", "dex"]],
  wizard: [["int", "con", "dex"]],
};

/** Valid 27-point point-buy spreads (PHB p. 13), highest first. */
export const POINT_BUY_SPREADS: number[][] = [
  [15, 15, 15, 8, 8, 8],
  [15, 14, 13, 12, 10, 8],
  [15, 15, 13, 10, 10, 8],
  [15, 15, 14, 10, 8, 8],
  [15, 14, 14, 10, 10, 8],
  [14, 14, 14, 12, 10, 8],
];

export function abilityPriority(rng: Rng, content: Content, classId: string): Ability[] {
  const orders = PRIORITIES[classId];
  const top = orders ? [...pick(rng, orders)] : [...(content.classes.get(classId)?.primaryAbilities ?? []), "con" as Ability].filter((a, i, l) => l.indexOf(a) === i).slice(0, 3);
  return [...top, ...shuffle(rng, ABILITIES.filter((a) => !top.includes(a)))];
}

const ALIGN_BY_IDEAL: Record<string, string[]> = {
  good: ["Lawful good", "Neutral good", "Chaotic good"],
  lawful: ["Lawful good", "Lawful neutral", "Lawful evil"],
  law: ["Lawful good", "Lawful neutral", "Lawful evil"],
  chaotic: ["Chaotic good", "Chaotic neutral", "Chaotic evil"],
  neutral: ["Neutral", "Lawful neutral", "Chaotic neutral", "Neutral good", "Neutral evil"],
  evil: ["Lawful evil", "Neutral evil", "Chaotic evil"],
  any: ["Lawful good", "Neutral good", "Chaotic good", "Lawful neutral", "Neutral", "Chaotic neutral", "Lawful evil", "Neutral evil", "Chaotic evil"],
};

/** Personality, ideal, bond and flaw rolled on the background's tables (PHB p. 125), and an alignment that fits the ideal. */
export function rollPersonality(rng: Rng, bg: Background, allowEvil = false) {
  const c = bg.characteristics;
  const traits = shuffle(rng, c.personalityTraits).slice(0, 2).map((t) => t.text);
  const ideals = allowEvil ? c.ideals : c.ideals.filter((i) => i.alignment.toLowerCase() !== "evil");
  const ideal = pick(rng, ideals.length ? ideals : c.ideals);
  const aligns = (ALIGN_BY_IDEAL[ideal.alignment.toLowerCase()] ?? ALIGN_BY_IDEAL.any!).filter((a) => allowEvil || !/evil/i.test(a));
  return {
    personalityTraits: traits.join("\n"),
    ideals: ideal.text,
    bonds: pick(rng, c.bonds).text,
    flaws: pick(rng, c.flaws).text,
    alignment: pick(rng, aligns.length ? aligns : ALIGN_BY_IDEAL.good!),
  };
}

/** How many more picks a slot needs (same rule derive() uses for its issues). */
function missing(c: ChoiceSlot): number {
  if (c.kind === "asi") return c.selected.some((s) => s.startsWith("feat:")) ? 0 : 2 - c.selected.length;
  const enabled = c.options.filter((o) => !o.disabled).length;
  return Math.min(c.count, enabled || c.count) - c.selected.length;
}

/** Choose for one open slot. Returns the full selection for the slot. */
function chooseFor(rng: Rng, c: ChoiceSlot, d: Derived, priority: Ability[], feats: boolean): string[] {
  const enabled = c.options.filter((o) => !o.disabled && !c.selected.includes(o.id)).map((o) => o.id);
  const n = missing(c);
  if (c.kind === "asi") {
    const featOpts = enabled.filter((o) => o.startsWith("feat:"));
    const room = (a: Ability) => 20 - d.abilities[a].score;
    const top = priority.find((a) => room(a) > 0);
    // a feat now and then, and always once the important scores are maxed (our heuristic)
    if (feats && featOpts.length && (!top || priority.indexOf(top) > 1 || rng() < 0.25)) return [pick(rng, featOpts)];
    if (!top) return [pick(rng, enabled.filter((o) => !o.startsWith("feat:")) as Ability[])].flatMap((a) => [a, a]);
    if (room(top) >= 2) return [top, top];
    const next = priority.find((a) => a !== top && room(a) > 0) ?? top;
    return [top, next];
  }
  if (c.kind === "ability" || c.kind === "custom-origin") {
    const ordered = priority.filter((a) => enabled.includes(a));
    return [...c.selected, ...ordered.slice(0, n)];
  }
  return [...c.selected, ...shuffle(rng, enabled).slice(0, n)];
}

/**
 * Roll a complete level-N character that the campaign allows: race, class, background, scores,
 * every choice, spells and starting equipment. Single-class. HP: fixed values unless the campaign
 * only allows rolling. The result has no derive() issues for any valid content.
 */
export function generateCharacter(content: Content, rng: Rng = Math.random, opts: CharacterGenOptions = {}): Generated {
  const s = content.settings;
  const log: string[] = [];
  const ch = emptyCharacter();
  const level = Math.max(1, Math.min(20, opts.level ?? s.startingLevel));

  // race
  const race = opts.race ? content.races.get(opts.race) : pick(rng, [...content.races.values()].sort((a, b) => a.id.localeCompare(b.id)));
  if (!race) throw new Error(`Unknown race ${opts.race}`);
  const subs = content.subracesOf(race.id).sort((a, b) => a.id.localeCompare(b.id));
  const subrace = opts.subrace ? content.subraces.get(opts.subrace) : subs.length ? (race.subraceRequired ? pick(rng, subs) : pick(rng, [undefined, ...subs])) : undefined;
  ch.race = { id: race.id, subrace: subrace?.id };
  log.push(`Race: ${subrace ? subrace.name : race.name}`);

  // class + subclass
  const cls = opts.class ? content.classes.get(opts.class) : pick(rng, [...content.classes.values()].sort((a, b) => a.id.localeCompare(b.id)));
  if (!cls) throw new Error(`Unknown class ${opts.class}`);
  ch.levels = Array.from({ length: level }, (_, i) => ({ class: cls.id, hp: i > 0 && s.hpMethod === "roll" ? rollDie(rng, cls.hitDie) : undefined }));
  if (level >= cls.subclassLevel) {
    const sub = opts.subclass ? content.subclasses.get(opts.subclass) : pick(rng, content.subclassesOf(cls.id).sort((a, b) => a.id.localeCompare(b.id)));
    if (sub) ch.subclasses[cls.id] = sub.id;
  }
  const subName = ch.subclasses[cls.id] ? content.subclasses.get(ch.subclasses[cls.id]!)?.name : undefined;
  log.push(`Class: ${cls.name} ${level}${subName ? ` (${subName})` : ""}`);

  // background
  const bg = opts.background ? content.backgrounds.get(opts.background) : pick(rng, [...content.backgrounds.values()].sort((a, b) => a.id.localeCompare(b.id)));
  if (!bg) throw new Error(`Unknown background ${opts.background}`);
  ch.background = bg.id;
  log.push(`Background: ${bg.name}`);

  // ability scores, best values to the class's important abilities
  const methods = s.abilityMethods.filter((m) => m !== "manual");
  const method: AbilityMethod = opts.method && s.abilityMethods.includes(opts.method) ? opts.method : methods.length ? pick(rng, methods) : "manual";
  const priority = abilityPriority(rng, content, cls.id);
  let values: number[];
  if (method === "rolled") {
    const rolls = Array.from({ length: 6 }, () => [rollDie(rng, 6), rollDie(rng, 6), rollDie(rng, 6), rollDie(rng, 6)].sort((a, b) => b - a));
    ch.abilities.rolls = rolls;
    values = rolls.map((r) => r[0]! + r[1]! + r[2]!);
  } else if (method === "point-buy") values = [...pick(rng, POINT_BUY_SPREADS)];
  else values = method === "standard-array" ? [...STANDARD_ARRAY] : [...pick(rng, POINT_BUY_SPREADS)];
  values.sort((a, b) => b - a);
  ch.abilities = { ...ch.abilities, method, base: Object.fromEntries(priority.map((a, i) => [a, values[i]!])) as Record<Ability, number> };
  log.push(`Abilities (${method.replace("-", " ")}): ${priority.map((a, i) => `${a.toUpperCase()} ${values[i]}`).join(", ")}`);

  // every open choice, one slot per pass (later options depend on earlier picks)
  for (let pass = 0; pass < 200; pass++) {
    const d = derive(ch, content);
    const open = d.choices.find((c) => missing(c) > 0 && c.options.some((o) => !o.disabled && !c.selected.includes(o.id)));
    if (!open) break;
    ch.choices[open.key] = chooseFor(rng, open, d, priority, s.feats);
  }

  // spells
  const d = derive(ch, content);
  for (const c of d.casters) {
    const opts2 = spellOptions(c, content);
    const cantrips = shuffle(rng, opts2.filter((x) => x.level === 0)).slice(0, c.cantrips).map((x) => x.id);
    const leveledPool = opts2.filter((x) => x.level > 0);
    const want = c.preparation === "known" ? (c.known ?? 0) : c.preparation === "spellbook" ? (c.spellbookMin ?? 0) : 0;
    const known: string[] = [];
    // spread picks over the spell levels the caster can cast
    while (known.length < want && known.length < leveledPool.length) {
      const lvl = 1 + Math.floor(rng() * c.maxSpellLevel);
      const free = leveledPool.filter((x) => !known.includes(x.id));
      const atLevel = free.filter((x) => x.level === lvl);
      known.push(pick(rng, atLevel.length ? atLevel : free).id);
    }
    const prepPool = c.preparation === "spellbook" ? known : c.preparation === "prepared" ? leveledPool.map((x) => x.id) : [];
    const prepared = c.prepared !== undefined ? shuffle(rng, prepPool).slice(0, c.prepared) : [];
    ch.spells[c.id] = { known: [...cantrips, ...known], prepared };
  }

  // starting equipment: packages unless the campaign only allows gold
  const mode = s.startingEquipment === "gold" ? "gold" : "packages";
  ch.equipment = { mode, picks: {}, anyOf: {} };
  for (const line of equipmentLines(ch, content, mode)) {
    const oi = Math.floor(rng() * line.options.length);
    ch.equipment.picks[line.key] = oi;
    for (const slot of anyOfSlots(line, oi)) {
      const items = content.itemsInGroup(slot.group);
      if (items.length) ch.equipment.anyOf[slot.key] = pick(rng, items.sort((a, b) => a.id.localeCompare(b.id))).id;
    }
  }
  if (mode === "gold") ch.equipment.gold = rollDice(cls.startingGold.dice, rng) * cls.startingGold.multiplier;
  const equipped = applyStartingEquipment(ch, content);

  // personality from the background's tables
  const p = rollPersonality(rng, bg, opts.allowEvil);
  equipped.details = { ...equipped.details, ...p };
  log.push(`Alignment: ${p.alignment}`);
  const rolled = rollName(content.names, race.id, rng, undefined, equipped.race.subrace);
  if (rolled) equipped.details.gender = rolled.gender;
  let life: LifeStory | undefined;
  if (opts.lifeTables?.some((t) => t.category === "life")) {
    const ab = derive(equipped, content).abilities;
    life = rollLifeStory(opts.lifeTables, equipped, content, rng, ab.cha.mod, Object.fromEntries(Object.entries(ab).map(([k, v]) => [k, v.save])));
    equipped.details.backstory = lifeStoryText(life);
    // XGE life events can add to the starting funds ("Start the game with an extra 2d6 gp")
    const gp = lifeGold(life);
    if (gp) { equipped.coins = { ...equipped.coins, gp: equipped.coins.gp + gp }; log.push(`Life events: +${gp} gp`); }
  }
  return { data: equipped, log, life, name: rolled?.name };
}
