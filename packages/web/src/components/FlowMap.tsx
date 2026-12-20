/**
 * The cockpit's map (AI DM step 5b, map links): the location's map from the book with a pin on each keyed area, or the
 * region map with a pin per location. Click a pin to go there. Pins show where the party is, the ways on, what was
 * visited and what was resolved. Images are the adventure's maps in the private "adventure-maps" bucket.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAreaKey, mapSheets, nearOnMap, type FlowProgress } from "@cs/engine";
import type { AdventureFlow, FlowLocation } from "@cs/schema";
import { supabase, must } from "../lib/supabase";
import { Card } from "./ui";

type Pin = { id: string; label: string; name: string; x: number; y: number; state: "here" | "next" | "done" | "seen" | "other" };
const STYLE: Record<Pin["state"], string> = {
  here: "bg-accent text-white ring-4 ring-accent/40 z-10",
  next: "bg-amber-400 text-black ring-2 ring-amber-200",
  done: "bg-emerald-600 text-white",
  seen: "bg-sky-600 text-white",
  other: "bg-white/85 text-black border border-black/50",
};

function useMapUrl(path: string | undefined) {
  return useQuery({
    queryKey: ["map-url", "adventure-maps", path],
    enabled: !!path,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => must(await supabase.storage.from("adventure-maps").createSignedUrl(path!, 3600)).signedUrl,
  });
}

/** A sheet's tab label: the map's name without the location's ("Keep, Level 2" → "Level 2", "Keep Cellars" → "Cellars"). */
const sheetLabel = (name: string | undefined, loc: FlowLocation, i: number) => {
  if (name?.includes(", ")) { const rest = name.slice(name.lastIndexOf(", ") + 2); return rest[0]!.toUpperCase() + rest.slice(1); }
  // …but "Manor and Tavern" stays whole: what is left must stand alone
  if (name && name !== loc.name && name.startsWith(`${loc.name} `) && /^[A-Z\d]/.test(name.slice(loc.name.length + 1))) return name.slice(loc.name.length + 1);
  return name && (name !== loc.name || !i) ? name : i ? `Sheet ${i + 1}` : loc.name;
};

export function FlowMapCard({ flow, book, p, loc, goScene, goLocation, busy, mapNames }: {
  flow: AdventureFlow; book: string; p: FlowProgress; loc?: FlowLocation; busy: boolean;
  goScene: (location: string, scene: string) => void; goLocation: (location: string) => void;
  /** map id → the adventure's name for it (sheet tabs). */
  mapNames?: Record<string, string>;
}) {
  // "here" opens the sheet with the party's scene; a sheet picked by hand holds until the party moves, the region
  // until it goes somewhere else
  const [picked, setPicked] = useState<{ tab: "here" | "region" | number; at: string }>({ tab: "here", at: "" });
  const at = `${p.location}/${p.scene ?? ""}`;
  const moved = typeof picked.tab === "number" ? picked.at !== at : picked.tab === "region" && picked.at.split("/")[0] !== p.location;
  const tabState = moved ? "here" : picked.tab;
  const setTab = (t: "here" | "region" | number) => setPicked({ tab: t, at });
  const sheets = mapSheets(loc);
  const atSheet = Math.max(0, sheets.findIndex((m) => m.pins.some((q) => q.scene === p.scene)));
  const sheetIx = typeof tabState === "number" && tabState < sheets.length ? tabState : atSheet;
  const tab = tabState !== "region" && sheets.length ? "here" : flow.region ? "region" : "here";
  const sheet = sheets[sheetIx];
  const sc = loc?.scenes.find((s) => s.key === p.scene);
  let pins: Pin[] = [], map: string | undefined;
  if (tab === "here" && loc && sheet) {
    map = sheet.map;
    const next = new Set([...(sc?.links ?? []), ...(sc && (sc.links.length < 2) ? nearOnMap(loc, sc.key, 2) : [])]);
    pins = sheet.pins.map((q, i) => {
      const s = loc.scenes.find((x) => x.key === q.scene);
      const state: Pin["state"] = q.scene === p.scene ? "here" : p.resolved.includes(`${loc.id}/${q.scene}`) ? "done" : next.has(q.scene) ? "next" : (p.visited[loc.id] ?? []).includes(q.scene) ? "seen" : "other";
      return { id: `${q.scene}:${i}`, label: isAreaKey(q.scene) ? q.scene : "", name: s ? `${isAreaKey(s.key) ? `${s.key}. ` : ""}${s.name}` : q.scene, x: q.x, y: q.y, state };
    });
  } else if (flow.region) {
    map = flow.region.map;
    const exits = new Set([...(loc?.exits ?? []), ...(sc?.exits ?? [])].map((e) => e.location));
    pins = flow.region.pins.map((q, i) => {
      const l = flow.locations.find((x) => x.id === q.location);
      const state: Pin["state"] = q.location === p.location ? "here" : exits.has(q.location) ? "next" : p.visited[q.location]?.length ? "seen" : "other";
      return { id: `${q.location}:${i}`, label: "", name: l?.name ?? q.location, x: q.x, y: q.y, state };
    });
  }
  const url = useMapUrl(map ? `${book}/${map}.webp` : undefined);
  if (!map) return null;
  const pick = (pin: Pin) => {
    const key = pin.id.slice(0, pin.id.lastIndexOf(":"));
    if (tab === "here" && loc) goScene(loc.id, key);
    else { goLocation(key); setTab("here"); } // arrived: show the place's own map (the region tab stays if it has none)
  };

  return (
    <Card title="Map" collapseKey="cockpit-map" actions={
      <span className="flex gap-1 text-xs" role="tablist" aria-label="Which map">
        {loc && sheets.map((m, i) => {
          const on = tab === "here" && i === sheetIx;
          return <button key={m.map} type="button" role="tab" aria-selected={on} className={`rounded px-2 py-0.5 ${on ? "bg-accent text-white" : "text-muted hover:text-accent"}`} onClick={() => setTab(i)}>{sheets.length > 1 ? sheetLabel(mapNames?.[m.map], loc, i) : loc.name}</button>;
        })}
        {flow.region && <button type="button" role="tab" aria-selected={tab === "region"} className={`rounded px-2 py-0.5 ${tab === "region" ? "bg-accent text-white" : "text-muted hover:text-accent"}`} onClick={() => setTab("region")}>Region</button>}
      </span>
    }>
      <div className="max-h-[75vh] overflow-auto rounded-md border border-line">
        <div className="relative">
          {url.data ? <img src={url.data} alt={`Map: ${tab === "here" ? loc?.name : "the region"}`} className="block w-full select-none" draggable={false} /> : <div className="flex h-64 items-center justify-center text-xs text-subtle">{url.isError ? "Couldn't load the map." : "Loading the map…"}</div>}
          {url.data && (
            <ul aria-label={tab === "here" ? "Areas on the map" : "Places on the map"}>
              {pins.map((pin) => (
                <li key={pin.id} className={`absolute size-0 ${pin.state === "here" ? "z-10" : ""}`} style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}>
                  <button type="button" disabled={busy || pin.state === "here"} title={pin.name} aria-label={`Map: ${pin.name}`} aria-current={pin.state === "here" ? "location" : undefined} onClick={() => pick(pin)}
                    className={`flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full font-bold shadow-md transition hover:scale-125 disabled:cursor-default ${pin.label ? "h-6 min-w-6 px-1 text-[0.7rem]" : "size-4"} ${STYLE[pin.state]}`}>
                    {pin.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        <span><span className="mr-1 inline-block size-2.5 rounded-full bg-accent align-middle" />here</span>
        <span><span className="mr-1 inline-block size-2.5 rounded-full bg-amber-400 align-middle" />{tab === "here" ? "ways on" : "roads from here"}</span>
        {tab === "here" && <span><span className="mr-1 inline-block size-2.5 rounded-full bg-emerald-600 align-middle" />done</span>}
        <span><span className="mr-1 inline-block size-2.5 rounded-full bg-sky-600 align-middle" />visited</span>
        <span>Click a pin to go there.</span>
      </p>
    </Card>
  );
}
