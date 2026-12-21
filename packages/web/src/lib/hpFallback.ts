/**
 * Hits and heals land even when nobody has the character's sheet open. A pending character_hp_events row is the
 * character's own sheet's to take (it shows the player a toast); when no sheet has taken it after a few seconds, the
 * DM's open tracker (or the Play page (assisted mode)) claims it the same way, by deleting it (one place applies it, once), and
 * applies it to the stored character with the sheet's own rules (engine applyHpToCharacter): the AC or a save,
 * resistances, temporary hit points, Wild Shape, death saves, concentration. Saves are rolled digitally then.
 */
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { applyHpToCharacter, normalizeCharacter, type ActiveEffect, type CastRecord, type Content, type HpEvent, type HpLine } from "@cs/engine";
import type { Monster } from "@cs/schema";
import { supabase } from "./supabase";
import { cryptoRng } from "./dice";
import type { Json } from "./database.types";

/** How long an open sheet gets to take a hit itself (it shows the player what happened). */
export const SHEET_GRACE_MS = 4000;

type Pending = { id: string; character_id: string; campaign_id: string; from_character_id: string | null; from_name: string; event: Json; created_at: string };
export type Applied = { character: string; name: string; what: string; lines: HpLine[]; ended: CastRecord[] };

/** Apply one claimed event to the stored character: retried when the character changed meanwhile (like the sheet's saves). */
async function applyStored(row: Pending, content: Content, monsters: Map<string, Monster>): Promise<Applied | null> {
  const ev = row.event as unknown as HpEvent;
  for (let attempt = 0; attempt < 4; attempt++) {
    const ch = (await supabase.from("characters").select("name, data, updated_at, archived_at").eq("id", row.character_id).single()).data;
    if (!ch || ch.archived_at) return null;
    const data = normalizeCharacter(ch.data);
    const remote = ((await supabase.from("character_effects").select("id, from_name, effect").eq("character_id", row.character_id)).data ?? [])
      .map((r) => ({ ...(r.effect as unknown as ActiveEffect), uid: r.id, from: r.from_name, remoteId: r.id }));
    const form = data.play.form ? monsters.get(data.play.form.monster) : undefined;
    const r = applyHpToCharacter(data, ev, { content, rng: cryptoRng, remote, ...(form ? { formMonster: form } : {}) });
    // only the play state changes (another player's tracker may apply it in assisted mode)
    const rpc = await supabase.rpc("apply_character_play", { p_character: row.character_id, p_play: r.data.play as unknown as Json, p_expected: ch.updated_at });
    let ok: boolean, err = rpc.error?.message;
    if (rpc.error?.code === "PGRST202") {
      // the database doesn't have the function yet: the whole character, as the DM or owner may
      const u = await supabase.from("characters").update({ data: r.data as unknown as NonNullable<Json> }).eq("id", row.character_id).eq("updated_at", ch.updated_at).select("id");
      err = u.error?.message; ok = !!u.data?.length;
    } else ok = !!rpc.data;
    if (err) throw new Error(err);
    if (!ok) continue; // changed meanwhile: read it again
    // concentration lost: its buffs on party members go (the sheet also tidies this up whenever it opens)
    if (r.ended.length) await supabase.from("character_effects").delete().eq("from_character_id", row.character_id).in("effect->>castUid", r.ended.map((c) => c.uid));
    return { character: row.character_id, name: ch.name, what: `${ev.spell} from ${row.from_name}`, lines: r.lines, ended: r.ended };
  }
  throw new Error("the character kept changing");
}

/**
 * Take the campaign's hits that no open sheet took. `onApplied` hears what happened (for the combat log), and the
 * concentration that ended (to end its effects on monsters in the tracker).
 */
export function useHpFallback(campaignId: string, opts: { enabled: boolean; content?: Content; monsters: Map<string, Monster>; onApplied?: (a: Applied) => void; onError?: (msg: string) => void }) {
  const qc = useQueryClient();
  const pending = useQuery({
    queryKey: ["hp-fallback", campaignId], enabled: opts.enabled,
    refetchInterval: (q) => ((q.state.data as Pending[] | undefined)?.length ? 2000 : 30_000),
    queryFn: async () => ((await supabase.from("character_hp_events").select("id, character_id, campaign_id, from_character_id, from_name, event, created_at").eq("campaign_id", campaignId).order("created_at")).data ?? []) as Pending[],
  });
  useEffect(() => {
    if (!opts.enabled) return;
    const ch = supabase.channel(`hp-fallback:${campaignId}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "character_hp_events", filter: `campaign_id=eq.${campaignId}` }, () => void qc.invalidateQueries({ queryKey: ["hp-fallback", campaignId] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [campaignId, opts.enabled, qc]);
  const latest = useRef(opts);
  latest.current = opts;
  const busy = useRef(false);
  useEffect(() => {
    const rows = pending.data ?? [];
    if (!opts.enabled || !opts.content || !rows.length) return;
    const due = (r: Pending) => Date.parse(r.created_at) + SHEET_GRACE_MS;
    const wait = Math.max(0, Math.min(...rows.map(due)) - Date.now());
    const t = setTimeout(async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        for (const r of rows) {
          if (due(r) > Date.now()) continue;
          const claimed = await supabase.from("character_hp_events").delete().eq("id", r.id).select("id");
          if (!claimed.data?.length) continue; // a sheet (or another tracker) took it
          const { content, monsters, onApplied, onError } = latest.current;
          try {
            const a = await applyStored(r, content!, monsters);
            if (a) onApplied?.(a);
          } catch (e) {
            // put it back for the sheet, so the hit isn't lost
            await supabase.from("character_hp_events").insert({ character_id: r.character_id, campaign_id: r.campaign_id, from_character_id: r.from_character_id, from_name: r.from_name, event: r.event as NonNullable<Json> });
            onError?.(`Couldn't apply ${(r.event as unknown as HpEvent).spell} to a character: ${e instanceof Error ? e.message : String(e)}. It waits for their sheet.`);
          }
        }
      } finally {
        busy.current = false;
        void qc.invalidateQueries({ queryKey: ["hp-fallback", campaignId] });
        void qc.invalidateQueries({ queryKey: ["hp-pending", campaignId] });
        void qc.invalidateQueries({ queryKey: ["characters", campaignId] });
      }
    }, wait + 50);
    return () => clearTimeout(t);
  }, [pending.data, opts.enabled, !!opts.content]); // eslint-disable-line react-hooks/exhaustive-deps
}
