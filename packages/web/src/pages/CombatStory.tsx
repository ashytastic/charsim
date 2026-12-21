/**
 * The combat tracker's links out (AI DM step 5b): the battle map the fight is on, set up in one go (both sides placed
 * by engine deploy()), and the story the fight came from (a scene in the cockpit) — won resolves the scene there.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { deploy, fightsAtRange, foesStanding, pcFightsAtRange, squaresOf, type CombatState, type Derived, type Diagonals } from "@cs/engine";
import type { StoryData } from "../lib/story";
import type { Monster } from "@cs/schema";
import { combatToken, engineGrid, gridOf, tokensOf, type GridSpec, type MapToken } from "../components/BattleGrid";
import type { MapRow } from "../components/MapView";
import { BATTLE_MAPS, stockMapFor } from "../lib/battlemaps";
import { supabase, must } from "../lib/supabase";
import { Button, Card, Select } from "../components/ui";

/** The story card: where this fight belongs, and ending it (won resolves the scene in the cockpit). */
export function FightEnd({ campaignId, story, state, busy, end, assisted }: {
  campaignId: string; story?: StoryData; state: CombatState; busy: boolean; end: (won: boolean) => void; assisted?: boolean;
}) {
  const left = foesStanding(state).length;
  const over = state.round > 0 && left === 0 && state.combatants.some((c) => c.kind === "monster");
  if (!story && !over) return null;
  return (
    <Card title={story ? `From the story: ${story.label}` : "Every foe is down"}
      actions={story ? <Link to={`/campaign/${campaignId}/${assisted ? "play" : "cockpit"}`} className="text-xs text-accent hover:underline">{assisted ? "Story" : "Cockpit"} (the fight carries on)</Link> : null}>
      <p className="text-sm" role="status">
        {over ? "Every foe is down or out of the fight." : state.round > 0 ? `${left} ${left === 1 ? "foe is" : "foes are"} still standing.` : "The fight hasn't started yet."}
        {story ? ` Ending it here takes you back to the ${assisted ? "story" : "cockpit"}.` : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {story ? (
          <>
            <Button variant={over ? "primary" : "secondary"} disabled={busy} onClick={() => end(true)}>Won: end the fight and resolve the scene</Button>
            <Button variant="ghost" disabled={busy} onClick={() => end(false)}>End it without resolving (fled, talked, called off)</Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => end(true)}>End combat</Button>
        )}
      </div>
    </Card>
  );
}

type Pc = { d: Derived };

/** Put the fight on a battle map: a stock battlemap (new map) or one of the campaign's gridded maps, everyone placed. */
export function BattleSetup({ campaignId, qc, maps, state, byId, party, diagonals, done, auto }: {
  campaignId: string; qc: QueryClient; maps: MapRow[]; state: CombatState; byId: Map<string, Monster>; party: Map<string, Pc>; diagonals: Diagonals;
  done: (msg: string) => void;
  /** Place everyone at once on the stock map that fits this place (assisted mode, monsters acting by themselves). */
  auto?: { hint: string };
}) {
  const gridded = maps.filter((m) => gridOf(m.grid));
  const [pick, setPick] = useState(gridded[0] ? `m:${gridded[0].id}` : `b:${BATTLE_MAPS[0]!.id}`);
  const [share, setShare] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = state.combatants.filter((c) => c.kind !== "lair" && !c.out);
  // a look at the picked map, to match the scene's mood (signed URL to the private image, as MapView does)
  const shown = pick.startsWith("m:") ? gridded.find((m) => m.id === pick.slice(2)) : undefined;
  const stockShown = pick.startsWith("b:") ? BATTLE_MAPS.find((b) => b.id === pick.slice(2)) : undefined;
  const img = shown ? { bucket: shown.bucket, image: shown.image } : stockShown ? { bucket: "adventure-maps", image: `battlemaps/${stockShown.id}.webp` } : undefined;
  const preview = useQuery({
    queryKey: ["map-url", img?.bucket, img?.image],
    enabled: !!img,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => must(await supabase.storage.from(img!.bucket).createSignedUrl(img!.image, 3600)).signedUrl,
  });
  // auto: the stock map that fits the place (reused if the campaign has it already), as soon as both sides are here
  const tried = useRef(false);
  useEffect(() => {
    if (!auto || tried.current || !who.some((c) => c.kind === "pc") || !who.some((c) => c.kind === "monster")) return;
    tried.current = true;
    const stock = stockMapFor(auto.hint);
    const have = maps.find((m) => m.image === `battlemaps/${stock.id}.webp` && gridOf(m.grid));
    void place(have ? `m:${have.id}` : `b:${stock.id}`);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  if (!who.length) return null;

  const place = async (pick: string) => {
    setBusy(true); setError(null);
    try {
      const existing = pick.startsWith("m:") ? gridded.find((m) => m.id === pick.slice(2)) : undefined;
      const stock = pick.startsWith("b:") ? BATTLE_MAPS.find((b) => b.id === pick.slice(2)) : undefined;
      const grid: GridSpec | null = existing ? gridOf(existing.grid) : stock?.grid ?? null;
      if (!grid) throw new Error("Pick a map.");
      const uids = new Set(who.map((c) => c.uid));
      // this fight's old tokens on that map go; anything else stays where it is
      const keep = existing ? tokensOf(existing.tokens).filter((t) => !t.combatant || !uids.has(t.combatant)) : [];
      const made = who.map((c) => {
        const p = c.character ? party.get(c.character) : undefined;
        return combatToken(c, c.monster ? byId.get(c.monster) : undefined, p ? { size: p.d.race?.size, speed: p.d.speed.walk } : undefined);
      });
      const pcs = made.filter((t) => t.side === "party"), foes = made.filter((t) => t.side !== "party");
      const taken = keep.flatMap((t) => squaresOf(t, t.x, t.y));
      // archers and casters start 10–15 ft behind their side's front line
      const back = (t: (typeof made)[number]) => {
        const p = t.character ? party.get(t.character) : undefined, m = t.monster ? byId.get(t.monster) : undefined;
        return p ? pcFightsAtRange(p.d) : m ? fightsAtRange(m) : false;
      };
      const spots = deploy(engineGrid(grid, diagonals), pcs.map((t) => ({ size: t.size, back: back(t) })), foes.map((t) => ({ size: t.size, back: back(t) })), { taken });
      if (!spots) throw new Error("There's no room for everyone on that map.");
      const tokens: MapToken[] = [
        ...keep,
        ...pcs.map((t, i) => ({ ...t, x: spots.party[i]![0], y: spots.party[i]![1] })),
        ...foes.map((t, i) => ({ ...t, x: spots.foes[i]![0], y: spots.foes[i]![1] })),
      ];
      const r = existing
        ? await supabase.from("campaign_maps").update({ tokens: tokens as never, ...(share ? { shared: true } : {}) }).eq("id", existing.id)
        : await supabase.from("campaign_maps").insert({ campaign_id: campaignId, name: stock!.name, bucket: "adventure-maps", image: `battlemaps/${stock!.id}.webp`, width: stock!.width, height: stock!.height, fog: false, grid: stock!.grid, tokens: tokens as never, shared: share });
      if (r.error) throw new Error(r.error.message);
      await qc.invalidateQueries({ queryKey: ["campaign-maps", campaignId] });
      done(`Everyone is on the map${share ? " and the players can see it" : ""}. Drag tokens to adjust.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <Card title="Battle map">
      <p className="text-sm text-muted">This fight isn't on a battle map yet. Put it on one to see positions and let the monster AI plan its moves.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <Select aria-label="Battle map for this fight" className="w-auto!" value={pick} onChange={(ev) => setPick(ev.target.value)}>
          {gridded.length > 0 && <optgroup label="Campaign maps">{gridded.map((m) => <option key={m.id} value={`m:${m.id}`}>{m.name}</option>)}</optgroup>}
          <optgroup label="New battle map">{BATTLE_MAPS.map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}</optgroup>
        </Select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={share} onChange={(ev) => setShare(ev.target.checked)} /> Show it to the players</label>
        <Button disabled={busy} onClick={() => void place(pick)}>Place everyone</Button>
      </div>
      {error && <p className="mt-1 text-sm text-red-500">{error}</p>}
      {auto && busy && <p className="mt-1 text-sm text-muted" role="status">Putting everyone on a battle map…</p>}
      <div className="mt-3 flex h-64 items-center justify-center overflow-hidden rounded-md border border-line bg-surface sm:h-80" aria-label="Map preview">
        {preview.data
          ? <img key={preview.data} src={preview.data} alt={`Preview of ${shown?.name ?? stockShown?.name ?? "the map"}`} className="h-full w-full object-contain" />
          : <span className="text-xs text-subtle">{preview.isError ? "Couldn't load the preview." : "Loading the preview…"}</span>}
      </div>
    </Card>
  );
}
