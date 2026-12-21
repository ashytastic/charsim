/**
 * Combat tracker for a campaign's DM (or the admin), run from a saved encounter: initiative order, rounds and turns,
 * monster hit points, conditions and notes. Player characters are shown live from their sheets; damage or healing
 * for them goes through character_hp_events, so their own sheet applies it (temp HP, resistances, concentration),
 * or, when no sheet takes it within a few seconds, this tracker does with the same rules (lib/hpFallback).
 * The state is saved with the encounter (encounters.data.combat).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  normalizeSettings, fateTriggers, monsterTestBonus, rollMonsterTest, skillAbility, type MonsterTest, lairChoices, lairReach, lairsInFight, pickLair, useLair, ABILITIES, SKILLS, addCharacter, addLair, addMonsters, applyFightStart, type FightStart, applyCombatEvent, combatOrder, effectDice, type CombatEvent, type CombatHpEvent, hitDamage, rollDamage, rollMonsterAttack, useAbility, type MonsterSave, type RolledPart, damageCombatant, derive, healCombatant, newCombat, nextTurn, normalizeCharacter, previousTurn,
  crText, endFight, removeCombatant, signed, titleCase, updateCombatant, type CombatState, type Combatant, type Derived, type Group,
  castOptions, parseCasting, planLegendary, spellIndex, tacticsFor, type MonsterCasting, type SpellCast,
} from "@cs/engine";
import { CONDITIONS, DAMAGE_TYPES, type AdventureFlow, type Lair, type Monster, type StatEntry } from "@cs/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useCampaignContent, useCollection, useMonsters } from "../lib/content";
import { saveFlow } from "../lib/flow";
import { useHpFallback } from "../lib/hpFallback";
import { useRunner } from "../lib/runner";
import { supabase, must } from "../lib/supabase";
import { cryptoRng } from "../lib/dice";
import type { Json } from "../lib/database.types";
import { MonsterCard } from "./Encounters";
import { Badge, Button, Card, ErrorText, Select, Spinner } from "../components/ui";
import { TurnPanel, damageText, type RollMode, type RollOpts } from "./CombatTurn";
import { AiTurn, battleMapOf, saveMapTokens, unitsOf } from "./AiTurn";
import type { MapToken } from "../components/BattleGrid";
import { FateAlerts, useFate, type FateTriggerWithIds } from "./Fate";
import { MapView, useCampaignMaps, type MapPatch } from "../components/MapView";
import { BattleSetup, FightEnd } from "./CombatStory";
import { storyOf } from "../lib/story";
import { engineGrid, gridOf, tokensOf } from "../components/BattleGrid";

type EncounterData = { party?: string[]; groups?: Group[]; combat?: CombatState; approach?: FightStart } & Record<string, unknown>;
/** A monster roll waiting to be sent to player sheets. */
type Roll = {
  key: number; from: string; name: string; parts: RolledPart[];
  /** Who rolled it, who it's aimed at (picked in the turn panel), and whether resistances to nonmagical attacks apply. */
  fromUid?: string; target?: string; targets?: string[]; magical?: boolean;
  /** The attack's saving-throw rider, rolled as its own save once the attack hits. */
  rider?: MonsterSave;
  attack?: { total: number; d20: number; other?: number; crit: boolean; miss: boolean };
  save?: MonsterSave;
  /** A control spell: the condition a failed save imposes, and how it ends (for the player's sheet). */
  condition?: string; conditionNote?: string;
};
type PcView = { name: string; d: Derived; hp: number; temp: number; conditions: string[]; init?: number; death: { ok: number; fail: number } };

export default function Combat() {
  const { id = "", eid = "" } = useParams();
  return <CombatView campaignId={id} encounterId={eid} />;
}

/**
 * The combat tracker: its own page, or (`embedded`) the live sheet's story column / tab while a story fight runs (the
 * page that runs the fight then is the player's sheet: nothing waits on a tracker in another tab).
 */
export function CombatView({ campaignId: id, encounterId: eid, embedded }: { campaignId: string; encounterId: string; embedded?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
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
  // what players' sheets aimed at the monsters (combat_events): claimed one by one (deleted) and applied below
  const incoming = useQuery({
    queryKey: ["combat-events", eid], refetchInterval: 30_000,
    queryFn: async () => must(await supabase.from("combat_events").select("id, target, from_name, event").eq("encounter_id", eid).order("created_at")),
  });
  useEffect(() => {
    const ch = supabase.channel(`combat-events:${eid}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "combat_events", filter: `encounter_id=eq.${eid}` }, () => void qc.invalidateQueries({ queryKey: ["combat-events", eid] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [eid, qc]);
  useEffect(() => {
    const ch = supabase.channel(`combat:${id}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "characters", filter: `campaign_id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["characters", id] }))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "character_hp_events", filter: `campaign_id=eq.${id}` }, () => void qc.invalidateQueries({ queryKey: ["hp-pending", id] }))
      // a sheet claims an event by deleting it; realtime can't filter deletes, so any delete refreshes the count
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "character_hp_events" }, () => void qc.invalidateQueries({ queryKey: ["hp-pending", id] }))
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
      const view: PcView = { name: c.name, d, hp: Math.min(ch.play.hp ?? d.hp.max, d.hp.max), temp: ch.play.tempHp ?? 0, conditions: ch.play.conditions ?? [], init: turn?.active ? turn.init : undefined, death: ch.play.deathSaves ?? { ok: 0, fail: 0 } };
      return [c.id, view] as const;
    }).filter((x): x is NonNullable<typeof x> => !!x));
  }, [characters.data, content]);

  /** A monster's spells: read from its stat block once per monster, then what it can cast with what it has left. */
  const castings = useMemo(() => {
    const out = new Map<string, MonsterCasting>();
    if (!content) return out;
    const lookup = spellIndex(content.spells.values());
    for (const m of byId.values()) if ([...m.traits, ...m.actions].some((t) => /spellcasting/i.test(t.name))) out.set(m.id, parseCasting(m, lookup));
    return out;
  }, [content, byId]);
  // who runs the fight: the DM's page, or in assisted mode the first open player's page (the others follow live)
  const assistedEarly = normalizeSettings(campaign.data?.settings).assisted;
  const member = mine.data?.find((m) => m.campaign.id === id);
  const canRun = !!profile.data?.is_admin || member?.role === "dm" || (!!member && assistedEarly);
  const { runner, others } = useRunner(`combat:${eid}`, assistedEarly && canRun);
  const leading = runner === true;
  // hits on characters land even with their sheet closed: taken here after a few seconds, logged
  const logLines = useRef<(lines: string[], ended?: string[]) => void>(() => undefined);
  useHpFallback(id, {
    enabled: leading, content, monsters: byId,
    onApplied: (a) => logLines.current([`${a.name}, ${a.what}: ${a.lines.map((l) => `${l.label}${l.detail ? ` (${l.detail})` : ""}`).join("; ")}`,
      ...a.ended.map((c) => `${a.name} loses concentration on ${c.name}`)], a.ended.map((c) => c.uid)),
    onError: (m) => logLines.current([m]),
  });
  const [state, setState] = useState<CombatState | null>(null);
  const [saved, setSaved] = useState<"saved" | "saving" | "error">("saved");
  const data = useRef<EncounterData>({});
  /** Save the encounter's data, and keep the cached row in step (reopening the page must not start from an old copy). */
  const store = async () => {
    const d = data.current;
    qc.setQueryData<typeof encounter.data>(["encounter", eid], (row) => (row ? { ...row, data: d as unknown as NonNullable<Json> } : row));
    return await supabase.from("encounters").update({ data: d as unknown as NonNullable<Json> }).eq("id", eid);
  };
  // first open: the saved fight, or a new one from the encounter's monsters and party
  useEffect(() => {
    if (state || runner === null || !encounter.data || !monsters.data || !content || characters.isLoading) return;
    const d = encounter.data.data as unknown as EncounterData;
    data.current = d;
    if (d.combat) return setState(d.combat);
    if (!runner) return; // the page running it starts the fight
    let s = addMonsters(newCombat(), d.groups ?? [], byId, cryptoRng);
    for (const cid of d.party ?? []) { const p = party.get(cid); if (p) s = addCharacter(s, { id: cid, name: p.name, dex: p.d.abilities.dex.mod, init: p.init }); }
    // how the party's approach left things (Play page): surprise either way, the foes fired up
    if (d.approach) { s = applyFightStart(s, d.approach); if (d.approach.note) s = { ...s, log: [...(s.log ?? []), d.approach.note] }; }
    setState(s);
    // saved at once: map tokens and the cockpit refer to these creatures before anything else changes
    data.current = { ...d, combat: s };
    void store().then(({ error }) => setSaved(error ? "error" : "saved"));
  }, [encounter.data, monsters.data, content, characters.isLoading, runner]); // eslint-disable-line react-hooks/exhaustive-deps
  // following another page's fight: its saves arrive live; when it ends, back to where it came from
  useEffect(() => {
    if (runner !== false) return;
    const ch = supabase.channel(`follow:${eid}:${Math.random().toString(36).slice(2, 10)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "encounters", filter: `id=eq.${eid}` }, (p) => {
        const row = p.new as NonNullable<typeof encounter.data>;
        qc.setQueryData(["encounter", eid], row);
        const d = row.data as unknown as EncounterData;
        data.current = d;
        if (d.combat) setState(d.combat);
        else if (storyOf(row.data)) { if (embedded) void qc.invalidateQueries({ queryKey: ["encounters", id] }); else void navigate(`/campaign/${id}/${assistedEarly ? "play" : "cockpit"}`); }
        else setState(null);
      })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [runner, eid]); // eslint-disable-line react-hooks/exhaustive-deps
  // save a moment after each change
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const set = (fn: (s: CombatState) => CombatState) => setState((s) => {
    if (!s) return s;
    const next = fn(s);
    setSaved("saving"); clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      data.current = { ...data.current, combat: next };
      const { error } = await store();
      setSaved(error ? "error" : "saved");
    }, 600);
    return next;
  });

  logLines.current = (lines: string[], ended: string[] = []) => set((s) => {
    // concentration lost: its effects on monsters end too
    let n = s;
    for (const uid of ended) for (const c of n.combatants) if (c.effects?.some((e) => e.castUid === uid)) n = applyCombatEvent(n, c.uid, { kind: "effect-end", castUid: uid }, byId, cryptoRng, "");
    return { ...n, log: [...(n.log ?? []), ...lines].slice(-50) };
  });
  const claiming = useRef(false);
  useEffect(() => {
    const r = incoming.data?.[0];
    if (!leading || !r || !state || claiming.current) return;
    claiming.current = true;
    void (async () => {
      const del = await supabase.from("combat_events").delete().eq("id", r.id).select("id");
      if (del.data?.length) set((s) => applyCombatEvent(s, r.target, r.event as unknown as CombatEvent, byId, cryptoRng, r.from_name));
      qc.setQueryData<typeof incoming.data>(["combat-events", eid], (rows) => rows?.filter((x) => x.id !== r.id));
      claiming.current = false;
    })();
  }, [incoming.data, state === null, leading]); // eslint-disable-line react-hooks/exhaustive-deps

  // the battle map this fight is on (tokens linked to its creatures): the monster AI plans on it
  const maps = useCampaignMaps(id);
  // lair actions of the legendary creatures in this fight (private content)
  const lairData = useCollection<Lair>("lairs", true);
  const leniency = normalizeSettings(campaign.data?.settings).leniency;
  const fate = useFate(id, leniency);
  const battleMap = battleMapOf(maps.data, state);
  // the story this fight came from (started in the cockpit): ending it there resolves the scene
  const story = storyOf(encounter.data?.data);
  const flowId = normalizeSettings(campaign.data?.settings).adventure;
  const flows = useCollection<AdventureFlow>("flows", !!story && !!flowId);
  const flow = flows.data?.find((f) => f.id === flowId);
  const [ending, setEnding] = useState(false);
  // a creature's movement starts afresh on its turn
  useEffect(() => {
    if (!leading || !battleMap || !state?.active) return;
    const tokens = tokensOf(battleMap.tokens);
    if (!tokens.some((t) => t.combatant === state.active && (t.moved || t.dash))) return;
    const who = state.active;
    void saveMapTokens(qc, id, battleMap, (ts) => ts.map((t) => (t.combatant === who ? { ...t, moved: 0, dash: false } : t)));
  }, [state?.active, state?.round, battleMap?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState({ monster: "", count: 1, pc: "" });
  const [note, setNote] = useState<string | null>(null);
  const [rolls, setRolls] = useState<Roll[]>([]);
  // assisted mode (AI DM): monsters' rolls go straight to their targets, and their turns pass by themselves
  const assisted = normalizeSettings(campaign.data?.settings).assisted;
  // monsters act by themselves (assisted mode, or the DM's switch); the DM can pause it for a moment
  const [paused, setPaused] = useState(false);
  const auto = (assisted || normalizeSettings(campaign.data?.settings).autoMonsters) && !paused;
  const autoResolve = useRef<((r: Roll) => void) | null>(null);
  const handled = useRef(new Set<number>());
  useEffect(() => {
    if (!auto || !leading || !autoResolve.current) return;
    for (const r of rolls) if (!handled.current.has(r.key)) { handled.current.add(r.key); autoResolve.current(r); }
  }, [rolls, auto]);
  /** Solo: characters with no initiative yet roll it as combat starts (d20 + Dexterity modifier, PHB p. 189). */
  const rollPcInitiative = (s: CombatState): CombatState => {
    const lines: string[] = [];
    const combatants = s.combatants.map((c) => {
      if (c.kind !== "pc" || c.init !== undefined) return c;
      const d20 = 1 + Math.floor(cryptoRng() * 20);
      lines.push(`${c.name} rolls initiative: ${d20}${c.dex ? ` ${c.dex > 0 ? "+" : "−"} ${Math.abs(c.dex)}` : ""} = ${d20 + c.dex}`);
      return { ...c, init: d20 + c.dex };
    });
    return { ...s, combatants, log: [...(s.log ?? []), ...lines].slice(-50) };
  };
  const advanceFrom = (uid: string) => setTimeout(() => set((s) => (s.active === uid ? nextTurn(s, cryptoRng) : s)), 1500);
  // a monster's concentration that ended (damage, dropping, leaving the fight): its spell lets go of its targets
  const endConcentration = useRef<((caster: string, k: NonNullable<Combatant["concentration"]>) => void) | null>(null);
  const held = useRef(new Map<string, { name: string; k: NonNullable<Combatant["concentration"]> }>());
  useEffect(() => {
    if (!state || !leading) return;
    const now = new Map<string, { name: string; k: NonNullable<Combatant["concentration"]> }>();
    for (const c of state.combatants) if (c.concentration && !c.out) now.set(c.uid, { name: c.name, k: c.concentration });
    for (const [uid, was] of held.current) if (now.get(uid)?.k.castUid !== was.k.castUid) endConcentration.current?.(was.name, was.k);
    held.current = now;
  }, [state, leading]);
  // monsters acting by themselves: at the end of each other creature's turn, legendary monsters take a legendary action
  const legendaryAfter = useRef<((ended: string) => void) | null>(null);
  const lastActive = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ended = lastActive.current;
    lastActive.current = state?.active;
    if (!auto || !leading || !state?.round || !ended || ended === state.active) return;
    const t = setTimeout(() => legendaryAfter.current?.(ended), 400);
    return () => clearTimeout(t);
  }, [auto, leading, state?.active, state?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  // monsters acting by themselves: the lair takes its action on initiative count 20, then passes
  const lairTurn = useRef<((lairUid: string) => void) | null>(null);
  useEffect(() => {
    if (!auto || !leading || !state?.active || !state.round) return;
    const c = state.combatants.find((x) => x.uid === state.active);
    if (c?.kind !== "lair") return;
    const t = setTimeout(() => lairTurn.current?.(c.uid), 600);
    return () => clearTimeout(t);
  }, [auto, state?.active, state?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  // assisted: a monster that's down or out passes its turn
  useEffect(() => {
    if (!auto || !leading || !state?.active || !state.round) return;
    const c = state.combatants.find((x) => x.uid === state.active);
    if (c?.kind === "monster" && (c.out || (c.hp !== undefined && c.hp <= 0))) { const t = advanceFrom(c.uid); return () => clearTimeout(t); }
  }, [auto, state?.active, state?.round]); // eslint-disable-line react-hooks/exhaustive-deps

  if (campaign.isLoading || profile.isLoading || mine.isLoading || encounter.isLoading || monsters.isLoading || characters.isLoading || !content) return <Spinner />;
  if (!campaign.data || !encounter.data) return <ErrorText error={campaign.error ?? encounter.error ?? "Encounter not found"} />;
  if (!canRun) return <Card><p className="text-sm">Only the DM or admin can run combat.</p></Card>;
  if (!state) return runner === false ? <Card><p className="text-sm text-muted">Waiting for the fight to start on another player's page…</p></Card> : <Spinner />;

  const list = combatOrder(state);
  const active = list.find((c) => c.uid === state.active);
  const pendingFor = (cid?: string) => (pending.data ?? []).filter((p) => p.character_id === cid).length;
  /** Damage or healing for a player character: their sheet applies it. */
  const sendHp = async (c: Combatant, kind: "damage" | "healing", amount: number, type?: string) => {
    const event = { kind, spell: kind === "damage" ? "Damage" : "Healing", parts: [{ amount, ...(type ? { type } : {}) }] };
    const { error } = await supabase.from("character_hp_events").insert({ character_id: c.character!, campaign_id: id, from_name: "DM", event: event as unknown as NonNullable<Json> });
    setNote(error ? `Couldn't reach ${c.name}'s sheet: ${error.message}` : `${amount} ${kind === "damage" ? `${type ?? ""} damage`.trim() : "healing"} sent to ${c.name}: their sheet applies it, or this tracker does after a few seconds if no sheet is open.`);
    void qc.invalidateQueries({ queryKey: ["hp-pending", id] });
  };
  /** A monster's attack or save to player sheets: the sheet checks its AC or rolls its own save, then resistances. */
  const sendRoll = async (r: Roll, targets: string[]) => {
    const event = {
      kind: "damage", spell: `${r.from}: ${r.name}`, parts: r.parts.map((p) => ({ amount: p.amount, type: p.type })),
      ...(r.attack ? { attack: { total: r.attack.total, crit: r.attack.crit } } : {}),
      ...(r.save ? { save: { ability: r.save.ability, dc: r.save.dc, half: !!r.save.half } } : {}),
      ...(r.condition ? { condition: r.condition, ...(r.conditionNote ? { note: r.conditionNote } : {}) } : {}),
    };
    const rows = targets.map((cid) => ({ character_id: cid, campaign_id: id, from_name: r.from.slice(0, 100), event: event as unknown as NonNullable<Json> }));
    const { error } = await supabase.from("character_hp_events").insert(rows);
    const who = targets.map((cid) => party.get(cid)?.name ?? "?").join(", ");
    setNote(error ? `Couldn't send ${r.name}: ${error.message}` : `${r.from}'s ${r.name} sent to ${who}: ${r.attack ? "their sheet checks the attack against their AC" : "their sheet rolls the save"}.`);
    if (!error) setRolls((x) => x.filter((y) => y.key !== r.key));
    void qc.invalidateQueries({ queryKey: ["hp-pending", id] });
  };
  /** Roll a monster's attack or save effect, spending recharge abilities and legendary actions. */
  const roll = (c: Combatant, e: StatEntry, asked: RollMode, legendaryCost?: number, opts: RollOpts = {}) => {
    // fired up after the party's failed approach: advantage on its attacks in the first round
    const mode: RollMode = c.edge && state?.round === 1 && e.attack ? (asked === "disadvantage" ? "normal" : "advantage") : asked;
    set((s) => updateCombatant(s, c.uid, (x) => useAbility(x, e.name, legendaryCost)));
    const key = Date.now() + Math.random();
    const base = { key, from: c.name, fromUid: c.uid, ...(opts.target ? { target: opts.target } : {}), ...(opts.targets?.length ? { targets: opts.targets } : {}) };
    if (e.attack) {
      // only the chosen alternative ("or … with two hands"); a saving-throw rider is rolled separately
      const hit = hitDamage(e), option = hit.options[Math.min(opts.option ?? 0, hit.options.length - 1)]!;
      const extra = effectDice(c, "attack", cryptoRng);
      const a = rollMonsterAttack({ toHit: e.attack.toHit, damage: option.parts }, cryptoRng, mode, extra.total);
      const name = `${e.name}${option.label ? ` (${option.label})` : ""}${extra.text ? ` (to hit${extra.text})` : ""}`;
      setRolls((x) => [{ ...base, name, parts: a.miss ? [] : a.parts, attack: a, magical: e.attack!.kind.includes("spell"), ...(hit.rider && e.save ? { rider: e.save as MonsterSave } : {}) }, ...x].slice(0, 20));
    } else if (e.save) {
      // an area control spell (planned as an area): its condition, and the caster's concentration on everyone in it
      const sp = spellsOf(c)?.casts.find((x) => x.entry.name === e.name && x.kind === "control");
      const ctl = sp ? { condition: sp.condition!, ...(sp.concentration ? { conditionNote: `it lasts while ${c.name} concentrates; the spell may let you repeat the save at the end of your turns` } : {}) } : {};
      if (sp?.concentration) set((s) => updateCombatant(s, c.uid, (x) => ({ ...x, concentration: { name: e.name.replace(/ \(.*\)$/, ""), castUid: crypto.randomUUID(), targets: opts.targets ?? (opts.target ? [opts.target] : []), condition: sp.condition! } })));
      setRolls((x) => [{ ...base, name: e.name, parts: rollDamage(e.save!.damage ?? [], cryptoRng), save: e.save as MonsterSave, magical: true, ...ctl }, ...x].slice(0, 20));
    } else if (opts.damage?.length) {
      // damage that always lands (a spell's darts): no attack roll, no save
      setRolls((x) => [{ ...base, name: e.name, parts: rollDamage(opts.damage!, cryptoRng), magical: true }, ...x].slice(0, 20));
    }
  };
  const spellsOf = (c: Combatant): { casting: MonsterCasting; casts: SpellCast[] } | undefined => {
    const casting = c.monster ? castings.get(c.monster) : undefined;
    if (!casting || !content) return undefined;
    return { casting, casts: castOptions(casting, c.castUsed, content.spells, content.spellDamage, content.spellEffects) };
  };
  /** Spend a spell slot or daily use (none for at-will), and log the cast. */
  const cast = (c: Combatant, spell: string, pool?: string) =>
    set((s) => {
      const n = pool ? updateCombatant(s, c.uid, (x) => ({ ...x, castUsed: { ...x.castUsed, [pool]: (x.castUsed?.[pool] ?? 0) + 1 } })) : s;
      return { ...n, log: [...(n.log ?? []), `${c.name} casts ${spell}`].slice(-50) };
    });
  /** An attack's rider: the target's saving throw, as its own roll. */
  const rollRider = (r: Roll, target?: string) => {
    const save = r.rider!;
    setRolls((x) => [{ key: Date.now() + Math.random(), from: r.from, fromUid: r.fromUid, ...(target ? { target } : {}), name: `${r.name.replace(/ \(.*$/, "")}: rider`, parts: rollDamage(save.damage ?? [], cryptoRng), save, magical: true }, ...x].slice(0, 20));
  };
  /** An action that doesn't roll (Nimble Escape, Frightful Presence…): logged, recharge and legendary actions spent. */
  const useAction = (c: Combatant, e: StatEntry, legendaryCost?: number) =>
    set((s) => { const n = updateCombatant(s, c.uid, (x) => useAbility(x, e.name, legendaryCost)); return { ...n, log: [...(n.log ?? []), `${c.name} uses ${e.name}`].slice(-50) }; });
  /** Resolve a roll: characters' sheets get it (they check AC or roll the save); monsters take it here. */
  const resolve = (r: Roll, uids: string[]) => {
    const picked = uids.map((u) => state.combatants.find((c) => c.uid === u)).filter((c): c is Combatant => !!c);
    const pcs = picked.filter((c) => c.kind === "pc" && c.character).map((c) => c.character!);
    const mons = picked.filter((c) => c.kind === "monster");
    if (mons.length) {
      const ev: CombatHpEvent = {
        kind: "damage", spell: r.name, parts: r.parts.map((p) => ({ amount: p.amount, type: p.type })), magical: !!r.magical,
        ...(r.attack ? { attack: { total: r.attack.miss ? -1 : r.attack.total, crit: r.attack.crit } } : {}),
        ...(r.save ? { save: { ability: r.save.ability, dc: r.save.dc, half: !!r.save.half } } : {}),
        ...(r.condition ? { condition: r.condition } : {}),
      };
      set((s) => mons.reduce((acc, m) => applyCombatEvent(acc, m.uid, ev, byId, cryptoRng, r.from), s));
      setNote(`${r.from}'s ${r.name} against ${mons.map((m) => m.name).join(", ")}: see the log.`);
    }
    if (pcs.length) void sendRoll(r, pcs);
    else setRolls((x) => x.filter((y) => y.key !== r.key));
  };
  // fate (leniency gentle or kind): a dead character, or the party about to fall
  const fatePcs = state.combatants.filter((c) => c.kind === "pc" && !c.out && c.character && party.has(c.character)).map((c) => {
    const p = party.get(c.character!)!;
    return { id: c.character!, name: p.name, hp: p.hp, maxHp: p.d.hp.max, deathFail: p.death.fail, deathOk: p.death.ok };
  });
  const fateFoes = state.combatants.filter((c) => c.kind === "monster").map((c) => {
    const m = c.monster ? byId.get(c.monster) : undefined;
    return { name: c.name, hp: c.hp ?? 0, out: c.out, threat: Math.max(4, ...(m?.actions ?? []).map((e) => (e.attack?.damage ?? []).reduce((t, d) => t + d.average, 0))) };
  });
  const fateCheck = leniency === "off" || !state.round || !fate.data ? null : fateTriggers(fatePcs, fateFoes, eid, fate.data.dismissed);
  const fateFound: FateTriggerWithIds[] = (fateCheck?.triggers ?? []).map((t) => ({ ...t, downIds: fatePcs.filter((p) => p.hp <= 0).map((p) => p.id) }));
  // a character who died and lives again can be offered fate again: FateAlerts forgets the old dismissal
  const fateForget = fateCheck && fate.data ? (fate.data.dismissed ?? []).filter((k) => !fateCheck.dismissed.includes(k)) : [];
  // who rolls can be aimed at: characters in the party (their sheets resolve it) and monsters (resolved here)
  const live = list.filter((c) => !c.out && (c.kind === "monster" || (c.kind === "pc" && !!c.character && party.has(c.character))));
  const outside = [...party.entries()].filter(([cid]) => !state.combatants.some((c) => c.character === cid));
  const monsterOptions = (monsters.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));

  /**
   * End the fight: clear the tracker, take this fight's tokens off its battle map and keep how it ended. A fight from
   * the story goes back to the cockpit; won resolves its scene there (flags, quests, chapter).
   */
  const endCombat = async (won?: boolean) => {
    setEnding(true);
    try {
      clearTimeout(timer.current);
      data.current = { ...data.current, combat: undefined, ...(won !== undefined ? { outcome: { won, round: state.round, at: new Date().toISOString() } } : {}) };
      const r = await store();
      if (r.error) throw new Error(r.error.message);
      if (battleMap) {
        const uids = new Set(state.combatants.map((c) => c.uid));
        await saveMapTokens(qc, id, battleMap, (ts) => ts.filter((t) => !t.combatant || !uids.has(t.combatant)));
      }
      if (story && won !== undefined) {
        if (!flow) throw new Error("The adventure's flow isn't loaded: resolve the scene in the cockpit by hand.");
        await saveFlow(qc, id, flow, (p) => endFight(flow, p, story, encounter.data!.name, won).progress);
      }
      await qc.invalidateQueries({ queryKey: ["encounters", id] });
      if (story) { if (!embedded) void navigate(`/campaign/${id}/${assisted ? "play" : "cockpit"}`); return; }
      setState(null);
      void qc.invalidateQueries({ queryKey: ["encounter", eid] });
    } catch (e) { setNote(`Couldn't end the fight: ${e instanceof Error ? e.message : String(e)}`); }
    setEnding(false);
  };
  // assisted: a monster's roll resolves on its picked targets; an attack's saving-throw rider follows when the attack hits
  autoResolve.current = (r: Roll) => {
    const from = state.combatants.find((c) => c.uid === r.fromUid);
    if (from?.kind !== "monster" && from?.kind !== "lair") return;
    const targets = r.targets?.length ? r.targets : r.target ? [r.target] : [];
    if (!targets.length) return;
    resolve(r, targets);
    if (r.rider && r.attack && !r.attack.miss) {
      const t = state.combatants.find((c) => c.uid === targets[0]);
      const ac = t?.kind === "pc" && t.character ? party.get(t.character)?.d.ac.value : t?.ac;
      if (r.attack.crit || ac === undefined || r.attack.total >= ac) rollRider(r, targets[0]);
    }
  };
  /** A monster's spell that heals its allies, holds its enemies (control) or blesses or hinders: played out here. */
  const support = (c: Combatant, sp: SpellCast, targets: string[]) => {
    const castUid = crypto.randomUUID();
    const name = sp.entry.name.replace(/ \(.*\)$/, "");
    const who = targets.map((u) => state.combatants.find((x) => x.uid === u)).filter((x): x is Combatant => !!x);
    if (sp.kind === "heal") {
      const parts = rollDamage(sp.damage, cryptoRng);
      const n = parts.reduce((t, p) => t + p.amount, 0);
      set((s) => who.reduce((acc, t) => applyCombatEvent(acc, t.uid, { kind: "healing", spell: name, parts: [{ amount: n }] }, byId, cryptoRng, c.name), s));
    } else if (sp.kind === "control" && sp.save) {
      const note = sp.concentration ? `it lasts while ${c.name} concentrates; the spell may let you repeat the save at the end of your turns` : undefined;
      const key = Date.now() + Math.random();
      setRolls((x) => [{ key, from: c.name, fromUid: c.uid, name, parts: [], targets, save: { ability: sp.save!.ability, dc: sp.save!.dc, half: false }, magical: true, condition: sp.condition!, ...(note ? { conditionNote: note } : {}) }, ...x].slice(0, 20));
    } else if (sp.kind === "buff" && sp.dice) {
      const effect = { castUid, name, from: c.name, fromId: c.uid, ...(sp.concentration ? { concentration: true } : {}), summary: `+${sp.dice.die} on ${sp.dice.on.join(" and ")} rolls`, dice: sp.dice };
      set((s) => who.reduce((acc, t) => applyCombatEvent(acc, t.uid, { kind: "effect", effect }, byId, cryptoRng, c.name), s));
    } else if (sp.kind === "debuff" && sp.dice && sp.save) {
      // the characters' saves rolled here, a failure puts the die on their sheet (removed when the spell ends)
      const lines: string[] = [];
      const rows = who.filter((t) => t.kind === "pc" && t.character && party.has(t.character)).flatMap((t) => {
        const save = party.get(t.character!)!.d.abilities[sp.save!.ability].save;
        const d20 = 1 + Math.floor(cryptoRng() * 20), ok = d20 + save >= sp.save!.dc;
        lines.push(`${t.name}: ${ABIL_NAME[sp.save!.ability]} save ${d20 + save} vs DC ${sp.save!.dc}: ${ok ? "made" : `failed, ${sp.dice!.die} off their ${sp.dice!.on.join(" and ")} rolls`}`);
        return ok ? [] : [{ character_id: t.character!, campaign_id: id, from_name: c.name.slice(0, 100), effect: { name, spell: sp.spell, from: c.name, effects: [], dice: sp.dice, ...(sp.concentration ? { concentration: true } : {}), castUid } as unknown as NonNullable<Json> }];
      });
      if (rows.length) void supabase.from("character_effects").insert(rows).then(({ error }) => { if (error) setNote(`Couldn't put ${name} on the sheets: ${error.message}`); });
      set((s) => ({ ...s, log: [...(s.log ?? []), ...lines].slice(-50) }));
    }
    if (sp.concentration) set((s) => updateCombatant(s, c.uid, (x) => ({ ...x, concentration: { name, castUid, targets, ...(sp.condition ? { condition: sp.condition } : {}) } })));
    set((s) => ({ ...s, log: [...(s.log ?? []), `${c.name} casts ${sp.entry.name} on ${who.map((t) => t.name).join(", ")}`].slice(-50) }));
  };
  // a monster's concentration ends: its spell's hold on its targets goes (effects on monsters, conditions and dice on sheets)
  endConcentration.current = (caster: string, k: NonNullable<Combatant["concentration"]>) => {
    set((s) => {
      let n = applyCombatEvent(s, "", { kind: "effect-end", castUid: k.castUid }, byId, cryptoRng, caster);
      if (k.condition) n = { ...n, combatants: n.combatants.map((x) => (k.targets.includes(x.uid) && x.kind === "monster" ? { ...x, conditions: x.conditions.filter((y) => y !== k.condition) } : x)) };
      return { ...n, log: [...(n.log ?? []), `${caster}'s ${k.name} ends`].slice(-50) };
    });
    const pcs = k.targets.map((u) => state.combatants.find((x) => x.uid === u)).filter((x): x is Combatant => x?.kind === "pc" && !!x.character);
    if (k.condition && pcs.length) void supabase.from("character_hp_events").insert(pcs.map((t) => ({ character_id: t.character!, campaign_id: id, from_name: caster.slice(0, 100), event: { kind: "condition-end", spell: `${caster}'s ${k.name}`, parts: [], condition: k.condition } as unknown as NonNullable<Json> })));
    if (pcs.length) void supabase.from("character_effects").delete().eq("effect->>castUid", k.castUid);
  };
  const lairsHere = lairsInFight(state, lairData.data ?? []);
  /** A lair action: remembered (no repeats), logged, and its save or attack rolled like a monster's, at `targets` if given. */
  const lairAct = (lairUid: string, l: Lair, i: number, targets?: string[]) => {
    const o = l.options[i]!;
    const first = o.text.split(/(?<=\.)\s/)[0]!;
    set((s) => ({ ...updateCombatant(s, lairUid, (x) => useLair(x, l, i, s.round)), log: [...(s.log ?? []), `Lair action (${l.name}): ${first}`].slice(-50) }));
    const name = first.length > 70 ? `${first.slice(0, 67)}…` : first;
    const base = { from: l.name, fromUid: lairUid, name, magical: true };
    if (o.attack && o.damage) {
      const rs: Roll[] = (targets?.length ? targets : [undefined]).map((t, k) => {
        const a = rollMonsterAttack({ toHit: o.attack!.toHit, damage: o.damage! }, cryptoRng);
        return { ...base, key: Date.now() + Math.random() + k, parts: a.miss ? [] : a.parts, attack: a, ...(t ? { target: t } : {}) };
      });
      setRolls((x) => [...rs, ...x].slice(0, 20));
    } else if (o.save) {
      setRolls((x) => [{ ...base, key: Date.now() + Math.random(), parts: rollDamage(o.damage ?? [], cryptoRng), save: { ability: o.save!.ability, dc: o.save!.dc, half: o.save!.half },
        ...(o.condition ? { condition: o.condition, conditionNote: "a lair action: its text says how it ends" } : {}), ...(targets?.length ? { targets } : {}) }, ...x].slice(0, 20));
    }
    setNote(`Lair action (${l.name}): ${first}`);
  };
  lairTurn.current = (lairUid: string) => {
    const lc = state.combatants.find((x) => x.uid === lairUid);
    const pick = lc && pickLair(lairsHere, lc.lairUsed, state.round, cryptoRng);
    if (pick && pick.option >= 0) {
      const o = pick.lair.options[pick.option]!;
      const pcs = state.combatants.filter((x) => x.kind === "pc" && !x.out && x.character && (party.get(x.character)?.hp ?? 0) > 0).map((x) => x.uid).sort(() => cryptoRng() - 0.5);
      lairAct(lairUid, pick.lair, pick.option, o.save || o.attack ? pcs.slice(0, lairReach(o, pcs.length)) : undefined);
    } else if (pick) set((s) => ({ ...s, log: [...(s.log ?? []), `Lair (${pick.lair.name}): d20 ${pick.gate}, nothing happens this round`].slice(-50) }));
    advanceFrom(lairUid);
  };
  legendaryAfter.current = (ended: string) => {
    if (!battleMap) return;
    const OUT = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];
    for (const c of state.combatants) {
      const m = c.monster ? byId.get(c.monster) : undefined;
      if (!m?.legendary || !c.legendary || c.uid === ended || c.out || (c.hp !== undefined && c.hp <= 0) || c.conditions.some((x) => OUT.includes(x))) continue;
      const left = c.legendary.max - c.legendary.used;
      if (left <= 0) continue;
      try {
        const g = gridOf(battleMap.grid);
        if (!g) return;
        const units = unitsOf(battleMap, state, byId, party);
        if (!units.some((u) => u.uid === c.uid)) continue;
        const pick = planLegendary({ grid: engineGrid(g, diagonals), units, me: c.uid, monster: m, left, spent: c.spent, leniency });
        if (!pick) continue;
        if (pick.area) roll(c, pick.use, "normal", pick.cost, { targets: [...pick.area.targets, ...pick.area.allies] });
        else for (const a of pick.attacks) roll(c, pick.use, a.mode, pick.cost, { target: a.target, option: a.option });
      } catch (e) { setNote(`${c.name}'s legendary action: ${e instanceof Error ? e.message : String(e)}`); }
    }
  };
  const patchMap = (p: MapPatch) => {
    if (!battleMap) return;
    // token moves join the map's save line (after a monster's move or the turn's reset, never under them)
    if (Object.keys(p).length === 1 && p.tokens) { void saveMapTokens(qc, id, battleMap, p.tokens as MapToken[]).then((e) => { if (e) setNote(`Couldn't save the map: ${(e as { message: string }).message}`); }); return; }
    void qc.cancelQueries({ queryKey: ["campaign-maps", id] });
    qc.setQueryData<typeof maps.data>(["campaign-maps", id], (rows) => rows?.map((r) => (r.id === battleMap.id ? { ...r, ...p } as typeof r : r)));
    void supabase.from("campaign_maps").update(p as never).eq("id", battleMap.id).then(({ error }) => { if (error) setNote(`Couldn't save the map: ${error.message}`); });
  };
  const diagonals = normalizeSettings(campaign.data.settings).diagonals;

  if (!leading) {
    // another player's page runs this fight: follow it, act from your sheet and the map, and end your own turn
    const yours = active?.kind === "pc" && characters.data?.some((c) => c.id === active.character && c.owner_id === profile.data?.id);
    const endTurn = async () => {
      const { error } = await supabase.from("combat_events").insert({ encounter_id: eid, campaign_id: id, target: active!.uid, from_character_id: active!.character ?? null, from_name: active!.name, event: { kind: "end-turn" } as unknown as NonNullable<Json> });
      setNote(error ? `Couldn't end the turn: ${error.message}` : "Turn ended.");
    };
    const health = (c: Combatant) => {
      const pc = c.character ? party.get(c.character) : undefined;
      if (pc) return `${pc.hp}/${pc.d.hp.max} HP`;
      if (c.out) return "out of the fight";
      if (c.hp === undefined || c.maxHp === undefined) return "";
      return c.hp <= 0 ? "down" : c.hp * 2 <= c.maxHp ? "bloodied" : c.hp < c.maxHp ? "hurt" : "unhurt";
    };
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {embedded ? <h2 className="text-lg font-semibold">Combat: {encounter.data.name}</h2> : <h1 className="text-2xl font-semibold">Combat: {encounter.data.name}</h1>}
          {!embedded && <Link to={`/campaign/${id}/play`} className="text-sm text-accent hover:underline">Story</Link>}
          <span className="ml-auto text-xs text-subtle">Run by another player's page ({others + 1} here): it follows live</span>
        </div>
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tabular-nums">{state.round ? `Round ${state.round}` : "Not started"}</span>
            {active && <span className="text-sm text-muted">· {active.name}'s turn</span>}
            {yours && <span className="ml-auto flex gap-2">
              {!embedded && <Link to={`/character/${active!.character}/play`} className="text-sm text-accent hover:underline">Your sheet</Link>}
              <Button onClick={() => void endTurn()}>End my turn</Button>
            </span>}
          </div>
          {yours && <p className="mt-2 text-sm">Your turn: move your token on the map and act from your sheet (attacks and spells on monsters land here). Then end your turn.</p>}
          {note && <p className="mt-2 text-sm text-sky-700 dark:text-sky-300" role="status">{note}</p>}
          {(state.log ?? []).length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-muted" aria-label="Combat log">
              {state.log!.slice(embedded ? -14 : -8).map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          )}
        </Card>
        <Card title="Initiative order">
          <ul className="space-y-1 text-sm" aria-label="Initiative order">
            {list.map((c) => (
              <li key={c.uid} className={`flex gap-2 rounded px-2 py-0.5 ${c.uid === state.active ? "bg-accent/10 font-medium" : ""}`}>
                <span className="w-8 tabular-nums text-subtle">{c.init ?? "–"}</span><span>{c.name}</span><span className="ml-auto text-xs text-muted">{health(c)}</span>
              </li>
            ))}
          </ul>
        </Card>
        {battleMap && <MapView key={battleMap.id} m={battleMap} isDm diagonals={diagonals} patch={patchMap} collapseKey="combat-map" />}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {embedded ? <h2 className="text-lg font-semibold">Combat: {encounter.data.name}</h2> : <h1 className="text-2xl font-semibold">Combat: {encounter.data.name}</h1>}
        {!embedded && <Link to={`/campaign/${id}/encounters`} className="text-sm text-accent hover:underline">Encounters</Link>}
        <span className="ml-auto text-xs text-subtle">{others > 0 ? `${others} other player${others > 1 ? "s" : ""} following · ` : ""}{saved === "saving" ? "Saving…" : saved === "error" ? "Not saved" : "Saved"}</span>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold tabular-nums">{state.round ? `Round ${state.round}` : "Not started"}</span>
          {active && <span className="text-sm text-muted">· {active.name}'s turn</span>}
          <span className="ml-auto flex flex-wrap gap-2">
            {!assisted && normalizeSettings(campaign.data.settings).autoMonsters && (
              <label className="flex items-center gap-1 text-xs text-muted" title="Monsters act by themselves (campaign settings); pause it to run a turn by hand">
                <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> Pause monsters
              </label>
            )}
            {!embedded && <Button variant="secondary" onClick={() => set(previousTurn)} disabled={!state.round}>Previous</Button>}
            <Button onClick={() => set((s) => nextTurn(!s.round && assisted ? rollPcInitiative(s) : s, cryptoRng))}>{state.round ? (embedded && active?.kind === "pc" ? "End the turn" : "Next turn") : "Start combat"}</Button>
            {!embedded && <Button variant="ghost" title="Roll every monster's initiative again" onClick={() => set((s) => ({ ...s, combatants: s.combatants.map((c) => (c.kind === "monster" ? { ...c, init: 1 + Math.floor(cryptoRng() * 20) + c.dex } : c)) }))}>Reroll monsters</Button>}
            {!embedded && <Button variant="ghost" onClick={() => { if (confirm("End this combat? The order, hit points and notes are cleared.")) void endCombat(); }}>End combat</Button>}
          </span>
        </div>
        {note && <p className="mt-2 text-sm text-sky-700 dark:text-sky-300" role="status">{note}</p>}
        {(state.log ?? []).length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-muted" aria-label="Combat log">
            {state.log!.slice(embedded ? -14 : -6).map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        )}
      </Card>

      <FightEnd campaignId={id} story={story} state={state} busy={ending} assisted={assisted} end={(won) => void endCombat(story ? won : undefined)} />
      <FateAlerts campaignId={id} fate={fate} triggers={fateFound} forget={fateForget} log={(line) => set((s) => ({ ...s, log: [...(s.log ?? []), line].slice(-50) }))} />
      {state.round > 0 && active?.kind === "monster" && active.monster && byId.has(active.monster) && (active.hp === undefined || active.hp > 0) && (
        <AiTurn key={`${active.uid}:${state.round}`} campaignId={id} qc={qc} map={battleMap} state={state} active={active} monster={byId.get(active.monster)!} byId={byId} party={party}
          diagonals={normalizeSettings(campaign.data.settings).diagonals} leniency={normalizeSettings(campaign.data.settings).leniency} tactics={tacticsFor(normalizeSettings(campaign.data.settings).tactics, normalizeSettings(campaign.data.settings).tacticsBy?.[active.monster])}
          spells={spellsOf(active)} cast={cast} support={support} auto={auto} onDone={() => advanceFrom(active.uid)}
          roll={(c, e, mode, cost, opts) => roll(c, e, mode, cost, opts)} log={(line) => set((s) => ({ ...s, log: [...(s.log ?? []), line].slice(-50) }))} />
      )}
      {assisted && state.round > 0 && active?.kind === "pc" && (
        <p className="rounded-md border border-accent/40 bg-accent/5 p-2 text-sm" role="status">
          {embedded
            ? <>{active.name}'s turn: move your token on the map below and act from the sheet beside this (attacks and spells on monsters land here and show in the log), then press End the turn.</>
            : <>{active.name}'s turn: move your token on the map and act from your <Link className="text-accent hover:underline" to={`/character/${active.character}/play`}>sheet</Link> (attacks and spells on monsters land here), then press Next turn.</>}
        </p>
      )}
      {state.round > 0 && active && (
        <TurnPanel key={active.uid} c={active} m={active.monster ? byId.get(active.monster) : undefined} others={live} monsterOf={(c) => (c.monster ? byId.get(c.monster) : undefined)}
          spells={spellsOf(active)} cast={cast} support={support}
          roll={(c, e, mode, cost, opts) => roll(c, e, mode, cost, opts)} use={useAction} sheet={active.character ? `/character/${active.character}/play` : undefined} />
      )}

      {rolls.length > 0 && (
        <Card title="Monster rolls" actions={<Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setRolls([])}>Clear</Button>}>
          <ul className="space-y-2" aria-label="Monster rolls">
            {rolls.map((r) => <RollRow key={r.key} r={r} targets={live.filter((c) => c.uid !== r.fromUid)} send={(t) => resolve(r, t)} rider={r.rider ? (t) => rollRider(r, t) : undefined} dismiss={() => setRolls((x) => x.filter((y) => y.key !== r.key))} />)}
          </ul>
        </Card>
      )}

      <Card title="Initiative order">
        {list.length === 0 ? <p className="text-sm text-muted">No one yet: add monsters or characters below.</p> : (
          <ul className="space-y-2" aria-label="Initiative order">
            {list.map((c) => {
              const pc = c.character ? party.get(c.character) : undefined;
              const m = c.monster ? byId.get(c.monster) : undefined;
              return (
                <Row key={c.uid} c={c} pc={pc} m={m} active={c.uid === state.active} open={open === c.uid} toggle={() => setOpen(open === c.uid ? null : c.uid)}
                  pendingHp={pendingFor(c.character)} set={(fn) => set((s) => updateCombatant(s, c.uid, fn))} remove={() => set((s) => removeCombatant(s, c.uid))}
                  sendHp={(kind, n, type) => void sendHp(c, kind, n, type)} sheet={c.character ? `/character/${c.character}/play` : undefined}
                  roll={(e, mode, cost, opts) => roll(c, e, mode, cost, opts)}
                  lairs={c.kind === "lair" ? lairsHere : undefined} round={state.round} useLairOption={(l, i) => lairAct(c.uid, l, i)}
                  test={(t, mode) => { if (!m) return; const r = rollMonsterTest(c, m, t, mode, cryptoRng); setNote(r.line); set((s) => ({ ...s, log: [...(s.log ?? []), r.line].slice(-50) })); }} />
              );
            })}
          </ul>
        )}
      </Card>

      {!embedded && <Card title="Add to the fight">
        <div className="flex flex-wrap items-end gap-2">
          <Select label="Monster" aria-label="Monster to add" value={adding.monster} onChange={(e) => setAdding({ ...adding, monster: e.target.value })} className="max-w-xs">
            <option value="">— pick a monster —</option>
            {monsterOptions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <label className="text-sm">Count <input type="number" min={1} max={30} aria-label="How many" value={adding.count} onChange={(e) => setAdding({ ...adding, count: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })} className="ml-1 w-16 rounded-md border border-line-strong bg-surface px-2 py-1.5" /></label>
          <Select label="Hit points" value={state.hpMode} onChange={(e) => set((s) => ({ ...s, hpMode: e.target.value as CombatState["hpMode"] }))}>
            <option value="average">Average</option><option value="roll">Rolled</option>
          </Select>
          <Button variant="secondary" disabled={!adding.monster} onClick={() => { set((s) => addMonsters(s, [{ monster: adding.monster, count: adding.count }], byId, cryptoRng)); setAdding({ ...adding, monster: "", count: 1 }); }}>Add monster</Button>
          {!state.combatants.some((c) => c.kind === "lair") && <Button variant="ghost" title="Lair actions on initiative count 20, losing ties (MM p. 11)" onClick={() => set((s) => addLair(s))}>Add lair actions</Button>}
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
      </Card>}

      {battleMap
        ? <MapView key={battleMap.id} m={battleMap} isDm diagonals={diagonals} patch={patchMap} collapseKey="combat-map" />
        : maps.data && <BattleSetup campaignId={id} qc={qc} maps={maps.data} state={state} byId={byId} party={party} diagonals={diagonals} done={setNote}
          auto={auto ? { hint: [story?.location, story?.area, story?.scene, story?.label, encounter.data.name].filter(Boolean).join(" ").replace(/-/g, " ") } : undefined} />}
    </div>
  );
}

const ABIL_NAME: Record<string, string> = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };
const partsText = (parts: RolledPart[]) => parts.map((p) => `${p.amount} ${p.type}`).join(" + ");

/** Clickable pips: filled = left to use. */
function Pips({ label, max, used, set }: { label: string; max: number; used: number; set: (used: number) => void }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label={`${label}: ${max - used} of ${max} left`}>
      <span className="text-subtle">{label}</span>
      {Array.from({ length: max }, (_, i) => (
        <button key={i} type="button" aria-label={`${label} ${i + 1}`} onClick={() => set(i < max - used ? max - i : max - i - 1)}
          className={`h-3 w-3 rounded-full border border-accent ${i < max - used ? "bg-accent" : ""}`} />
      ))}
    </span>
  );
}

/** A monster's entries that roll: attacks, and saves (with or without damage). */
function MonsterActions({ c, m, roll, set }: { c: Combatant; m: Monster; roll: (e: StatEntry, mode: RollMode, cost?: number, opts?: RollOpts) => void; set: (fn: (c: Combatant) => Combatant) => void }) {
  const [options, setOptions] = useState<Record<string, number>>({});
  const lists: [string, StatEntry[], boolean][] = [["Actions", m.actions, false], ["Traits", m.traits, false], ["Reactions", m.reactions, false], ["Legendary actions", m.legendary?.actions ?? [], true]];
  const rows = lists.flatMap(([label, list, legendary]) => list.filter((e) => e.attack || e.save || e.usage?.recharge).map((e) => ({ label, e, legendary })));
  if (!rows.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-xs" aria-label={`Rolls for ${c.name}`}>
      {rows.map(({ label, e, legendary }) => {
        const spent = c.spent?.includes(e.name);
        const cost = legendary ? e.usage?.cost ?? 1 : undefined;
        const noLegendary = legendary && c.legendary && c.legendary.max - c.legendary.used < (cost ?? 1);
        return (
          <li key={label + e.name} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{e.name}</span>
            {legendary && <span className="text-subtle">legendary{cost! > 1 ? `, costs ${cost}` : ""}</span>}
            {e.usage?.recharge && (spent
              ? <button type="button" className="rounded-full bg-amber-500/20 px-2 text-amber-700 dark:text-amber-300" title="Mark as recharged" onClick={() => set((x) => ({ ...x, spent: x.spent?.filter((y) => y !== e.name) }))}>spent (recharge {e.usage.recharge}–6) ×</button>
              : <span className="text-subtle">recharge {e.usage.recharge}–6</span>)}
            {e.attack && (() => {
              const h = hitDamage(e), o = options[e.name] ?? 0;
              return <>
                <span className="text-subtle">{signed(e.attack.toHit)} to hit, {damageText(h.options[o]!.parts)}{h.rider && e.save ? `, then DC ${e.save.dc} ${ABIL_NAME[e.save.ability]}` : ""}</span>
                {h.options.length > 1 && (
                  <select aria-label={`${e.name} damage for ${c.name}`} value={o} onChange={(ev) => setOptions({ ...options, [e.name]: Number(ev.target.value) })} className="rounded-md border border-line bg-surface px-1 py-0.5 text-xs">
                    {h.options.map((x, i) => <option key={x.label} value={i}>{x.label}</option>)}
                  </select>
                )}
              </>;
            })()}
            {e.save && <span className="text-subtle">DC {e.save.dc} {ABIL_NAME[e.save.ability]}{e.save.damage ? `, ${e.save.damage.map((d) => `${d.dice ?? d.average} ${d.type}`).join(" + ")}${e.save.half ? " (half on a save)" : ""}` : ""}</span>}
            {(e.attack || e.save) && (
              <span className="flex gap-1">
                <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={spent || !!noLegendary} aria-label={`Roll ${e.name} for ${c.name}`} onClick={() => roll(e, "normal", cost, { option: options[e.name] ?? 0 })}>Roll</Button>
                {e.attack && <>
                  <Button variant="ghost" className="px-1.5 py-0.5 text-xs" disabled={spent || !!noLegendary} title="Advantage" onClick={() => roll(e, "advantage", cost, { option: options[e.name] ?? 0 })}>Adv</Button>
                  <Button variant="ghost" className="px-1.5 py-0.5 text-xs" disabled={spent || !!noLegendary} title="Disadvantage" onClick={() => roll(e, "disadvantage", cost, { option: options[e.name] ?? 0 })}>Dis</Button>
                </>}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A rolled monster attack or save, sent to the characters it targets. */
/** A monster's saving throws and ability checks, rolled here into the combat log (with its conditions and buffs). */
function MonsterTests({ c, m, test }: { c: Combatant; m: Monster; test: (t: MonsterTest, mode: RollMode) => void }) {
  const [mode, setMode] = useState<RollMode>("normal");
  const [skill, setSkill] = useState("");
  const btn = (t: MonsterTest, label: string) => (
    <Button key={label} variant="secondary" className="px-1.5 py-0.5 text-xs tabular-nums" aria-label={`${c.name}: ${label}`} onClick={() => test(t, mode)}>
      {label.replace(/ (save|check)$/, "")} {signed(monsterTestBonus(m, t))}
    </Button>
  );
  const printed = Object.keys(m.skills ?? {});
  return (
    <div className="mt-2 space-y-1.5 rounded-md border border-line p-2 text-xs" aria-label={`Saves and checks of ${c.name}`}>
      <div className="flex flex-wrap items-center gap-1">
        <span className="w-14 text-subtle">Saves</span>
        {ABILITIES.map((a) => btn({ kind: "save", ability: a }, `${ABILITY_SHORT[a]} save`))}
        <select aria-label={`Roll mode for ${c.name}'s saves and checks`} value={mode} onChange={(e) => setMode(e.target.value as RollMode)} className="ml-auto rounded-md border border-line bg-surface px-1 py-0.5">
          <option value="normal">normal</option><option value="advantage">advantage</option><option value="disadvantage">disadvantage</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="w-14 text-subtle">Checks</span>
        {ABILITIES.map((a) => btn({ kind: "check", ability: a }, `${ABILITY_SHORT[a]} check`))}
        {printed.map((k) => btn({ kind: "check", ability: skillAbility(k), skill: k }, `${titleCase(k)} check`))}
        <select aria-label={`Another skill check for ${c.name}`} value={skill} onChange={(e) => { const k = e.target.value; if (k) test({ kind: "check", ability: skillAbility(k), skill: k }, mode); setSkill(""); }} className="rounded-md border border-line bg-surface px-1 py-0.5">
          <option value="">other skill…</option>
          {SKILLS.filter((k) => !printed.includes(k)).map((k) => <option key={k} value={k}>{titleCase(k)} {signed(monsterTestBonus(m, { kind: "check", ability: skillAbility(k), skill: k }))}</option>)}
        </select>
      </div>
    </div>
  );
}
const ABILITY_SHORT = { str: "Str", dex: "Dex", con: "Con", int: "Int", wis: "Wis", cha: "Cha" } as const;

function RollRow({ r, targets, send, rider, dismiss }: {
  r: Roll; targets: Combatant[]; send: (uids: string[]) => void; rider?: (target?: string) => void; dismiss: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(r.targets ? r.targets.filter((u) => targets.some((t) => t.uid === u)) : r.target && targets.some((t) => t.uid === r.target) ? [r.target] : []);
  const a = r.attack;
  const head = a
    ? `${a.total} to hit (d20: ${a.d20}${a.other !== undefined ? `, other ${a.other}` : ""})${a.crit ? " · critical hit" : ""}${a.miss ? " · natural 1: misses" : ""}`
    : `DC ${r.save!.dc} ${ABIL_NAME[r.save!.ability]} save`;
  const dmg = r.parts.length ? `${partsText(r.parts)} damage${r.save?.half ? " (half on a save)" : ""}` : r.save ? "no damage: apply the effect by hand" : "";
  // characters need damage to send; a monster can also just roll a save against an effect
  const usable = targets.filter((t) => r.parts.length > 0 || (t.kind === "monster" && !!r.save));
  const pickedKinds = new Set(usable.filter((t) => picked.includes(t.uid)).map((t) => t.kind));
  const go = pickedKinds.has("pc") && pickedKinds.has("monster") ? "Send / resolve" : pickedKinds.has("monster") ? "Resolve here" : `Send to sheet${picked.length > 1 ? "s" : ""}`;
  const hit = a && !a.miss;
  return (
    <li className="rounded-md border border-line p-2 text-sm" aria-label={`${r.from}: ${r.name}`}>
      <div className="flex flex-wrap items-center gap-x-2">
        <strong>{r.from}: {r.name}</strong>
        <span>{head}</span>
        {dmg && <span className="text-muted">· {dmg}</span>}
        {r.rider && hit && (
          <Button variant="secondary" className="px-2 py-0.5 text-xs" title="If the attack hits, the target makes this saving throw" onClick={() => rider?.(picked[0] ?? r.target)}>
            On a hit: DC {r.rider.dc} {ABIL_NAME[r.rider.ability]} save{r.rider.damage?.length ? ` (${damageText(r.rider.damage)})` : ""}
          </Button>
        )}
        <Button variant="ghost" className="ml-auto px-2 py-0.5 text-xs" onClick={dismiss}>Dismiss</Button>
      </div>
      {usable.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-subtle">{a ? "Target:" : "Targets:"}</span>
          {usable.map((t) => (
            <label key={t.uid} className="flex items-center gap-1">
              <input type={a ? "radio" : "checkbox"} name={`roll-${r.key}`} checked={picked.includes(t.uid)}
                onChange={(e) => setPicked(a ? [t.uid] : e.target.checked ? [...picked, t.uid] : picked.filter((x) => x !== t.uid))} />
              {t.name}{t.kind === "monster" && t.ac !== undefined ? <span className="text-subtle"> (AC {t.ac})</span> : null}
            </label>
          ))}
          <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={!pickedKinds.size} onClick={() => send(picked)}
            title="Characters: their sheet checks the attack or rolls the save. Monsters: checked against AC or their save here, with resistances.">{go}</Button>
        </div>
      )}
    </li>
  );
}

function Row({ c, pc, m, active, open, toggle, pendingHp, set, remove, sendHp, sheet, roll, test, lairs, round, useLairOption }: {
  c: Combatant; pc?: PcView; m?: Monster; active: boolean; open: boolean; toggle: () => void;
  pendingHp: number; set: (fn: (c: Combatant) => Combatant) => void; remove: () => void; sendHp: (kind: "damage" | "healing", n: number, type?: string) => void; sheet?: string;
  roll: (e: StatEntry, mode: RollMode, cost?: number, opts?: RollOpts) => void;
  test: (t: MonsterTest, mode: RollMode) => void;
  /** The lair row: the lairs of the creatures in the fight, and using one of their options. */
  lairs?: Lair[]; round: number; useLairOption: (l: Lair, i: number) => void;
}) {
  const [rounds, setRounds] = useState("");
  const [amt, setAmt] = useState("");
  const [type, setType] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const hp = pc ? pc.hp : c.hp ?? 0, max = pc ? pc.d.hp.max : c.maxHp ?? 0;
  const ac = pc ? pc.d.ac.value : c.ac;
  const conditions = pc ? pc.conditions : c.conditions;
  const down = hp <= 0 && max > 0;
  if (c.kind === "lair") return (
    <li className={`flex flex-wrap items-center gap-3 rounded-md border border-dashed p-2 ${active ? "border-accent bg-accent/10" : "border-line"} ${c.out ? "opacity-50" : ""}`} aria-current={active ? "true" : undefined} aria-label={c.name}>
      <span className="text-xs text-subtle">Init <strong className="tabular-nums text-ink">20</strong></span>
      <button type="button" className="flex-1 text-left font-medium hover:text-accent" onClick={toggle} aria-expanded={open || active}>{c.name} <span className="text-xs font-normal text-subtle">(loses ties{lairs?.length ? `; ${lairs.map((l) => l.name).join(", ")}` : "; no lair of these creatures is known"})</span></button>
      <input aria-label={`Note for ${c.name}`} value={c.note ?? ""} onChange={(e) => set((x) => ({ ...x, note: e.target.value || undefined }))} placeholder="last used…" className="min-w-32 rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs" />
      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => set((x) => ({ ...x, out: !x.out }))}>{c.out ? "Back in" : "Out"}</Button>
      <Button variant="ghost" className="px-2 py-0.5 text-xs" aria-label={`Remove ${c.name}`} onClick={remove}>Remove</Button>
      {(open || active) && lairs?.map((l) => {
        // one lair action a round
        const can = new Set(c.lairUsed?.round === round ? [] : lairChoices(l, c.lairUsed, round));
        return (
          <div key={l.id} className="w-full space-y-1 text-xs" aria-label={`Lair actions: ${l.name}`}>
            <p className="text-subtle">{l.name}: one option{l.minRoll ? ` on a d20 roll of ${l.minRoll} or higher` : ""}. {l.rule}</p>
            <ul className="space-y-1">
              {l.options.map((o, i) => (
                <li key={i} className={`flex items-start gap-2 ${can.has(i) ? "" : "opacity-50"}`}>
                  <Button variant="secondary" className="shrink-0 px-2 py-0.5 text-xs" disabled={!can.has(i)} aria-label={`Use lair action ${i + 1} of ${l.name}`} onClick={() => useLairOption(l, i)}>Use</Button>
                  <span>{o.save ? <strong>DC {o.save.dc} {o.save.ability.toUpperCase()}{o.damage ? ` · ${o.damage[0]!.dice} ${o.damage[0]!.type}` : ""}{o.condition ? ` · ${o.condition}` : ""}. </strong> : o.attack ? <strong>+{o.attack.toHit} to hit · {o.damage?.[0]?.dice} {o.damage?.[0]?.type}. </strong> : null}{o.text}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </li>
  );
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
          {c.surprised && <Badge tone="amber">Surprised</Badge>}{c.edge && <Badge tone="red">Fired up</Badge>}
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
        {c.legendary && <Pips label="Legendary" max={c.legendary.max} used={c.legendary.used} set={(used) => set((x) => ({ ...x, legendary: { ...x.legendary!, used } }))} />}
        {c.resist && <Pips label="Legendary Resistance" max={c.resist.max} used={c.resist.used} set={(used) => set((x) => ({ ...x, resist: { ...x.resist!, used } }))} />}
        {!open && c.spent?.map((k) => <span key={k} className="rounded-full bg-amber-500/20 px-2 text-amber-700 dark:text-amber-300">{k} spent</span>)}
        {c.effects?.map((e) => (
          <span key={e.castUid} className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-800 dark:text-sky-200" title={e.summary || undefined}>
            {e.name}<span className="text-subtle"> · {e.from}{e.concentration ? " (C)" : ""}</span>
            <button type="button" aria-label={`End ${e.name} on ${c.name}`} className="text-subtle hover:text-ink" onClick={() => set((x) => ({ ...x, effects: x.effects?.filter((y) => y.castUid !== e.castUid) }))}>×</button>
          </span>
        ))}
        {conditions.map((k) => (
          <span key={k} className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5">
            {titleCase(k)}{c.timers?.[k] ? <span className="text-subtle" title="Rounds left, counted at the end of its turns"> · {c.timers[k]} rd</span> : null}
            {!pc && <button type="button" aria-label={`Remove ${k} from ${c.name}`} className="text-subtle hover:text-ink" onClick={() => set((x) => {
              const { [k]: _, ...timers } = x.timers ?? {};
              return { ...x, conditions: x.conditions.filter((y) => y !== k), timers: Object.keys(timers).length ? timers : undefined };
            })}>×</button>}
          </span>
        ))}
        {!pc && (<>
          <select aria-label={`Add a condition to ${c.name}`} value="" onChange={(e) => {
            const v = e.target.value, n = Math.floor(Number(rounds));
            if (v) set((x) => ({ ...x, conditions: [...x.conditions, v], ...(n > 0 ? { timers: { ...x.timers, [v]: n } } : {}) }));
            setRounds("");
          }}
            className="rounded-md border border-line bg-surface px-1 py-0.5 text-xs">
            <option value="">+ condition</option>
            {CONDITIONS.filter((k) => !c.conditions.includes(k)).map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}
          </select>
          <input inputMode="numeric" aria-label={`Rounds for the next condition on ${c.name}`} title="Rounds (blank = until removed); 1 minute = 10" value={rounds} onChange={(e) => setRounds(e.target.value.replace(/\D/g, ""))} placeholder="rounds" className="w-16 rounded-md border border-line bg-surface px-1.5 py-0.5" />
        </>)}
        {pc && pc.d.abilities && <span className="text-subtle">Passive Perception {pc.d.passive.perception} · Dex {signed(pc.d.abilities.dex.mod)}</span>}
        <input aria-label={`Note for ${c.name}`} value={c.note ?? ""} onChange={(e) => set((x) => ({ ...x, note: e.target.value || undefined }))} placeholder="note (concentrating, hidden…)"
          className="min-w-32 flex-1 rounded-md border border-line bg-surface px-1.5 py-0.5" />
      </div>
      {open && m && <MonsterActions c={c} m={m} roll={roll} set={set} />}
      {open && m && <MonsterTests c={c} m={m} test={test} />}
      {open && m && <MonsterCard m={m} />}
    </li>
  );
}
