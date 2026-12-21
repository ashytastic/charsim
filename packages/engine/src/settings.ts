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
  /**
   * Assisted mode, play with the AI DM: the Play page tells the story and offers the choices to every player, and
   * monsters take their turns by themselves in combat. Needs an adventure. Any member may run the story and fights.
   * (Stored as "solo" before 2026-12-21: still read.)
   */
  assisted: boolean;
  /** A DM-run campaign's monsters act by themselves too (the monster AI's plan, done at once); always on when assisted. */
  autoMonsters: boolean;
  /** The published adventure being played (an adventures id, e.g. "lost-mine-of-phandelver"): its encounters and maps. */
  adventure?: string;
  /** Battle grid diagonals (DMG p. 252): "5" every diagonal 5 ft (PHB p. 192), "5-10" alternating 5 and 10 ft. */
  diagonals: "5" | "5-10";
  /** The monster AI's leniency (engine ai.ts): "off" plays to win, "gentle" spares downed and nearly-down characters, "kind" also holds back big abilities. */
  leniency: "off" | "gentle" | "kind";
  /**
   * The AI writer: the AI Horde (a free, volunteer-run language model network, slow) as an optional helper beside the
   * engine. Off by default. The engine always answers first; the writer's words arrive later, marked as AI-written.
   * Prompts carry game state only (no book text, no personal data).
   */
  horde: boolean;
  /** What the monster AI learned from the DM's picks (engine learnTactics): a weight per tactic feature, ±6. */
  tactics?: Tactics;
  /** What each kind of monster learned on its own (by monster id), added to `tactics` for it. */
  tacticsBy?: Record<string, Tactics>;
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
  assisted: false,
  autoMonsters: false,
  horde: false,
};

export function normalizeSettings(raw: unknown): CampaignSettings {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<CampaignSettings>;
  const merged = { ...DEFAULT_SETTINGS, ...s };
  merged.startingLevel = Math.min(20, Math.max(1, Math.round(Number(merged.startingLevel) || 1)));
  if (!Array.isArray(merged.abilityMethods) || merged.abilityMethods.length === 0) merged.abilityMethods = DEFAULT_SETTINGS.abilityMethods;
  if (!Array.isArray(merged.books)) merged.books = [];
  if (merged.diagonals !== "5-10") merged.diagonals = "5";
  if (!["off", "gentle", "kind"].includes(merged.leniency)) merged.leniency = "gentle";
  merged.assisted = merged.assisted === true || (s as { solo?: unknown }).solo === true;
  delete (merged as { solo?: unknown }).solo;
  merged.autoMonsters = merged.autoMonsters === true;
  merged.horde = merged.horde === true;
  const clean = (raw: unknown): Tactics => {
    const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return Object.fromEntries(TACTIC_FEATURES.flatMap((f) => (typeof t[f] === "number" && Number.isFinite(t[f]) ? [[f, Math.max(-6, Math.min(6, t[f] as number))]] : [])));
  };
  merged.tactics = clean(merged.tactics);
  const by = (merged.tacticsBy && typeof merged.tacticsBy === "object" ? merged.tacticsBy : {}) as Record<string, unknown>;
  merged.tacticsBy = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, clean(v)] as const).filter(([, v]) => Object.keys(v).length));
  return merged;
}

/** Content rows use lowercase book codes ("dmg"), settings may hold either case: compare case-insensitively. */
export const bookAllowed = (s: CampaignSettings, book: string) => {
  const b = book.toUpperCase();
  return ["PHB", "DMG", "MM", "HOMEBREW"].includes(b) || s.books.length === 0 || s.books.some((x) => x.toUpperCase() === b);
};
