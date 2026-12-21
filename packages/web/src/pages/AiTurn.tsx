/**
 * The monster AI in the combat tracker (AI DM milestone step 3). When a monster's turn starts and the fight is on a
 * battle map (its tokens are linked to this combat's creatures), engine planTurn() proposes the turn: where to move,
 * whom to attack with what, or a breath weapon, a Dash, fleeing. The DM reads why, then "Do it" moves the token on the
 * map and rolls the attacks at their targets (they land in Monster rolls, ready to send), or ignores it.
 */
import { useEffect, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { fightsAtRange, learnTactics, monsterSaves, normalizeSettings, pcFightsAtRange, planTurn, type Combatant, type CombatState, type Derived, type Diagonals, type Leniency, type Tactics, type TurnChoice, type TurnPlan, type Unit } from "@cs/engine";
import type { Ability, Monster, StatEntry } from "@cs/schema";
import { engineGrid, gridOf, tokensOf, type MapToken } from "../components/BattleGrid";
import type { MapRow } from "../components/MapView";
import { supabase } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Button, Card } from "../components/ui";
import type { RollMode, RollOpts } from "./CombatTurn";

type Pc = { name: string; d: Derived; hp: number; conditions: string[] };
const ABILITIES: Ability[] = ["str", "dex", "con", "int", "wis", "cha"];
const OUT_OF_ACTION = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

/** The battle map this fight is on: the map with the most tokens linked to its creatures. */
export function battleMapOf(maps: MapRow[] | undefined, state: CombatState | null): MapRow | undefined {
  const uids = new Set(state?.combatants.map((c) => c.uid));
  let best: MapRow | undefined, most = 0;
  for (const m of maps ?? []) {
    if (!gridOf(m.grid)) continue;
    const n = tokensOf(m.tokens).filter((t) => t.combatant && uids.has(t.combatant)).length;
    if (n > most) { most = n; best = m; }
  }
  return best;
}

/** Write a map's tokens (shown at once, then saved). */
export async function saveMapTokens(qc: QueryClient, campaignId: string, map: MapRow, tokens: MapToken[]) {
  await qc.cancelQueries({ queryKey: ["campaign-maps", campaignId] });
  qc.setQueryData<MapRow[]>(["campaign-maps", campaignId], (rows) => rows?.map((r) => (r.id === map.id ? { ...r, tokens: tokens as never } : r)));
  const { error } = await supabase.from("campaign_maps").update({ tokens: tokens as never }).eq("id", map.id);
  await qc.invalidateQueries({ queryKey: ["campaign-maps", campaignId] });
  return error;
}

const bestAttack = (m: Monster) => Math.max(4, ...m.actions.map((e) => (e.attack?.damage ?? []).reduce((t, d) => t + d.average, 0)));

/** Everyone on the map as the AI sees them: hit points, AC and saves from the tracker and the characters' sheets. */
export function unitsOf(map: MapRow, state: CombatState, byId: Map<string, Monster>, party: Map<string, Pc>): Unit[] {
  const out: Unit[] = [];
  for (const t of tokensOf(map.tokens)) {
    const c = t.combatant ? state.combatants.find((x) => x.uid === t.combatant) : undefined;
    if (c?.out) continue;
    const base = { uid: c?.uid ?? t.uid, name: c?.name ?? t.name, x: t.x, y: t.y, size: t.size, side: t.side, reach: t.reach, speeds: { walk: t.speed, fly: t.fly, swim: t.swim } };
    const pc = c ? c.kind === "pc" : t.side === "party";
    if (pc) {
      const p = c?.character ? party.get(c.character) : undefined;
      const conditions = p?.conditions ?? [];
      out.push({
        ...base, pc: true, back: p ? pcFightsAtRange(p.d) : false, hp: p?.hp ?? 10, maxHp: p?.d.hp.max ?? 10, ac: p?.d.ac.value ?? 12, conditions, threat: 8,
        incapacitated: (p?.hp ?? 1) <= 0 || conditions.some((k) => OUT_OF_ACTION.includes(k)),
        ...(p ? { saves: Object.fromEntries(ABILITIES.map((a) => [a, p.d.abilities[a].save])), speeds: { walk: p.d.speed.walk ?? t.speed } } : {}),
      });
    } else {
      const m = c?.monster ? byId.get(c.monster) : undefined;
      const conditions = c?.conditions ?? [];
      out.push({
        ...base, pc: false, hp: c?.hp ?? 10, maxHp: c?.maxHp ?? 10, ac: c?.ac ?? 12, conditions,
        incapacitated: (c?.hp ?? 1) <= 0 || conditions.some((k) => OUT_OF_ACTION.includes(k)),
        ...(m ? { saves: monsterSaves(m), threat: bestAttack(m), speeds: { ...m.speed }, back: fightsAtRange(m) } : {}),
      });
    }
  }
  return out;
}

/** The DM picked another option than the AI's: learn from it (campaign settings "tactics", read fresh and written back). */
export async function teachTactics(qc: QueryClient, campaignId: string, chosen: TurnChoice, proposed: TurnChoice) {
  const row = await supabase.from("campaigns").select("settings").eq("id", campaignId).single();
  if (row.error) throw new Error(row.error.message);
  const settings = normalizeSettings(row.data.settings);
  const tactics = learnTactics(settings.tactics ?? {}, chosen.features, proposed.features);
  const { error } = await supabase.from("campaigns").update({ settings: { ...settings, tactics } as unknown as NonNullable<Json> }).eq("id", campaignId);
  if (error) throw new Error(error.message);
  await qc.invalidateQueries({ queryKey: ["campaign", campaignId] });
  return tactics;
}

export function AiTurn({ campaignId, qc, map, state, active, monster, byId, party, diagonals, leniency, tactics, roll, log }: {
  campaignId: string; qc: QueryClient; map: MapRow | undefined; state: CombatState; active: Combatant; monster: Monster;
  byId: Map<string, Monster>; party: Map<string, Pc>; diagonals: Diagonals; leniency: Leniency; tactics?: Tactics;
  roll: (c: Combatant, e: StatEntry, mode: RollMode, cost: number | undefined, opts: RollOpts) => void;
  log: (line: string) => void;
}) {
  const [plan, setPlan] = useState<TurnPlan | null>(null);
  const [status, setStatus] = useState<"open" | "done" | "dismissed">("open");
  const [taken, setTaken] = useState<TurnChoice | null>(null);
  const [learned, setLearned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = map ? tokensOf(map.tokens).find((t) => t.combatant === active.uid) : undefined;

  const think = () => {
    if (!map || !token) return;
    try {
      const g = gridOf(map.grid)!;
      setPlan(planTurn({ grid: engineGrid(g, diagonals), units: unitsOf(map, state, byId, party), me: active.uid, monster, spent: active.spent, moved: token.moved ?? 0, leniency, tactics }));
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  // plan once when the turn starts (the panel is keyed by the active creature)
  useEffect(think, [!!map, !!token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!map) return <Card title="Monster AI"><p className="text-sm text-muted">Put this fight on a battle map to get suggestions: on the Maps page, add a battle map and “Add all” from this combat.</p></Card>;
  if (!token) return <Card title="Monster AI"><p className="text-sm text-muted">{active.name} isn't on the battle map “{map.name}”. Add it from the Maps page to get a suggestion.</p></Card>;
  if (status === "dismissed") return null;

  const doIt = async (pick: TurnChoice) => {
    if (!plan) return;
    if (pick.move) {
      const tokens = tokensOf(map.tokens).map((t) => (t.combatant === active.uid ? { ...t, x: pick.move!.to[0], y: pick.move!.to[1], moved: (t.moved ?? 0) + pick.move!.cost, ...(pick.move!.dash ? { dash: true } : {}) } : t));
      const err = await saveMapTokens(qc, campaignId, map, tokens);
      if (err) return setError(`Couldn't move the token: ${err.message}`);
    }
    for (const a of pick.attacks) {
      const e = monster.actions.find((x) => x.name === a.entry);
      if (e) roll(active, e, a.mode, undefined, { target: a.target, option: a.option });
    }
    if (pick.area) {
      const e = monster.actions.find((x) => x.name === pick.area!.entry);
      if (e) roll(active, e, "normal", undefined, { targets: [...pick.area.targets, ...pick.area.allies] });
    }
    log(`${active.name} (AI${pick === plan ? "" : ", the DM's pick"}): ${pick.summary}`);
    setTaken(pick);
    setStatus("done");
    // another option than its own: the AI learns from the DM's choice
    if (pick !== plan) {
      try { await teachTactics(qc, campaignId, pick, plan); setLearned(true); } catch (e) { setError(`Couldn't save what it learned: ${e instanceof Error ? e.message : String(e)}`); }
    }
  };
  const spells = monster.traits.some((t) => /spellcasting/i.test(t.name));

  return (
    <Card title={`Monster AI: ${active.name}`} actions={<span className="text-xs text-subtle">leniency {leniency}</span>}>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!plan ? <p className="text-sm text-muted">Thinking…</p> : (
        <div className="space-y-2 text-sm">
          <p className="text-base font-semibold" aria-label="Suggested turn">{plan.summary}</p>
          {plan.move && (
            <p className="text-muted">{plan.move.dash ? "Dash: " : plan.move.disengage ? "Disengage, then " : ""}moves {plan.move.cost} ft to square {plan.move.to[0] + 1}, {plan.move.to[1] + 1}{plan.move.oas.length ? ` · provokes an opportunity attack from ${plan.move.oas.join(", ")}` : ""}</p>
          )}
          <ul className="list-disc space-y-0.5 pl-5 text-muted" aria-label="Why">
            {plan.why.map((w, i) => <li key={i}>{w}</li>)}
            {spells && <li>It can cast spells: those aren't planned yet, so weigh them yourself.</li>}
          </ul>
          {plan.alternatives.length > 0 && status !== "done" && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Other options it considered (pick one and it learns from you)</summary>
              <ul className="mt-1 space-y-1 pl-1" aria-label="Other options">
                {plan.alternatives.map((a, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2">
                    <span>{a.summary} <span className="text-subtle">(score {a.score})</span></span>
                    <Button variant="secondary" className="px-1.5 py-0 text-xs" aria-label={`Do this instead: ${a.summary}`} onClick={() => void doIt(a)}>Do this instead</Button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {status === "done" && taken ? (
            <p className="text-sky-700 dark:text-sky-300" role="status">Done{taken !== plan ? ` (your pick: ${taken.summary})` : ""}{taken.move ? ": the token moved on the map" : ""}{taken.attacks.length || taken.area ? ", and the rolls are in Monster rolls with their targets picked; send them from there" : ""}.{learned ? " The monster AI learned from your pick (see Campaign settings)." : ""}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void doIt(plan)}>Do it</Button>
              <Button variant="secondary" onClick={think}>Plan again</Button>
              <Button variant="ghost" onClick={() => setStatus("dismissed")}>Dismiss</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
