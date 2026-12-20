/**
 * The DM cockpit (AI DM milestone step 5): where the party is in the campaign's book adventure and what could come
 * next. Shows the chapter and its goal, the current scene's read-aloud text and encounters, the ways on (linked scenes,
 * exits), quests and story flags, and a ranked list of proposals the DM takes or dismisses (the weights learn from it).
 * The flow is content (collection "flows", behind login); progress is campaign_flow.data (DM and admin only).
 */
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  areaGroups, goTo, isAreaKey, learn, locationOf, nearOnMap, normalizeCharacter, normalizeSettings, proposals, resolveScene, sceneForArea, sceneOf,
  setFlags, setQuest, startChapter, unsetFlag, type FlowProgress, type Proposal, type QuestState,
} from "@cs/engine";
import type { AdventureFlow } from "@cs/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useFlow } from "../lib/flow";
import { useAdventures, useCollection, useMonsters } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Badge, Button, Card, ErrorText, Select, Spinner } from "../components/ui";
import { useFate } from "./Fate";
import { outcomeOf, storyOf } from "../lib/story";
import { FlowMapCard } from "../components/FlowMap";
import { NarratedText, NarrationControls, NarrationError, NarrationPanel, useNarration } from "../components/Narration";

/** The scene's read-aloud boxes, with narration (offline voices by default; see components/Narration). */
function ReadAloud({ texts, adventure }: { texts: string[]; adventure: string }) {
  const { lines, play } = useNarration(texts, adventure);
  if (!texts.length) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2"><NarrationControls play={play} /><NarrationError /></div>
      <NarratedText texts={texts} lines={lines} play={play} />
    </div>
  );
}

const QUEST_STATES: QuestState[] = ["offered", "accepted", "done", "declined"];

export default function Cockpit() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const characters = useQuery({
    queryKey: ["characters", id],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", id).order("name")),
  });
  // fights started from scenes (encounters.data.story): Resume while running, then how they ended
  const fights = useQuery({
    queryKey: ["encounters", id, "story"],
    queryFn: async () => must(await supabase.from("encounters").select("id, name, data, created_at").eq("campaign_id", id).order("created_at")),
  });
  const settings = normalizeSettings(campaign.data?.settings);
  const flows = useCollection<AdventureFlow>("flows", !!settings.adventure);
  const adventures = useAdventures(!!settings.adventure);
  const monsters = useMonsters(!!settings.adventure);
  const flow = flows.data?.find((f) => f.id === settings.adventure);
  const prog = useFlow(id, flow);
  const fate = useFate(id, settings.leniency);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const party = useMemo(() => (characters.data ?? []).filter((c) => !c.archived_at).map((c) => normalizeCharacter(c.data)).filter((c) => c.complete), [characters.data]);
  const partyLevel = party.length ? Math.min(...party.map((c) => c.levels.length)) : 1;

  if (campaign.isLoading || profile.isLoading || mine.isLoading || characters.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const isDm = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!isDm) return <Card><p className="text-sm">Only the DM sees the cockpit.</p></Card>;
  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-2xl font-semibold">Cockpit</h1>
      <Link to={`/campaign/${id}`} className="text-sm text-accent hover:underline">{campaign.data.name}</Link>
    </div>
  );
  if (!settings.adventure) return <div className="space-y-4">{header}<Card><p className="text-sm">Pick the adventure you're running in <Link className="text-accent hover:underline" to={`/campaign/${id}/settings`}>Campaign settings</Link> to use the cockpit.</p></Card></div>;
  if (flows.isLoading || adventures.isLoading || monsters.isLoading || prog.isLoading || fate.isLoading) return <Spinner />;
  if (!flow) return <div className="space-y-4">{header}<Card><p className="text-sm">The cockpit doesn't know this adventure's flow yet.{flows.data?.length ? ` So far: ${flows.data.map((f) => f.name).sort().join(", ")}.` : ""}</p></Card></div>;
  if (!prog.data) return <ErrorText error={prog.error ?? "Couldn't load the campaign's progress"} />;

  const p = prog.data;
  const ch = flow.chapters.find((c) => c.id === p.chapter)!;
  const loc = locationOf(flow, p.location);
  const sc = sceneOf(loc, p.scene);
  const adventure = adventures.data?.find((a) => a.id === flow.id);
  const advLoc = adventure?.locations.find((l) => l.id === loc?.id);
  const areas = advLoc && loc ? advLoc.areas.filter((a) => sceneForArea(loc, a)?.key === sc?.key) : [];
  const revivals = fate.data?.queue.length ?? 0;
  const list = proposals(flow, p, { partyLevel, advancement: settings.advancement, revivals });
  const nameOf = (mid: string) => monsters.data?.find((m) => m.id === mid)?.name ?? mid;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const change = (fn: (p: FlowProgress) => FlowProgress) => run(() => prog.save(fn));
  const take = (x: Proposal) => run(async () => {
    setNote(null);
    await prog.save((cur) => {
      let n = learn(cur, x, true);
      const a = x.act;
      if (a.do === "scene" || a.do === "travel") n = goTo(flow, n, a.location, a.scene);
      else if (a.do === "resolve") { const r = resolveScene(flow, n, a.location, a.scene); n = r.progress; if (r.chapterDone) setNote(`${ch.name} is done.`); }
      else if (a.do === "quest") n = setQuest(flow, n, a.quest, "accepted");
      else if (a.do === "chapter") n = startChapter(flow, n, a.chapter);
      else if (a.do === "level") { n = { ...n, log: [...n.log, { at: new Date().toISOString(), text: `Level ${a.level}: the party levels up` }] }; setNote(`Tell the players they can level up to ${a.level} on their sheets.`); }
      else if (a.do === "beat") setNote("Open the Fate page and bring the fallen character back at this beat.");
      return n;
    });
  });
  const dismiss = (x: Proposal) => change((cur) => learn(cur, x, false));
  type Area = NonNullable<typeof advLoc>["areas"][number];
  /** The fights started from this area of this scene, oldest first. */
  const fightsFor = (a: Area) => (fights.data ?? []).filter((e) => { const st = storyOf(e.data); return st && st.location === loc?.id && st.area === a.name; });
  const runArea = (a: Area, start: boolean) => run(async () => {
    const name = `${advLoc!.name}: ${a.key ? `${a.key}. ` : ""}${a.name}`;
    const scene = (loc && sceneForArea(loc, a)?.key) ?? sc?.key ?? "";
    const data = { party: party.length ? (characters.data ?? []).filter((c) => !c.archived_at && normalizeCharacter(c.data).complete).map((c) => c.id) : [],
      choice: "moderate", death: false, wornDown: false, environment: "", groups: areaGroups(a.groups), rewards: { coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, items: [], xp: 0 },
      notes: `${adventure!.name}, p. ${a.page}.${a.note ? ` ${a.note}` : ""}`,
      story: { location: loc!.id, scene, area: a.name, label: sc && sc.key === scene ? `${loc!.name} · ${sc.name}` : name } };
    const res = await supabase.from("encounters").insert({ campaign_id: id, name, data: data as unknown as NonNullable<Json> }).select("id").single();
    if (res.error) throw new Error(res.error.message);
    await qc.invalidateQueries({ queryKey: ["encounters", id] });
    if (start) void navigate(`/campaign/${id}/combat/${res.data.id}`);
    else setNote(`"${name}" saved to Encounters.`);
  });

  const scenesHere = loc ? loc.scenes.filter((s) => s.key !== sc?.key) : [];
  // the text's links, and when it names fewer than two, the nearest areas on the map
  const linked = new Set([...(sc?.links ?? []), ...(loc && sc && sc.links.length < 2 ? nearOnMap(loc, sc.key, 2) : [])]);
  const shownScenes = showAll ? scenesHere : scenesHere.filter((s) => linked.has(s.key));
  const questsByState = (st?: QuestState) => flow.quests.filter((q) => p.quests[q.id] === st);

  return (
    <div className="space-y-4">
      {header}
      {error && <ErrorText error={error} />}
      {note && <p className="rounded-md border border-sky-500/40 bg-sky-500/5 p-2 text-sm" role="status">{note}</p>}

      <Card title={ch.name} actions={<Badge tone="stone">Levels {ch.levels[0]}–{ch.levels[1]} · party {partyLevel}</Badge>}>
        <p className="text-sm">{ch.goal}</p>
        <ul className="mt-2 flex flex-wrap gap-2 text-xs">
          {ch.done.map((f) => <li key={f}><Badge tone={p.flags.includes(f) ? "green" : "stone"}>{p.flags.includes(f) ? "✓ " : ""}{flow.flags.find((x) => x.id === f)?.name ?? f}</Badge></li>)}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Select aria-label="Chapter" className="w-auto!" value={p.chapter} onChange={(ev) => { const v = ev.target.value; void change((cur) => startChapter(flow, cur, v)); }}>
            {flow.chapters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select aria-label="Location" className="w-auto!" value={p.location ?? ""} onChange={(ev) => { const v = ev.target.value; if (v) void change((cur) => goTo(flow, cur, v)); }}>
            <option value="">— where are they? —</option>
            {flow.chapters.map((c) => (
              <optgroup key={c.id} label={c.name}>
                {flow.locations.filter((l) => l.chapter === c.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </optgroup>
            ))}
          </Select>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <Card title={loc ? `${loc.name}${sc && sc.name !== loc.name ? ` · ${isAreaKey(sc.key) ? `${sc.key}. ` : ""}${sc.name}` : ""}` : "Pick a location"}
            actions={sc ? <span className="text-xs text-subtle">p. {sc.page}</span> : loc ? <span className="text-xs text-subtle">p. {loc.page}</span> : null}>
            {loc && (
              <div className="space-y-3">
                <ReadAloud key={`${loc.id}/${sc?.key ?? ""}`} adventure={flow.id}
                  texts={[...(loc.intro.length > 0 && (!sc || sc.key === loc.start || loc.scenes.length <= 1) ? loc.intro : []), ...(sc?.readAloud ?? [])]} />
                {sc?.note && <p className="text-sm text-muted">{sc.note}</p>}
                {areas.length > 0 && (
                  <ul className="space-y-1.5 text-sm" aria-label="Encounters here">
                    {areas.map((a, i) => {
                      const past = fightsFor(a);
                      const running = past.find((e) => !outcomeOf(e.data)); // started here and not ended yet
                      const last = [...past].reverse().map((e) => outcomeOf(e.data)).find(Boolean);
                      return (
                      <li key={i} className="rounded border border-line p-1.5">
                        <div className="flex items-start gap-1">
                          <span className="min-w-0 flex-1 font-medium">{a.name}</span>
                          {last && <Badge tone={last.won ? "green" : "stone"}>{last.won ? "Won" : "Ended"}{last.round ? `, round ${last.round}` : ""}</Badge>}
                          {running ? (
                            <Button className="px-1.5 py-0 text-xs" aria-label={`Resume ${a.name}`} onClick={() => void navigate(`/campaign/${id}/combat/${running.id}`)}>Resume</Button>
                          ) : (
                            <>
                              <Button variant="ghost" className="px-1.5 py-0 text-xs" disabled={busy} onClick={() => void runArea(a, false)}>Save</Button>
                              <Button variant="secondary" className="px-1.5 py-0 text-xs" disabled={busy} aria-label={`Run ${a.name}`} onClick={() => void runArea(a, true)}>{past.length ? "Run again" : "Run"}</Button>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-muted">{areaGroups(a.groups).map((g) => g.name ? `${g.name} (${nameOf(g.monster).toLowerCase()})` : `${g.count} × ${nameOf(g.monster)}`).join(", ")}</p>
                        {a.note && <p className="text-xs text-subtle">{a.note}</p>}
                      </li>
                      );
                    })}
                  </ul>
                )}
                {sc && (sc.sets.length > 0) && (
                  <p className="text-xs text-muted">Resolving this scene marks: {sc.sets.map((f) => flow.flags.find((x) => x.id === f)?.name ?? f).join("; ")}</p>
                )}
                {loc.scenes.length > 1 && (
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold">{showAll ? "All areas here" : "Ways on"}</p>
                      <Button variant="ghost" className="px-1.5 py-0 text-xs" onClick={() => setShowAll(!showAll)}>{showAll ? "Only the ways on" : "All areas"}</Button>
                    </div>
                    <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Areas">
                      {shownScenes.map((s) => {
                        const been = (p.visited[loc.id] ?? []).includes(s.key), done = p.resolved.includes(`${loc.id}/${s.key}`);
                        return (
                          <li key={s.key}>
                            <Button variant="secondary" className={`px-2 py-0.5 text-xs ${been ? "opacity-70" : ""}`} onClick={() => void change((cur) => goTo(flow, cur, loc.id, s.key))}>
                              {isAreaKey(s.key) ? `${s.key}. ` : ""}{s.name}{done ? " ✓" : been ? " ·" : ""}
                            </Button>
                          </li>
                        );
                      })}
                      {shownScenes.length === 0 && <li className="text-xs text-muted">No marked ways on: show all areas.</li>}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Card>

          {adventure && (loc?.map || flow.region) && (
            <FlowMapCard flow={flow} book={adventure.source.book.toLowerCase()} p={p} loc={loc} busy={busy} mapNames={Object.fromEntries(adventure.maps.map((m) => [m.id, m.name]))}
              goScene={(l, k) => void change((cur) => goTo(flow, cur, l, k))} goLocation={(l) => void change((cur) => goTo(flow, cur, l))} />
          )}
          <Card title="What's next" actions={<span className="text-xs text-subtle">the AI proposes, you decide</span>}>
            {list.length === 0 ? <p className="text-sm text-muted">Nothing to suggest here.</p> : (
              <ol className="space-y-2" aria-label="Proposals">
                {list.slice(0, 8).map((x) => (
                  <li key={x.id} className="flex items-start gap-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{x.title}</p>
                      <p className="text-xs text-muted">{x.why}</p>
                    </div>
                    <Button className="px-2 py-0.5 text-xs" disabled={busy} aria-label={`Take: ${x.title}`} onClick={() => void take(x)}>Take</Button>
                    <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={busy} aria-label={`Dismiss: ${x.title}`} onClick={() => void dismiss(x)}>Dismiss</Button>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <NarrationPanel adventure={flow.id} suggestions={[...new Set(flow.quests.map((q) => q.giver.replace(/\s*\(.*\)\s*/, "").trim()))]} />

          <Card title="Quests">
            {(["accepted", "offered", "done", "declined", undefined] as (QuestState | undefined)[]).map((st) => {
              const qs = questsByState(st);
              if (!qs.length) return null;
              return (
                <div key={st ?? "none"} className="mb-2">
                  <p className="text-xs font-semibold uppercase text-subtle">{st ?? "Not yet offered"}</p>
                  <ul className="space-y-1.5 text-sm">
                    {qs.map((q) => (
                      <li key={q.id}>
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1"><b>{q.name}</b>{q.side ? <span className="text-xs text-subtle"> side</span> : null} <span className="text-xs text-subtle">p. {q.page}</span></span>
                          <Select aria-label={`Quest ${q.name}`} className="w-28! px-2! py-0.5! text-xs!" value={p.quests[q.id] ?? ""} onChange={(ev) => { const v = ev.target.value as QuestState | ""; void change((cur) => v ? setQuest(flow, cur, q.id, v) : { ...cur, quests: Object.fromEntries(Object.entries(cur.quests).filter(([k]) => k !== q.id)) }); }}>
                            <option value="">—</option>
                            {QUEST_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                          </Select>
                        </div>
                        <p className="text-xs text-muted">{q.giver}{q.reward ? ` · ${q.reward}` : ""}: {q.summary}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </Card>

          <Card title="Story flags">
            <ul className="space-y-0.5 text-sm" aria-label="Story flags">
              {flow.flags.map((f) => (
                <li key={f.id}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={p.flags.includes(f.id)} onChange={(ev) => { const on = ev.target.checked; void change((cur) => on ? setFlags(flow, cur, [f.id]).progress : unsetFlag(cur, f.id)); }} />
                    <span>{f.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Log">
            {p.log.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
              <ol className="space-y-0.5 text-xs text-muted" aria-label="Flow log">
                {[...p.log].reverse().slice(0, 30).map((l, i) => <li key={i}>{l.text}</li>)}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
