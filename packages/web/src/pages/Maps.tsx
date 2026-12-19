/**
 * Campaign maps with fog of war. The DM adds the adventure's maps (cropped from the scans, private bucket
 * "adventure-maps") or uploads their own ("campaign-maps"), uncovers areas with a lasso or rectangle and shares a map;
 * players see shared maps covered except for the uncovered areas, updated live (here and in their sheet's Maps panel).
 */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeSettings } from "@dnd/engine";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useAdventures } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import { Badge, Card, ErrorText, Select, Spinner } from "../components/ui";
import { MapView, useCampaignMaps, type MapPatch, type MapRow } from "../components/MapView";
import type { GridSpec } from "../components/BattleGrid";
import BATTLEMAPS from "../lib/battlemaps.json";

/** The user's free-use battlemaps (data/scripts/build/battlemaps.py): image in the private bucket, grid + starting terrain. */
const BATTLE_MAPS = BATTLEMAPS as { id: string; name: string; width: number; height: number; grid: GridSpec }[];

export default function Maps() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const adventures = useAdventures();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const maps = useCampaignMaps(id);
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (campaign.isLoading || profile.isLoading || mine.isLoading || maps.isLoading || adventures.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const isDm = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  // a DM sees every map; a player only the shared ones (the select policy), so the list is the same query
  const list = maps.data ?? [];
  const current = list.find((m) => m.id === sel) ?? list[0];
  const adventure = adventures.data?.find((a) => a.id === normalizeSettings(campaign.data.settings).adventure);
  const book = adventure?.source.book.toLowerCase();
  const missing = adventure ? adventure.maps.filter((am) => !list.some((m) => m.bucket === "adventure-maps" && m.image === `${book}/${am.id}.webp`)) : [];
  const refresh = () => qc.invalidateQueries({ queryKey: ["campaign-maps", id] });

  const run = async (fn: () => Promise<{ error: { message: string } | null } | void>) => {
    setBusy(true); setError(null);
    try { const r = await fn(); if (r && r.error) setError(r.error.message); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
    await refresh();
  };
  const addBattleMap = (bid: string) => {
    const b = BATTLE_MAPS.find((x) => x.id === bid)!;
    void run(async () => {
      const r = await supabase.from("campaign_maps").insert({ campaign_id: id, name: b.name, bucket: "adventure-maps", image: `battlemaps/${b.id}.webp`, width: b.width, height: b.height, fog: false, grid: b.grid }).select("id").single();
      if (r.data) setSel(r.data.id);
      return r;
    });
  };
  const addAdventureMap = (mid: string) => {
    const am = adventure!.maps.find((m) => m.id === mid)!;
    void run(async () => {
      const r = await supabase.from("campaign_maps").insert({ campaign_id: id, name: am.name, bucket: "adventure-maps", image: `${book}/${am.id}.webp`, width: am.width, height: am.height }).select("id").single();
      if (r.data) setSel(r.data.id);
      return r;
    });
  };
  const upload = (file: File) => {
    if (file.size > 10 * 1024 * 1024) return setError("That image is over 10 MB. Save it as WebP or JPEG first.");
    void run(async () => {
      const size = await new Promise<[number, number]>((res, rej) => {
        const img = new Image();
        img.onload = () => res([img.naturalWidth, img.naturalHeight]);
        img.onerror = () => rej(new Error("That file isn't an image the browser can open."));
        img.src = URL.createObjectURL(file);
      });
      const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      const path = `${id}/${crypto.randomUUID()}.${ext}`;
      const up = await supabase.storage.from("campaign-maps").upload(path, file, { contentType: file.type });
      if (up.error) return up;
      const r = await supabase.from("campaign_maps").insert({ campaign_id: id, name: file.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Map", bucket: "campaign-maps", image: path, width: size[0], height: size[1] }).select("id").single();
      if (r.data) setSel(r.data.id);
      return r;
    });
  };
  const patch = (m: MapRow, p: MapPatch) => {
    // show the change at once; realtime brings everyone else's copy up to date. A refetch already on its way holds the
    // row as it was before this change: cancel it, or it lands after this update and the next edit builds on old data.
    void qc.cancelQueries({ queryKey: ["campaign-maps", id] });
    qc.setQueryData<MapRow[]>(["campaign-maps", id], (rows) => rows?.map((r) => (r.id === m.id ? { ...r, ...p } as MapRow : r)));
    void run(async () => await supabase.from("campaign_maps").update(p as never).eq("id", m.id));
  };
  const remove = (m: MapRow) => {
    if (!confirm(`Remove the map "${m.name}"?`)) return;
    void run(async () => {
      if (m.bucket === "campaign-maps") await supabase.storage.from("campaign-maps").remove([m.image]);
      return await supabase.from("campaign_maps").delete().eq("id", m.id);
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">Maps</h1>
        <Link to={`/campaign/${id}`} className="text-sm text-accent hover:underline">{campaign.data.name}</Link>
      </div>
      {error && <ErrorText error={error} />}
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card title={isDm ? "Campaign maps" : "Shared maps"}>
          {list.length === 0 ? <p className="text-sm text-muted">{isDm ? "No maps yet." : "The DM hasn't shared a map yet."}</p> : (
            <ul className="divide-y divide-line text-sm">
              {list.map((m) => (
                <li key={m.id} className={`flex items-center gap-2 py-1.5 ${current?.id === m.id ? "font-semibold" : ""}`}>
                  <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-accent" onClick={() => setSel(m.id)}>{m.name}</button>
                  {isDm && (m.shared ? <Badge tone="green">Shared</Badge> : <Badge>Hidden</Badge>)}
                </li>
              ))}
            </ul>
          )}
          {isDm && (
            <div className="mt-3 space-y-2 border-t border-line pt-2">
              {adventure && missing.length > 0 && (
                <Select aria-label="Add an adventure map" value="" disabled={busy} onChange={(ev) => ev.target.value && addAdventureMap(ev.target.value)}>
                  <option value="">Add a map from {adventure.name}…</option>
                  {missing.map((am) => <option key={am.id} value={am.id}>{am.name} (p. {am.page})</option>)}
                </Select>
              )}
              <Select aria-label="Add a battle map" value="" disabled={busy} onChange={(ev) => ev.target.value && addBattleMap(ev.target.value)}>
                <option value="">Add a battle map with a grid…</option>
                {BATTLE_MAPS.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.grid.cols} × {b.grid.rows} squares)</option>)}
              </Select>
              <label className="block text-sm">
                <span className="text-muted">Upload your own map (PNG, JPEG or WebP, up to 10 MB)</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload a map" disabled={busy} className="mt-1 block w-full text-xs"
                  onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) upload(f); }} />
              </label>
              {!adventure && <p className="text-xs text-muted">Pick a published adventure in the <Link to={`/campaign/${id}/settings`} className="text-accent hover:underline">campaign settings</Link> to add its maps.</p>}
            </div>
          )}
        </Card>
        {current ? <MapView key={current.id} m={current} isDm={isDm} busy={busy} diagonals={normalizeSettings(campaign.data.settings).diagonals} patch={(p) => patch(current, p)} remove={() => remove(current)} /> : <Card><p className="text-sm text-muted">No map to show.</p></Card>}
      </div>
    </div>
  );
}
