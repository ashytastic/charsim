import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BUILDER_COLLECTIONS, Content, normalizeSettings, type CampaignSettings, type ContentRow } from "@dnd/engine";
import { supabase } from "./supabase";

const PAGE = 1000;

/** All rules content the builder needs. Fetched once per session (it only changes when the data repo is re-seeded). */
export function useContentRows() {
  return useQuery({
    queryKey: ["content-rows"],
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async (): Promise<ContentRow[]> => {
      const rows: ContentRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("content").select("book, collection, id, data")
          .in("collection", [...BUILDER_COLLECTIONS]).order("collection").order("book").order("id").range(from, from + PAGE - 1);
        if (error) throw new Error(error.message);
        rows.push(...(data as ContentRow[]));
        if (data.length < PAGE) break;
      }
      return rows;
    },
  });
}

/** Books present in the content table, for the campaign settings picker. */
export function useAvailableBooks() {
  const rows = useContentRows();
  return useMemo(() => [...new Set((rows.data ?? []).map((r) => r.book))].sort(), [rows.data]);
}

export function useCampaignContent(rawSettings: unknown) {
  const rows = useContentRows();
  const key = JSON.stringify(rawSettings ?? {});
  const settings: CampaignSettings = useMemo(() => normalizeSettings(JSON.parse(key)), [key]);
  const content = useMemo(() => (rows.data ? new Content(rows.data, settings) : undefined), [rows.data, settings]);
  return { content, settings, isLoading: rows.isLoading, error: rows.error };
}

export const BOOK_NAMES: Record<string, string> = {
  PHB: "Player's Handbook", XGE: "Xanathar's Guide to Everything", TCE: "Tasha's Cauldron of Everything",
  VGM: "Volo's Guide to Monsters", MTF: "Mordenkainen's Tome of Foes", SCAG: "Sword Coast Adventurer's Guide",
  EEPC: "Elemental Evil Player's Companion", ERLW: "Eberron: Rising from the Last War", GGR: "Guildmasters' Guide to Ravnica",
  TTP: "The Tortle Package", EGW: "Explorer's Guide to Wildemount", DMG: "Dungeon Master's Guide", MM: "Monster Manual", WGE: "Wayfinder's Guide to Eberron",
};
