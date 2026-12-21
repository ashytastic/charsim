/**
 * Wild Shape (PHB p. 66–67, Circle of the Moon p. 69) and companions (Find Familiar / Find Steed p. 240,
 * Pact of the Chain p. 107, Beast Master's Ranger's Companion p. 93): which creatures qualify, and the numbers
 * the sheet shows for a creature you become or command.
 */
import type { Ability, Monster, Skill } from "@cs/schema";
import { modifier } from "./rules.ts";
import { ABILITIES, SKILLS, SKILL_ABILITY } from "./derive.ts";
import type { CharacterData } from "./character.ts";
import type { Derived } from "./derive.ts";

/** Find Familiar's forms, as printed (PHB p. 240): "frog (toad)", "fish (quipper)". */
export const FAMILIAR_FORMS = ["bat", "cat", "crab", "frog", "hawk", "lizard", "octopus", "owl", "poisonous-snake", "quipper", "rat", "raven", "sea-horse", "spider", "weasel"];
/** Pact of the Chain's special forms (PHB p. 107). */
export const CHAIN_FORMS = ["imp", "pseudodragon", "quasit", "sprite"];
/** Find Steed's examples (PHB p. 240); the DM may allow others. */
export const STEED_FORMS = ["warhorse", "pony", "camel", "elk", "mastiff"];
/** Elemental Wild Shape (Circle of the Moon, 10th level, PHB p. 69). */
export const ELEMENTAL_FORMS = ["air-elemental", "earth-elemental", "fire-elemental", "water-elemental"];

export type CompanionKind = "familiar" | "chain" | "beast" | "steed" | "other";
export const COMPANION_KINDS: Record<CompanionKind, string> = {
  familiar: "Familiar (Find Familiar)", chain: "Familiar (Pact of the Chain)", beast: "Ranger's Companion (Beast Master)", steed: "Steed (Find Steed)", other: "Other creature",
};
/** A creature that travels with the character. Stored in CharacterData.companions. */
export type Companion = {
  uid: string; kind: CompanionKind; monster: string;
  name?: string;
  /** Current hit points; undefined = full. */
  hp?: number;
  tempHp?: number;
  /** Familiars and steeds: celestial, fey or fiend instead of the creature's own type. */
  type?: "celestial" | "fey" | "fiend";
  notes?: string;
};
/** Active Wild Shape: the beast and its hit points (the character's own HP wait underneath). */
export type WildShapeState = { monster: string; hp: number; tempHp?: number };

export type WildShapeLimits = { druidLevel: number; moon: boolean; maxCr: number; fly: boolean; swim: boolean; hours: number; elemental: boolean };

/** Beast Shapes table (PHB p. 66) and Circle Forms (p. 69). undefined if the character has no Wild Shape. */
export function wildShapeLimits(d: Derived): WildShapeLimits | undefined {
  const druid = d.classes.find((c) => c.id === "druid");
  if (!druid || druid.level < 2) return undefined;
  const L = druid.level;
  const moon = druid.subclass?.id === "druid/moon";
  const base = L >= 8 ? 1 : L >= 4 ? 0.5 : 0.25;
  return {
    druidLevel: L, moon,
    maxCr: moon ? (L >= 6 ? Math.floor(L / 3) : 1) : base,
    swim: L >= 4, fly: L >= 8,
    hours: Math.floor(L / 2),
    elemental: moon && L >= 10,
  };
}

/** Beasts (and, for a 10th-level Moon druid, the four elementals) this druid can become. */
export function wildShapeOptions(monsters: Monster[], lim: WildShapeLimits): Monster[] {
  return monsters.filter((m) => {
    if (lim.elemental && ELEMENTAL_FORMS.includes(m.id)) return true;
    return m.type === "beast" && m.cr <= lim.maxCr && (lim.fly || !m.speed.fly) && (lim.swim || !m.speed.swim);
  }).sort((a, b) => b.cr - a.cr || a.name.localeCompare(b.name));
}

/** Monsters a companion of this kind can be (Beast Master: a beast no larger than Medium, CR 1/4 or lower). */
export function companionOptions(monsters: Monster[], kind: CompanionKind): Monster[] {
  const pick = (ids: string[]) => monsters.filter((m) => ids.includes(m.id));
  switch (kind) {
    case "familiar": return pick(FAMILIAR_FORMS);
    case "chain": return pick([...FAMILIAR_FORMS, ...CHAIN_FORMS]);
    case "steed": return pick(STEED_FORMS);
    case "beast": return monsters.filter((m) => m.type === "beast" && m.cr <= 0.25 && ["tiny", "small", "medium"].includes(m.size));
    default: return [...monsters];
  }
}

export const crText = (cr: number) => (cr === 0.125 ? "1/8" : cr === 0.25 ? "1/4" : cr === 0.5 ? "1/2" : String(cr));

/** What the sheet shows and rolls for a creature: a Wild Shape form or a companion. */
export type CreatureView = {
  name: string; ac: number; acNote?: string; hpMax: number;
  speed: Monster["speed"];
  abilities: Record<Ability, { score: number; mod: number; save: number; saveProf: boolean }>;
  skills: Partial<Record<Skill, number>>;
  attacks: { name: string; toHit: number; damage: string; type?: string; text: string }[];
  /** Traits, other actions and reactions, as printed. */
  entries: { name: string; text: string; kind: "trait" | "action" | "reaction" }[];
  senses: string; passive: number; languages: string;
  defenses: string[];
  notes: string[];
};

const addTo = (dice: string, n: number) => {
  if (!n) return dice;
  const m = /^(.*?)([+-]\d+)$/.exec(dice.replace(/\s+/g, ""));
  const flat = m ? Number(m[2]) + n : n;
  const head = m ? m[1]! : dice.replace(/\s+/g, "");
  return `${head}${flat >= 0 ? "+" : ""}${flat}`;
};

/**
 * The creature's numbers. Wild Shape: its Strength, Dexterity and Constitution, your Intelligence, Wisdom and
 * Charisma; your skill and save proficiencies kept, using whichever bonus is higher (PHB p. 67).
 * Ranger's Companion: proficiency bonus added to AC, attacks, damage, saves and skills; hit point maximum is the
 * higher of its own and 4 × ranger level (PHB p. 93).
 */
export function creatureView(m: Monster, opts: { mode: "wild-shape"; d: Derived } | { mode: "companion"; companion: Companion; d: Derived }): CreatureView {
  const { d } = opts;
  const wild = opts.mode === "wild-shape";
  const beastMaster = opts.mode === "companion" && opts.companion.kind === "beast";
  const pb = beastMaster ? d.prof : 0;
  const notes: string[] = [];

  const score: Record<Ability, number> = { ...m.abilities };
  if (wild) for (const a of ["int", "wis", "cha"] as const) score[a] = d.abilities[a].score;
  if (opts.mode === "companion" && opts.companion.kind === "steed" && score.int <= 5) { score.int = 6; notes.push("Intelligence 6 and understands one language you speak (Find Steed)."); }
  const mod = (a: Ability) => modifier(score[a]);

  const abilities = Object.fromEntries(ABILITIES.map((a) => {
    const printed = m.saves[a];
    let save = printed ?? mod(a);
    let saveProf = printed !== undefined;
    if (wild && d.abilities[a].saveProf) { save = Math.max(save, mod(a) + d.prof); saveProf = true; }
    if (wild && ["int", "wis", "cha"].includes(a) && !printed) save = d.abilities[a].save;
    return [a, { score: score[a], mod: mod(a), save: save + pb, saveProf }];
  })) as CreatureView["abilities"];

  const skills: Partial<Record<Skill, number>> = {};
  for (const s of SKILLS) {
    const printed = m.skills[s];
    let v = printed;
    if (wild && d.skills[s].prof > 0) {
      const own = mod(SKILL_ABILITY[s]) + Math.floor(d.skills[s].prof * d.prof);
      v = Math.max(v ?? -99, own);
    }
    if (v !== undefined) skills[s] = v + pb;
  }

  let hpMax = m.hp.average;
  if (beastMaster) {
    const ranger = d.classes.find((c) => c.id === "ranger")?.level ?? 0;
    if (4 * ranger > hpMax) { hpMax = 4 * ranger; notes.push(`Hit point maximum ${hpMax} (4 × ranger level).`); }
    notes.push(`+${pb} (your proficiency bonus) added to AC, attacks, damage, saves and skills.`);
  }
  if (opts.mode === "companion" && (opts.companion.kind === "familiar" || opts.companion.kind === "chain")) notes.push("A familiar can't attack (Pact of the Chain: you can forgo one of your attacks so it attacks with its reaction).");

  const attacks: CreatureView["attacks"] = [];
  const entries: CreatureView["entries"] = [];
  for (const a of m.actions) {
    if (a.attack) {
      const dmg = a.attack.damage[0];
      attacks.push({ name: a.name, toHit: a.attack.toHit + pb, damage: dmg?.dice ? addTo(dmg.dice, pb) : String((dmg?.average ?? 0) + pb), type: dmg?.type, text: a.text });
    } else entries.push({ name: a.name, text: a.text, kind: "action" });
  }
  for (const t of m.traits) entries.unshift({ name: t.name, text: t.text, kind: "trait" });
  for (const r of m.reactions) entries.push({ name: r.name, text: r.text, kind: "reaction" });

  const senses = [m.senses.blindsight && `blindsight ${m.senses.blindsight} ft.`, m.senses.darkvision && `darkvision ${m.senses.darkvision} ft.`, m.senses.tremorsense && `tremorsense ${m.senses.tremorsense} ft.`, m.senses.truesight && `truesight ${m.senses.truesight} ft.`].filter(Boolean).join(", ");
  const percep = skills.perception ?? (wild ? Math.max(mod("wis"), d.abilities.wis.mod) : mod("wis"));
  if (wild) {
    notes.push("You keep your Intelligence, Wisdom and Charisma, class and race features the form can use, and your proficiencies.");
    notes.push("You can't cast spells; concentration on a spell you already cast continues.");
    if (m.legendary) notes.push("Legendary and lair actions can't be used.");
  }
  const defenses = [
    ...m.resistances.map((g) => `Resistant: ${g.types.join(", ")}${g.note ? ` ${g.note}` : ""}`),
    ...m.immunities.map((g) => `Immune: ${g.types.join(", ")}${g.note ? ` ${g.note}` : ""}`),
    ...m.vulnerabilities.map((g) => `Vulnerable: ${g.types.join(", ")}`),
    ...(m.conditionImmunities.length ? [`Can't be ${m.conditionImmunities.join(", ")}`] : []),
  ];
  return {
    name: opts.mode === "companion" && opts.companion.name ? opts.companion.name : m.name,
    ac: m.ac[0]!.value + pb, acNote: m.ac[0]!.note, hpMax, speed: m.speed, abilities, skills, attacks, entries,
    senses, passive: 10 + percep, languages: m.languages, defenses, notes,
  };
}

/** Companions stored on a character (older rows have none). */
export const companionsOf = (ch: CharacterData): Companion[] => ch.companions ?? [];

/**
 * The character's numbers while in a Wild Shape form, for the sheet's ability, save and skill panels: the form's
 * Strength, Dexterity and Constitution (and the better of its saves and skills, as creatureView works out), the
 * character's own mental scores; anything else added to a check (Jack of All Trades, a buff) is kept.
 */
export function inForm(d: Derived, fv: CreatureView): Derived {
  const abilities = Object.fromEntries(ABILITIES.map((a) => {
    const own = d.abilities[a], f = fv.abilities[a];
    const mod = f.mod;
    return [a, { ...own, score: f.score, mod, check: own.check - own.mod + mod, save: Math.max(f.save, own.save - own.mod + mod), saveProf: own.saveProf || f.saveProf }];
  })) as Derived["abilities"];
  const skills = Object.fromEntries(SKILLS.map((s) => {
    const own = d.skills[s], a = SKILL_ABILITY[s];
    const kept = own.bonus - d.abilities[a].mod + abilities[a].mod;
    return [s, { ...own, bonus: Math.max(kept, fv.skills[s] ?? -99) }];
  })) as Derived["skills"];
  const percDelta = d.passive.perception - 10 - d.skills.perception.bonus;
  return {
    ...d, abilities, skills,
    initiative: d.initiative - d.abilities.dex.mod + abilities.dex.mod,
    passive: { ...d.passive, perception: 10 + skills.perception.bonus + percDelta },
  };
}
