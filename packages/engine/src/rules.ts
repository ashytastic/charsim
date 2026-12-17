// Rules tables (numbers and game terms only; no book prose). PHB 2014 unless noted.
import type { Ability } from "@dnd/schema";

export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma",
};

export const modifier = (score: number) => Math.floor((score - 10) / 2);
export const proficiencyBonus = (level: number) => 2 + Math.floor((Math.max(1, level) - 1) / 4);
export const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** PHB p. 13 */
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;
export const POINT_BUY_BUDGET = 27;
export const POINT_BUY_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };

/** XP needed for each level, PHB p. 15 (index 0 = level 1). */
export const XP_FOR_LEVEL = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];
export const levelForXp = (xp: number) => XP_FOR_LEVEL.filter((t) => xp >= t).length;

/** Spell slots by (multiclass) caster level, PHB p. 165 / p. 113. Index 0 = level 1; inner = slot levels 1..9. */
export const FULL_CASTER_SLOTS: number[][] = [
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
/** Warlock Pact Magic, PHB p. 106: [slots, slot level]. */
export const PACT_SLOTS: [number, number][] = [
  [1, 1], [2, 1], [2, 2], [2, 2], [2, 3], [2, 3], [2, 4], [2, 4], [2, 5], [2, 5],
  [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [3, 5], [4, 5], [4, 5], [4, 5], [4, 5],
];

export type Progression = "full" | "half" | "third" | "pact" | "artificer";

/** Caster level a single class contributes when it is your only spellcasting class. */
export function singleClassCasterLevel(p: Progression, classLevel: number): number {
  switch (p) {
    case "full": return classLevel;
    case "artificer": return Math.ceil(classLevel / 2);
    case "half": return classLevel < 2 ? 0 : Math.ceil(classLevel / 2);
    case "third": return classLevel < 3 ? 0 : Math.ceil(classLevel / 3);
    case "pact": return 0;
  }
}
/** Multiclass contribution, PHB p. 164 (artificer rounds up, TCE p. 9). */
export function multiclassCasterLevel(p: Progression, classLevel: number): number {
  switch (p) {
    case "full": return classLevel;
    case "artificer": return Math.ceil(classLevel / 2);
    case "half": return Math.floor(classLevel / 2);
    case "third": return Math.floor(classLevel / 3);
    case "pact": return 0;
  }
}

/** PHB p. 123, plus languages that appear in the supported books. Ids match the content's proficiency ids. */
export const LANGUAGES: { id: string; name: string; group: "standard" | "exotic" | "other" }[] = [
  ...["common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc"].map((id) => ({ id, name: "", group: "standard" as const })),
  ...["abyssal", "celestial", "draconic", "deep-speech", "infernal", "primordial", "sylvan", "undercommon"].map((id) => ({ id, name: "", group: "exotic" as const })),
  ...["aarakocra", "auran", "aquan", "ignan", "terran", "gith", "quori", "kraul", "loxodon", "minotaur", "vedalken", "druidic", "thieves-cant"].map((id) => ({ id, name: "", group: "other" as const })),
].map((l) => ({ ...l, name: titleCase(l.id) }));
/** Languages a player may freely pick for "one language of your choice" (class-only codes excluded). */
export const PICKABLE_LANGUAGES = LANGUAGES.filter((l) => l.group !== "other" || ["aquan", "auran", "ignan", "terran"].includes(l.id));

export function titleCase(id: string) {
  const special: Record<string, string> = { "thieves-cant": "Thieves' Cant", "deep-speech": "Deep Speech", "sleight-of-hand": "Sleight of Hand", "animal-handling": "Animal Handling" };
  return special[id] ?? id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

export const ARMOR_GROUPS = ["light", "medium", "heavy", "shield"] as const;
export const WEAPON_GROUPS = ["simple", "martial"] as const;
