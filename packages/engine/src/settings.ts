import type { Book } from "@cs/schema";
import { TACTIC_FEATURES, type Tactics } from "./ai.ts";

export type AbilityMethod = "point-buy" | "standard-array" | "rolled" | "manual";
export type HpMethod = "average" | "roll" | "either";

/** Stored in campaigns.settings (jsonb). Missing keys fall back to DEFAULT_SETTINGS. */
export type CampaignSettings = {
  /** Allowed sourcebooks. PHB is always allowed. Empty = all. */
  books: Book[];
  abilityMethods: AbilityMethod[];
  feats: boolean;
  multiclassing: boolean;
  variantHuman: boolean;
  /** Tasha's "Customizing Your Origin" (TCE p. 7–8). */
  customOrigin: boolean;
  /** Tasha's optional class features and expanded spell lists. */
  optionalClassFeatures: boolean;
  encumbrance: "none" | "standard" | "variant";
  advancement: "xp" | "milestone";
  startingLevel: number;
  startingEquipment: "packages" | "gold" | "either";
  hpMethod: HpMethod;
  /** The published adventure being played (an adventures id, e.g. "lost-mine-of-phandelver"): its encounters and maps. */
  adventure?: string;
  /** Battle grid diagonals (DMG p. 252): "5" every diagonal 5 ft (PHB p. 192), "5-10" alternating 5 and 10 ft. */
  diagonals: "5" | "5-10";
  /** The monster AI's leniency (engine ai.ts): "off" plays to win, "gentle" spares downed and nearly-down characters, "kind" also holds back big abilities. */
  leniency: "off" | "gentle" | "kind";
  /** What the monster AI learned from the DM's picks (engine learnTactics): a weight per tactic feature, ±6. */
  tactics?: Tactics;
};

export const DEFAULT_SETTINGS: CampaignSettings = {
  books: [],
  abilityMethods: ["point-buy", "standard-array", "rolled"],
  feats: true,
  multiclassing: true,
  variantHuman: true,
  customOrigin: false,
  optionalClassFeatures: false,
  encumbrance: "none",
  advancement: "milestone",
  startingLevel: 1,
  startingEquipment: "either",
  hpMethod: "either",
  diagonals: "5",
  leniency: "gentle",
};

export function normalizeSettings(raw: unknown): CampaignSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<CampaignSettings>;
  const merged = { ...DEFAULT_SETTINGS, ...s };
  merged.startingLevel = Math.min(20, Math.max(1, Math.round(Number(merged.startingLevel) || 1)));
  if (!Array.isArray(merged.abilityMethods) || merged.abilityMethods.length === 0) merged.abilityMethods = DEFAULT_SETTINGS.abilityMethods;
  if (!Array.isArray(merged.books)) merged.books = [];
  if (merged.diagonals !== "5-10") merged.diagonals = "5";
  if (!["off", "gentle", "kind"].includes(merged.leniency)) merged.leniency = "gentle";
  const t = (merged.tactics && typeof merged.tactics === "object" ? merged.tactics : {}) as Record<string, unknown>;
  merged.tactics = Object.fromEntries(TACTIC_FEATURES.flatMap((f) => (typeof t[f] === "number" && Number.isFinite(t[f]) ? [[f, Math.max(-6, Math.min(6, t[f] as number))]] : [])));
  return merged;
}

/** Content rows use lowercase book codes ("dmg"), settings may hold either case: compare case-insensitively. */
export const bookAllowed = (s: CampaignSettings, book: string) => {
  const b = book.toUpperCase();
  return ["PHB", "DMG", "MM", "HOMEBREW"].includes(b) || s.books.length === 0 || s.books.some((x) => x.toUpperCase() === b);
};
