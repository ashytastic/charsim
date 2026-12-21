import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { merge3, normalizeCharacter, type CharacterData } from "@cs/engine";
import { supabase, must, type Tables } from "./supabase";
import type { Json } from "./database.types";

export type CharacterRow = Tables<"characters"> & { campaign: Tables<"campaigns"> | null };

export function useCharacter(id: string) {
  const qc = useQueryClient();
  // follow changes saved elsewhere (a DM's override, rewards, another tab)
  useEffect(() => {
    const ch = supabase.channel(`character-${id}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "characters", filter: `id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["character", id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, qc]);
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
  /** The server version the local copy started from: saves only overwrite that version, anything newer is merged. */
  const base = useRef<{ at: string; draft: Draft } | null>(null);

  // initialise from the server row, and take newer server versions while there are no unsaved local changes
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  if (row && (draft === null || (row.updated_at !== loadedAt && row.updated_at !== base.current?.at && state === "saved"))) {
    const d = { name: row.name, data: normalizeCharacter(row.data) };
    setDraft(d);
    setLoadedAt(row.updated_at);
    base.current = { at: row.updated_at, draft: d };
    latest.current = null;
  }

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const d = latest.current;
    if (!d || !row || readOnly || d === base.current?.draft) return;
    setState("saving");
    let mine = d;
    for (let attempt = 0; ; attempt++) {
      const at = base.current?.at ?? row.updated_at;
      const { data: saved, error } = await supabase.from("characters").update({ name: mine.name.trim() || "Unnamed", data: mine.data as unknown as NonNullable<Json> })
        .eq("id", row.id).eq("updated_at", at).select("updated_at");
      if (error) { setState("error"); setError(error.message); return; }
      if (saved.length) {
        base.current = { at: saved[0]!.updated_at, draft: mine };
        setLoadedAt(saved[0]!.updated_at);
        break;
      }
      // someone else saved since we loaded: merge their changes with ours and try again
      const server = (await supabase.from("characters").select("name, data, updated_at").eq("id", row.id).single()).data;
      if (!server || attempt >= 3) { setState("error"); setError("This character changed elsewhere and could not be saved. Reload the page."); return; }
      const theirs = { name: server.name, data: normalizeCharacter(server.data) };
      const prev = base.current?.draft ?? theirs;
      const newer = latest.current && latest.current !== mine ? latest.current : null; // edits made while saving
      mine = merge3(prev, mine, theirs);
      base.current = { at: server.updated_at, draft: theirs };
      latest.current = newer ? merge3(prev, newer, theirs) : mine;
      setDraft(latest.current);
    }
    setError(null);
    // keep the cached row in step so other pages (view, level-up) see the saved version
    qc.setQueryData<CharacterRow>(["character", row.id], (old) => (old ? { ...old, name: mine.name.trim() || "Unnamed", data: mine.data as unknown as NonNullable<Json>, updated_at: base.current!.at } : old));
    const done = latest.current === mine;
    if (done) latest.current = null; // nothing pending: later edits start from the saved draft
    setState(done ? "saved" : "dirty");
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
