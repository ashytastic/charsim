import type { Ability, Effect } from "@dnd/schema";
import type { AbilityMethod } from "./settings.ts";
import type { Companion, WildShapeState } from "./forms.ts";

export type Coins = { cp: number; sp: number; ep: number; gp: number; pp: number };

export type InventoryItem = {
  uid: string;
  /** Catalogue item id; absent for custom entries. */
  item?: string;
  /** Display name for custom entries ("A letter from a dead colleague"). */
  name?: string;
  qty: number;
  /** Armor and shields: worn. Magic items: worn or wielded (their effects only apply then). */
  equipped?: boolean;
  /** Magic item id (DMG, TCE, EGW… or a campaign's homebrew); `item` is then the mundane base item, if any. */
  magic?: string;
  /** Which tier of a "rarity varies" item (+1/+2/+3). */
  variant?: string;
  /** Attuned (DMG p. 136–138): at most 3 items. Items that need attunement do nothing without it. */
  attuned?: boolean;
  /** Stored inside this inventory entry (uid of a container such as a Bag of Holding). */
  inside?: string;
  /** Charges spent (wands, staffs…); the item's maximum comes from its data. */
  chargesUsed?: number;
};

/** A hand-made attack (spell attack, improvised weapon, natural weapon not in the inventory…). */
export type CustomAttack = {
  uid: string;
  name: string;
  /** Ability whose modifier is added to the attack roll; "none" for a fixed bonus only. */
  ability: "str" | "dex" | "con" | "int" | "wis" | "cha" | "none";
  proficient: boolean;
  /** Extra flat bonus to hit (magic weapon, etc.). */
  bonus: number;
  /** Damage dice, e.g. "1d8" or "2d6"; empty for no damage. */
  damage: string;
  /** Add the ability modifier to damage. */
  addMod: boolean;
  type?: string;
  notes?: string;
};

/** Things that change during play (the full living sheet arrives in Milestone 4). */
export type PlayState = {
  inspiration: boolean;
  /** Expended spell slots per level (index 0 = 1st). */
  slotsUsed: number[];
  pactUsed: number;
  /** Expended uses per resource id. */
  resourcesUsed: Record<string, number>;
  /** Buffs and debuffs on this character right now (spells cast on it, custom effects). derive() applies them. */
  effects?: ActiveEffect[];
  /** Current hit points; undefined = at the maximum. */
  hp?: number;
  tempHp: number;
  /** Spent hit dice per die ("d10": 1). */
  hitDiceUsed: Record<string, number>;
  deathSaves: { ok: number; fail: number };
  /** Condition ids (prone, grappled…). derive() applies the ones that stop movement. */
  conditions: string[];
  /** Exhaustion level 0–6; derive() applies its effects (PHB p. 291). */
  exhaustion: number;
  /** Name of the spell being concentrated on. */
  concentration?: string;
  /** Combat turn tracking (round, initiative, movement, action economy). */
  turn?: TurnState;
  /** Effects this character put on others (party members or enemies), so ending concentration can end them. */
  cast?: CastRecord[];
  /** Wild Shape in progress. */
  form?: WildShapeState;
  /** character_effects rows whose hit point bonus already raised current HP (Aid from a party member: once, not on every load). */
  hpGranted?: string[];
};

export type TurnState = { active: boolean; round: number; init?: number; moved: number; dash: number; difficult: boolean; action: boolean; bonus: boolean; reaction: boolean };
/** rowIds: character_effects rows created on party members' sheets for this cast. */
/** foes: monsters in the DM's combat tracker it was put on (ending it tells the tracker). */
export type CastRecord = { uid: string; name: string; targets: string[]; summary: string; concentration: boolean; rowIds?: string[]; foes?: Foe[] };
/** A monster in a running combat, as players see it (campaign_enemies). */
export type Foe = { encounter: string; uid: string; name: string };

/** One active buff/debuff: engine effects plus d20 dice (Bless) the sheet adds to rolls. */
export type ActiveEffect = {
  uid: string;
  name: string;
  /** Spell id when it comes from a spell. */
  spell?: string;
  /** Who applied it: "you" or a character's name. */
  from: string;
  effects: Effect[];
  dice?: { die: string; sign: 1 | -1; on: ("attack" | "save" | "check" | "initiative")[]; once?: boolean };
  concentration?: boolean;
  note?: string;
  /** Set on effects another character put on this one (row id in character_effects); not stored in CharacterData. */
  remoteId?: string;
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
  /** Familiars, steeds, a Beast Master's beast, mounts… */
  companions?: Companion[];
  coins: Coins;
  customAttacks: CustomAttack[];
  play: PlayState;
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
  customAttacks: [],
  play: { inspiration: false, slotsUsed: [], pactUsed: 0, resourcesUsed: {}, tempHp: 0, hitDiceUsed: {}, deathSaves: { ok: 0, fail: 0 }, conditions: [], exhaustion: 0 },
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
    spells: d.spells ?? {}, inventory: d.inventory ?? [], customAttacks: d.customAttacks ?? [],
    play: { ...base.play, ...d.play },
  };
}

export const classLevels = (c: CharacterData) => {
  const out: Record<string, number> = {};
  for (const l of c.levels) out[l.class] = (out[l.class] ?? 0) + 1;
  return out;
};
