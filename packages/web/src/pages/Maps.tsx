/**
 * Campaign maps with fog of war. The DM adds the adventure's maps (cropped from the scans, private bucket
 * "adventure-maps") or uploads their own ("campaign-maps"), drags rectangles to uncover areas and shares a map;
 * players see shared maps covered except for the uncovered areas, updated live.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeSettings } from "@dnd/engine";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useAdventures } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import type { Json, Tables } from "../lib/database.types";
import { Badge, Button, Card, ErrorText, Select, Spinner } from "../components/ui";

type Rect = [number, number, number, number];
type MapRow = Tables<"campaign_maps">;
const rectsOf = (j: Json): Rect[] => (Array.isArray(j) ? j.filter((r): r is Rect => Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === "number")) as Rect[] : []);
const clamp = (n: number) => Math.min(1, Math.max(0, n));

export default function Maps() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const adventures = useAdventures();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const maps = useQuery({
    queryKey: ["campaign-maps", id],
    // an unshared map sends players no realtime event (they can't read it any more), so poll as well
    refetchInterval: 30000,
    queryFn: async () => must(await supabase.from("campaign_maps").select("*").eq("campaign_id", id).order("created_at")),
  });
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ch = supabase.channel(`maps:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_maps", filter: `campaign_id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["campaign-maps", id] }))
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "campaign_maps" }, () => void qc.invalidateQueries({ queryKey: ["campaign-maps", id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, qc]);

  if (campaign.isLoading || profile.isLoading || mine.isLoading || maps.isLoading || adventures.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const isDm = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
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
  const patch = (m: MapRow, p: { revealed?: Rect[]; fog?: boolean; shared?: boolean; name?: string }) => {
    // show the change at once; realtime brings everyone else's copy up to date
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
              <label className="block text-sm">
                <span className="text-muted">Upload your own map (PNG, JPEG or WebP, up to 10 MB)</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload a map" disabled={busy} className="mt-1 block w-full text-xs"
                  onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) upload(f); }} />
              </label>
              {!adventure && <p className="text-xs text-muted">Pick a published adventure in the <Link to={`/campaign/${id}/settings`} className="text-accent hover:underline">campaign settings</Link> to add its maps.</p>}
            </div>
          )}
        </Card>
        {current ? <MapView key={current.id} m={current} isDm={isDm} busy={busy} patch={(p) => patch(current, p)} remove={() => remove(current)} /> : <Card><p className="text-sm text-muted">No map to show.</p></Card>}
      </div>
    </div>
  );
}

function MapView({ m, isDm, busy, patch, remove }: { m: MapRow; isDm: boolean; busy: boolean; patch: (p: { revealed?: Rect[]; fog?: boolean; shared?: boolean; name?: string }) => void; remove: () => void }) {
  const url = useQuery({
    queryKey: ["map-url", m.bucket, m.image],
    staleTime: 50 * 60 * 1000,
    queryFn: async () => must(await supabase.storage.from(m.bucket).createSignedUrl(m.image, 3600)).signedUrl,
  });
  const revealed = rectsOf(m.revealed);
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<"reveal" | "cover">("reveal");
  const [draft, setDraft] = useState<Rect | null>(null);
  const start = useRef<[number, number] | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const at = (ev: ReactPointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height)];
  };
  const down = (ev: ReactPointerEvent) => {
    if (!isDm || !m.fog) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    start.current = at(ev);
    setDraft([...start.current, 0, 0]);
  };
  const move = (ev: ReactPointerEvent) => {
    if (!start.current) return;
    const [x, y] = at(ev), [sx, sy] = start.current;
    setDraft([Math.min(x, sx), Math.min(y, sy), Math.abs(x - sx), Math.abs(y - sy)]);
  };
  const up = () => {
    const d = draft;
    start.current = null; setDraft(null);
    if (!d || d[2] < 0.005 || d[3] < 0.005) return;
    const r = d.map((n) => Math.round(n * 10000) / 10000) as Rect;
    if (mode === "reveal") patch({ revealed: [...revealed, r] });
    else {
      // cover: drop every uncovered rectangle that overlaps the dragged one
      const hit = (a: Rect) => a[0] < r[0] + r[2] && r[0] < a[0] + a[2] && a[1] < r[1] + r[3] && r[1] < a[1] + a[3];
      patch({ revealed: revealed.filter((a) => !hit(a)) });
    }
  };
  const fogOpacity = isDm ? 0.55 : 1;

  return (
    <Card title={m.name} actions={isDm ? (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={m.shared} disabled={busy} onChange={(ev) => patch({ shared: ev.target.checked })} /> Shared with players</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={m.fog} disabled={busy} onChange={(ev) => patch({ fog: ev.target.checked })} /> Fog of war</label>
        <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={remove}>Remove</Button>
      </div>
    ) : undefined}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        {isDm && m.fog && (
          <>
            <span className="text-muted">Drag on the map to</span>
            <Button variant={mode === "reveal" ? "primary" : "secondary"} className="px-2 py-0.5 text-xs" onClick={() => setMode("reveal")}>Uncover</Button>
            <Button variant={mode === "cover" ? "primary" : "secondary"} className="px-2 py-0.5 text-xs" onClick={() => setMode("cover")}>Cover again</Button>
            <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!revealed.length} onClick={() => confirm("Cover the whole map again?") && patch({ revealed: [] })}>Cover all</Button>
            <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => patch({ revealed: [[0, 0, 1, 1]] })}>Uncover all</Button>
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          <span className="text-muted">Zoom</span>
          <Select aria-label="Zoom" className="w-24 py-1" value={zoom} onChange={(ev) => setZoom(Number(ev.target.value))}>
            {[1, 1.5, 2, 3].map((z) => <option key={z} value={z}>{z * 100}%</option>)}
          </Select>
        </span>
      </div>
      {isDm && m.fog && <p className="mb-2 text-xs text-muted">You see the covered parts dimmed; players see them black. {m.shared ? "" : "Players can't see this map until you share it."}</p>}
      <div className="max-h-[75vh] overflow-auto rounded border border-line">
        {url.isLoading ? <Spinner /> : url.error ? <ErrorText error={url.error} /> : (
          <div ref={box} className="relative select-none" style={{ width: `${zoom * 100}%`, aspectRatio: `${m.width} / ${m.height}`, touchAction: isDm && m.fog ? "none" : undefined }}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDraft(null); }}>
            <img src={url.data} alt={m.name} draggable={false} className="absolute inset-0 h-full w-full" />
            {m.fog && (
              <svg role="img" className="absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-label={isDm ? "Fog of war" : "Unexplored areas are hidden"}>
                <defs>
                  <mask id={`fog-${m.id}`}>
                    <rect x="-0.01" y="-0.01" width="1.02" height="1.02" fill="white" />
                    {revealed.map((r, i) => <rect key={i} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill="black" />)}
                  </mask>
                </defs>
                <rect x="-0.01" y="-0.01" width="1.02" height="1.02" fill="#0c0a09" opacity={fogOpacity} mask={`url(#fog-${m.id})`} />
                {draft && <rect x={draft[0]} y={draft[1]} width={draft[2]} height={draft[3]} fill={mode === "reveal" ? "rgba(250,204,21,0.25)" : "rgba(0,0,0,0.4)"} stroke="#facc15" strokeWidth="0.002" />}
              </svg>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
