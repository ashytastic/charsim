/**
 * Encounter generator (Milestone 7) for a campaign's DM or the admin: DMG XP thresholds (pp. 82–83) with the
 * party's magic items and an optional "worn down" factor, monsters by environment, per-group reroll, treasure from
 * the DMG tables (pp. 136–139), and rewards pushed into the characters' sheets (plus XP in XP campaigns).
 */
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ABILITIES, CHOICES, areaGroups, rollAdventureTable, TIERS, TIER_NAMES, applyRewards, crText, emptyCharacter, emptyCoins, evaluate, generate, magicItemView,
  magicStrength, normalizeCharacter, partyBudget, rerollGroup, rollHoard, rollIndividual, signed, splitCoins, targetTier, tidyCoins, titleCase,
  type CharacterData, type Choice, type Coins, type Content, type Group, type InventoryItem, type PartyMember, type RewardItem, type Rewards,
} from "@dnd/engine";
import { ADVENTURE_BOOKS, ENVIRONMENTS, type Adventure, type Monster } from "@dnd/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useAdventures, useCampaignContent, useMonsters, useTables } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { AddItemDialog } from "../components/AddItem";
import { Badge, Button, Card, ErrorText, Field, Select, Spinner, TextArea } from "../components/ui";

type EncounterData = {
  party: string[]; choice: Choice; death: boolean; wornDown: boolean; environment: string;
  /** DM's own XP budget instead of the computed one. */
  override?: number;
  groups: Group[];
  rewards: Rewards;
  notes?: string;
  awarded?: { at: string; to: string[] };
};
type Editing = { id?: string; name: string; data: EncounterData };
const COINS = ["cp", "sp", "ep", "gp", "pp"] as const;
const newEncounter = (party: string[]): Editing => ({
  name: "New encounter",
  data: { party, choice: "moderate", death: false, wornDown: false, environment: "", groups: [], rewards: { coins: emptyCoins(), items: [], xp: 0 } },
});

/** A reward item's name for the sheet's way of naming it. */
function rewardFrom(content: Content, inv: InventoryItem): RewardItem {
  const name = magicItemView(content, inv)?.name ?? (inv.item ? content.items.get(inv.item)?.name : undefined) ?? inv.name ?? "Item";
  return { uid: inv.uid, name, qty: inv.qty, item: inv.item, magic: inv.magic, variant: inv.variant };
}

export default function Encounters() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const { content, settings } = useCampaignContent(campaign.data);
  const monsters = useMonsters();
  const tables = useTables();
  const adventures = useAdventures();
  const navigate = useNavigate();
  const characters = useQuery({
    queryKey: ["characters", id],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", id).order("name")),
  });
  const saved = useQuery({
    queryKey: ["encounters", id],
    queryFn: async () => must(await supabase.from("encounters").select("*").eq("campaign_id", id).order("updated_at", { ascending: false })),
  });
  const [cur, setCur] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const live = useMemo(() => (characters.data ?? []).filter((c) => !c.archived_at).map((c) => ({ ...c, ch: normalizeCharacter(c.data) })).filter((c) => c.ch.complete), [characters.data]);

  if (campaign.isLoading || profile.isLoading || mine.isLoading || characters.isLoading || saved.isLoading || monsters.isLoading || tables.isLoading || adventures.isLoading || !content) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const canEdit = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!canEdit) return <Card><p className="text-sm">Only the DM or admin can build encounters.</p></Card>;
  if (!tables.data?.some((t) => t.id === "xp-thresholds-by-character-level")) return <ErrorText error="The DMG encounter tables aren't loaded. Is the Dungeon Master's Guide in the content?" />;

  const set = (fn: (e: Editing) => Editing) => { setCur((x) => (x ? fn(x) : x)); setDirty(true); };
  const setData = (patch: Partial<EncounterData>) => set((e) => ({ ...e, data: { ...e.data, ...patch } }));

  const save = async (next?: Editing) => {
    const cur2 = next ?? cur;
    if (!cur2) return;
    setBusy(true); setError(null);
    const data = cur2.data as unknown as NonNullable<Json>;
    const res = cur2.id
      ? await supabase.from("encounters").update({ name: cur2.name.trim() || "Encounter", data }).eq("id", cur2.id).select("id").single()
      : await supabase.from("encounters").insert({ campaign_id: id, name: cur2.name.trim() || "Encounter", data }).select("id").single();
    setBusy(false);
    if (res.error) return setError(res.error.message);
    setCur((x) => (x ? { ...x, id: res.data.id } : x));
    setDirty(false);
    await qc.invalidateQueries({ queryKey: ["encounters", id] });
  };
  const remove = async (eid: string, name: string) => {
    if (!confirm(`Delete the encounter "${name}"?`)) return;
    const { error } = await supabase.from("encounters").delete().eq("id", eid);
    if (error) return setError(error.message);
    if (cur?.id === eid) setCur(null);
    void qc.invalidateQueries({ queryKey: ["encounters", id] });
  };
  /** An adventure encounter: into the editor, or saved and straight into the combat tracker. */
  const fromAdventure = async (name: string, groups: Group[], notes: string, run: boolean) => {
    if (dirty && !confirm("Discard unsaved changes to this encounter?")) return;
    const next: Editing = { name, data: { ...newEncounter(live.map((c) => c.id)).data, groups, notes } };
    if (!run) { setCur(next); setDirty(true); return; }
    setBusy(true); setError(null);
    const res = await supabase.from("encounters").insert({ campaign_id: id, name, data: next.data as unknown as NonNullable<Json> }).select("id").single();
    setBusy(false);
    if (res.error) return setError(res.error.message);
    await qc.invalidateQueries({ queryKey: ["encounters", id] });
    void navigate(`/campaign/${id}/combat/${res.data.id}`);
  };
  const adventure = adventures.data?.find((a) => a.id === settings.adventure);

  const open = (row: { id: string; name: string; data: Json }) => {
    if (dirty && !confirm("Discard unsaved changes to this encounter?")) return;
    const d = row.data as unknown as EncounterData;
    setCur({ id: row.id, name: row.name, data: { ...newEncounter([]).data, ...d, rewards: { ...newEncounter([]).data.rewards, ...d.rewards } } });
    setDirty(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">Encounters</h1>
        <Link to={`/campaign/${id}`} className="text-sm text-accent hover:underline">{campaign.data.name}</Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <Card title="Saved encounters" actions={<Button className="px-3 py-1" aria-label="New encounter" onClick={() => { if (dirty && !confirm("Discard unsaved changes to this encounter?")) return; setCur(newEncounter(live.map((c) => c.id))); setDirty(false); }}>New</Button>}>
          {(saved.data ?? []).length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
            <ul className="divide-y divide-line text-sm">
              {saved.data!.map((r) => (
                <li key={r.id} className={`flex items-center gap-2 py-1.5 ${cur?.id === r.id ? "font-semibold" : ""}`}>
                  <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-accent" onClick={() => open(r)}>{r.name}</button>
                  {(r.data as unknown as EncounterData).awarded && <Badge tone="green">Rewarded</Badge>}
                  <Link to={`/campaign/${id}/combat/${r.id}`} className="px-1 text-xs text-accent hover:underline" aria-label={`Run ${r.name}`}>{(r.data as unknown as { combat?: unknown }).combat ? "Resume" : "Run"}</Link>
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" aria-label={`Delete ${r.name}`} onClick={() => void remove(r.id, r.name)}>Delete</Button>
                </li>
              ))}
            </ul>
          )}
          {adventure && <AdventurePanel adventure={adventure} monsters={monsters.data!} busy={busy} onPick={(n, g, notes, run) => void fromAdventure(n, g, notes, run)} />}
          {!adventure && <p className="mt-3 border-t border-line pt-2 text-xs text-muted">Playing a published adventure? Pick it in the <Link to={`/campaign/${id}/settings`} className="text-accent hover:underline">campaign settings</Link> to load its encounters here.</p>}
        </Card>

        {!cur ? <Card><p className="text-sm text-muted">Pick a saved encounter or start a new one.</p></Card> : (
          <Editor
            key={cur.id ?? "new"} cur={cur} set={set} setData={setData} content={content} monsters={monsters.data!} tables={tables.data!}
            live={live} xpMode={settings.advancement === "xp"} save={save} busy={busy} dirty={dirty} error={error} setError={setError}
            onAwarded={() => { void qc.invalidateQueries({ queryKey: ["characters", id] }); }}
          />
        )}
      </div>
    </div>
  );
}

type Live = { id: string; name: string; owner_id: string; ch: CharacterData };

function Editor({ cur, set, setData, content, monsters, tables, live, xpMode, save, busy, dirty, error, setError, onAwarded }: {
  cur: Editing; set: (fn: (e: Editing) => Editing) => void; setData: (p: Partial<EncounterData>) => void;
  content: Content; monsters: Monster[]; tables: import("@dnd/schema").RollTable[]; live: Live[]; xpMode: boolean;
  save: (next?: Editing) => Promise<void>; busy: boolean; dirty: boolean; error: string | null; setError: (e: string | null) => void; onAwarded: () => void;
}) {
  const e = cur.data;
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const byId = (mid: string) => monsters.find((m) => m.id === mid);

  const party: PartyMember[] = live.filter((c) => e.party.includes(c.id)).map((c) => {
    const s = magicStrength(content, c.ch);
    return { id: c.id, name: c.name, level: Math.max(1, c.ch.levels.length), magicPoints: s.points, magicItems: s.items };
  });
  const tier = targetTier(e.choice, e.death);
  const budget = party.length ? partyBudget(tables, party, tier, e.wornDown, e.override) : undefined;
  // adventure-only stat blocks (Nezznar, Redbrand ruffians) are for their own adventure, not the random generator
  const pool = monsters.filter((m) => !ADVENTURE_BOOKS.includes(m.source.book) && (!e.environment || m.environments.includes(e.environment as never)));
  const ev = budget ? evaluate(tables, e.groups, byId, party.length, budget.adjusted) : undefined;
  const opts = budget ? { pool, tables, party, budget, death: e.death } : undefined;
  const nameOf = (r: { id: string; variant?: string; detail?: string }) => {
    const mi = content.magicItems.get(r.id);
    const variant = mi?.variants?.find((v) => v.id === r.variant);
    const base = r.detail ? [...content.items.values()].find((i) => i.name.toLowerCase() === r.detail!.toLowerCase().replace(/^an? /, "")) : undefined;
    const name = (variant?.name ?? mi?.name ?? r.id) + (r.detail && !base ? ` (${r.detail})` : "");
    return { name, item: base?.id };
  };

  const crs = e.groups.flatMap((g) => Array.from({ length: g.count }, () => byId(g.monster)?.cr ?? 0));
  const rawXp = ev?.raw ?? 0;
  const setRewards = (r: Partial<Rewards>) => setData({ rewards: { ...e.rewards, ...r } });
  const addRolled = (r: Rewards) => {
    const coins = { ...e.rewards.coins };
    for (const k of COINS) coins[k] += r.coins[k];
    setRewards({ coins: tidyCoins(coins), items: [...e.rewards.items, ...r.items] });
  };

  const recipients = party.map((m) => m.id);
  const unassigned = e.rewards.items.filter((i) => !i.to || !recipients.includes(i.to));
  const xpEach = xpMode && recipients.length ? Math.floor(rawXp / recipients.length) : 0;
  const give = async () => {
    if (!recipients.length) return;
    if (!confirm(`Give these rewards to ${party.map((p) => p.name).join(", ")}? They go straight into their sheets.`)) return;
    setError(null); setMsg(null);
    const shares = splitCoins(e.rewards.coins, recipients.length);
    for (const [i, cid] of recipients.entries()) {
      for (let attempt = 0; ; attempt++) {
        const row = (await supabase.from("characters").select("data, updated_at").eq("id", cid).single()).data;
        if (!row) { setError("A character couldn't be read."); return; }
        const next = applyRewards(normalizeCharacter(row.data), { coins: shares[i], items: e.rewards.items.filter((it) => it.to === cid), xp: xpEach });
        const res = await supabase.from("characters").update({ data: next as unknown as NonNullable<Json> }).eq("id", cid).eq("updated_at", row.updated_at).select("id");
        if (res.error) { setError(res.error.message); return; }
        if (res.data.length) break;
        if (attempt >= 4) { setError("A sheet kept changing while the rewards were sent. Try again."); return; }
      }
    }
    const next = { ...cur, data: { ...cur.data, awarded: { at: new Date().toISOString(), to: recipients } } };
    set(() => next);
    await save(next);
    setMsg(`Rewards given to ${party.map((p) => p.name).join(", ")}.`);
    onAwarded();
  };

  const coinText = (c: Coins) => COINS.filter((k) => c[k]).map((k) => `${c[k]} ${k}`).join(", ") || "no coins";
  const addable = pool.filter((m) => !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.cr - b.cr || a.name.localeCompare(b.name));

  return (
    <div className="space-y-4">
      <Card title="Encounter" actions={<div className="flex items-center gap-2"><span className="text-xs text-subtle">{busy ? "Saving…" : dirty ? "Unsaved changes" : cur.id ? "Saved" : ""}</span><Button className="py-1" disabled={busy} onClick={() => void save()}>Save</Button></div>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" value={cur.name} maxLength={120} onChange={(ev2) => set((x) => ({ ...x, name: ev2.target.value }))} />
          <Select label="Environment" value={e.environment} onChange={(ev2) => setData({ environment: ev2.target.value })}>
            <option value="">Any environment</option>
            {ENVIRONMENTS.map((x) => <option key={x} value={x}>{titleCase(x)}</option>)}
          </Select>
        </div>
        {error && <ErrorText error={error} />}

        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Party</legend>
          {live.length === 0 ? <p className="text-sm text-muted">No finished characters in this campaign yet.</p> : (
            <ul className="mt-1 grid gap-1 sm:grid-cols-2">
              {live.map((c) => {
                const p = party.find((x) => x.id === c.id);
                const s = magicStrength(content, c.ch);
                return (
                  <li key={c.id}>
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-1" checked={!!p} onChange={(ev2) => setData({ party: ev2.target.checked ? [...e.party, c.id] : e.party.filter((x) => x !== c.id) })} />
                      <span><span className="font-medium">{c.name}</span> <span className="text-subtle">level {Math.max(1, c.ch.levels.length)}</span>
                        {s.points > 0 && <span className="block text-xs text-violet-700 dark:text-violet-300">Magic: {s.items.join(", ")}</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>

        <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
          <fieldset>
            <legend className="text-sm font-medium">Difficulty</legend>
            <div className="mt-1 inline-flex overflow-hidden rounded-md border border-line-strong">
              {(Object.entries(CHOICES) as [Choice, string][]).map(([k, l]) => (
                <label key={k} className={`cursor-pointer px-3 py-1.5 text-sm ${e.choice === k ? "bg-accent text-white" : "hover:bg-raised"}`}>
                  <input type="radio" name="difficulty" className="sr-only" checked={e.choice === k} onChange={() => setData({ choice: k })} />{l}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={e.death} onChange={(ev2) => setData({ death: ev2.target.checked })} /> Risk of death</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={e.wornDown} onChange={(ev2) => setData({ wornDown: ev2.target.checked })} /> Party is worn down</label>
        </div>

        {budget && (
          <div className="mt-3 rounded-md bg-raised p-2 text-sm">
            <p>Aiming for <strong>{TIER_NAMES[tier]}</strong>{e.death ? " (risk of death: one step up, dangerous monsters favoured)" : ""}: adjusted XP of <strong className="tabular-nums">{budget.low.toLocaleString()}</strong>–<span className="tabular-nums">{(budget.high - 1).toLocaleString()}</span>.</p>
            <p className="text-xs text-subtle">
              DMG {TIER_NAMES[tier].toLowerCase()} threshold {budget.printed[tier].toLocaleString()} XP
              {budget.magicFactor > 1.001 && ` · magic items +${Math.round((budget.magicFactor - 1) * 100)}%`}
              {e.wornDown && " · worn down −25%"}
              {e.override ? " · your own budget" : ""}
            </p>
            <label className="mt-1 flex items-center gap-2 text-xs">Your own XP budget
              <input type="number" min={0} step={25} className="w-24 rounded-md border border-line-strong bg-surface px-2 py-0.5 tabular-nums" value={e.override ?? ""} placeholder="auto"
                onChange={(ev2) => setData({ override: ev2.target.value ? Math.max(0, Number(ev2.target.value)) : undefined })} aria-label="Your own XP budget" />
            </label>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={!opts} onClick={() => { const groups = generate(opts!); if (!groups.length) setError("No monsters fit: try another environment or a custom budget."); else { setError(null); setData({ groups }); } }}>
            {e.groups.length ? "Generate again" : "Generate encounter"}
          </Button>
          {!party.length && <span className="self-center text-sm text-muted">Tick at least one character.</span>}
        </div>
      </Card>

      <Card title="Monsters">
        {e.groups.length === 0 ? <p className="text-sm text-muted">Generate an encounter or add monsters yourself.</p> : (
          <ul className="divide-y divide-line">
            {e.groups.map((g, i) => {
              const m = byId(g.monster);
              if (!m) return <li key={i} className="py-1 text-sm">Unknown monster {g.monster}</li>;
              return (
                <li key={g.monster} className="py-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <input type="number" min={1} max={50} aria-label={`Number of ${m.name}`} value={g.count} className="w-14 rounded-md border border-line-strong bg-surface px-2 py-0.5 tabular-nums"
                      onChange={(ev2) => setData({ groups: e.groups.map((x, j) => (j === i ? { ...x, count: Math.max(1, Math.min(50, Number(ev2.target.value) || 1)) } : x)) })} />
                    <span>×</span>
                    <button type="button" className="font-medium hover:text-accent" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>{m.name}</button>
                    <span className="text-xs text-subtle">CR {crText(m.cr)} · {m.xp.toLocaleString()} XP each{ev?.ignored.includes(m.id) ? " · not counted for the multiplier" : ""}</span>
                    <span className="ml-auto flex gap-1">
                      <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={!opts} onClick={() => setData({ groups: rerollGroup({ ...opts!, groups: e.groups, index: i }) })}>Reroll</Button>
                      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setData({ groups: e.groups.filter((_, j) => j !== i) })}>Remove</Button>
                    </span>
                  </div>
                  {open === m.id && <MonsterCard m={m} />}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <input type="search" aria-label="Search monsters" placeholder="Search monsters…" value={q} onChange={(ev2) => setQ(ev2.target.value)} className="min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm" />
          <Select aria-label="Monster to add" value="" onChange={(ev2) => { const mid = ev2.target.value; if (!mid) return; setData({ groups: e.groups.some((g) => g.monster === mid) ? e.groups.map((g) => (g.monster === mid ? { ...g, count: g.count + 1 } : g)) : [...e.groups, { monster: mid, count: 1 }] }); }}>
            <option value="">Add a monster…</option>
            {addable.slice(0, 400).map((m) => <option key={m.id} value={m.id}>{m.name} (CR {crText(m.cr)})</option>)}
          </Select>
        </div>
        {ev && budget && e.groups.length > 0 && (
          <div className="mt-3 rounded-md border border-line p-2 text-sm" aria-label="Difficulty">
            <p>
              <span className="tabular-nums">{ev.raw.toLocaleString()} XP</span> × {ev.multiplier} ({ev.counted} monster{ev.counted === 1 ? "" : "s"}, party of {party.length}) = <strong className="tabular-nums">{ev.adjusted.toLocaleString()}</strong> adjusted XP:{" "}
              <Badge tone={ev.rating === "deadly" ? "red" : ev.rating === "hard" ? "amber" : ev.rating === "medium" ? "sky" : "green"}>{TIER_NAMES[ev.rating]}</Badge>
            </p>
            <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-subtle">
              {TIERS.map((k) => <span key={k} className={ev.rating === k ? "font-semibold text-ink" : ""}>{TIER_NAMES[k]} {budget.adjusted[k].toLocaleString()}</span>)}
            </p>
            {party.length < 3 && <p className="text-xs text-subtle">Fewer than three characters: the next higher multiplier (DMG p. 83).</p>}
            {party.length >= 6 && <p className="text-xs text-subtle">Six or more characters: the next lower multiplier (DMG p. 83).</p>}
          </div>
        )}
      </Card>

      <Card title="Rewards">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!crs.length} onClick={() => addRolled(rollIndividual(tables, crs))}>Roll individual treasure</Button>
          <Button variant="secondary" disabled={!crs.length} onClick={() => addRolled(rollHoard(tables, Math.max(...crs), nameOf))}>Roll a treasure hoard</Button>
          <Button variant="secondary" onClick={() => setAdding(true)}>Add an item</Button>
          <Button variant="ghost" title="10 cp → 1 sp, 10 sp → 1 gp" onClick={() => setRewards({ coins: tidyCoins(e.rewards.coins) })}>Tidy coins</Button>
          <Button variant="ghost" onClick={() => setRewards({ coins: emptyCoins(), items: [] })}>Clear</Button>
        </div>
        <p className="mt-1 text-xs text-subtle">Individual treasure rolls once per monster by its challenge rating; a hoard uses the strongest monster's (DMG pp. 136–139). Rolls add to what's here, with copper and silver exchanged for bigger coins; edit anything.</p>

        <div className="mt-3 grid grid-cols-5 gap-2">
          {COINS.map((k) => (
            <label key={k} className="text-xs text-subtle">{k.toUpperCase()}
              <input type="number" min={0} aria-label={`Reward ${k}`} value={e.rewards.coins[k]} onChange={(ev2) => setRewards({ coins: { ...e.rewards.coins, [k]: Math.max(0, Math.floor(Number(ev2.target.value) || 0)) } })}
                className="mt-0.5 w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums text-ink" />
            </label>
          ))}
        </div>

        {e.rewards.items.length > 0 && (
          <ul className="mt-3 divide-y divide-line text-sm">
            {e.rewards.items.map((it) => (
              <li key={it.uid} className="flex flex-wrap items-center gap-2 py-1.5">
                <input type="number" min={1} aria-label={`Quantity of ${it.name}`} value={it.qty} className="w-14 rounded-md border border-line-strong bg-surface px-2 py-0.5 tabular-nums"
                  onChange={(ev2) => setRewards({ items: e.rewards.items.map((x) => (x.uid === it.uid ? { ...x, qty: Math.max(1, Math.floor(Number(ev2.target.value) || 1)) } : x)) })} />
                <span className={`min-w-0 flex-1 ${it.magic ? "text-violet-700 dark:text-violet-300" : ""}`} title={it.note}>{it.name}{it.valueGp ? <span className="text-xs text-subtle"> · {it.valueGp * it.qty} gp</span> : null}</span>
                <select aria-label={`Who gets ${it.name}`} value={it.to && recipients.includes(it.to) ? it.to : ""} onChange={(ev2) => setRewards({ items: e.rewards.items.map((x) => (x.uid === it.uid ? { ...x, to: ev2.target.value || undefined } : x)) })}
                  className={`w-40 rounded-md border bg-surface px-2 py-0.5 text-sm ${it.to && recipients.includes(it.to) ? "border-line-strong" : "border-amber-500"}`}>
                  <option value="">Give to…</option>
                  {party.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setRewards({ items: e.rewards.items.filter((x) => x.uid !== it.uid) })}>Remove</Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 border-t border-line pt-3 text-sm">
          <p>Coins: {coinText(e.rewards.coins)}{recipients.length > 1 ? `, split evenly between ${recipients.length}: ${coinText(splitCoins(e.rewards.coins, recipients.length)[0]!)} each${splitCoins(e.rewards.coins, recipients.length).some((c) => coinText(c) !== coinText(splitCoins(e.rewards.coins, recipients.length)[0]!)) ? " (a coin or two less for the last names)" : ""}` : ""}.</p>
          <p>{xpMode ? <>XP: <strong className="tabular-nums">{rawXp.toLocaleString()}</strong> for the monsters{recipients.length ? <>, <strong className="tabular-nums">{xpEach.toLocaleString()}</strong> each</> : null}.</> : <span className="text-subtle">This campaign uses milestone levelling: no XP is given.</span>}</p>
          {unassigned.length > 0 && <p className="text-amber-700 dark:text-amber-300">{unassigned.length} item{unassigned.length === 1 ? "" : "s"} not given to anyone yet: {unassigned.length === 1 ? "it stays" : "they stay"} with the encounter.</p>}
          {e.awarded && <p className="text-emerald-700 dark:text-emerald-300">Already given on {new Date(e.awarded.at).toLocaleString()}.</p>}
          {msg && <p className="text-emerald-700 dark:text-emerald-300" role="status">{msg}</p>}
          <Button className="mt-2" disabled={!recipients.length || busy} onClick={() => void give()}>Give rewards to the party</Button>
        </div>
        <TextArea label="Notes (only you see these)" value={e.notes ?? ""} onChange={(ev2) => setData({ notes: ev2.target.value })} />
      </Card>

      {adding && (
        <AddItemDialog content={content} data={emptyCharacter()} close={() => setAdding(false)}
          add={(entries) => setRewards({ items: [...e.rewards.items, ...entries.map((x) => rewardFrom(content, x))] })} />
      )}
    </div>
  );
}

/** A published adventure's keyed encounters (by location) and random encounter tables. */
function AdventurePanel({ adventure, monsters, busy, onPick }: {
  adventure: Adventure; monsters: Monster[]; busy: boolean; onPick: (name: string, groups: Group[], notes: string, run: boolean) => void;
}) {
  const [loc, setLoc] = useState(adventure.locations[0]!.id);
  const [rolled, setRolled] = useState<string | null>(null);
  const location = adventure.locations.find((l) => l.id === loc) ?? adventure.locations[0]!;
  const nameOf = (mid: string) => monsters.find((m) => m.id === mid)?.name ?? mid;
  const who = (gs: Group[]) => gs.map((g) => g.name ? `${g.name} (${nameOf(g.monster).toLowerCase()}${g.hp ? `, ${g.hp} HP` : ""})` : `${g.count} × ${nameOf(g.monster)}`).join(", ");
  const parts = [...new Set(adventure.locations.map((l) => l.part))];
  return (
    <div className="mt-3 space-y-2 border-t border-line pt-2">
      <p className="text-sm font-semibold">{adventure.name}</p>
      <Select aria-label="Adventure location" value={location.id} onChange={(ev) => setLoc(ev.target.value)}>
        {parts.map((p) => (
          <optgroup key={p} label={p}>
            {adventure.locations.filter((l) => l.part === p).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </optgroup>
        ))}
      </Select>
      <ul className="space-y-1.5 text-sm">
        {location.areas.map((a, i) => {
          const groups = areaGroups(a.groups);
          const title = `${location.name}: ${a.key ? `${a.key}. ` : ""}${a.name}`;
          const notes = `${adventure.name}, p. ${a.page}.${a.note ? ` ${a.note}` : ""}`;
          return (
            <li key={i} className="rounded border border-line p-1.5">
              <div className="flex items-start gap-1">
                <span className="min-w-0 flex-1"><span className="font-medium">{a.key ? `${a.key}. ` : ""}{a.name}</span> <span className="text-xs text-subtle">p. {a.page}</span></span>
                <Button variant="ghost" className="px-1.5 py-0 text-xs" disabled={busy} aria-label={`Load ${a.name}`} onClick={() => onPick(title, groups, notes, false)}>Load</Button>
                <Button variant="secondary" className="px-1.5 py-0 text-xs" disabled={busy} aria-label={`Run ${a.name}`} onClick={() => onPick(title, groups, notes, true)}>Run</Button>
              </div>
              <p className="text-xs text-muted">{who(groups)}</p>
              {a.note && <p className="text-xs text-subtle">{a.note}</p>}
            </li>
          );
        })}
      </ul>
      {adventure.tables.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-subtle">Random encounters</p>
          {adventure.tables.map((t) => (
            <div key={t.id} className="flex items-center gap-1 text-sm">
              <span className="min-w-0 flex-1 truncate" title={t.note}>{t.name}</span>
              <Button variant="secondary" className="px-1.5 py-0 text-xs" disabled={busy} aria-label={`Roll ${t.name}`} onClick={() => {
                const r = rollAdventureTable(t);
                const what = r.groups.length ? who(r.groups) : "no monsters";
                setRolled(`${t.die} ${r.roll}: ${r.row.label} (${what})${!r.groups.length && r.row.note ? `. ${r.row.note}` : ""}`);
                if (!r.groups.length) return;
                onPick(`${t.name}: ${r.row.label}`, r.groups, `${adventure.name}, p. ${t.page}. Rolled ${r.roll} on ${t.die}: ${r.row.label}.${r.row.note ? ` ${r.row.note}` : ""}`, false);
              }}>Roll</Button>
            </div>
          ))}
          {rolled && <p className="text-xs text-muted">Last roll: {rolled}</p>}
        </div>
      )}
    </div>
  );
}

export function MonsterCard({ m }: { m: Monster }) {
  const sp = m.speed;
  const speed = [`${sp.walk} ft.`, sp.fly && `fly ${sp.fly} ft.`, sp.swim && `swim ${sp.swim} ft.`, sp.climb && `climb ${sp.climb} ft.`, sp.burrow && `burrow ${sp.burrow} ft.`].filter(Boolean).join(", ");
  const entries = (label: string, list: { name: string; text: string }[]) => list.length > 0 && (
    <div><h4 className="mt-2 text-xs font-semibold uppercase tracking-wide text-subtle">{label}</h4>
      <ul className="space-y-1">{list.map((x) => <li key={x.name}><strong>{x.name}.</strong> {x.text}</li>)}</ul></div>
  );
  return (
    <div className="mt-2 rounded-md border border-line bg-raised/50 p-2 text-xs">
      <p className="italic text-subtle">{titleCase(m.size)} {m.type}, {m.alignment} · <span className="not-italic">{m.source.book} p. {m.source.page}</span></p>
      <p className="mt-1">AC {m.ac[0]?.value}{m.ac[0]?.note ? ` (${m.ac[0].note})` : ""} · HP {m.hp.average}{m.hp.formula ? ` (${m.hp.formula})` : ""} · Speed {speed}</p>
      <p className="mt-1 flex flex-wrap gap-x-3">{ABILITIES.map((a) => <span key={a}>{a.toUpperCase()} {m.abilities[a]} ({signed(Math.floor((m.abilities[a] - 10) / 2))})</span>)}</p>
      {entries("Traits", m.traits)}
      {entries("Actions", m.actions)}
      {entries("Reactions", m.reactions)}
      {m.legendary && entries("Legendary actions", m.legendary.actions)}
    </div>
  );
}
