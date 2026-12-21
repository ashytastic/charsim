/**
 * What the cockpit (DM) and the Play page (assisted mode, the AI DM) both do with the story: take a proposal, and start the fight
 * of a keyed area as an encounter that remembers the scene it came from.
 */
import type { QueryClient } from "@tanstack/react-query";
import { areaGroups, goTo, learn, resolveScene, sceneForArea, setQuest, startChapter, type FightStart, type FlowProgress, type Proposal } from "@cs/engine";
import type { Adventure, AdventureFlow } from "@cs/schema";
import { supabase } from "./supabase";
import type { Json } from "./database.types";

/** Take a proposal: the flow moves on, and a note for the people at the table when something needs doing by hand. */
export function takeProposal(flow: AdventureFlow, cur: FlowProgress, x: Proposal, assisted = false): { progress: FlowProgress; note?: string } {
  let n = learn(cur, x, true);
  let note: string | undefined;
  const a = x.act;
  if (a.do === "scene" || a.do === "travel") n = goTo(flow, n, a.location, a.scene);
  else if (a.do === "resolve") {
    const r = resolveScene(flow, n, a.location, a.scene);
    n = r.progress;
    if (r.chapterDone) note = `${flow.chapters.find((c) => c.id === cur.chapter)?.name ?? "The chapter"} is done.`;
  } else if (a.do === "quest") n = setQuest(flow, n, a.quest, "accepted");
  else if (a.do === "chapter") n = startChapter(flow, n, a.chapter);
  else if (a.do === "level") {
    n = { ...n, log: [...n.log, { at: new Date().toISOString(), text: `Level ${a.level}: the party levels up` }] };
    note = assisted ? `Level up to ${a.level} on your character sheet.` : `Tell the players they can level up to ${a.level} on their sheets.`;
  } else if (a.do === "beat") note = assisted ? "Open the Fate page to bring the fallen character back now." : "Open the Fate page and bring the fallen character back at this beat.";
  return { progress: n, ...(note ? { note } : {}) };
}

export type AdventureArea = Adventure["locations"][number]["areas"][number];

/** A keyed area's fight as a new encounter (its monsters, the party, the scene it belongs to). Returns its id and name. */
export async function createAreaFight(qc: QueryClient, campaignId: string, o: {
  adventure: Adventure; flow: AdventureFlow; location: string; scene?: string; area: AdventureArea; party: string[];
  /** How it begins after the party's approach (surprise, advantage), or how it ended without a fight. */
  start?: FightStart; settled?: "slipped past" | "scared off";
}): Promise<{ id: string; name: string }> {
  const advLoc = o.adventure.locations.find((l) => l.id === o.location)!;
  const loc = o.flow.locations.find((l) => l.id === o.location);
  const sc = loc?.scenes.find((s) => s.key === o.scene);
  const a = o.area;
  const name = `${advLoc.name}: ${a.key ? `${a.key}. ` : ""}${a.name}`;
  const scene = (loc && sceneForArea(loc, a)?.key) ?? o.scene ?? "";
  const data = {
    party: o.party, choice: "moderate", death: false, wornDown: false, environment: "", groups: areaGroups(a.groups),
    rewards: { coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, items: [], xp: 0 },
    notes: `${o.adventure.name}, p. ${a.page}.${a.note ? ` ${a.note}` : ""}`,
    story: { location: o.location, scene, area: a.name, label: sc && sc.key === scene && loc ? `${loc.name} · ${sc.name}` : name },
    ...(o.start && (o.start.surprise || o.start.edge) ? { approach: o.start } : {}),
    ...(o.settled ? { outcome: { won: true, round: 0, at: new Date().toISOString(), how: o.settled } } : {}),
  };
  const res = await supabase.from("encounters").insert({ campaign_id: campaignId, name, data: data as unknown as NonNullable<Json> }).select("id").single();
  if (res.error) throw new Error(res.error.message);
  await qc.invalidateQueries({ queryKey: ["encounters", campaignId] });
  return { id: res.data.id, name };
}
