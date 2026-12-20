/** A campaign's place in its book adventure (campaign_flow.data, DM and admin only): load and change it. */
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
  const row = await supabase.from("campaign_flow").select("data").eq("campaign_id", campaignId).maybeSingle();
  if (row.error) throw new Error(row.error.message);
  const next = fn(normalizeProgress(row.data?.data, flow));
  qc.setQueryData(["flow", campaignId, flow.id], next);
  const data = next as unknown as NonNullable<Json>;
  const { error } = row.data
    ? await supabase.from("campaign_flow").update({ data }).eq("campaign_id", campaignId)
    : await supabase.from("campaign_flow").insert({ campaign_id: campaignId, data });
  if (error) throw new Error(error.message);
  return next;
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
  return { ...q, save: (fn: (p: FlowProgress) => FlowProgress) => saveFlow(qc, campaignId, flow!, fn) };
}
