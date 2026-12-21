import { z } from "zod";
import {
  Ability, Amount, Dice, DamageType, Id, Size, Skill, SourceRef, Text,
} from "./common.ts";
import { Effect } from "./effects.ts";

/** Shared base: every content entity is traceable to a printed page. */
const Base = z.object({
  id: Id,
  name: Text,
  source: SourceRef,
  /** Same rules text reprinted elsewhere (e.g. EEPC spells in XGE). */
  alsoIn: z.array(SourceRef).optional(),
});

export const Feature = z.object({
  id: Id,
  name: Text,
  /** Class/subclass level, or character level for races/feats. Omitted = from the start. */
  level: z.number().int().min(1).max(20).optional(),
  source: SourceRef,
  text: Text,
  effects: z.array(Effect).default([]),
  /** Tasha's optional class features are gated by a campaign toggle. */
  optional: z.boolean().optional(),
  /** Optional feature that replaces another (Tasha's "replaces Natural Explorer"). */
  replaces: Id.optional(),
});
export type Feature = z.infer<typeof Feature>;

// ---------------------------------------------------------------- Races

export const Race = Base.extend({
  size: Size,
  speed: z.number().int().positive(),
  /** Short flavour/description shown in the picker. */
  description: Text,
  traits: z.array(Feature),
  /** True when a subrace must be picked (dwarf, elf...). */
  subraceRequired: z.boolean(),
});
export type Race = z.infer<typeof Race>;

export const Subrace = Base.extend({
  race: Id,
  description: Text.optional(),
  traits: z.array(Feature),
  /** Variant human / SCAG half-elf variants replace parent traits by id. */
  replacesTraits: z.array(Id).optional(),
});
export type Subrace = z.infer<typeof Subrace>;

// ---------------------------------------------------------------- Equipment

const ItemRef = z.union([
  z.object({ item: Id, qty: z.number().int().positive().default(1) }),
  /** "any simple weapon", "a musical instrument", "an artisan's tools" */
  z.object({ anyOf: Id, qty: z.number().int().positive().default(1) }),
  /** coins, e.g. background starting gold */
  z.object({ coins: z.object({ cp: z.number().int().optional(), sp: z.number().int().optional(), gp: z.number().int().optional(), pp: z.number().int().optional() }) }),
  /** Things that aren't catalogue items: "a letter from a dead colleague" */
  z.object({ custom: Text, qty: z.number().int().positive().default(1) }),
]);

/** One line of starting equipment: pick exactly one of the bundles. */
export const EquipmentChoice = z.object({
  options: z.array(z.array(ItemRef).min(1)).min(1),
});

// ---------------------------------------------------------------- Classes

const Spellcasting = z.object({
  ability: Ability,
  progression: z.enum(["full", "half", "third", "pact", "artificer"]),
  /** prepared = cleric/druid/paladin; known = bard/sorc/ranger/warlock; spellbook = wizard */
  preparation: z.enum(["prepared", "known", "spellbook"]),
  /** For prepared casters, e.g. "mod.wis + classLevel" (minimum 1 handled by engine). */
  preparedFormula: z.string().optional(),
  cantripsKnown: z.array(z.number().int().nonnegative()).length(20).optional(),
  spellsKnown: z.array(z.number().int().nonnegative()).length(20).optional(),
  ritual: z.enum(["none", "prepared", "known", "spellbook"]),
  focus: z.string().optional(),
  /** Spell list id used for choices, normally the class id. */
  list: Id,
  /** Level the class/subclass starts casting at. */
  startsAt: z.number().int().min(1).max(20).default(1),
});

export const ClassLevel = z.object({
  level: z.number().int().min(1).max(20),
  /** Feature ids gained at this level, as listed in the class table. */
  features: z.array(Id),
  /** Extra class-table columns as printed (e.g. { "rages": 2, "rage-damage": "+2" }). */
  columns: z.record(z.string(), z.union([z.number(), z.string()])).default({}),
});

export const Class = Base.extend({
  description: Text,
  hitDie: z.union([z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
  primaryAbilities: z.array(Ability).min(1),
  savingThrows: z.array(Ability).length(2),
  /** Proficiencies when this is your first class. */
  proficiencies: z.array(Effect),
  equipment: z.array(EquipmentChoice),
  /** Alternative to packages, e.g. "5d4 x 10 gp". */
  startingGold: z.object({ dice: Dice, multiplier: z.number().int().positive() }),
  multiclass: z.object({
    /** All listed abilities must be >= 13; `anyOf` groups need one of them (fighter: STR or DEX). */
    requires: z.array(z.union([Ability, z.object({ anyOf: z.array(Ability).min(2) })])).min(1),
    proficiencies: z.array(Effect),
  }),
  spellcasting: Spellcasting.optional(),
  subclassTitle: Text,
  subclassLevel: z.number().int().min(1).max(3),
  levels: z.array(ClassLevel).length(20),
  features: z.array(Feature),
});
export type Class = z.infer<typeof Class>;

export const Subclass = Base.extend({
  class: Id,
  description: Text,
  features: z.array(Feature),
  spellcasting: Spellcasting.optional(),
});
export type Subclass = z.infer<typeof Subclass>;

/**
 * Features a later book adds to an existing class (Tasha's optional class features).
 * Each feature is `optional: true` (gated by the campaign toggle) and may name the
 * class feature it `replaces`.
 */
export const ClassFeatureAddition = Base.extend({
  class: Id,
  features: z.array(Feature).min(1),
});
export type ClassFeatureAddition = z.infer<typeof ClassFeatureAddition>;

/** Catalogues of pickable options: fighting styles, invocations, maneuvers, metamagic... */
export const OptionalFeature = Base.extend({
  category: Id,
  text: Text,
  /** Prose prerequisite as printed, plus a machine-checkable form when possible. */
  prerequisite: z.string().optional(),
  requires: z
    .object({
      level: z.number().int().optional(),
      spell: Id.optional(),
      feature: Id.optional(),
    })
    .optional(),
  effects: z.array(Effect).default([]),
});
export type OptionalFeature = z.infer<typeof OptionalFeature>;

// ---------------------------------------------------------------- Backgrounds

const D = z.object({ roll: z.number().int().positive(), text: Text });

export const Background = Base.extend({
  description: Text,
  grants: z.array(Effect),
  equipment: z.array(EquipmentChoice),
  feature: Feature,
  /** Extra roll tables, e.g. Criminal Specialty. */
  tables: z.array(z.object({ name: Text, die: z.string(), entries: z.array(D).min(1) })).default([]),
  characteristics: z.object({
    personalityTraits: z.array(D).min(1),
    ideals: z.array(D.extend({ alignment: z.string() })).min(1),
    bonds: z.array(D).min(1),
    flaws: z.array(D).min(1),
  }),
  /** Variant backgrounds (Spy, Gladiator...) are separate Backgrounds with `variantOf`. */
  variantOf: Id.optional(),
});
export type Background = z.infer<typeof Background>;

// ---------------------------------------------------------------- Feats

export const Feat = Base.extend({
  prerequisite: z.string().optional(),
  requires: z
    .object({
      abilities: z.array(z.object({ ability: Ability, min: z.number().int() })).optional(),
      /** "any one of these abilities >= min" (e.g. STR or DEX 13) */
      anyAbility: z.object({ abilities: z.array(Ability).min(2), min: z.number().int() }).optional(),
      /** Race or subrace ids ("elf", "elf/drow"); any one qualifies. */
      races: z.array(Id).optional(),
      /** Also qualifies: any race of this size (Squat Nimbleness: "Dwarf or a Small race"). */
      size: Size.optional(),
      proficiency: z.string().optional(),
      spellcasting: z.boolean().optional(),
    })
    .optional(),
  text: Text,
  effects: z.array(Effect),
  /** Can be taken more than once (Elemental Adept), each time with a different choice. */
  repeatable: z.boolean().optional(),
});
export type Feat = z.infer<typeof Feat>;

// ---------------------------------------------------------------- Spells

export const SCHOOLS = [
  "abjuration", "conjuration", "divination", "enchantment", "evocation",
  "illusion", "necromancy", "transmutation",
] as const;

export const Spell = Base.extend({
  level: z.number().int().min(0).max(9),
  school: z.enum(SCHOOLS),
  ritual: z.boolean(),
  castingTime: z.object({
    amount: z.number().int().positive(),
    unit: z.enum(["action", "bonus-action", "reaction", "minute", "hour"]),
    /** Reaction trigger text. */
    condition: z.string().optional(),
  }),
  range: z.object({
    kind: z.enum(["self", "touch", "ranged", "sight", "unlimited", "special"]),
    distance: z.number().positive().optional(),
    unit: z.enum(["feet", "miles"]).optional(),
    /** "self (15-foot cone)" */
    area: z.string().optional(),
  }),
  components: z.object({
    v: z.boolean(),
    s: z.boolean(),
    m: z
      .object({
        text: Text,
        costGp: z.number().positive().optional(),
        consumed: z.boolean().default(false),
      })
      .optional(),
  }),
  duration: z.object({
    kind: z.enum(["instantaneous", "timed", "until-dispelled", "until-dispelled-or-triggered", "special", "permanent"]),
    amount: z.number().int().positive().optional(),
    unit: z.enum(["round", "minute", "hour", "day"]).optional(),
    concentration: z.boolean(),
    /** "up to" phrasing */
    upTo: z.boolean().optional(),
    /** Printed wording when it doesn't reduce to one duration ("Instantaneous or 1 hour (see below)"); kind is then "special". */
    note: z.string().optional(),
  }),
  /** Class spell lists this spell is on, as printed in this source. */
  /** Empty for spells on no class list (GGR encode thoughts: Dimir guild spells only). */
  classes: z.array(Id),
  text: Text,
  higherLevels: Text.optional(),
});
export type Spell = z.infer<typeof Spell>;

/**
 * What a spell does to its target while it lasts, in engine terms, for the living sheet (one row per spell, id = spell id).
 * Mechanics only: the wording stays in the spell. `target: "self"` spells skip the target dialog.
 */
export const SpellEffect = z.object({
  id: Id,
  spell: Id,
  target: z.enum(["self", "creature"]),
  effects: z.array(Effect).default([]),
  /** A die added to (sign 1) or taken from (sign −1) d20 rolls: Bless, Bane, Guidance, Resistance. */
  dice: z.object({
    die: z.string().regex(/^\d+d\d+$/),
    sign: z.union([z.literal(1), z.literal(-1)]),
    /** "initiative" only for initiative rolls (Gift of Alacrity); "check" also covers initiative (a Dexterity check). */
    on: z.array(z.enum(["attack", "save", "check", "initiative"])).min(1),
    /** Used up by the first roll it applies to (Guidance, Resistance). */
    once: z.boolean().optional(),
  }).optional(),
  /** Temporary hit points on casting, e.g. "1d4 + 4", and the increase per slot level above the spell's. */
  tempHp: z.string().optional(),
  upcastTempHp: z.number().int().optional(),
  /** Extra hit point maximum per slot level above the spell's level (Aid). */
  upcastHpBonus: z.number().int().optional(),
  concentration: z.boolean(),
  /** Short summary of what the sheet doesn't compute, shown in the Buffs tab. */
  note: Text.optional(),
  source: SourceRef,
});
export type SpellEffect = z.infer<typeof SpellEffect>;

/**
 * A legendary creature's lair actions (initiative count 20, losing ties): one option per round. The numbers each option
 * states (a save, damage, an attack roll) let the tracker roll it, and the monster AI pick one when monsters act alone.
 */
export const Lair = z.object({
  id: Id,
  name: Text,
  /** The creatures whose lair this is. */
  monsters: z.array(Id).min(1),
  /** How often each option may be used ("can't use the same effect two rounds in a row"). */
  rule: Text,
  /** No repeat until every option was used (beholders). */
  cycle: z.boolean().optional(),
  /** A d20 roll first: lair actions only on this or higher (demilich: 11). */
  minRoll: z.number().int().min(2).max(20).optional(),
  options: z.array(z.object({
    text: Text,
    save: z.object({ ability: Ability, dc: z.number().int(), half: z.boolean() }).optional(),
    attack: z.object({ toHit: z.number().int() }).optional(),
    damage: z.array(z.object({ average: z.number().int(), dice: z.string(), type: DamageType })).optional(),
    /** The condition a failed save imposes (prone, restrained...). */
    condition: z.string().optional(),
    /** Who it reaches: one creature, an area (a few), or everyone in range. */
    reach: z.enum(["one", "area", "all"]).optional(),
  })).min(1),
  source: SourceRef,
});
export type Lair = z.infer<typeof Lair>;

/** A spell's damage or healing roll (living sheet: rolled from the cast toast, applied to chosen party members). */
const DamageDice = z.string().regex(/^\d+(d\d+)?( \+ \d+)?$/);
export const SpellDamage = z.object({
  id: Id,
  spell: Id,
  kind: z.enum(["damage", "healing"]),
  /** One roll; several parts add up (Flame Strike: 4d6 fire + 4d6 radiant). No type = the type the caster chooses. */
  parts: z.array(z.object({ dice: DamageDice, type: DamageType.optional(), mod: z.boolean().optional() })).min(1),
  /** The damage types the caster picks from for the parts with no type (Chromatic Orb: acid, cold, fire...). */
  types: z.array(DamageType).min(1).optional(),
  /** Healing: add the spellcasting ability modifier (Cure Wounds). */
  addMod: z.boolean().optional(),
  /** Healing that restores every hit point (Power Word Heal). */
  full: z.boolean().optional(),
  attack: z.enum(["melee", "ranged"]).optional(),
  save: z.object({ ability: z.enum(["str", "dex", "con", "int", "wis", "cha"]), half: z.boolean() }).optional(),
  /** Separate rolls: darts, rays, beams (Magic Missile 3, Scorching Ray 3, Eldritch Blast 1). */
  count: z.number().int().positive().optional(),
  /** Added per slot level above the spell's level ("every" = per that many levels: Spiritual Weapon 2). */
  upcast: z.object({ dice: DamageDice.optional(), count: z.number().int().positive().optional(), every: z.number().int().positive().optional() }).optional(),
  /** Cantrip growth at 5th, 11th and 17th level: more dice, or more beams (Eldritch Blast). */
  cantrip: z.enum(["dice", "count"]).optional(),
  /** "later": the dice are rolled after casting (a smite on the next hit, Hex, an aura at the start of a turn, a bonus-action attack). */
  when: z.enum(["later"]).optional(),
  /** Healing per point of damage rolled (Life Transference: twice the necrotic damage you take). */
  multiplier: z.number().int().positive().optional(),
  /** The printed sentence the numbers come from (the builder checks it is in the spell text). */
  check: Text,
  note: Text.optional(),
  source: SourceRef,
});
export type SpellDamage = z.infer<typeof SpellDamage>;

/** Later books add existing spells to class lists (XGE, TCE optional expanded lists). */
export const SpellListAddition = z.object({
  id: Id,
  list: Id,
  spells: z.array(Id).min(1),
  source: SourceRef,
  optional: z.boolean().default(false),
});

// ---------------------------------------------------------------- Items

export const WEAPON_PROPERTIES = [
  "ammunition", "finesse", "heavy", "light", "loading", "range", "reach",
  "special", "thrown", "two-handed", "versatile",
] as const;

export const Item = Base.extend({
  category: z.enum([
    "weapon", "armor", "shield", "adventuring-gear", "ammunition", "arcane-focus",
    "druidic-focus", "holy-symbol", "tool", "artisans-tools", "gaming-set",
    "musical-instrument", "pack", "mount", "vehicle", "trade-good", "other",
  ]),
  /** Cost in copper pieces (1 gp = 100). */
  costCp: z.number().nonnegative().optional(), // fractional for single pieces of bundled ammunition
  weightLb: z.number().nonnegative().optional(),
  text: z.string().optional(),
  weapon: z
    .object({
      category: z.enum(["simple", "martial"]),
      kind: z.enum(["melee", "ranged"]),
      damage: z.object({ dice: z.union([Dice, z.literal("1")]), type: DamageType }).optional(),
      versatile: Dice.optional(),
      properties: z.array(z.enum(WEAPON_PROPERTIES)),
      range: z.object({ normal: z.number().int(), long: z.number().int() }).optional(),
    })
    .optional(),
  armor: z
    .object({
      type: z.enum(["light", "medium", "heavy"]),
      baseAc: z.number().int(),
      /** null = full DEX, number = cap, 0 = no DEX */
      dexCap: z.number().int().nullable(),
      strength: z.number().int().optional(),
      stealthDisadvantage: z.boolean(),
    })
    .optional(),
  shield: z.object({ acBonus: z.number().int() }).optional(),
  /** Packs list their contents. */
  contents: z.array(z.object({ item: Id, qty: z.number().int().positive() })).optional(),
  /** Groups for "anyOf" equipment choices and proficiency ids. */
  tags: z.array(Id).default([]),
});
export type Item = z.infer<typeof Item>;

// ---------------------------------------------------------------- Magic items

export const RARITIES = ["common", "uncommon", "rare", "very rare", "legendary", "artifact", "varies"] as const;
export const Rarity = z.enum(RARITIES);
/** Magic bonus to the item's own attacks/damage (weapons), AC (armor/shields), or spell attacks/DCs (wands, rods). */
const MagicBonus = z.object({
  attackDamage: z.number().int().optional(),
  ac: z.number().int().optional(),
  spellAttackDc: z.number().int().optional(),
});
export const MagicItem = Base.extend({
  type: z.enum(["armor", "weapon", "wondrous", "potion", "ring", "rod", "scroll", "staff", "wand"]),
  /** Printed parenthetical: "any sword", "plate", "shield", "glaive". */
  subtype: z.string().optional(),
  /** Mundane items it can be: item ids or item tags (resolved by the app). Omitted = not tied to one. */
  baseItems: z.array(Id).optional(),
  rarity: Rarity,
  /** true, or the printed requirement ("by a cleric, druid, or paladin"). */
  attunement: z.union([z.boolean(), z.object({ by: z.string() })]),
  text: Text,
  /** Structured modifiers while carried/equipped (and attuned, if required). */
  effects: z.array(Effect).default([]),
  bonus: MagicBonus.optional(),
  /** "Rarity varies" items: +1/+2/+3 or other tiers, each with its own rarity. */
  variants: z.array(z.object({
    id: Id, name: Text, rarity: Rarity, bonus: MagicBonus.optional(), effects: z.array(Effect).default([]),
  })).optional(),
  charges: z.object({ max: Amount, recharge: z.string() }).optional(),
  tables: z.array(z.object({ name: Text, columns: z.array(z.string()).min(2), rows: z.array(z.array(z.string())).min(1) })).default([]),
  cursed: z.boolean().optional(),
  /** Printed weight ("The bag weighs 15 pounds"); otherwise the base item's weight counts. */
  weightLb: z.number().nonnegative().optional(),
  /** Extradimensional storage (Bag of Holding): what's inside doesn't add to the carried weight. */
  container: z.object({ capacityLb: z.number().positive().optional(), weightless: z.literal(true) }).optional(),
});
export type MagicItem = z.infer<typeof MagicItem>;

// ---------------------------------------------------------------- Monsters

export const CREATURE_TYPES = [
  "aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant",
  "humanoid", "monstrosity", "ooze", "plant", "undead",
] as const;
export const CreatureType = z.enum(CREATURE_TYPES);

/** "Recharge 5-6", "3/Day", "Recharges after a Short or Long Rest", "Costs 2 Actions". */
const Usage = z.object({
  /** Lowest d6 roll that recharges it (5 for "Recharge 5-6"). */
  recharge: z.number().int().min(2).max(6).optional(),
  perDay: z.number().int().positive().optional(),
  rest: z.enum(["short-rest", "long-rest"]).optional(),
  /** Legendary action cost. */
  cost: z.number().int().min(2).optional(),
  /** Anything else printed in the parentheses ("Humanoid or Bear Form Only"). */
  note: z.string().optional(),
});
const Damage = z.object({ average: z.number().int().nonnegative(), dice: z.string().optional(), type: DamageType });
export const MonsterAttack = z.object({
  kind: z.enum(["melee-weapon", "ranged-weapon", "melee-or-ranged-weapon", "melee-spell", "ranged-spell", "melee-or-ranged-spell"]),
  toHit: z.number().int(),
  reach: z.number().int().nonnegative().optional(),
  range: z.object({ normal: z.number().int().positive(), long: z.number().int().positive().optional() }).optional(),
  target: z.string(),
  /** First damage roll(s) of the Hit: line; riders and alternatives stay in the text. */
  damage: z.array(Damage).default([]),
});
export const StatEntry = z.object({
  name: Text,
  text: Text,
  usage: Usage.optional(),
  attack: MonsterAttack.optional(),
  /** The first saving throw the entry calls for, with the damage printed with it (data/scripts/build/mm-post.mjs). */
  save: z.object({ ability: Ability, dc: z.number().int().positive(), damage: z.array(Damage).optional(), half: z.boolean().optional() }).optional(),
  /** Entries that only apply to one printed variant ("Type 1" of the yuan-ti malison's "Actions for Type 1"). */
  variant: z.string().optional(),
});
export type StatEntry = z.infer<typeof StatEntry>;
/** Damage resistance/immunity/vulnerability groups: "bludgeoning, piercing, and slashing from nonmagical attacks". */
const DamageGroup = z.object({ types: z.array(DamageType).min(1), note: z.string().optional() });

export const ENVIRONMENTS = ["arctic", "coastal", "desert", "forest", "grassland", "hill", "mountain", "swamp", "underdark", "underwater", "urban"] as const;
export const Monster = Base.extend({
  size: Size,
  /** Swarms: "Medium swarm of Tiny beasts" → size medium, swarmOf tiny. */
  swarmOf: Size.optional(),
  type: CreatureType,
  /** Parenthesised subtypes: "goblinoid", "shapechanger", "any race". */
  tags: z.array(z.string()).default([]),
  alignment: z.string(),
  /** "12 (15 with mage armor)" → two entries. */
  ac: z.array(z.object({ value: z.number().int(), note: z.string().optional() })).min(1),
  hp: z.object({ average: z.number().int().positive(), formula: z.string().optional() }),
  speed: z.object({
    walk: z.number().int().nonnegative(),
    fly: z.number().int().positive().optional(),
    swim: z.number().int().positive().optional(),
    climb: z.number().int().positive().optional(),
    burrow: z.number().int().positive().optional(),
    hover: z.boolean().optional(),
    /** Form-dependent or other printed remarks. */
    note: z.string().optional(),
  }),
  abilities: z.object({ str: z.number().int(), dex: z.number().int(), con: z.number().int(), int: z.number().int(), wis: z.number().int(), cha: z.number().int() }),
  saves: z.partialRecord(Ability, z.number().int()).default({}),
  skills: z.partialRecord(Skill, z.number().int()).default({}),
  /** Printed remark on skills: "+6 in dim light or darkness". */
  skillsNote: z.string().optional(),
  vulnerabilities: z.array(DamageGroup).default([]),
  resistances: z.array(DamageGroup).default([]),
  immunities: z.array(DamageGroup).default([]),
  conditionImmunities: z.array(z.string()).default([]),
  senses: z.object({
    blindsight: z.number().int().positive().optional(),
    darkvision: z.number().int().positive().optional(),
    tremorsense: z.number().int().positive().optional(),
    truesight: z.number().int().positive().optional(),
    note: z.string().optional(),
    passivePerception: z.number().int(),
  }),
  /** As printed; "—" when none. */
  languages: z.string(),
  /** 0.125, 0.25, 0.5, 1 … 30. */
  cr: z.number().nonnegative(),
  xp: z.number().int().nonnegative(),
  /** Printed alternative challenge ("2 (450 XP) for a green, blue, indigo, or violet faerie dragon"). */
  crNote: z.string().optional(),
  traits: z.array(StatEntry).default([]),
  actions: z.array(StatEntry).default([]),
  reactions: z.array(StatEntry).default([]),
  legendary: z.object({ count: z.number().int().positive(), text: Text, actions: z.array(StatEntry).min(1) }).optional(),
  /** The book entry it is printed under ("Dragons, Red", "Goblins"), for grouping. */
  group: z.string().optional(),
  /** DMG Appendix B "Monsters by Environment". */
  environments: z.array(z.enum(ENVIRONMENTS)).default([]),
});
export type Monster = z.infer<typeof Monster>;

// ---------------------------------------------------------------- Tables (treasure, encounter building, artifact properties)

/** "4d6 × 100" = { dice: "4d6", multiplier: 100 }; a fixed number = { count }. */
const Quantity = z.union([
  z.object({ dice: Dice, multiplier: z.number().int().positive().optional() }),
  z.object({ count: z.number().int().positive() }),
]);
const COIN = z.enum(["cp", "sp", "ep", "gp", "pp"]);
/** A row's link to an item: parent item id, the variant rolled (armor-plus-1) and any printed detail ("chain mail"). */
const RowItemRef = z.object({ id: Id, variant: Id.optional(), detail: z.string().optional() });
const rowFields = {
  /** Printed roll range; d100 "00" is 100. Absent on reference tables (XP thresholds). */
  min: z.number().int().nonnegative().optional(),
  max: z.number().int().nonnegative().optional(),
  /** The row as printed, one string per column after the roll column. */
  cells: z.array(z.string()).min(1),
  item: RowItemRef.optional(),
  coins: z.partialRecord(COIN, Quantity).optional(),
  gems: z.object({ qty: Quantity, value: z.number().int().positive() }).optional(),
  art: z.object({ qty: Quantity, value: z.number().int().positive() }).optional(),
  /** "Roll 1d6 times on Magic Item Table B". */
  magicItems: z.array(z.object({ qty: Quantity, table: Id })).optional(),
  /** Tables the row says to roll on next ("Roll on the Tragedies table"), XGE life tables. */
  next: z.array(Id).optional(),
  /** XGE life tables: gp added to starting funds ("an extra 2d6 gp"); with a save, only when that save fails. */
  gold: z.object({ dice: z.string().regex(/^\d+d\d+( \+ \d+)?$/), save: z.object({ ability: Ability, dc: z.number().int().positive() }).optional() }).optional(),
};
const LeafRow = z.object(rowFields);
const TableRow = z.object({ ...rowFields, sub: z.object({ die: z.string(), rows: z.array(LeafRow).min(1) }).optional() });
export const RollTable = Base.extend({
  category: z.enum(["magic-items", "treasure-individual", "treasure-hoard", "gems", "art-objects", "artifact-properties", "encounter", "life"]),
  /** "d100", "d12"; absent on reference tables. */
  die: z.string().optional(),
  /** Column headers after the roll column. */
  columns: z.array(z.string()).min(1),
  rows: z.array(TableRow).min(1),
  /** Treasure hoards: coins rolled once regardless of the d100 row. */
  coins: z.partialRecord(COIN, Quantity).optional(),
  /** Challenge range a treasure table is for. */
  cr: z.object({ min: z.number().min(0), max: z.number().min(0).optional() }).optional(),
});
export type RollTable = z.infer<typeof RollTable>;

// ---------------------------------------------------------------- Character names (PHB race "Names" sections)

/** any = given names for either gender (kenku, lizardfolk, tortle); epithet = a title after the name (orc "Skull Cleaver"). */
export const NameKind = z.enum(["male", "female", "any", "family", "child", "nickname", "virtue", "epithet"]);
export const NameList = Base.extend({
  /** Race id the names belong to ("dwarf", "human"). */
  race: Id,
  /** Human ethnic group ("Calishite"), when a race has several naming cultures. */
  group: z.string().optional(),
  lists: z.array(z.object({ kind: NameKind, names: z.array(z.string().min(1)).min(1) })),
  /** Family/clan name comes before the given name (dragonborn, Shou). */
  familyFirst: z.boolean().optional(),
  /** Races whose names this race also uses ("Half-elves use either human or elven naming conventions"). */
  alsoUse: z.array(Id).optional(),
  /** Only for this subrace (githyanki or githzerai names). */
  subrace: Id.optional(),
  /** The nickname is always part of the full name, unquoted (goliath: birth name, nickname, clan name). */
  alwaysNickname: z.boolean().optional(),
});
export type NameList = z.infer<typeof NameList>;

// ---------------------------------------------------------------- Adventures (keyed encounters, random tables, maps)

/** Monsters in one keyed area: an id from any book's monsters, how many, and a printed name or hit points for named ones. */
export const AdventureGroup = z.object({
  monster: Id,
  count: z.number().int().positive(),
  /** "Klarg", "Yeemik": the one creature's own name (count 1). */
  name: z.string().optional(),
  /** Printed hit points that replace the stat block's ("a leader with 12 hit points"). */
  hp: z.number().int().positive().optional(),
});
export type AdventureGroup = z.infer<typeof AdventureGroup>;
export const AdventureArea = z.object({
  /** Map key as printed ("1", "8"); absent for unkeyed scenes (the goblin ambush). */
  key: z.string().optional(),
  name: Text,
  page: z.number().int().positive(),
  groups: z.array(AdventureGroup).default([]),
  /** A short DM reminder: who joins later, who flees, traps. */
  note: z.string().optional(),
});
export type AdventureArea = z.infer<typeof AdventureArea>;
export const AdventureLocation = z.object({
  id: Id,
  name: Text,
  /** The adventure part it belongs to ("Part 1: Goblin Arrows"). */
  part: Text,
  page: z.number().int().positive(),
  /** The map of this location, by AdventureMap id. */
  map: Id.optional(),
  areas: z.array(AdventureArea).min(1),
});
/** One kind of monster in a random encounter row: how many to roll ("1d4 + 1" as "1d4+1"). */
export const AdventureRollGroup = z.object({ monster: Id, dice: z.string(), name: z.string().optional() });
/** A random encounter table: each row rolls numbers of one or more kinds of monster (or none: "None", a battlefield). */
export const AdventureTable = z.object({
  id: Id,
  name: Text,
  page: z.number().int().positive(),
  die: z.string(),
  /** When to roll ("Once during the day and once at night: d20, 17–20 = encounter"). */
  note: z.string().optional(),
  rows: z.array(z.object({
    min: z.number().int().positive(), max: z.number().int().positive(), label: Text,
    groups: z.array(AdventureRollGroup).default([]),
    /** What the row's encounter is about, briefly (friendly elves, a battlefield). */
    note: z.string().optional(),
  })).min(1),
});
export type AdventureTable = z.infer<typeof AdventureTable>;
/** A map cropped from the page scan, stored in the private "adventure-maps" bucket at {book}/{id}.webp. */
export const AdventureMap = z.object({
  id: Id,
  name: Text,
  page: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type AdventureMap = z.infer<typeof AdventureMap>;
export const Adventure = Base.extend({
  /** "Characters level 1–5". */
  levels: z.string().optional(),
  locations: z.array(AdventureLocation).min(1),
  tables: z.array(AdventureTable).default([]),
  maps: z.array(AdventureMap).default([]),
});
export type Adventure = z.infer<typeof Adventure>;

/**
 * How an adventure flows (AI DM step 5), per book in the "flows" collection, id = the adventure's id: chapters with their
 * level range and goal, every location's scenes (keyed map areas and named places) with the read-aloud text, the links
 * between scenes, exits to other locations, quests and the story flags that mark progress. engine/src/flow.ts runs it.
 */
export const FlowExit = z.object({
  location: Id, scene: z.string().optional(), label: z.string().optional(),
  /** Flags the party needs first (knowing where the castle is). */
  requires: z.array(Id).optional(),
});
export type FlowExit = z.infer<typeof FlowExit>;
export const FlowScene = z.object({
  /** The map key ("3") or a slug for a named place ("stonehill-inn"). */
  key: z.string().min(1),
  name: Text,
  page: z.number().int().positive(),
  /** Boxed text to read aloud, in order. */
  readAloud: z.array(z.string()).default([]),
  /** Scene keys in the same location reachable from here (from "area N" in the text, or the map). */
  links: z.array(z.string()).default([]),
  exits: z.array(FlowExit).default([]),
  /** Flags this scene marks once the DM resolves it (an encounter won, a prisoner freed). */
  sets: z.array(Id).default([]),
  /** A short DM reminder in our own words: what matters here for the story. */
  note: z.string().optional(),
  holy: z.boolean().optional(),
  rest: z.boolean().optional(),
  /** The adventure's areas (encounters) played here when their names differ from the scene's. */
  areas: z.array(z.string()).optional(),
});
export type FlowScene = z.infer<typeof FlowScene>;
/** Where a printed label sits on one of the adventure's maps (fractions of the image, 0..1 from the top left). */
export const MapPin = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
/** A location's own map (the adventure's maps[].id) with a pin for each keyed area; an area may be printed twice. */
export const FlowMap = z.object({ map: Id, pins: z.array(MapPin.extend({ scene: z.string() })).default([]) });
export type FlowMap = z.infer<typeof FlowMap>;
export const FlowLocation = z.object({
  id: Id,
  name: Text,
  page: z.number().int().positive(),
  chapter: Id,
  /** The location's opening read-aloud text. */
  intro: z.array(z.string()).default([]),
  /** Where the party usually comes in. */
  start: z.string().optional(),
  scenes: z.array(FlowScene).default([]),
  exits: z.array(FlowExit).default([]),
  /** A temple or shrine (the fate system's "holy place" beat). */
  holy: z.boolean().optional(),
  /** A safe place for a long rest (a town, an inn). */
  rest: z.boolean().optional(),
  map: FlowMap.optional(),
  /** More map sheets for the location (other floors), pinned like map. */
  sheets: z.array(FlowMap).optional(),
});
export type FlowLocation = z.infer<typeof FlowLocation>;
export const FlowQuest = z.object({
  id: Id,
  name: Text,
  page: z.number().int().positive(),
  giver: Text,
  /** Where it is given (location, scene). */
  from: FlowExit,
  /** Where it leads. */
  to: z.array(Id).default([]),
  reward: z.string().optional(),
  /** Flags needed before it's offered. */
  requires: z.array(Id).default([]),
  /** The flag that completes it. */
  done: Id,
  side: z.boolean().optional(),
  summary: Text,
});
export type FlowQuest = z.infer<typeof FlowQuest>;
export const FlowFlag = z.object({ id: Id, name: Text, page: z.number().int().positive().optional() });
export const FlowChapter = z.object({
  id: Id,
  name: Text,
  page: z.number().int().positive(),
  /** The party's level coming in and going out. */
  levels: z.tuple([z.number().int().min(1).max(20), z.number().int().min(1).max(20)]),
  /** The chapter's goal, in our own words. */
  goal: Text,
  locations: z.array(Id).min(1),
  /** Every one of these flags ends the chapter. */
  done: z.array(Id).min(1),
  next: Id.optional(),
});
export type FlowChapter = z.infer<typeof FlowChapter>;
export const AdventureFlow = Base.extend({
  start: FlowExit,
  chapters: z.array(FlowChapter).min(1),
  locations: z.array(FlowLocation).min(1),
  quests: z.array(FlowQuest).default([]),
  flags: z.array(FlowFlag).default([]),
  /** The region map with a pin per location (travel). */
  region: z.object({ map: Id, pins: z.array(MapPin.extend({ location: Id })).default([]) }).optional(),
});
export type AdventureFlow = z.infer<typeof AdventureFlow>;
