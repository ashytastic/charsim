import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BUILDER_COLLECTIONS, Content, normalizeSettings, type CampaignSettings, type ContentRow } from "@dnd/engine";
import type { Adventure, Monster, RollTable } from "@dnd/schema";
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
  return useMemo(() => [...new Set((rows.data ?? []).map((r) => r.book.toUpperCase()))].sort(), [rows.data]);
}

/** A campaign's homebrew magic items (made by its DM with the questionnaire), as content rows. */
export function useHomebrewRows(campaignId: string | undefined) {
  return useQuery({
    queryKey: ["homebrew", campaignId],
    enabled: !!campaignId,
    queryFn: async (): Promise<ContentRow[]> => {
      const { data, error } = await supabase.from("homebrew_items").select("id, data").eq("campaign_id", campaignId!).order("id");
      if (error) throw new Error(error.message);
      return data.map((r) => ({ book: "HOMEBREW", collection: "magic-items", id: r.id, data: r.data }));
    },
  });
}

/** Rules content for one campaign: its allowed books plus its homebrew items. */
export function useCampaignContent(campaign: { id: string; settings: unknown } | null | undefined) {
  const rows = useContentRows();
  const homebrew = useHomebrewRows(campaign?.id);
  const key = JSON.stringify(campaign?.settings ?? {});
  const settings: CampaignSettings = useMemo(() => normalizeSettings(JSON.parse(key)), [key]);
  const content = useMemo(() => (rows.data ? new Content([...rows.data, ...(homebrew.data ?? [])], settings) : undefined), [rows.data, homebrew.data, settings]);
  return { content, settings, isLoading: rows.isLoading || homebrew.isLoading, error: rows.error ?? homebrew.error };
}

export const BOOK_NAMES: Record<string, string> = {
  PHB: "Player's Handbook", XGE: "Xanathar's Guide to Everything", TCE: "Tasha's Cauldron of Everything",
  VGM: "Volo's Guide to Monsters", MTF: "Mordenkainen's Tome of Foes", SCAG: "Sword Coast Adventurer's Guide",
  EEPC: "Elemental Evil Player's Companion", ERLW: "Eberron: Rising from the Last War", GGR: "Guildmasters' Guide to Ravnica",
  TTP: "The Tortle Package", EGW: "Explorer's Guide to Wildemount", DMG: "Dungeon Master's Guide", MM: "Monster Manual", WGE: "Wayfinder's Guide to Eberron",
};

/** One content collection, loaded only when a page needs it. */
export function useCollection<T>(collection: string, enabled: boolean) {
  return useQuery({
    queryKey: [collection],
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async (): Promise<T[]> => {
      const out: T[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("content").select("data").eq("collection", collection).order("id").range(from, from + PAGE - 1);
        if (error) throw new Error(error.message);
        out.push(...data.map((r) => r.data as unknown as T));
        if (data.length < PAGE) break;
      }
      return out;
    },
  });
}

/** Monster Manual stat blocks (Wild Shape forms, companions, encounters). */
export const useMonsters = (enabled = true) => useCollection<Monster>("monsters", enabled);
/** Published adventures: keyed encounters, random tables, maps. */
export const useAdventures = (enabled = true) => useCollection<Adventure>("adventures", enabled);
/** DMG tables: encounter thresholds and multipliers, treasure. */
export const useTables = (enabled = true) => useCollection<RollTable>("tables", enabled);
