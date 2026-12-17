import { z } from "zod";
import {
  Ability, Amount, Condition, DamageType, Formula, Id, Recharge, Skill, Text, choiceOf,
} from "./common.ts";

/**
 * Structured mechanics. Anything the engine must compute is an Effect;
 * everything else stays in the feature's prose. When in doubt, keep prose
 * and add a `note` effect — never invent mechanics the book doesn't state.
 */

const ProficiencyCategory = z.enum(["skill", "save", "armor", "weapon", "tool", "language", "skill-or-tool"]);

export const Effect = z.discriminatedUnion("type", [
  /** +N to a fixed ability, or choose abilities (e.g. half-elf: +1 to two others). */
  z.object({ type: z.literal("ability-bonus"), ability: Ability, bonus: z.number().int() }),
  z.object({
    type: z.literal("ability-bonus-choice"),
    choose: z.number().int().positive(),
    bonus: z.number().int(),
    from: z.union([z.array(Ability).min(1), z.literal("any")]),
    /** e.g. half-elf "other than Charisma" */
    exclude: z.array(Ability).optional(),
  }),
  /** Ability Score Improvement: +2 to one or +1 to two, max 20 (or feat instead). */
  z.object({ type: z.literal("asi"), allowFeat: z.boolean().default(true) }),
  /** Raise a score cap, e.g. barbarian Primal Champion. */
  z.object({ type: z.literal("ability-max"), ability: Ability, max: z.number().int() }),
  /** Score becomes `value` unless already higher (Gauntlets of Ogre Power, Headband of Intellect, belts). */
  z.object({ type: z.literal("ability-set"), ability: Ability, value: z.number().int() }),

  z.object({
    type: z.literal("proficiency"),
    category: ProficiencyCategory,
    /** Skill ids, ability ids (saves), or item/category ids ("light", "simple", "thieves-tools", "elvish"). */
    ids: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal("proficiency-choice"),
    category: ProficiencyCategory,
    choose: z.number().int().positive(),
    /** "any" = any of the category; otherwise listed ids (may include groups like "artisans-tools"). */
    from: z.union([z.array(z.string().min(1)).min(1), z.literal("any")]),
  }),
  z.object({
    type: z.literal("expertise"),
    choose: z.number().int().positive(),
    /** Usually any skill you're proficient in; some add thieves' tools. */
    from: z.union([z.literal("proficient-skills"), z.array(z.string().min(1)).min(1)]),
  }),
  /** Jack of All Trades / Remarkable Athlete style partial proficiency. */
  z.object({
    type: z.literal("half-proficiency"),
    appliesTo: z.enum(["ability-checks", "str-dex-con-checks", "initiative"]),
    roundUp: z.boolean().default(false),
  }),

  z.object({
    type: z.literal("speed"),
    mode: z.enum(["walk", "fly", "swim", "climb", "burrow"]),
    /** Absolute speed, "walk" = equal to walking speed, or a bonus. */
    value: z.union([
      z.number().int(),
      z.literal("walk"),
      /** Scales with class level (monk Unarmored Movement). */
      z.object({ byLevel: z.array(z.number().int()).length(20) }),
    ]),
    kind: z.enum(["set", "bonus"]).default("set"),
    /** e.g. "not wearing heavy armor" */
    condition: z.string().optional(),
  }),
  /** Dwarf: speed not reduced by heavy armor. */
  z.object({ type: z.literal("ignore-heavy-armor-speed-penalty") }),
  z.object({
    type: z.literal("sense"),
    sense: z.enum(["darkvision", "blindsight", "tremorsense", "truesight"]),
    range: z.number().int().positive(),
    /** "bonus" adds to existing (e.g. +30 ft), "set" means at least this range. */
    kind: z.enum(["set", "bonus"]).default("set"),
  }),

  z.object({
    type: z.enum(["resistance", "immunity", "vulnerability"]),
    damage: z.array(DamageType).min(1),
    condition: z.string().optional(),
  }),
  z.object({ type: z.literal("condition-immunity"), conditions: z.array(Condition).min(1) }),
  /** Display-only advantage/disadvantage, listed under ADVANTAGES on the sheet. */
  z.object({
    type: z.enum(["advantage", "disadvantage"]),
    on: Text,
  }),

  /** Extra max HP: per character level (hill dwarf, Tough), per class level, or flat. */
  z.object({
    type: z.literal("hp-bonus"),
    per: z.enum(["level", "class-level", "flat"]),
    value: z.number().int(),
  }),
  /** Base AC alternatives; the engine picks the best applicable one. */
  z.object({
    type: z.literal("ac-base"),
    formula: Formula,
    /** Unarmored Defense etc. */
    requires: z.enum(["no-armor", "no-armor-no-shield", "any"]).default("no-armor"),
  }),
  z.object({
    type: z.literal("ac-bonus"),
    value: z.number().int(),
    condition: z.string().optional(),
  }),
  /** AC can't be lower than this, whatever armor is worn (Barkskin). */
  z.object({ type: z.literal("ac-min"), value: z.number().int() }),
  /** Every speed multiplied (Haste ×2, Slow ×0.5). */
  z.object({ type: z.literal("speed-multiplier"), factor: z.number().positive() }),
  z.object({
    type: z.literal("bonus"),
    target: z.enum([
      "attack", "melee-attack", "ranged-attack", "damage", "melee-damage", "ranged-damage",
      "save", "ability-check", "initiative", "spell-attack", "spell-dc", "passive-perception",
      "passive-investigation",
    ]),
    value: z.union([z.number().int(), Formula]),
    condition: z.string().optional(),
    /** Only saves / checks of this ability (Slow: −2 to Dexterity saving throws). */
    ability: Ability.optional(),
  }),

  /** A limited-use pool: Rage, Ki, Bardic Inspiration, racial breath weapon... */
  z.object({
    type: z.literal("resource"),
    id: Id,
    name: Text,
    uses: Amount,
    recharge: Recharge,
    /** Some recharge partly on short rest (e.g. Arcane Recovery is its own thing; Hit Dice regain half). */
    shortRestRegain: Amount.optional(),
    /** Die size the pool scales with, if any (Bardic Inspiration d6→d12). */
    die: z.union([z.string(), z.object({ byLevel: z.array(z.string().nullable()).length(20) })]).optional(),
  }),
  /** Innate/always-known spells from races, feats, subclasses. */
  z.object({
    type: z.literal("spell"),
    spell: Id,
    /** Minimum character (race/feat) or class (subclass) level to gain it. */
    minLevel: z.number().int().min(1).max(20).default(1),
    /** "choose-int-wis-cha": the mental ability the same feat raised (Fey Touched, Telepathic). */
    ability: z.union([Ability, z.literal("class"), z.literal("choose-int-wis-cha")]).optional(),
    /** "at-will", "prepared" (always prepared, doesn't count), or per-rest uses. */
    usage: z.enum(["at-will", "known", "spellbook", "always-prepared", "per-rest", "ritual-only"]),
    recharge: Recharge.optional(),
    castLevel: z.number().int().min(1).max(9).optional(),
  }),
  z.object({
    type: z.literal("spell-choice"),
    choose: z.number().int().positive(),
    /** Spell list id(s) to choose from, plus filters. */
    lists: z.array(Id).min(1),
    level: z.union([z.number().int().min(0).max(9), z.literal("any-castable")]),
    school: z.array(z.string()).optional(),
    ability: z.union([Ability, z.literal("class"), z.literal("choose-int-wis-cha")]).optional(),
    usage: z.enum(["at-will", "known", "always-prepared", "per-rest", "spellbook", "ritual-only"]),
    recharge: Recharge.optional(),
    /** Only spells with the ritual tag (Ritual Caster, Book of Ancient Secrets). */
    ritual: z.boolean().optional(),
    /** Only spells that require an attack roll (Spell Sniper). */
    attackRoll: z.boolean().optional(),
  }),
  /** Adds spells to your class's list for choices (warlock patron expanded spells). */
  z.object({
    type: z.literal("spell-list-add"),
    list: Id,
    spells: z.array(Id).min(1),
  }),
  /** Pick from a catalogue of options (fighting styles, invocations, maneuvers, metamagic...). */
  z.object({
    type: z.literal("option-pick"),
    category: Id,
    count: Amount,
    /** May the picks be swapped on level-up? */
    replaceOnLevelUp: z.boolean().default(false),
    /** Restrict to these option ids (e.g. paladin fighting styles). */
    only: z.array(Id).optional(),
  }),
  /** Extra attack, crit range etc. that the attack calculator needs. */
  z.object({ type: z.literal("extra-attack"), attacks: z.number().int().min(2) }),
  z.object({ type: z.literal("crit-range"), min: z.number().int().min(15).max(20) }),

  /** Changes when an existing resource recharges (Font of Inspiration, etc.). */
  z.object({ type: z.literal("resource-recharge"), resource: Id, recharge: Recharge }),

  /** Gain a feat (variant human, some backgrounds/races in later books). */
  z.object({ type: z.literal("feat-choice"), count: z.number().int().positive().default(1) }),

  /**
   * A usable action surfaced in the sheet's Actions list (breath weapon, Second Wind...).
   * Damage may scale by character level (races/feats) or class level (class features).
   */
  z.object({
    type: z.literal("action"),
    id: Id,
    name: Text,
    activation: z.enum(["action", "bonus-action", "reaction", "free", "special"]),
    save: z.object({ ability: Ability, dc: Formula }).optional(),
    attack: z.object({ bonus: Formula }).optional(),
    damage: z
      .object({
        dice: z.union([z.string(), z.object({ byLevel: z.array(z.string().nullable()).length(20) })]),
        type: DamageType.optional(),
        bonus: Formula.optional(),
        onSave: z.enum(["half", "none"]).optional(),
      })
      .optional(),
    healing: z.object({ dice: z.string().optional(), bonus: Formula.optional() }).optional(),
    area: z.string().optional(),
    /** Resource id consumed on use. */
    uses: Id.optional(),
  }),

  /**
   * A named one-time pick whose options carry their own effects
   * (Draconic Ancestry, Totem Spirit, Hunter's Prey...).
   */
  z.object({
    type: z.literal("choice"),
    id: Id,
    name: Text,
    choose: z.number().int().positive().default(1),
    get options() {
      return z
        .array(z.object({ id: Id, name: Text, text: z.string().optional(), effects: z.array(Effect) }))
        .min(2);
    },
  }),

  /** Prose-only mechanic worth surfacing on the sheet (shown, never computed). */
  z.object({ type: z.literal("note"), text: Text }),
]);
export type Effect = z.infer<typeof Effect>;

export const ProficiencyChoice = choiceOf(Skill);
