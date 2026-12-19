/**
 * One campaign map with fog of war, for the DM's Maps page and the players' sheets.
 * The fog is an ordered list of shapes painted onto an SVG mask: "reveal" shapes clear it, "cover" shapes paint it
 * back, later shapes over earlier ones. The DM draws them with a rectangle or a freehand lasso.
 */
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, must } from "../lib/supabase";
import type { Json, Tables } from "../lib/database.types";
import type { Diagonals } from "@dnd/engine";
import { Button, Card, ErrorText, Select, Spinner } from "./ui";
import { AddTokens, gridOf, GridSetup, tokensOf, useBattle, type GridMode, type GridSpec, type MapToken } from "./BattleGrid";

export type MapRow = Tables<"campaign_maps">;
/** A fog shape: a polygon as flat [x0, y0, x1, y1, …] fractions of the image. */
export type FogOp = { op: "reveal" | "cover"; pts: number[] };
export type MapPatch = { revealed?: FogOp[]; fog?: boolean; shared?: boolean; name?: string; grid?: GridSpec | null; tokens?: MapToken[] };

const rectPts = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y + h, x, y + h];
/** Stored fog: shapes, or the first version's bare rectangles [x, y, w, h] (uncovered areas). */
export function fogOf(j: Json): FogOp[] {
  if (!Array.isArray(j)) return [];
  const out: FogOp[] = [];
  for (const r of j) {
    if (Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === "number")) out.push({ op: "reveal", pts: rectPts(...(r as [number, number, number, number])) });
    else if (r && typeof r === "object" && !Array.isArray(r) && (r.op === "reveal" || r.op === "cover") && Array.isArray(r.pts) && r.pts.length >= 6 && r.pts.every((n) => typeof n === "number"))
      out.push({ op: r.op, pts: r.pts as number[] });
  }
  return out;
}
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 1000) / 1000;
const pointsAttr = (pts: number[]) => pts.reduce((s, n, i) => s + (i % 2 ? `,${n}` : `${i ? " " : ""}${n}`), "");
/** Polygon area (shoelace), to drop accidental clicks. */
function area(pts: number[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length;
    a += pts[i]! * pts[j + 1]! - pts[j]! * pts[i + 1]!;
  }
  return Math.abs(a) / 2;
}

/** Ray casting: is (x, y) inside the polygon [x0, y0, x1, y1, …]? */
function inPolygon(pts: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i]!, yi = pts[i + 1]!, xj = pts[j]!, yj = pts[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Whether a point (fractions of the image) is uncovered: covered at first, then the last shape over it decides. */
export function fogVisible(fogOn: boolean, ops: FogOp[], x: number, y: number): boolean {
  if (!fogOn) return true;
  let v = false;
  for (const o of ops) if (inPolygon(o.pts, x, y)) v = o.op === "reveal";
  return v;
}
const NO_GRID: GridSpec = { cols: 1, rows: 1, x0: 0, y0: 0, cell: 1, terrain: "." };

/** The campaign's maps (all of them for the DM, the shared ones for players), kept live. */
export function useCampaignMaps(campaignId: string) {
  const qc = useQueryClient();
  const chan = useId();
  useEffect(() => {
    const refresh = () => void qc.invalidateQueries({ queryKey: ["campaign-maps", campaignId] });
    const ch = supabase.channel(`maps:${campaignId}:${chan}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "campaign_maps", filter: `campaign_id=eq.${campaignId}` }, refresh)
      // realtime can't filter deletes
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "campaign_maps" }, refresh)
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [campaignId, qc, chan]);
  return useQuery({
    queryKey: ["campaign-maps", campaignId],
    // an unshared map sends players no realtime event (they can't read it any more), so poll as well
    refetchInterval: 30000,
    queryFn: async () => must(await supabase.from("campaign_maps").select("*").eq("campaign_id", campaignId).order("created_at")),
  });
}

type Tool = { shape: "lasso" | "rect"; mode: "reveal" | "cover" };

export function MapView({ m, isDm, busy, patch, remove, collapseKey, diagonals = "5" }: {
  m: MapRow; isDm: boolean; busy?: boolean; patch?: (p: MapPatch) => void; remove?: () => void; collapseKey?: string; diagonals?: Diagonals;
}) {
  const url = useQuery({
    queryKey: ["map-url", m.bucket, m.image],
    staleTime: 50 * 60 * 1000,
    queryFn: async () => must(await supabase.storage.from(m.bucket).createSignedUrl(m.image, 3600)).signedUrl,
  });
  const fog = fogOf(m.revealed);
  const grid = gridOf(m.grid);
  const tokens = tokensOf(m.tokens);
  const [modeState, setMode] = useState<GridMode>(grid ? "tokens" : "fog");
  const mode: GridMode = grid ? (modeState === "fog" && !m.fog ? "tokens" : modeState) : "fog";
  const [setup, setSetup] = useState(false);
  const visible = useCallback((x: number, y: number) => fogVisible(m.fog, fogOf(m.revealed), x, y), [m.fog, m.revealed]);
  const battle = useBattle({
    grid: grid ?? NO_GRID, tokens, isDm: isDm && !!patch, diagonals, mode, width: m.width, height: m.height, visible,
    saveGrid: patch ? (g) => patch({ grid: g }) : undefined, saveTokens: patch ? (t) => patch({ tokens: t }) : undefined,
  });
  const editing = isDm && m.fog && !!patch && mode === "fog";
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>({ shape: "lasso", mode: "reveal" });
  const [draft, setDraft] = useState<number[] | null>(null);
  const start = useRef<[number, number] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const maskId = `fog-${useId().replace(/:/g, "")}`;

  const at = (ev: ReactPointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect();
    return [clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height)];
  };
  const down = (ev: ReactPointerEvent) => {
    if (!editing) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    start.current = at(ev);
    setDraft([...start.current]);
  };
  const move = (ev: ReactPointerEvent) => {
    if (!start.current) return;
    const [x, y] = at(ev);
    if (tool.shape === "rect") {
      const [sx, sy] = start.current;
      setDraft(rectPts(Math.min(x, sx), Math.min(y, sy), Math.abs(x - sx), Math.abs(y - sy)));
      return;
    }
    // lasso: keep a point every ~0.4% of the map so a long outline stays small
    setDraft((d) => {
      if (!d) return d;
      const px = d[d.length - 2]!, py = d[d.length - 1]!;
      return Math.hypot(x - px, y - py) < 0.004 ? d : [...d, x, y];
    });
  };
  const up = () => {
    const d = draft;
    start.current = null; setDraft(null);
    if (!d || d.length < 6 || area(d) < 0.00005) return;
    patch!({ revealed: [...fog, { op: tool.mode, pts: d.map(round) }] });
  };

  return (
    <Card title={m.name} collapseKey={collapseKey} actions={isDm && patch ? (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={m.shared} disabled={busy} onChange={(ev) => patch({ shared: ev.target.checked })} /> Shared with players</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={m.fog} disabled={busy} onChange={(ev) => patch({ fog: ev.target.checked })} /> Fog of war</label>
        <Button variant="ghost" className="px-2 py-0.5 text-xs" aria-expanded={setup} onClick={() => setSetup(!setup)}>{grid ? "Grid settings" : "Add a battle grid"}</Button>
        {remove && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={remove}>Remove</Button>}
      </div>
    ) : undefined}>
      {setup && isDm && patch && (
        <div className="mb-2 rounded border border-line p-2">
          <GridSetup width={m.width} height={m.height} grid={grid} save={(g) => { patch(g ? { grid: g } : { grid: null, tokens: [] }); setSetup(false); if (g) setMode("tokens"); }} />
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        {grid && isDm && patch && (
          <span className="inline-flex overflow-hidden rounded-md border border-line-strong" role="group" aria-label="Map tool">
            {([["tokens", "Tokens"], ["terrain", "Terrain"], ...(m.fog ? [["fog", "Fog"]] : [])] as [GridMode, string][]).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
                className={`px-2 py-0.5 text-xs ${mode === k ? "bg-accent-solid text-white" : "hover:bg-raised"}`}>{label}</button>
            ))}
          </span>
        )}
        {editing && (
          <>
            <span className="inline-flex overflow-hidden rounded-md border border-line-strong" role="group" aria-label="Fog tool">
              {([["lasso", "Lasso"], ["rect", "Rectangle"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={tool.shape === k} onClick={() => setTool({ ...tool, shape: k })}
                  className={`px-2 py-0.5 text-xs ${tool.shape === k ? "bg-accent-solid text-white" : "hover:bg-raised"}`}>{label}</button>
              ))}
            </span>
            <span className="inline-flex overflow-hidden rounded-md border border-line-strong" role="group" aria-label="Fog action">
              {([["reveal", "Uncover"], ["cover", "Cover again"]] as const).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={tool.mode === k} onClick={() => setTool({ ...tool, mode: k })}
                  className={`px-2 py-0.5 text-xs ${tool.mode === k ? "bg-accent-solid text-white" : "hover:bg-raised"}`}>{label}</button>
              ))}
            </span>
            <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!fog.length || busy} onClick={() => patch!({ revealed: fog.slice(0, -1) })}>Undo</Button>
            <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!fog.length || busy} onClick={() => confirm("Cover the whole map again?") && patch!({ revealed: [] })}>Cover all</Button>
            <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={busy} onClick={() => patch!({ revealed: [{ op: "reveal", pts: rectPts(0, 0, 1, 1) }] })}>Uncover all</Button>
          </>
        )}
        <span className="ml-auto flex items-center gap-1">
          <span className="text-muted">Zoom</span>
          <Select aria-label="Zoom" className="w-24 py-1" value={zoom} onChange={(ev) => setZoom(Number(ev.target.value))}>
            {[1, 1.5, 2, 3].map((z) => <option key={z} value={z}>{z * 100}%</option>)}
          </Select>
        </span>
      </div>
      {grid && battle.tools && <div className="mb-2">{battle.tools}</div>}
      {grid && isDm && patch && mode === "tokens" && !battle.selected && <div className="mb-2"><AddTokens campaignId={m.campaign_id} grid={grid} tokens={tokens} save={(t) => patch({ tokens: t })} /></div>}
      {grid && battle.info && <p className="mb-2 text-sm" aria-live="polite">{battle.info}</p>}
      {editing && <p className="mb-2 text-xs text-muted">{tool.shape === "lasso" ? "Draw around an area" : "Drag a rectangle"} to {tool.mode === "reveal" ? "uncover it" : "cover it again"}. You see the covered parts dimmed; players see them black.{m.shared ? "" : " Players can't see this map until you share it."}</p>}
      <div className="max-h-[75vh] overflow-auto rounded border border-line">
        {url.isLoading ? <Spinner /> : url.error ? <ErrorText error={url.error} /> : (
          <div ref={box} className={`relative select-none ${editing ? "cursor-crosshair" : ""}`} style={{ width: `${zoom * 100}%`, aspectRatio: `${m.width} / ${m.height}`, touchAction: editing ? "none" : undefined }}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDraft(null); }}>
            <img src={url.data} alt={m.name} draggable={false} className="absolute inset-0 h-full w-full" />
            {m.fog && (
              <svg role="img" className="absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-label={isDm ? "Fog of war" : "Unexplored areas are hidden"}>
                <defs>
                  <mask id={maskId}>
                    <rect x="-0.01" y="-0.01" width="1.02" height="1.02" fill="white" />
                    {fog.map((f, i) => <polygon key={i} points={pointsAttr(f.pts)} fill={f.op === "reveal" ? "black" : "white"} />)}
                  </mask>
                </defs>
                <rect x="-0.01" y="-0.01" width="1.02" height="1.02" fill="#0c0a09" opacity={isDm ? 0.55 : 1} mask={`url(#${maskId})`} />
                {draft && draft.length >= 4 && (
                  <polygon points={pointsAttr(draft)} fill={tool.mode === "reveal" ? "rgba(250,204,21,0.25)" : "rgba(0,0,0,0.4)"} stroke="#facc15" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                )}
              </svg>
            )}
            {grid && battle.layer}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Every map the DM is sharing right now, for a player's sheet. */
export function SharedMaps({ campaignId }: { campaignId: string }) {
  const maps = useCampaignMaps(campaignId);
  if (maps.isLoading) return <Spinner />;
  if (maps.error) return <ErrorText error={maps.error} />;
  const shared = (maps.data ?? []).filter((m) => m.shared);
  if (!shared.length) return <Card title="Maps"><p className="text-sm text-muted">The DM isn't sharing a map right now. Shared maps show up here as soon as they are.</p></Card>;
  return (
    <div className="space-y-3">
      <p className="text-right text-sm"><Link to={`/campaign/${campaignId}/maps`} className="text-accent hover:underline">Open the maps full size</Link></p>
      {shared.map((m) => <MapView key={m.id} m={m} isDm={false} collapseKey={`map:${m.id}`} />)}
    </div>
  );
}
