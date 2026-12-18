/**
 * Combat tracker for a campaign's DM (or the admin), run from a saved encounter: initiative order, rounds and turns,
 * monster hit points, conditions and notes. Player characters are shown live from their sheets; damage or healing
 * for them goes through character_hp_events, so their own sheet applies it (temp HP, resistances, concentration).
 * The state is saved with the encounter (encounters.data.combat).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addCharacter, addMonsters, combatOrder, damageCombatant, derive, healCombatant, newCombat, nextTurn, normalizeCharacter, previousTurn,
  crText, removeCombatant, signed, titleCase, updateCombatant, type CombatState, type Combatant, type Derived, type Group,
} from "@dnd/engine";
import { CONDITIONS, DAMAGE_TYPES, type Monster } from "@dnd/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useCampaignContent, useMonsters } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import { cryptoRng } from "../lib/dice";
import type { Json } from "../lib/database.types";
import { MonsterCard } from "./Encounters";
import { Badge, Button, Card, ErrorText, Select, Spinner } from "../components/ui";

type EncounterData = { party?: string[]; groups?: Group[]; combat?: CombatState } & Record<string, unknown>;
type PcView = { name: string; d: Derived; hp: number; temp: number; conditions: string[]; init?: number };

export default function Combat() {
  const { id = "", eid = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const { content } = useCampaignContent(campaign.data);
  const monsters = useMonsters();
  const encounter = useQuery({ queryKey: ["encounter", eid], queryFn: async () => must(await supabase.from("encounters").select("*").eq("id", eid).single()) });
  const characters = useQuery({
    queryKey: ["characters", id],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", id).order("name")),
  });
  // hit point changes sent to sheets that their players haven't opened yet
  const pending = useQuery({
    queryKey: ["hp-pending", id],
    queryFn: async () => must(await supabase.from("character_hp_events").select("id, character_id").eq("campaign_id", id)),
  });
  useEffect(() => {
    const ch = supabase.channel(`combat:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "characters", filter: `campaign_id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["characters", id] }))
      .on("postgres_changes", { event: "*", schema: "public", table: "character_hp_events", filter: `campaign_id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["hp-pending", id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, qc]);

  const byId = useMemo(() => new Map((monsters.data ?? []).map((m) => [m.id, m])), [monsters.data]);
  const party = useMemo(() => {
    if (!content) return new Map<string, PcView>();
    return new Map((characters.data ?? []).filter((c) => !c.archived_at).map((c) => {
      const ch = normalizeCharacter(c.data);
      if (!ch.complete) return undefined;
      const d = derive(ch, content);
      const turn = ch.play.turn;
      const view: PcView = { name: c.name, d, hp: Math.min(ch.play.hp ?? d.hp.max, d.hp.max), temp: ch.play.tempHp ?? 0, conditions: ch.play.conditions ?? [], init: turn?.active ? turn.init : undefined };
      return [c.id, view] as const;
    }).filter((x): x is NonNullable<typeof x> => !!x));
  }, [characters.data, content]);

  const [state, setState] = useState<CombatState | null>(null);
  const [saved, setSaved] = useState<"saved" | "saving" | "error">("saved");
  const data = useRef<EncounterData>({});
  // first open: the saved fight, or a new one from the encounter's monsters and party
  useEffect(() => {
    if (state || !encounter.data || !monsters.data || !content || characters.isLoading) return;
    const d = encounter.data.data as unknown as EncounterData;
    data.current = d;
    if (d.combat) return setState(d.combat);
    let s = addMonsters(newCombat(), d.groups ?? [], byId, cryptoRng);
    for (const cid of d.party ?? []) { const p = party.get(cid); if (p) s = addCharacter(s, { id: cid, name: p.name, dex: p.d.abilities.dex.mod, init: p.init }); }
    setState(s);
  }, [encounter.data, monsters.data, content, characters.isLoading]); // eslint-disable-line react-hooks/exhaustive-deps
  // save a moment after each change
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const set = (fn: (s: CombatState) => CombatState) => setState((s) => {
    if (!s) return s;
    const next = fn(s);
    setSaved("saving"); clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      data.current = { ...data.current, combat: next };
      const { error } = await supabase.from("encounters").update({ data: data.current as unknown as NonNullable<Json> }).eq("id", eid);
      setSaved(error ? "error" : "saved");
    }, 600);
    return next;
  });

  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState({ monster: "", count: 1, pc: "" });
  const [note, setNote] = useState<string | null>(null);

  if (campaign.isLoading || profile.isLoading || mine.isLoading || encounter.isLoading || monsters.isLoading || characters.isLoading || !content) return <Spinner />;
  if (!campaign.data || !encounter.data) return <ErrorText error={campaign.error ?? encounter.error ?? "Encounter not found"} />;
  const canRun = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!canRun) return <Card><p className="text-sm">Only the DM or admin can run combat.</p></Card>;
  if (!state) return <Spinner />;

  const list = combatOrder(state);
  const active = list.find((c) => c.uid === state.active);
  const pendingFor = (cid?: string) => (pending.data ?? []).filter((p) => p.character_id === cid).length;
  /** Damage or healing for a player character: their sheet applies it. */
  const sendHp = async (c: Combatant, kind: "damage" | "healing", amount: number, type?: string) => {
    const event = { kind, spell: kind === "damage" ? "Damage" : "Healing", parts: [{ amount, ...(type ? { type } : {}) }] };
    const { error } = await supabase.from("character_hp_events").insert({ character_id: c.character!, campaign_id: id, from_name: "DM", event: event as unknown as NonNullable<Json> });
    setNote(error ? `Couldn't reach ${c.name}'s sheet: ${error.message}` : `${amount} ${kind === "damage" ? `${type ?? ""} damage`.trim() : "healing"} sent to ${c.name}: their sheet applies it when it's open.`);
    void qc.invalidateQueries({ queryKey: ["hp-pending", id] });
  };
  const outside = [...party.entries()].filter(([cid]) => !state.combatants.some((c) => c.character === cid));
  const monsterOptions = (monsters.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">Combat: {encounter.data.name}</h1>
        <Link to={`/campaign/${id}/encounters`} className="text-sm text-accent hover:underline">Encounters</Link>
        <span className="ml-auto text-xs text-subtle">{saved === "saving" ? "Saving…" : saved === "error" ? "Not saved" : "Saved"}</span>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold tabular-nums">{state.round ? `Round ${state.round}` : "Not started"}</span>
          {active && <span className="text-sm text-muted">· {active.name}'s turn</span>}
          <span className="ml-auto flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => set(previousTurn)} disabled={!state.round}>Previous</Button>
            <Button onClick={() => set(nextTurn)}>{state.round ? "Next turn" : "Start combat"}</Button>
            <Button variant="ghost" title="Roll every monster's initiative again" onClick={() => set((s) => ({ ...s, combatants: s.combatants.map((c) => (c.kind === "monster" ? { ...c, init: 1 + Math.floor(cryptoRng() * 20) + c.dex } : c)) }))}>Reroll monsters</Button>
            <Button variant="ghost" onClick={() => { if (confirm("End this combat? The order, hit points and notes are cleared.")) { data.current = { ...data.current, combat: undefined }; setState(null); void supabase.from("encounters").update({ data: data.current as unknown as NonNullable<Json> }).eq("id", eid).then(() => qc.invalidateQueries({ queryKey: ["encounter", eid] })); } }}>End combat</Button>
          </span>
        </div>
        {note && <p className="mt-2 text-sm text-sky-700 dark:text-sky-300" role="status">{note}</p>}
      </Card>

      <Card title="Initiative order">
        {list.length === 0 ? <p className="text-sm text-muted">No one yet: add monsters or characters below.</p> : (
          <ul className="space-y-2" aria-label="Initiative order">
            {list.map((c) => {
              const pc = c.character ? party.get(c.character) : undefined;
              const m = c.monster ? byId.get(c.monster) : undefined;
              return (
                <Row key={c.uid} c={c} pc={pc} m={m} active={c.uid === state.active} open={open === c.uid} toggle={() => setOpen(open === c.uid ? null : c.uid)}
                  pendingHp={pendingFor(c.character)} set={(fn) => set((s) => updateCombatant(s, c.uid, fn))} remove={() => set((s) => removeCombatant(s, c.uid))}
                  sendHp={(kind, n, type) => void sendHp(c, kind, n, type)} sheet={c.character ? `/character/${c.character}/play` : undefined} />
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Add to the fight">
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Monster" value={adding.monster} onChange={(e) => setAdding({ ...adding, monster: e.target.value })} className="max-w-xs">
            <option value="">— pick a monster —</option>
            {monsterOptions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <label className="text-sm">Count <input type="number" min={1} max={30} aria-label="How many" value={adding.count} onChange={(e) => setAdding({ ...adding, count: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })} className="ml-1 w-16 rounded-md border border-line-strong bg-surface px-2 py-1.5" /></label>
          <Select label="Hit points" value={state.hpMode} onChange={(e) => set((s) => ({ ...s, hpMode: e.target.value as CombatState["hpMode"] }))}>
            <option value="average">Average</option><option value="roll">Rolled</option>
          </Select>
          <Button variant="secondary" disabled={!adding.monster} onClick={() => { set((s) => addMonsters(s, [{ monster: adding.monster, count: adding.count }], byId, cryptoRng)); setAdding({ ...adding, monster: "", count: 1 }); }}>Add monster</Button>
        </div>
        {outside.length > 0 && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Select label="Character" value={adding.pc} onChange={(e) => setAdding({ ...adding, pc: e.target.value })}>
              <option value="">— pick a character —</option>
              {outside.map(([cid, p]) => <option key={cid} value={cid}>{p.name}</option>)}
            </Select>
            <Button variant="secondary" disabled={!adding.pc} onClick={() => { const p = party.get(adding.pc)!; set((s) => addCharacter(s, { id: adding.pc, name: p.name, dex: p.d.abilities.dex.mod, init: p.init })); setAdding({ ...adding, pc: "" }); }}>Add character</Button>
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({ c, pc, m, active, open, toggle, pendingHp, set, remove, sendHp, sheet }: {
  c: Combatant; pc?: PcView; m?: Monster; active: boolean; open: boolean; toggle: () => void;
  pendingHp: number; set: (fn: (c: Combatant) => Combatant) => void; remove: () => void; sendHp: (kind: "damage" | "healing", n: number, type?: string) => void; sheet?: string;
}) {
  const [amt, setAmt] = useState("");
  const [type, setType] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const hp = pc ? pc.hp : c.hp ?? 0, max = pc ? pc.d.hp.max : c.maxHp ?? 0;
  const ac = pc ? pc.d.ac.value : c.ac;
  const conditions = pc ? pc.conditions : c.conditions;
  const down = hp <= 0 && max > 0;
  const apply = (kind: "damage" | "healing") => {
    if (!n) return;
    if (pc) sendHp(kind, n, kind === "damage" ? type || undefined : undefined);
    else set((x) => (kind === "damage" ? damageCombatant(x, n) : healCombatant(x, n)));
    setAmt("");
  };
  return (
    <li className={`rounded-md border p-2 ${active ? "border-accent bg-accent/10" : "border-line"} ${c.out ? "opacity-50" : ""}`} aria-current={active ? "true" : undefined} aria-label={c.name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex items-center gap-1 text-xs text-subtle">Init
          <input type="number" aria-label={`Initiative of ${c.name}`} value={c.init ?? ""} placeholder="–" onChange={(e) => set((x) => ({ ...x, init: e.target.value === "" ? undefined : Number(e.target.value) }))}
            className="w-14 rounded-md border border-line-strong bg-surface px-1.5 py-1 text-sm tabular-nums text-ink" />
        </label>
        <span className="min-w-0 flex-1">
          {m ? <button type="button" className={`font-medium hover:text-accent ${down ? "line-through" : ""}`} onClick={toggle} aria-expanded={open}>{c.name}</button>
            : <span className={`font-medium ${down ? "line-through" : ""}`}>{c.name}</span>}
          {pc && sheet && <Link to={sheet} className="ml-2 text-xs text-accent hover:underline">sheet</Link>}
          {c.kind === "pc" ? <Badge tone="sky">PC</Badge> : m && <span className="ml-2 text-xs text-subtle">CR {crText(m.cr)}</span>}
        </span>
        {ac !== undefined && <span className="text-sm">AC <strong className="tabular-nums">{ac}</strong></span>}
        <span className="text-sm" aria-label={`Hit points of ${c.name}`}>
          HP <strong className={`tabular-nums ${down ? "text-red-600" : hp < max / 2 ? "text-amber-600" : ""}`}>{hp}</strong>/{max}
          {(pc?.temp || c.temp) ? <span className="text-xs text-subtle"> +{pc?.temp || c.temp} temp</span> : null}
          {pendingHp > 0 && <span className="ml-1 text-xs text-amber-600" title="Sent; applied when the player's sheet is open">({pendingHp} pending)</span>}
        </span>
        <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); apply("damage"); }}>
          <input inputMode="numeric" aria-label={`Amount for ${c.name}`} value={amt} onChange={(e) => setAmt(e.target.value.replace(/\D/g, ""))} placeholder="0" className="w-14 rounded-md border border-line-strong bg-surface px-1.5 py-1 text-sm tabular-nums" />
          {pc && (
            <select aria-label={`Damage type for ${c.name}`} value={type} onChange={(e) => setType(e.target.value)} className="rounded-md border border-line-strong bg-surface px-1 py-1 text-xs">
              <option value="">type</option>{DAMAGE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
          <Button variant="secondary" className="px-2 py-0.5 text-xs" type="submit" disabled={!n}>Damage</Button>
          <Button variant="secondary" className="px-2 py-0.5 text-xs" type="button" disabled={!n} onClick={() => apply("healing")}>Heal</Button>
        </form>
        <span className="flex gap-1">
          <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => set((x) => ({ ...x, out: !x.out }))}>{c.out ? "Back in" : "Out"}</Button>
          <Button variant="ghost" className="px-2 py-0.5 text-xs" aria-label={`Remove ${c.name}`} onClick={remove}>Remove</Button>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
        {conditions.map((k) => (
          <span key={k} className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5">
            {titleCase(k)}
            {!pc && <button type="button" aria-label={`Remove ${k} from ${c.name}`} className="text-subtle hover:text-ink" onClick={() => set((x) => ({ ...x, conditions: x.conditions.filter((y) => y !== k) }))}>×</button>}
          </span>
        ))}
        {!pc && (
          <select aria-label={`Add a condition to ${c.name}`} value="" onChange={(e) => { const v = e.target.value; if (v) set((x) => ({ ...x, conditions: [...x.conditions, v] })); }}
            className="rounded-md border border-line bg-surface px-1 py-0.5 text-xs">
            <option value="">+ condition</option>
            {CONDITIONS.filter((k) => !c.conditions.includes(k)).map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}
          </select>
        )}
        {pc && pc.d.abilities && <span className="text-subtle">Passive Perception {pc.d.passive.perception} · Dex {signed(pc.d.abilities.dex.mod)}</span>}
        <input aria-label={`Note for ${c.name}`} value={c.note ?? ""} onChange={(e) => set((x) => ({ ...x, note: e.target.value || undefined }))} placeholder="note (concentrating, hidden…)"
          className="min-w-32 flex-1 rounded-md border border-line bg-surface px-1.5 py-0.5" />
      </div>
      {open && m && <MonsterCard m={m} />}
    </li>
  );
}
