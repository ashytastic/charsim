/**
 * The battle grid on a campaign map (AI DM milestone step 1): grid lines, terrain the DM paints per square, and
 * creature tokens. Selecting a token shows where it can move with the movement it has left (engine grid.ts: difficult
 * terrain, allies and enemies, diagonals per the campaign rule); hovering shows the path, its cost and the opportunity
 * attacks it provokes, or the distance and cover to another creature. The DM moves tokens; players can select one to
 * see the same numbers but can't move it. Grid and tokens live on campaign_maps (grid, tokens).
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  cover, COVER_BONUS, deploy, derive, distanceFt, fightsAtRange, footprint, movement, normalizeCharacter, normalizeSettings, pcFightsAtRange, opportunityAttacks, setTerrain, squaresOf, terrainAt,
  type BattleGrid, type CreatureSize, type Diagonals, type Square, type TerrainCode, type Token,
} from "@cs/engine";
import { useQuery } from "@tanstack/react-query";
import type { Combatant, CombatState, Derived } from "@cs/engine";
import type { Monster } from "@cs/schema";
import type { Json } from "../lib/database.types";
import { supabase, must } from "../lib/supabase";
import { useCampaignContent, useMonsters } from "../lib/content";
import { Button, Select } from "./ui";

export type GridSpec = { cols: number; rows: number; x0: number; y0: number; cell: number; terrain: string };
export type Side = "party" | "enemy" | "neutral";
export type MapToken = {
  uid: string; name: string; x: number; y: number; size: CreatureSize; side: Side;
  /** Walking speed; fly/swim when it has them. */
  speed: number; fly?: number; swim?: number;
  /** Feet moved this turn, Dash taken, flying now, prone (crawls). */
  moved?: number; dash?: boolean; flying?: boolean; prone?: boolean;
  /** Longest melee reach in feet (opportunity attacks), default 5. */
  reach?: number;
  monster?: string; character?: string; combatant?: string;
};

const SIZES: CreatureSize[] = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
const SIDES: Side[] = ["party", "enemy", "neutral"];
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export function gridOf(j: Json | null | undefined): GridSpec | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const cols = Math.round(num(j.cols, 0)), rows = Math.round(num(j.rows, 0)), cell = num(j.cell, 0);
  if (cols < 1 || rows < 1 || cell <= 0) return null;
  const raw = typeof j.terrain === "string" ? j.terrain : "";
  const terrain = (raw + ".".repeat(cols * rows)).slice(0, cols * rows);
  return { cols, rows, cell, x0: num(j.x0, 0), y0: num(j.y0, 0), terrain };
}
export function tokensOf(j: Json | null | undefined): MapToken[] {
  if (!Array.isArray(j)) return [];
  return j.flatMap((t) => {
    if (!t || typeof t !== "object" || Array.isArray(t) || typeof t.uid !== "string") return [];
    const size = SIZES.includes(t.size as CreatureSize) ? (t.size as CreatureSize) : "medium";
    const side = SIDES.includes(t.side as Side) ? (t.side as Side) : "neutral";
    return [{ ...(t as unknown as MapToken), name: typeof t.name === "string" ? t.name : "?", x: num(t.x, 0), y: num(t.y, 0), size, side, speed: num(t.speed, 30) }];
  });
}
export const engineGrid = (g: GridSpec, diagonals: Diagonals): BattleGrid => ({ cols: g.cols, rows: g.rows, terrain: g.terrain, diagonals });
export const engineToken = (t: MapToken): Token => ({ uid: t.uid, x: t.x, y: t.y, size: t.size, side: t.side, speeds: { walk: t.speed, fly: t.fly, swim: t.swim } });
/** Feet a token may still move this turn. */
export const budgetOf = (t: MapToken) => Math.max(0, ((t.flying && t.fly ? t.fly : t.speed) * (t.dash ? 2 : 1)) - (t.moved ?? 0));
/** A short label for a token: initials plus a trailing number ("Goblin 3" → "G3"). */
export function initials(name: string): string {
  const n = /\s(\d+)$/.exec(name)?.[1] ?? "";
  const words = name.replace(/\s\d+$/, "").split(/\s+/).filter(Boolean);
  return ((words.length > 1 && !n ? words[0]![0]! + words[1]![0]! : words[0]?.[0] ?? "?") + n).toUpperCase().slice(0, 3);
}
/** A free square for a new token: the first one, from the middle out, where it fits. */
export function freeSpot(g: GridSpec, tokens: MapToken[], size: CreatureSize): Square | null {
  const eg = engineGrid(g, "5"), n = footprint(size);
  const taken = new Set(tokens.flatMap((t) => squaresOf(t, t.x, t.y)).map(([x, y]) => `${x},${y}`));
  const cx = Math.floor(g.cols / 2), cy = Math.floor(g.rows / 2);
  for (let r = 0; r < Math.max(g.cols, g.rows); r++) {
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || x < 0 || y < 0 || x + n > g.cols || y + n > g.rows) continue;
      if (squaresOf({ size }, x, y).every(([a, b]) => !taken.has(`${a},${b}`) && [".", "d"].includes(terrainAt(eg, a, b)))) return [x, y];
    }
  }
  return null;
}

export const TERRAIN: { code: TerrainCode; label: string; fill: string }[] = [
  { code: ".", label: "Open", fill: "transparent" },
  { code: "d", label: "Difficult", fill: "rgba(250,204,21,0.38)" },
  { code: "#", label: "Wall", fill: "rgba(220,38,38,0.5)" },
  { code: "o", label: "Obstacle", fill: "rgba(234,88,12,0.45)" },
  { code: "w", label: "Deep water", fill: "rgba(37,99,235,0.4)" },
  { code: "p", label: "Pit / chasm", fill: "rgba(126,34,206,0.5)" },
];
const SIDE_FILL: Record<Side, string> = { party: "#0284c7", enemy: "#b91c1c", neutral: "#b45309" };

export type GridMode = "tokens" | "terrain" | "fog";
export type BattleState = ReturnType<typeof useBattle>;

/** State and drawing for one map's grid; `tools` go above the map, `layer` over the image, `info` under it. */
export function useBattle({ grid, tokens, isDm, diagonals, mode, width, height, visible, saveGrid, saveTokens }: {
  grid: GridSpec; tokens: MapToken[]; isDm: boolean; diagonals: Diagonals; mode: GridMode; width: number; height: number;
  /** Whether a point (fractions of the image) is outside the fog for this viewer. */
  visible: (fx: number, fy: number) => boolean;
  saveGrid?: (g: GridSpec) => void; saveTokens?: (t: MapToken[]) => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<Square | null>(null);
  const [paint, setPaint] = useState<{ code: TerrainCode; shape: "brush" | "rect" }>({ code: "#", shape: "brush" });
  const [stroke, setStroke] = useState<Square[] | null>(null);
  const [anywhere, setAnywhere] = useState(false);
  const rectStart = useRef<Square | null>(null);
  const eg = useMemo(() => engineGrid(grid, diagonals), [grid, diagonals]);
  // players only see tokens outside the fog
  const shown = useMemo(() => tokens.filter((t) => isDm || visible((grid.x0 + (t.x + footprint(t.size) / 2) * grid.cell) / width, (grid.y0 + (t.y + footprint(t.size) / 2) * grid.cell) / height)),
    [tokens, isDm, visible, grid, width, height]);
  const etoks = useMemo(() => shown.map(engineToken), [shown]);
  const selected = shown.find((t) => t.uid === sel);
  const moves = useMemo(() => (selected && mode === "tokens"
    ? movement(eg, etoks, engineToken(selected), { budget: anywhere && isDm ? 10000 : budgetOf(selected), mode: selected.flying && selected.fly ? "fly" : "walk", crawl: selected.prone })
    : null), [selected, mode, eg, etoks, anywhere, isDm]);

  const tokenAt = (x: number, y: number) => shown.find((t) => squaresOf(t, t.x, t.y).some(([a, b]) => a === x && b === y));
  const square = (ev: ReactPointerEvent<SVGSVGElement>): Square | null => {
    const r = ev.currentTarget.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * width, py = ((ev.clientY - r.top) / r.height) * height;
    const x = Math.floor((px - grid.x0) / grid.cell), y = Math.floor((py - grid.y0) / grid.cell);
    return x >= 0 && y >= 0 && x < grid.cols && y < grid.rows ? [x, y] : null;
  };
  const rect = (a: Square, b: Square): Square[] => {
    const out: Square[] = [];
    for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) out.push([x, y]);
    return out;
  };

  const moveTo = (t: MapToken, x: number, y: number) => {
    const cost = moves?.cost(x, y);
    if (cost === undefined || !saveTokens) return;
    saveTokens(tokens.map((o) => (o.uid === t.uid ? { ...o, x, y, moved: anywhere ? o.moved : (o.moved ?? 0) + cost } : o)));
  };
  const down = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const s = square(ev);
    if (!s) return;
    if (mode === "terrain" && isDm) {
      ev.currentTarget.setPointerCapture(ev.pointerId);
      rectStart.current = s;
      setStroke([s]);
      return;
    }
    const hit = tokenAt(...s);
    if (hit && hit.uid !== sel) return setSel(hit.uid);
    // the clicked square becomes the token's top-left square; a big token can step onto squares of its own space
    const own = selected && selected.x === s[0] && selected.y === s[1];
    if (selected && isDm && !own && moves?.cost(...s) !== undefined) return moveTo(selected, s[0], s[1]);
    setSel(null);
  };
  const move = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const s = square(ev);
    setHover(s);
    if (!s || !stroke || mode !== "terrain") return;
    if (paint.shape === "rect" && rectStart.current) setStroke(rect(rectStart.current, s));
    else if (!stroke.some(([x, y]) => x === s[0] && y === s[1])) setStroke([...stroke, s]);
  };
  const up = () => {
    if (stroke && saveGrid) saveGrid({ ...grid, terrain: setTerrain(eg, stroke, paint.code).terrain });
    setStroke(null); rectStart.current = null;
  };

  // ---- drawing (SVG in image pixels)
  const sq = (x: number, y: number, n = 1) => `M${grid.x0 + x * grid.cell} ${grid.y0 + y * grid.cell}h${grid.cell * n}v${grid.cell * n}h${-grid.cell * n}Z`;
  const lines = useMemo(() => {
    let d = "";
    for (let i = 0; i <= grid.cols; i++) d += `M${grid.x0 + i * grid.cell} ${grid.y0}V${grid.y0 + grid.rows * grid.cell}`;
    for (let j = 0; j <= grid.rows; j++) d += `M${grid.x0} ${grid.y0 + j * grid.cell}H${grid.x0 + grid.cols * grid.cell}`;
    return d;
  }, [grid]);
  const terrainPaths = useMemo(() => {
    const out: Record<string, string> = {};
    for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) {
      const c = grid.terrain[y * grid.cols + x]!;
      if (c !== ".") out[c] = (out[c] ?? "") + sq(x, y);
    }
    return out;
  }, [grid]); // eslint-disable-line react-hooks/exhaustive-deps
  const reach = useMemo(() => (moves ? [...moves.ends.keys()].map((k) => k.split(",").map(Number) as Square).reduce((d, [x, y]) => d + sq(x, y), "") : ""), [moves]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what the hover means
  let info: ReactNode = null;
  let path: Square[] | undefined;
  const hovered = hover ? tokenAt(...hover) : undefined;
  if (selected && hover && mode === "tokens" && hovered?.uid !== selected.uid) {
    const other = hovered;
    if (other) {
      const d = distanceFt(selected, other, diagonals);
      const c = cover(eg, etoks, engineToken(selected), engineToken(other));
      info = <>{selected.name} → {other.name}: <b>{d} ft</b>{c === "none" ? ", no cover" : c === "total" ? ", total cover (can't be targeted directly)" : `, ${c} cover (+${COVER_BONUS[c]} AC and Dex saves)`}</>;
    } else {
      const cost = moves?.cost(...hover);
      if (cost !== undefined) {
        path = moves!.path(...hover);
        const oas = anywhere ? [] : opportunityAttacks(eg, etoks, engineToken(selected), path!, (t) => shown.find((s) => s.uid === t.uid)?.reach ?? 5);
        info = <>{anywhere && isDm ? "Place here" : <>Move here: <b>{cost} ft</b> of {budgetOf(selected)} ft left</>}{oas.length ? <span className="text-amber-500"> · opportunity attack from {oas.map((o) => shown.find((s) => s.uid === o.uid)?.name).join(", ")}</span> : null}</>;
      } else {
        info = <>Can't get there this turn ({distanceFt(selected, { ...selected, x: hover[0], y: hover[1] }, diagonals)} ft in a straight line; {budgetOf(selected)} ft left)</>;
      }
    }
  } else if (selected && mode === "tokens") info = <>{selected.name}: {budgetOf(selected)} ft of movement left{selected.dash ? " (Dash)" : ""}{selected.prone ? ", crawling" : ""}. Hover a square or a creature.</>;
  else if (mode === "tokens" && shown.length) info = <>Click a creature to see where it can move{isDm ? " and move it" : ""}.</>;
  else if (mode === "terrain") info = <>{paint.shape === "brush" ? "Drag over squares" : "Drag a rectangle"} to paint them “{TERRAIN.find((t) => t.code === paint.code)!.label}”.</>;

  const center = (t: { x: number; y: number }, n: number) => [grid.x0 + (t.x + n / 2) * grid.cell, grid.y0 + (t.y + n / 2) * grid.cell] as const;
  const layer = (
    <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Battle grid"
      style={{ pointerEvents: mode === "fog" ? "none" : undefined, touchAction: mode === "fog" ? undefined : "none" }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setHover(null)} onPointerCancel={() => { setStroke(null); rectStart.current = null; }}>
      <path d={lines} stroke="rgba(0,0,0,0.35)" strokeWidth={1} vectorEffect="non-scaling-stroke" fill="none" />
      {isDm && mode !== "fog" && TERRAIN.filter((t) => terrainPaths[t.code]).map((t) => <path key={t.code} d={terrainPaths[t.code]} fill={mode === "terrain" ? t.fill : t.fill.replace(/[\d.]+\)$/, "0.18)")} />)}
      {stroke && <path d={stroke.map(([x, y]) => sq(x, y)).join("")} fill={TERRAIN.find((t) => t.code === paint.code)!.fill === "transparent" ? "rgba(255,255,255,0.35)" : TERRAIN.find((t) => t.code === paint.code)!.fill} stroke="#facc15" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      {reach && <path d={reach} fill="rgba(34,197,94,0.22)" />}
      {path && selected && path.length > 1 && (
        <polyline points={path.map((p) => center({ x: p[0], y: p[1] }, footprint(selected.size)).join(",")).join(" ")} fill="none" stroke="#facc15" strokeWidth={3} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
      )}
      {shown.map((t) => {
        const n = footprint(t.size), [cx, cy] = center(t, n), r = n * grid.cell * 0.42;
        return (
          <g key={t.uid} opacity={t.uid === sel || !sel ? 1 : 0.85}>
            <title>{t.name}</title>
            <circle cx={cx} cy={cy} r={r} fill={SIDE_FILL[t.side]} stroke={t.uid === sel ? "#facc15" : "white"} strokeWidth={t.uid === sel ? 4 : 2} vectorEffect="non-scaling-stroke" />
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fill="white" fontSize={r * 0.8} fontWeight={700} style={{ pointerEvents: "none" }}>{initials(t.name)}</text>
          </g>
        );
      })}
    </svg>
  );

  const update = (uid: string, p: Partial<MapToken>) => saveTokens?.(tokens.map((t) => (t.uid === uid ? { ...t, ...p } : t)));
  const tools = mode === "terrain" && isDm ? (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="inline-flex overflow-hidden rounded-md border border-line-strong" role="group" aria-label="Terrain">
        {TERRAIN.map((t) => (
          <button key={t.code} type="button" aria-pressed={paint.code === t.code} onClick={() => setPaint({ ...paint, code: t.code })}
            className={`flex items-center gap-1 px-2 py-0.5 text-xs ${paint.code === t.code ? "bg-accent-solid text-white" : "hover:bg-raised"}`}>
            <span className="inline-block h-3 w-3 rounded-sm border border-line-strong" style={{ background: t.fill }} />{t.label}
          </button>
        ))}
      </span>
      <span className="inline-flex overflow-hidden rounded-md border border-line-strong" role="group" aria-label="Brush">
        {([["brush", "Brush"], ["rect", "Rectangle"]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={paint.shape === k} onClick={() => setPaint({ ...paint, shape: k })}
            className={`px-2 py-0.5 text-xs ${paint.shape === k ? "bg-accent-solid text-white" : "hover:bg-raised"}`}>{label}</button>
        ))}
      </span>
    </div>
  ) : mode === "tokens" && isDm && selected ? (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <input aria-label="Token name" className="w-36 rounded-md border border-line-strong bg-surface px-2 py-0.5" value={selected.name} onChange={(ev) => update(selected.uid, { name: ev.target.value.slice(0, 40) })} />
      <Select aria-label="Size" className="w-28! px-2! py-0.5! text-sm!" value={selected.size} onChange={(ev) => update(selected.uid, { size: ev.target.value as CreatureSize })}>
        {SIZES.map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}
      </Select>
      <Select aria-label="Side" className="w-28! px-2! py-0.5! text-sm!" value={selected.side} onChange={(ev) => update(selected.uid, { side: ev.target.value as Side })}>
        <option value="party">Party</option><option value="enemy">Enemy</option><option value="neutral">Neutral</option>
      </Select>
      <label className="flex items-center gap-1">Speed <input type="number" min={0} step={5} aria-label="Walking speed" className="w-16 rounded-md border border-line-strong bg-surface px-1 py-0.5" value={selected.speed} onChange={(ev) => update(selected.uid, { speed: Math.max(0, Number(ev.target.value) || 0) })} /></label>
      {selected.fly ? <label className="flex items-center gap-1"><input type="checkbox" checked={!!selected.flying} onChange={(ev) => update(selected.uid, { flying: ev.target.checked })} /> Fly {selected.fly}</label> : null}
      <label className="flex items-center gap-1"><input type="checkbox" checked={!!selected.dash} onChange={(ev) => update(selected.uid, { dash: ev.target.checked })} /> Dash</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={!!selected.prone} onChange={(ev) => update(selected.uid, { prone: ev.target.checked })} /> Prone</label>
      <span className="text-muted">moved {selected.moved ?? 0} ft</span>
      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => update(selected.uid, { moved: 0, dash: false })}>Reset movement</Button>
      <label className="flex items-center gap-1"><input type="checkbox" checked={anywhere} onChange={(ev) => setAnywhere(ev.target.checked)} /> Place anywhere</label>
      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => { saveTokens?.(tokens.filter((t) => t.uid !== selected.uid)); setSel(null); }}>Remove</Button>
    </div>
  ) : null;

  return { layer, tools, info, selected, setSel, shown };
}

export const tokenUid = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A creature's size as a grid size ("Small or Medium" reads as the first one named). */
export function sizeOf(text: string | undefined): CreatureSize {
  const t = (text ?? "").toLowerCase();
  return SIZES.map((s) => [s, t.indexOf(s)] as const).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1])[0]?.[0] ?? "medium";
}
/** A token for a creature in the combat tracker: size, speeds and melee reach from its stat block (or the sheet's). */
export function combatToken(c: Combatant, m?: Monster, pc?: { size?: string; speed?: number }): Omit<MapToken, "x" | "y"> {
  const reach = Math.max(5, ...(m?.actions ?? []).map((a) => (a.attack?.kind.startsWith("melee") ? a.attack.reach ?? 5 : 5)));
  return {
    uid: tokenUid(), name: c.name, combatant: c.uid, character: c.character, monster: c.monster, side: c.kind === "pc" ? "party" : "enemy",
    size: m?.size ?? sizeOf(pc?.size), speed: m?.speed.walk ?? pc?.speed ?? 30, fly: m?.speed.fly, swim: m?.speed.swim, reach,
  };
}

/** The DM adds tokens: by hand, or the creatures of a combat running in this campaign that aren't on the map yet. */
export function AddTokens({ campaignId, grid, tokens, save }: { campaignId: string; grid: GridSpec; tokens: MapToken[]; save: (t: MapToken[]) => void }) {
  const [name, setName] = useState("");
  const [size, setSize] = useState<CreatureSize>("medium");
  const [side, setSide] = useState<Side>("enemy");
  const [speed, setSpeed] = useState(30);
  const [msg, setMsg] = useState<string | null>(null);
  const encounters = useQuery({
    queryKey: ["encounters", campaignId, "running"],
    queryFn: async () => must(await supabase.from("encounters").select("id, name, data").eq("campaign_id", campaignId)),
  });
  const running = (encounters.data ?? []).flatMap((e) => {
    const c = (e.data as { combat?: CombatState } | null)?.combat;
    return c?.combatants.length ? [{ id: e.id, name: e.name, combat: c }] : [];
  });
  const placed = new Set(tokens.map((t) => t.combatant).filter(Boolean));

  const add = (list: Omit<MapToken, "x" | "y">[]) => {
    let next = tokens;
    for (const t of list) {
      const spot = freeSpot(grid, next, t.size);
      if (!spot) { setMsg("No free square left for it."); break; }
      next = [...next, { ...t, x: spot[0], y: spot[1] }];
    }
    if (next !== tokens) { save(next); setMsg(null); }
  };
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <input aria-label="New token name" placeholder="Name" className="w-36 rounded-md border border-line-strong bg-surface px-2 py-0.5" value={name} onChange={(ev) => setName(ev.target.value.slice(0, 40))} />
        <Select aria-label="New token size" className="w-28! px-2! py-0.5! text-sm!" value={size} onChange={(ev) => setSize(ev.target.value as CreatureSize)}>
          {SIZES.map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}
        </Select>
        <Select aria-label="New token side" className="w-28! px-2! py-0.5! text-sm!" value={side} onChange={(ev) => setSide(ev.target.value as Side)}>
          <option value="party">Party</option><option value="enemy">Enemy</option><option value="neutral">Neutral</option>
        </Select>
        <label className="flex items-center gap-1">Speed <input type="number" min={0} step={5} aria-label="New token speed" className="w-16 rounded-md border border-line-strong bg-surface px-1 py-0.5" value={speed} onChange={(ev) => setSpeed(Math.max(0, Number(ev.target.value) || 0))} /></label>
        <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={!name.trim()} onClick={() => { add([{ uid: tokenUid(), name: name.trim(), size, side, speed }]); setName(""); }}>Add token</Button>
      </div>
      {running.some((e) => e.combat.combatants.some((c) => c.kind !== "lair" && !c.out && !placed.has(c.uid))) && (
        <FromCombats campaignId={campaignId} grid={grid} tokens={tokens} running={running} placed={placed} add={add} save={(t) => { save(t); setMsg(null); }} />
      )}
      {msg && <p className="text-xs text-amber-500">{msg}</p>}
      <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!tokens.length} onClick={() => save(tokens.map((t) => ({ ...t, moved: 0, dash: false })))}>New round: reset everyone's movement</Button>
    </div>
  );
}

/**
 * The running combats' creatures not yet on the map. "Add all" sets them up like a fight placed from the story:
 * each side together, archers and casters 10–15 ft behind its front line (engine deploy), else from the middle out.
 */
function FromCombats({ campaignId, grid, tokens, running, placed, add, save }: {
  campaignId: string; grid: GridSpec; tokens: MapToken[]; running: { id: string; name: string; combat: CombatState }[]; placed: Set<string | undefined>;
  add: (t: Omit<MapToken, "x" | "y">[]) => void; save: (t: MapToken[]) => void;
}) {
  const monsters = useMonsters(true);
  const byId = useMemo(() => new Map((monsters.data ?? []).map((m) => [m.id, m])), [monsters.data]);
  // the characters' sheets, for their size, speed and whether they fight from the back (shared with the combat page)
  const campaign = useQuery({ queryKey: ["campaign", campaignId], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", campaignId).single()) });
  const characters = useQuery({
    queryKey: ["characters", campaignId],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", campaignId).order("name")),
  });
  const { content } = useCampaignContent(campaign.data);
  const sheets = useMemo(() => {
    const out = new Map<string, Derived>();
    if (!content) return out;
    for (const c of characters.data ?? []) {
      const ch = normalizeCharacter(c.data);
      if (ch.complete) try { out.set(c.id, derive(ch, content)); } catch { /* an unreadable sheet: placed like anyone */ }
    }
    return out;
  }, [characters.data, content]);
  const diagonals = normalizeSettings(campaign.data?.settings).diagonals;
  const tokenOf = (c: Combatant) => {
    const d = c.character ? sheets.get(c.character) : undefined;
    return combatToken(c, c.monster ? byId.get(c.monster) : undefined, d ? { size: d.race?.size, speed: d.speed.walk } : undefined);
  };
  const backOf = (c: Combatant) => {
    const d = c.character ? sheets.get(c.character) : undefined, m = c.monster ? byId.get(c.monster) : undefined;
    return d ? pcFightsAtRange(d) : m ? fightsAtRange(m) : false;
  };
  const addAll = (left: Combatant[]) => {
    const made = left.map((c) => ({ c, t: tokenOf(c) }));
    const pcs = made.filter((x) => x.t.side === "party"), foes = made.filter((x) => x.t.side !== "party");
    const spots = pcs.length && foes.length
      ? deploy(engineGrid(grid, diagonals), pcs.map((x) => ({ size: x.t.size, back: backOf(x.c) })), foes.map((x) => ({ size: x.t.size, back: backOf(x.c) })), { taken: tokens.flatMap((t) => squaresOf(t, t.x, t.y)) })
      : null;
    if (!spots) return add(made.map((x) => x.t)); // one side only, or no room for a formation: from the middle out
    save([...tokens, ...pcs.map((x, i) => ({ ...x.t, x: spots.party[i]![0], y: spots.party[i]![1] })), ...foes.map((x, i) => ({ ...x.t, x: spots.foes[i]![0], y: spots.foes[i]![1] }))]);
  };
  const loading = monsters.isLoading || campaign.isLoading || characters.isLoading || !content;
  return (
    <>
      {running.map((e) => {
        const left = e.combat.combatants.filter((c) => c.kind !== "lair" && !c.out && !placed.has(c.uid));
        if (!left.length) return null;
        return (
          <div key={e.id} className="flex flex-wrap items-center gap-2">
            <span className="text-muted">From the combat “{e.name}”:</span>
            <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={loading} onClick={() => addAll(left)}>Add all {left.length}</Button>
            {left.map((c) => <Button key={c.uid} variant="ghost" className="px-2 py-0.5 text-xs" disabled={loading} onClick={() => add([tokenOf(c)])}>{c.name}</Button>)}
          </div>
        );
      })}
    </>
  );
}

/** Put a grid on any map: squares across and where the first line starts, in image pixels. */
export function GridSetup({ width, height, grid, save }: { width: number; height: number; grid: GridSpec | null; save: (g: GridSpec | null) => void }) {
  const [cols, setCols] = useState(grid?.cols ?? Math.max(1, Math.round(width / 50)));
  const [x0, setX0] = useState(grid?.x0 ?? 0);
  const [y0, setY0] = useState(grid?.y0 ?? 0);
  const cell = (width - x0) / Math.max(1, cols);
  const rows = Math.max(1, Math.floor((height - y0) / cell + 0.01));
  const apply = () => {
    // keep painted terrain where the old and new grids overlap
    const t: string[] = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) t.push(grid && x < grid.cols && y < grid.rows ? grid.terrain[y * grid.cols + x]! : ".");
    save({ cols, rows, x0, y0, cell, terrain: t.join("") });
  };
  return (
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <label className="flex items-center gap-1">Squares across <input type="number" min={1} max={200} aria-label="Squares across" className="w-16 rounded-md border border-line-strong bg-surface px-1 py-0.5" value={cols} onChange={(ev) => setCols(Math.min(200, Math.max(1, Math.round(Number(ev.target.value) || 1))))} /></label>
      <label className="flex items-center gap-1">Offset x <input type="number" min={0} aria-label="Grid offset x" className="w-16 rounded-md border border-line-strong bg-surface px-1 py-0.5" value={x0} onChange={(ev) => setX0(Math.max(0, Number(ev.target.value) || 0))} /></label>
      <label className="flex items-center gap-1">y <input type="number" min={0} aria-label="Grid offset y" className="w-16 rounded-md border border-line-strong bg-surface px-1 py-0.5" value={y0} onChange={(ev) => setY0(Math.max(0, Number(ev.target.value) || 0))} /></label>
      <span className="text-muted">{cols} × {rows} squares of {cell.toFixed(1)} px</span>
      <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={apply}>{grid ? "Update grid" : "Add grid"}</Button>
      {grid && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => confirm("Remove the grid, its terrain and its tokens?") && save(null)}>Remove grid</Button>}
    </div>
  );
}
