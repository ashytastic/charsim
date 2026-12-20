/** A campaign's place in its book adventure (campaign_flow.data, DM and admin only): load and change it. */
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { normalizeProgress, type FlowProgress } from "@dnd/engine";
import type { AdventureFlow } from "@dnd/schema";
import { supabase } from "./supabase";
import type { Json } from "./database.types";

/** Apply a change to the latest saved copy (update or insert: the DM may update only `data`). */
export async function saveFlow(qc: QueryClient, campaignId: string, flow: AdventureFlow, fn: (p: FlowProgress) => FlowProgress): Promise<FlowProgress> {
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
