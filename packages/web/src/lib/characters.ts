import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeCharacter, type CharacterData } from "@dnd/engine";
import { supabase, must, type Tables } from "./supabase";
import type { Json } from "./database.types";

export type CharacterRow = Tables<"characters"> & { campaign: Tables<"campaigns"> | null };

export function useCharacter(id: string) {
  return useQuery({
    queryKey: ["character", id],
    queryFn: async (): Promise<CharacterRow> => {
      const ch = must(await supabase.from("characters").select("*").eq("id", id).single());
      const campaign = (await supabase.from("campaigns").select("*").eq("id", ch.campaign_id).maybeSingle()).data;
      return { ...ch, campaign };
    },
  });
}

export type Draft = { name: string; data: CharacterData };
export type SaveState = "saved" | "saving" | "dirty" | "error";

/**
 * Local editable copy of a character that saves itself shortly after each change.
 * `readOnly` drafts never save (archived characters, other people's characters for players).
 */
export function useCharacterDraft(row: CharacterRow | undefined, readOnly: boolean) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [state, setState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef<Draft | null>(null);

  // initialise from the server row, and take newer server versions while there are no unsaved local changes
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  if (row && (draft === null || (row.updated_at !== loadedAt && state === "saved"))) {
    setDraft({ name: row.name, data: normalizeCharacter(row.data) });
    setLoadedAt(row.updated_at);
    latest.current = null;
  }

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const d = latest.current;
    if (!d || !row || readOnly) return;
    setState("saving");
    const { error } = await supabase.from("characters").update({ name: d.name.trim() || "Unnamed", data: d.data as unknown as NonNullable<Json> }).eq("id", row.id);
    if (error) { setState("error"); setError(error.message); return; }
    setError(null);
    // keep the cached row in step so other pages (view, level-up) see the saved version
    qc.setQueryData<CharacterRow>(["character", row.id], (old) => (old ? { ...old, name: d.name.trim() || "Unnamed", data: d.data as unknown as NonNullable<Json> } : old));
    setState(latest.current === d ? "saved" : "dirty");
    qc.invalidateQueries({ queryKey: ["characters", row.campaign_id] });
  }, [row, readOnly, qc]);

  const update = useCallback((fn: (d: Draft) => Draft) => {
    if (readOnly) return;
    const cur = latest.current ?? draft;
    if (!cur) return;
    // apply to the latest copy synchronously so an immediate flush() sees it
    const next = fn(cur);
    latest.current = next;
    setDraft(next);
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  }, [flush, readOnly, draft]);

  // save pending changes when leaving the page
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); void flush(); } }, [flush]);

  return { draft, update, state, error, flush };
}
