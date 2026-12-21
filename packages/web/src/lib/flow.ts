/** A campaign's place in its book adventure (campaign_flow.data, DM and admin only): load and change it. */
import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { normalizeProgress, type FlowProgress } from "@cs/engine";
import type { AdventureFlow } from "@cs/schema";
import { supabase } from "./supabase";
import type { Json } from "./database.types";

// saves to one campaign run one after another: each reads what the last one wrote, so quick clicks lose nothing
const queue = new Map<string, Promise<unknown>>();

/** Apply a change to the latest saved copy (update or insert: the DM may update only `data`). */
export function saveFlow(qc: QueryClient, campaignId: string, flow: AdventureFlow, fn: (p: FlowProgress) => FlowProgress): Promise<FlowProgress> {
  const next = (queue.get(campaignId) ?? Promise.resolve()).catch(() => undefined).then(() => writeFlow(qc, campaignId, flow, fn));
  queue.set(campaignId, next);
  void next.finally(() => { if (queue.get(campaignId) === next) queue.delete(campaignId); }).catch(() => undefined);
  return next;
}

async function writeFlow(qc: QueryClient, campaignId: string, flow: AdventureFlow, fn: (p: FlowProgress) => FlowProgress): Promise<FlowProgress> {
  // several players may move the story at once (assisted mode): only write over what was read, else read again
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await supabase.from("campaign_flow").select("data, updated_at").eq("campaign_id", campaignId).maybeSingle();
    if (row.error) throw new Error(row.error.message);
    const next = fn(normalizeProgress(row.data?.data, flow));
    const data = next as unknown as NonNullable<Json>;
    if (row.data) {
      const r = await supabase.from("campaign_flow").update({ data }).eq("campaign_id", campaignId).eq("updated_at", row.data.updated_at).select("campaign_id");
      if (r.error) throw new Error(r.error.message);
      if (!r.data.length) continue;
    } else {
      const r = await supabase.from("campaign_flow").insert({ campaign_id: campaignId, data });
      if (r.error?.code === "23505") continue; // someone else started it a moment ago
      if (r.error) throw new Error(r.error.message);
    }
    qc.setQueryData(["flow", campaignId, flow.id], next);
    return next;
  }
  throw new Error("The story kept changing: try again.");
}

export function useFlow(campaignId: string, flow: AdventureFlow | undefined) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["flow", campaignId, flow?.id],
    enabled: !!flow,
    queryFn: async () => {
      const { data, error } = await supabase.from("campaign_flow").select("data").eq("campaign_id", campaignId).maybeSingle();
      if (error) throw new Error(error.message);
      return normalizeProgress(data?.data, flow!);
    },
  });
  // the other players' moves arrive live (assisted mode), and the DM's in another tab
  useEffect(() => {
    if (!flow) return;
    const ch = supabase.channel(`flow:${campaignId}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_flow", filter: `campaign_id=eq.${campaignId}` },
        (p) => { const row = p.new as { data?: unknown }; if (row?.data) qc.setQueryData(["flow", campaignId, flow.id], normalizeProgress(row.data, flow)); })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [campaignId, flow?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...q, save: (fn: (p: FlowProgress) => FlowProgress) => saveFlow(qc, campaignId, flow!, fn) };
}
