import type { Ability } from "@dnd/schema";
import type { AbilityMethod } from "./settings.ts";

export type Coins = { cp: number; sp: number; ep: number; gp: number; pp: number };

export type InventoryItem = {
  uid: string;
  /** Catalogue item id; absent for custom entries. */
  item?: string;
  /** Display name for custom entries ("A letter from a dead colleague"). */
  name?: string;
  qty: number;
  equipped?: boolean;
};

export type CharacterDetails = {
  alignment?: string; gender?: string; age?: string; height?: string; weight?: string;
  eyes?: string; skin?: string; hair?: string; faith?: string;
  personalityTraits?: string; ideals?: string; bonds?: string; flaws?: string;
  appearance?: string; backstory?: string;
};

/**
 * The player's decisions. Everything else (scores, HP, proficiencies, slots…) is derived by derive().
 * Stored in characters.data (jsonb).
 */
export type CharacterData = {
  v: 1;
  race: { id?: string; subrace?: string; customOrigin?: boolean };
  background?: string;
  abilities: { method: AbilityMethod; base: Record<Ability, number>; rolls?: number[][] };
  /** One entry per character level, in the order taken. levels[0] is the starting class. hp = rolled/fixed HP for that level (ignored for level 1). */
  levels: { class: string; hp?: number }[];
  subclasses: Record<string, string>;
  /** Selections for every choice slot, keyed by the slot key derive() reports. */
  choices: Record<string, string[]>;
  /** Tasha's optional class features the player has taken (feature ids). */
  optionalFeatures: string[];
  /** Per spellcasting class (or subclass) id: chosen known spells / spellbook, and prepared spells. */
  spells: Record<string, { known: string[]; prepared: string[] }>;
  equipment: { mode?: "packages" | "gold"; picks: Record<string, number>; anyOf: Record<string, string>; gold?: number; applied?: boolean };
  inventory: InventoryItem[];
  coins: Coins;
  details: CharacterDetails;
  xp: number;
  /** Builder progress: true once the player finished the creation steps. */
  complete?: boolean;
};

export const emptyCharacter = (): CharacterData => ({
  v: 1,
  race: {},
  abilities: { method: "point-buy", base: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 } },
  levels: [],
  subclasses: {},
  choices: {},
  optionalFeatures: [],
  spells: {},
  equipment: { picks: {}, anyOf: {} },
  inventory: [],
  coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
  details: {},
  xp: 0,
});

/** Fill in fields added after a character was saved, so old rows keep working. */
export function normalizeCharacter(raw: unknown): CharacterData {
  const base = emptyCharacter();
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<CharacterData>;
  return {
    ...base, ...d,
    race: { ...d.race },
    abilities: { ...base.abilities, ...d.abilities, base: { ...base.abilities.base, ...d.abilities?.base } },
    equipment: { ...base.equipment, ...d.equipment },
    coins: { ...base.coins, ...d.coins },
    details: { ...d.details },
    levels: d.levels ?? [], subclasses: d.subclasses ?? {}, choices: d.choices ?? {}, optionalFeatures: d.optionalFeatures ?? [],
    spells: d.spells ?? {}, inventory: d.inventory ?? [],
  };
}

export const classLevels = (c: CharacterData) => {
  const out: Record<string, number> = {};
  for (const l of c.levels) out[l.class] = (out[l.class] ?? 0) + 1;
  return out;
};
