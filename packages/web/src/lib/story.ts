/** What the cockpit keeps on an encounter it started: the scene it belongs to, and how the fight ended. */
import type { StoryLink } from "@cs/engine";

/** encounters.data.story: set when the cockpit started the fight. */
export type StoryData = StoryLink & { label: string };
export function storyOf(data: unknown): StoryData | undefined {
  const s = (data as { story?: Partial<StoryData> } | null)?.story;
  return s && typeof s.location === "string" && typeof s.scene === "string" ? { location: s.location, scene: s.scene, label: typeof s.label === "string" ? s.label : s.scene, ...(typeof s.area === "string" ? { area: s.area } : {}) } : undefined;
}

/** How the fight ended, kept on the encounter (encounters.data.outcome). */
export type Outcome = { won: boolean; round: number; at: string; how?: "slipped past" | "scared off" };
export function outcomeOf(data: unknown): Outcome | undefined {
  const o = (data as { outcome?: Partial<Outcome> } | null)?.outcome;
  return o && typeof o.won === "boolean" ? { won: o.won, round: o.round ?? 0, at: o.at ?? "", ...(o.how ? { how: o.how } : {}) } : undefined;
}
