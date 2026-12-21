/**
 * The fate system in the app (AI DM milestone step 4): the combat tracker's fate alerts (a character died, the party is
 * about to fall) and the DM's Fate page (budget, revival queue fired at story beats, history, the campaign's own
 * narration). The rules and the default tellings are in packages/engine/src/fate.ts; the state is campaign_fate.data,
 * which only the DM and admin can read. Effects reach the characters as character_hp_events with `fate` set.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BEATS, FATE_TEMPLATES, fireRevival, INTERVENTIONS, letItStand, narrate, normalizeFate, normalizeSettings, spendFate, templateOf,
  defaultBudget, type FateData, type FateTrigger, type InterventionId, type Leniency, type TemplateKey,
} from "@cs/engine";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { supabase, must } from "../lib/supabase";
import { cryptoRng } from "../lib/dice";
import type { Json } from "../lib/database.types";
import { Badge, Button, Card, ErrorText, Spinner, TextArea } from "../components/ui";

/** No row yet means a fresh budget from the campaign's leniency. */
async function loadFate(campaignId: string, leniency: Leniency) {
  const { data, error } = await supabase.from("campaign_fate").select("data").eq("campaign_id", campaignId).maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeFate(data?.data, leniency);
}

/** The campaign's fate state, and a save that applies a change to the latest copy. */
export function useFate(campaignId: string, leniency: Leniency) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["fate", campaignId],
    queryFn: async () => await loadFate(campaignId, leniency),
  });
  const save = async (fn: (f: FateData) => FateData) => {
    const row = await supabase.from("campaign_fate").select("data").eq("campaign_id", campaignId).maybeSingle();
    if (row.error) throw new Error(row.error.message);
    const next = fn(normalizeFate(row.data?.data, leniency));
    qc.setQueryData(["fate", campaignId], next);
    const data = next as unknown as NonNullable<Json>;
    // update or insert (the DM may only update `data`, so no upsert)
    const { error } = row.data
      ? await supabase.from("campaign_fate").update({ data }).eq("campaign_id", campaignId)
      : await supabase.from("campaign_fate").insert({ campaign_id: campaignId, data });
    if (error) throw new Error(error.message);
    return next;
  };
  return { ...q, save };
}

/** A fate effect on a character's sheet (applied when their sheet claims it). */
async function sendFate(campaignId: string, character: string, fate: "revive" | "stabilize", amount = 1) {
  const event = { kind: "healing", spell: "Fate", parts: [{ amount: fate === "revive" ? amount : 0 }], fate };
  const { error } = await supabase.from("character_hp_events").insert({ character_id: character, campaign_id: campaignId, from_name: "Fate", event: event as unknown as NonNullable<Json> });
  if (error) throw new Error(error.message);
}

function Telling({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2">
      <p className="text-sm italic">{text}</p>
      <Button variant="ghost" className="mt-1 px-2 py-0.5 text-xs" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</Button>
    </div>
  );
}

/** One trigger in the combat tracker: pick an intervention (or let it stand), read the telling, spend fate. */
function FateAlert({ t, fate, campaignId, onDone }: {
  t: FateTriggerWithIds; fate: ReturnType<typeof useFate>; campaignId: string;
  onDone: (line: string, text?: string) => void;
}) {
  const options = INTERVENTIONS.filter((i) => i.on === t.kind);
  const budget = fate.data?.budget ?? 0;
  const [pick, setPick] = useState<InterventionId>(options.find((o) => o.cost <= budget)?.id ?? options[0]!.id);
  const vars = t.kind === "death" ? { name: t.name } : { names: t.down.length ? t.down : t.standing, foe: t.foe };
  const [text, setText] = useState(() => narrate(pick, vars, cryptoRng, fate.data?.templates));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = (id: InterventionId) => { setPick(id); setText(narrate(id, vars, cryptoRng, fate.data?.templates)); };
  const iv = options.find((o) => o.id === pick)!;

  const spend = async () => {
    setBusy(true); setError(null);
    try {
      if (t.kind === "death" && pick === "stabilize") await sendFate(campaignId, t.character, "stabilize");
      if (t.kind === "death" && pick === "back-up") await sendFate(campaignId, t.character, "revive", 1);
      if (t.kind === "wipe" && pick === "captured") for (const c of t.downIds) await sendFate(campaignId, c, "stabilize");
      await fate.save((f) => spendFate(f, pick, t, text));
      onDone(`Fate (${iv.cost}): ${iv.name}${t.kind === "death" ? ` · ${t.name}` : ""}`, text);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const stand = async () => {
    setBusy(true);
    try { await fate.save((f) => letItStand(f, t)); onDone(t.kind === "death" ? `Fate: ${t.name}'s death stands` : "Fate: the fight goes on"); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <Card title={t.kind === "death" ? `Fate: ${t.name} has died` : "Fate: the party is about to fall"} actions={<Badge tone="amber">{budget} fate left</Badge>}>
      <div className="space-y-2 text-sm" aria-label="Fate">
        {t.kind === "wipe" && <p className="text-muted">{t.why}</p>}
        <div className="space-y-1" role="radiogroup" aria-label="Intervention">
          {options.map((o) => (
            <label key={o.id} className={`flex items-start gap-2 ${o.cost > budget ? "opacity-50" : ""}`}>
              <input type="radio" name={`fate-${t.key}`} checked={pick === o.id} disabled={o.cost > budget} onChange={() => choose(o.id)} className="mt-1" />
              <span><b>{o.name}</b> <span className="text-subtle">({o.cost} fate)</span><br /><span className="text-muted">{o.what}</span></span>
            </label>
          ))}
        </div>
        <Telling text={text} />
        <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setText(narrate(pick, vars, cryptoRng, fate.data?.templates, templateOf(pick, text, fate.data?.templates)))}>Another telling</Button>
        {error && <ErrorText error={error} />}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || iv.cost > budget} onClick={() => void spend()}>Spend {iv.cost} fate: {iv.name}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => void stand()}>{t.kind === "death" ? "Let the death stand" : "Let the fight go on"}</Button>
        </div>
      </div>
    </Card>
  );
}

export type FateTriggerWithIds = FateTrigger & { downIds: string[] };

/** The combat tracker's fate alerts, given the triggers it found (engine fateTriggers). */
export function FateAlerts({ campaignId, fate, triggers, forget, log }: {
  campaignId: string; fate: ReturnType<typeof useFate>; triggers: FateTriggerWithIds[];
  /** Dismissed keys no longer true (a dead character lives again): dropped from the saved list. */
  forget: string[]; log: (line: string) => void;
}) {
  const [told, setTold] = useState<string | null>(null);
  const forgetKey = forget.join("|");
  useEffect(() => {
    if (!forgetKey) return;
    const drop = new Set(forgetKey.split("|"));
    void fate.save((f) => ({ ...f, dismissed: (f.dismissed ?? []).filter((k) => !drop.has(k)) })).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forgetKey]);
  if (fate.isLoading) return null;
  return (
    <>
      {told && (
        <Card title="Read aloud" actions={<Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setTold(null)}>Close</Button>}>
          <Telling text={told} />
        </Card>
      )}
      {triggers.map((t) => <FateAlert key={t.key} t={t} fate={fate} campaignId={campaignId} onDone={(line, text) => { log(line); if (text) setTold(text); }} />)}
    </>
  );
}

const KEY_NAMES: Record<TemplateKey, string> = {
  stabilize: "Clings to life", "back-up": "Gets back up", revival: "Returns later (the moment of death)", captured: "Captured, not killed",
  rescue: "Rescue arrives", retreat: "The enemy falters", "revived-long-rest": "Returns after a long rest", "revived-holy-place": "Returns at a holy place",
  "revived-quest-done": "Returns when a quest is done",
};

/** The DM's Fate page: budget, revival queue, history, tellings. */
export default function Fate() {
  const { id = "" } = useParams();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const leniency = campaign.data ? normalizeSettings(campaign.data.settings).leniency : "gentle";
  const fate = useFate(id, leniency);
  const [error, setError] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  const [editing, setEditing] = useState<TemplateKey | null>(null);
  const [draft, setDraft] = useState("");

  if (campaign.isLoading || profile.isLoading || mine.isLoading || fate.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const isDm = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!isDm) return <Card><p className="text-sm">Only the DM sees fate.</p></Card>;
  const f = fate.data!;
  const run = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">Fate</h1>
        <Link to={`/campaign/${id}`} className="text-sm text-accent hover:underline">{campaign.data.name}</Link>
      </div>
      <p className="text-sm text-muted">When a character dies or the party is about to fall, the combat tracker offers to spend fate: a character clings to life, gets back up, or returns later at a story beat; a wiped party is captured, rescued, or the enemy falters. Players never see this page.</p>
      {error && <ErrorText error={error} />}
      {told && <Card title="Read aloud" actions={<Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setTold(null)}>Close</Button>}><Telling text={told} /></Card>}

      <Card title="Budget">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-2xl font-semibold tabular-nums" aria-label="Fate left">{f.budget}</span> <span className="text-muted">fate left</span>
          <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => void run(() => fate.save((x) => ({ ...x, budget: Math.max(0, x.budget - 1) })))}>−1</Button>
          <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => void run(() => fate.save((x) => ({ ...x, budget: x.budget + 1 })))}>+1</Button>
          <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => void run(() => fate.save((x) => ({ ...x, budget: defaultBudget(leniency) })))}>New chapter: reset to {defaultBudget(leniency)}</Button>
        </div>
        <p className="mt-1 text-xs text-muted">The default follows the campaign's leniency ({leniency}). Interventions cost 1 or 2.</p>
      </Card>

      <Card title="Revival queue">
        {f.queue.length === 0 ? <p className="text-sm text-muted">No one is waiting to return.</p> : (
          <ul className="space-y-3" aria-label="Revival queue">
            {f.queue.map((q) => (
              <li key={q.id} className="space-y-1 text-sm">
                <p><b>{q.name}</b> <span className="text-subtle">died {new Date(q.since).toLocaleDateString()}</span></p>
                <div className="flex flex-wrap gap-2">
                  {BEATS.filter((b) => q.beats.includes(b.id)).map((b) => (
                    <Button key={b.id} variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => void run(async () => {
                      const text = narrate(`revived-${b.id}`, { name: q.name }, cryptoRng, f.templates);
                      await sendFate(id, q.character, "revive", 1);
                      await fate.save((x) => fireRevival(x, q.id, b.id, text));
                      setTold(text);
                    })}>{b.name}: return now</Button>
                  ))}
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => confirm(`${q.name} stays dead and leaves the queue?`) && void run(() => fate.save((x) => ({ ...x, queue: x.queue.filter((y) => y.id !== q.id) })))}>Stays dead</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Returning brings the character back with 1 hit point; their sheet applies it, or the cockpit, tracker or Play page does if no sheet is open.</p>
      </Card>

      <Card title="Tellings">
        <p className="mb-2 text-xs text-muted">What you read aloud. Use {"{name}"} for the character, {"{names}"} for several, {"{foe}"} for the enemy. One telling per paragraph; one is picked at random.</p>
        <ul className="space-y-2 text-sm">
          {(Object.keys(KEY_NAMES) as TemplateKey[]).map((k) => (
            <li key={k}>
              <div className="flex flex-wrap items-center gap-2">
                <b>{KEY_NAMES[k]}</b>
                {f.templates?.[k]?.length ? <Badge tone="sky">yours</Badge> : <span className="text-xs text-subtle">default</span>}
                <Button variant="ghost" className="px-2 py-0.5 text-xs" aria-expanded={editing === k} onClick={() => { setEditing(editing === k ? null : k); setDraft((f.templates?.[k]?.length ? f.templates[k]! : FATE_TEMPLATES[k]).join("\n\n")); }}>{editing === k ? "Close" : "Edit"}</Button>
              </div>
              {editing === k && (
                <div className="mt-1 space-y-1">
                  <TextArea label={`Tellings: ${KEY_NAMES[k]}`} rows={8} value={draft} onChange={(ev) => setDraft(ev.target.value)} />
                  <div className="flex gap-2">
                    <Button className="px-2 py-0.5 text-xs" onClick={() => void run(async () => {
                      const list = draft.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
                      await fate.save((x) => ({ ...x, templates: { ...x.templates, [k]: list } }));
                      setEditing(null);
                    })}>Save</Button>
                    <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => void run(async () => {
                      await fate.save((x) => { const t = { ...x.templates }; delete t[k]; return { ...x, templates: t }; });
                      setEditing(null);
                    })}>Back to the defaults</Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card title="History">
        {f.history.length === 0 ? <p className="text-sm text-muted">Fate hasn't stepped in yet.</p> : (
          <ul className="space-y-2 text-sm" aria-label="Fate history">
            {[...f.history].reverse().map((h, i) => (
              <li key={i}>
                <p><b>{KEY_NAMES[h.kind] ?? h.kind}</b> · {h.names.join(", ")}{h.cost ? ` · ${h.cost} fate` : ""} <span className="text-subtle">{new Date(h.at).toLocaleString()}</span></p>
                <p className="text-muted italic">{h.text}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
