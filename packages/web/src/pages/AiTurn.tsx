/**
 * The monster AI in the combat tracker (AI DM milestone step 3). When a monster's turn starts and the fight is on a
 * battle map (its tokens are linked to this combat's creatures), engine planTurn() proposes the turn: where to move,
 * whom to attack with what, or a breath weapon, a Dash, fleeing. The DM reads why, then "Do it" moves the token on the
 * map and rolls the attacks at their targets (they land in Monster rolls, ready to send), or ignores it.
 */
import { useEffect, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { DISMISS_REASONS, fightsAtRange, LEARN_RATE, learnFromDismiss, learnTactics, monsterSaves, type DismissReason, normalizeSettings, pcFightsAtRange, planTurn, type Combatant, type CombatState, type SpellCast, type Derived, type Diagonals, type Leniency, type Tactics, type TurnChoice, type TurnPlan, type Unit } from "@cs/engine";
import type { Ability, Monster, StatEntry } from "@cs/schema";
import { engineGrid, gridOf, tokensOf, type MapToken } from "../components/BattleGrid";
import type { MapRow } from "../components/MapView";
import { supabase } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Button, Card } from "../components/ui";
import type { CastFn, MonsterSpells, RollMode, RollOpts } from "./CombatTurn";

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
// one map's token saves, one after another: each applies its change to the tokens as the last one left them (two saves
// started from the same snapshot, e.g. the turn's movement reset and the monster's move, would undo each other)
const tokenSaves = new Map<string, Promise<unknown>>();
/** Save a map's tokens: a list, or a change to the latest tokens (safer: nothing else's save is lost). */
export function saveMapTokens(qc: QueryClient, campaignId: string, map: MapRow, tokens: MapToken[] | ((current: MapToken[]) => MapToken[])) {
  const run = async () => {
    await qc.cancelQueries({ queryKey: ["campaign-maps", campaignId] });
    const cur = qc.getQueryData<MapRow[]>(["campaign-maps", campaignId])?.find((r) => r.id === map.id);
    const next = typeof tokens === "function" ? tokens(tokensOf(cur?.tokens ?? map.tokens)) : tokens;
    qc.setQueryData<MapRow[]>(["campaign-maps", campaignId], (rows) => rows?.map((r) => (r.id === map.id ? { ...r, tokens: next as never } : r)));
    const { error } = await supabase.from("campaign_maps").update({ tokens: next as never }).eq("id", map.id);
    return error;
  };
  const p = (tokenSaves.get(map.id) ?? Promise.resolve()).then(run, run);
  tokenSaves.set(map.id, p);
  // refresh once the line is quiet
  void p.catch(() => undefined).finally(() => { if (tokenSaves.get(map.id) === p) void qc.invalidateQueries({ queryKey: ["campaign-maps", campaignId] }); });
  return p;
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

/**
 * Learn from the DM (campaign settings, read fresh and written back): `step` moves a set of weights at a rate. The
 * monster's own kind learns at the full rate, the campaign as a whole at half: a lesson about bugbears is mostly
 * about bugbears.
 */
export async function teachTactics(qc: QueryClient, campaignId: string, monsterId: string, step: (t: Tactics, rate: number) => Tactics) {
  const row = await supabase.from("campaigns").select("settings").eq("id", campaignId).single();
  if (row.error) throw new Error(row.error.message);
  const settings = normalizeSettings(row.data.settings);
  const tactics = step(settings.tactics ?? {}, LEARN_RATE / 2);
  const own = step(settings.tacticsBy?.[monsterId] ?? {}, LEARN_RATE);
  const tacticsBy = { ...settings.tacticsBy, [monsterId]: own };
  if (!Object.keys(own).length) delete tacticsBy[monsterId];
  const { error } = await supabase.from("campaigns").update({ settings: { ...settings, tactics, tacticsBy } as unknown as NonNullable<Json> }).eq("id", campaignId);
  if (error) throw new Error(error.message);
  await qc.invalidateQueries({ queryKey: ["campaign", campaignId] });
}

export function AiTurn({ campaignId, qc, map, state, active, monster, byId, party, diagonals, leniency, tactics, spells, cast, support, roll, log, auto, onDone }: {
  campaignId: string; qc: QueryClient; map: MapRow | undefined; state: CombatState; active: Combatant; monster: Monster;
  byId: Map<string, Monster>; party: Map<string, Pc>; diagonals: Diagonals; leniency: Leniency; tactics?: Tactics;
  spells?: MonsterSpells; cast: CastFn;
  /** A spell that heals, holds or blesses: cast on its targets (the tracker plays it out and spends it). */
  support: (who: Combatant, c: SpellCast, targets: string[]) => void;
  /** Solo mode: do the plan at once, then onDone (the tracker moves on to the next turn). */
  auto?: boolean; onDone?: () => void;
  roll: (c: Combatant, e: StatEntry, mode: RollMode, cost: number | undefined, opts: RollOpts) => void;
  log: (line: string) => void;
}) {
  const [plan, setPlan] = useState<TurnPlan | null>(null);
  const [status, setStatus] = useState<"open" | "done" | "dismissed">("open");
  const [taken, setTaken] = useState<TurnChoice | null>(null);
  const [learned, setLearned] = useState(false);
  const [asking, setAsking] = useState(false);
  const [lesson, setLesson] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const token = map ? tokensOf(map.tokens).find((t) => t.combatant === active.uid) : undefined;

  // the first plan of a turn is a fresh turn: its full movement (the tracker's reset of last turn's may still be saving)
  const fresh = useRef(true);
  const think = () => {
    if (!map || !token) return;
    try {
      const g = gridOf(map.grid)!;
      const moved = fresh.current ? 0 : token.moved ?? 0;
      fresh.current = false;
      setPlan(planTurn({ grid: engineGrid(g, diagonals), units: unitsOf(map, state, byId, party), me: active.uid, monster, spent: active.spent, moved, leniency, tactics, casts: spells?.casts, ...(active.concentration ? { concentrating: active.concentration.name } : {}) }));
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  // plan once when the turn starts (the panel is keyed by the active creature)
  useEffect(think, [!!map, !!token]); // eslint-disable-line react-hooks/exhaustive-deps
  // assisted: act on the plan once it's there (doIt is set below, after the early returns)
  const doItRef = useRef<((p: TurnChoice) => Promise<void>) | null>(null);
  const acted = useRef(false);
  useEffect(() => {
    if (!auto || !plan || acted.current || !doItRef.current) return;
    acted.current = true;
    void doItRef.current(plan).then(() => onDone?.());
  }, [auto, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!map) return <Card title="Monster AI"><p className="text-sm text-muted">Put this fight on a battle map to get suggestions: on the Maps page, add a battle map and “Add all” from this combat.</p></Card>;
  if (!token) return <Card title="Monster AI"><p className="text-sm text-muted">{active.name} isn't on the battle map “{map.name}”. Add it from the Maps page to get a suggestion.</p></Card>;
  if (status === "dismissed") return lesson ? <Card title={`Monster AI: ${active.name}`}><p className="text-sm text-muted" role="status">Dismissed. {lesson}</p></Card> : null;
  const dismiss = async (reason?: DismissReason) => {
    if (reason && plan) {
      try {
        await teachTactics(qc, campaignId, monster.id, (t, rate) => learnFromDismiss(t, reason, plan.features, rate / 2));
        setLesson(`The monster AI learned from it: “${DISMISS_REASONS[reason].toLowerCase()}” (see Campaign settings).`);
      } catch (e) { setError(`Couldn't save what it learned: ${e instanceof Error ? e.message : String(e)}`); return; }
    }
    setStatus("dismissed");
  };

  const doIt = async (pick: TurnChoice) => {
    if (!plan) return;
    if (pick.move) {
      const mv = pick.move;
      const err = await saveMapTokens(qc, campaignId, map, (ts) => ts.map((t) => (t.combatant === active.uid ? { ...t, x: mv.to[0], y: mv.to[1], moved: (t.moved ?? 0) + mv.cost, ...(mv.dash ? { dash: true } : {}) } : t)));
      if (err) return setError(`Couldn't move the token: ${err.message}`);
    }
    const castOf = (name: string) => spells?.casts.find((x) => x.entry.name === name);
    const entryOf = (name: string) => monster.actions.find((x) => x.name === name) ?? castOf(name)?.entry;
    for (const a of pick.attacks) {
      const e = entryOf(a.entry), c = castOf(a.entry);
      if (e) roll(active, e, a.mode, undefined, { target: a.target, option: a.option, ...(c?.auto ? { damage: c.damage } : {}) });
    }
    if (pick.area) {
      const e = entryOf(pick.area.entry);
      if (e) roll(active, e, "normal", undefined, { targets: [...pick.area.targets, ...pick.area.allies] });
    }
    for (const pc of [pick.cast, pick.bonus]) {
      const c = pc ? castOf(pc.entry) : undefined;
      if (pc && c) support(active, c, pc.targets);
    }
    // a spell spends its slot or daily use once, however many darts or rays
    for (const name of new Set([...pick.attacks.map((a) => a.entry), ...(pick.area ? [pick.area.entry] : [])])) {
      const c = castOf(name);
      if (c) cast(active, c.entry.name, c.pool);
    }
    log(`${active.name} (AI${pick === plan ? "" : ", the DM's pick"}): ${pick.summary}`);
    setTaken(pick);
    setStatus("done");
    // another option than its own: the AI learns from the DM's choice
    if (pick !== plan) {
      try { await teachTactics(qc, campaignId, monster.id, (t, rate) => learnTactics(t, pick.features, plan.features, rate)); setLearned(true); } catch (e) { setError(`Couldn't save what it learned: ${e instanceof Error ? e.message : String(e)}`); }
    }
  };
  const planned = new Set(spells?.casts.map((x) => x.spell));
  const unplanned = spells ? spells.casting.spells.filter((s) => !s.spell || !planned.has(s.spell)).map((s) => s.name) : [];
  doItRef.current = doIt;
  const spellcaster = monster.traits.some((t) => /spellcasting/i.test(t.name));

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
            {spellcaster && !spells && <li>It can cast spells: the spell list isn't loaded, so weigh them yourself.</li>}
            {unplanned.length > 0 && <li>Spells it doesn't plan (control, support, or none left to cast them with): {unplanned.join(", ")}. Weigh them yourself.</li>}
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
            <p className="text-sky-700 dark:text-sky-300" role="status">{auto ? `${active.name} acted: its rolls go straight to their targets.` : null}{auto ? null : <>Done{taken !== plan ? ` (your pick: ${taken.summary})` : ""}{taken.move ? ": the token moved on the map" : ""}{taken.attacks.length || taken.area ? ", and the rolls are in Monster rolls with their targets picked; send them from there" : ""}.{learned ? " The monster AI learned from your pick (see Campaign settings)." : ""}</>}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void doIt(plan)}>Do it</Button>
              <Button variant="secondary" onClick={think}>Plan again</Button>
              <Button variant="ghost" aria-expanded={asking} onClick={() => setAsking(!asking)}>Dismiss</Button>
            </div>
          )}
          {asking && status !== "done" && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Why dismiss it">
              <span className="text-subtle">Why? It learns from this:</span>
              {(Object.keys(DISMISS_REASONS) as DismissReason[]).filter((r) => r !== "spell" || (plan.features.spell ?? 0) > 0).map((r) => (
                <Button key={r} variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => void dismiss(r)}>{DISMISS_REASONS[r]}</Button>
              ))}
              <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => void dismiss()}>No reason, just dismiss</Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
