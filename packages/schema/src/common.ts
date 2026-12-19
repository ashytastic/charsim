import { z } from "zod";
import { isValidFormula } from "./formula.ts";

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export const Ability = z.enum(ABILITIES);
export type Ability = z.infer<typeof Ability>;

export const SKILLS = [
  "acrobatics", "animal-handling", "arcana", "athletics", "deception", "history",
  "insight", "intimidation", "investigation", "medicine", "nature", "perception",
  "performance", "persuasion", "religion", "sleight-of-hand", "stealth", "survival",
] as const;
export const Skill = z.enum(SKILLS);
export type Skill = z.infer<typeof Skill>;

export const SKILL_ABILITY: Record<Skill, Ability> = {
  acrobatics: "dex", "animal-handling": "wis", arcana: "int", athletics: "str",
  deception: "cha", history: "int", insight: "wis", intimidation: "cha",
  investigation: "int", medicine: "wis", nature: "int", perception: "wis",
  performance: "cha", persuasion: "cha", religion: "int", "sleight-of-hand": "dex",
  stealth: "dex", survival: "wis",
};

export const DAMAGE_TYPES = [
  "acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic",
  "piercing", "poison", "psychic", "radiant", "slashing", "thunder",
] as const;
export const DamageType = z.enum(DAMAGE_TYPES);

export const CONDITIONS = [
  "blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled",
  "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone",
  "restrained", "stunned", "unconscious",
] as const;
export const Condition = z.enum(CONDITIONS);

/** Abbreviations follow common community usage. */
export const BOOKS = [
  "PHB", "XGE", "TCE", "VGM", "MTF", "SCAG", "EEPC", "DMG", "MM",
  "ERLW", "WGE", "GGR", "TTP", "EGW",
  "HOMEBREW", "UA",
  // published adventures (5e/Campaign): keyed encounters, random tables, their own stat blocks, maps
  "LMOP", "HOTDQ", "ROT", "SKT", "TOA", "WDH", "IDROTF",
] as const;
export const ADVENTURE_BOOKS: readonly string[] = ["LMOP", "HOTDQ", "ROT", "SKT", "TOA", "WDH", "IDROTF"];
export const Book = z.enum(BOOKS);
export type Book = z.infer<typeof Book>;

/** Printed page number in the physical book (not the PDF page index). */
export const SourceRef = z.object({
  book: Book,
  page: z.number().int().positive(),
});
export type SourceRef = z.infer<typeof SourceRef>;

/** kebab-case slug, optionally namespaced with "/" (e.g. "dwarf/hill-dwarf"). */
export const Id = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/, "id must be kebab-case, '/'-namespaced");

/** Markdown text. Must be non-empty after trimming. */
export const Text = z.string().trim().min(1);

/** A checked arithmetic expression, see formula.ts for the grammar. */
export const Formula = z.string().refine(isValidFormula, { message: "invalid formula" });

/** A number, a formula, or a per-level table (index 0 = level 1, length 20). */
export const Amount = z.union([
  z.number(),
  Formula,
  z.object({ byLevel: z.array(z.number().nullable()).length(20) }),
]);

export const Dice = z.string().regex(/^\d+d(4|6|8|10|12|20|100)$/, "dice like 2d6");

/** "choose N from these" — `from: "any"` means any of the category. */
export function choiceOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    choose: z.number().int().positive(),
    from: z.union([z.array(item).min(1), z.literal("any")]),
  });
}

export const Size = z.enum(["tiny", "small", "medium", "large", "huge", "gargantuan"]);

export const Recharge = z.enum(["short-rest", "long-rest", "dawn", "dusk", "turn", "none"]);
export type Recharge = z.infer<typeof Recharge>;
