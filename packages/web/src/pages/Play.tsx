/**
 * Assisted mode's story screen (campaign setting "Assisted mode", the AI DM): the cockpit seen from the players' side. The scene's
 * read-aloud text with narration, the fights in it, and "What do you do?": the flow's proposals as choices. Taking one
 * moves the story on like the DM taking it in the cockpit; a fight opens the combat tracker, where monsters act by
 * themselves. The book's DM notes aren't shown (a "Look around" roll can turn them up).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  approachOptions, areaGroups, derive, fightStart, foeProfile, goTo, isAreaKey, learnApproach, locationOf, nearOnMap, normalizeCharacter, normalizeSettings, outcomeText,
  proposals, rollApproach, rollNotice, sceneForArea, sceneOf, settleWithoutFight, SKILLS, warningText, ambushText,
  storyBeat, takeStoryOption, wayTitle, type StoryBeat, type StoryOption,
  customApproach, guessApproach, ideaOutcomeText, parseWriterApproach, rememberIdea, writerApproachPrompt,
  type Approach, type ApproachId, type ApproachOutcome, type ApproachPc, type ApproachWeights, type FlowProgress, type Proposal,
} from "@cs/engine";
import { cryptoRng } from "../lib/dice";
import { ApproachDeck } from "../components/ApproachDeck";
import { CombatView } from "./Combat";
import { StoryDeck } from "../components/StoryDeck";
import { StorySegment, VoiceBar, setStoryAutoRead, storyAutoRead } from "../components/Narration";
import { hordeTry, instructPrompt, sentences } from "../lib/horde";
import type { AdventureFlow, Skill } from "@cs/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useFlow } from "../lib/flow";
import { useAdventures, useCampaignContent, useCollection, useMonsters } from "../lib/content";
import { useHpFallback } from "../lib/hpFallback";
import { supabase, must } from "../lib/supabase";
import { Badge, Button, Card, ErrorText, Spinner } from "../components/ui";
import { useFate } from "./Fate";
import { outcomeOf, storyOf } from "../lib/story";
import { createAreaFight, takeProposal, type AdventureArea } from "../lib/storyActions";
import { FlowMapCard } from "../components/FlowMap";

/** A proposal as something the party does. */
export function choiceText(x: Proposal): string {
  switch (x.kind) {
    case "scene": return `Go to ${x.title.replace(/^Area (\S+): /, "$1. ")}`;
    case "resolve": return `${x.title}: move on`;
    case "quest": return `Take on the quest: ${x.title.replace(/^Quest: /, "")}`;
    default: return x.title;
  }
}

export default function Play() {
  const { id = "" } = useParams();
  return <StoryPlay campaignId={id} />;
}

/** The story (assisted mode): its own page, or a column / tab of the live sheet (`embedded`). */
export function StoryPlay({ campaignId: id, embedded }: { campaignId: string; embedded?: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const characters = useQuery({
    queryKey: ["characters", id],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", id).order("name")),
  });
  const fights = useQuery({
    queryKey: ["encounters", id, "story"],
    queryFn: async () => must(await supabase.from("encounters").select("id, name, data, created_at").eq("campaign_id", id).order("created_at")),
  });
  const settings = normalizeSettings(campaign.data?.settings);
  const flows = useCollection<AdventureFlow>("flows", !!settings.adventure);
  const adventures = useAdventures(!!settings.adventure);
  const flow = flows.data?.find((f) => f.id === settings.adventure);
  const prog = useFlow(id, flow);
  const fate = useFate(id, settings.leniency);
  // assisted: hits and heals (fate, traps) land on the characters even with their sheets closed
  const { content } = useCampaignContent(campaign.data);
  const monsters = useMonsters(settings.assisted);
  const byId = useMemo(() => new Map((monsters.data ?? []).map((m) => [m.id, m])), [monsters.data]);
  const [landed, setLanded] = useState<string | null>(null);
  useHpFallback(id, { enabled: settings.assisted, content, monsters: byId, onApplied: (a) => setLanded(`${a.name}: ${a.what}. ${a.lines.map((l) => l.label + (l.detail ? ` (${l.detail})` : "")).join("; ")}`), onError: setLanded });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  // the story director: which scene's segment is read (kept for the tab, so coming back from a fight doesn't re-read
  // it), the story cards put off for now, reading aloud by itself
  const doneStore = `story-done:${id}`;
  const [doneKey, setDoneKeyState] = useState<string | null>(() => { try { return sessionStorage.getItem(doneStore); } catch { return null; } });
  const setDoneKey = (k: string) => { setDoneKeyState(k); try { sessionStorage.setItem(doneStore, k); } catch { /* private mode */ } };
  const [laterKey, setLaterKey] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(storyAutoRead);

  const party = useMemo(() => (characters.data ?? []).filter((c) => !c.archived_at && normalizeCharacter(c.data).complete), [characters.data]);
  // the party as the approach cards see them: skill bonuses and passive Perception
  const pcs = useMemo<ApproachPc[]>(() => (content ? party.map((c) => {
    const d = derive(normalizeCharacter(c.data), content);
    return { id: c.id, name: c.name, skills: Object.fromEntries(SKILLS.map((k) => [k, d.skills[k].bonus])) as ApproachPc["skills"], passive: d.passive.perception };
  }) : []), [party, content]);
  const partyLevel = party.length ? Math.min(...party.map((c) => normalizeCharacter(c.data).levels.length)) : 1;

  if (campaign.isLoading || profile.isLoading || mine.isLoading || characters.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  // assisted mode: every player plays the story from here
  const canRun = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm" || (!!mine.data?.some((m) => m.campaign.id === id) && settings.assisted);
  const header = (
    <div className="flex flex-wrap items-center gap-2">
      {embedded ? <h2 className="text-lg font-semibold">Story</h2> : <h1 className="text-2xl font-semibold">Play</h1>}
      <Link to={`/campaign/${id}`} className="text-sm text-accent hover:underline">{campaign.data.name}</Link>
      <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
        <input type="checkbox" checked={autoRead} onChange={(e) => { setAutoRead(e.target.checked); setStoryAutoRead(e.target.checked); }} />
        Read the story aloud
      </label>
    </div>
  );
  if (!canRun) return <div className="space-y-4">{header}<Card><p className="text-sm">The person who runs this campaign plays it from here.</p></Card></div>;
  if (!settings.adventure || !settings.assisted) return <div className="space-y-4">{header}<Card><p className="text-sm">Turn on “Assisted mode” and pick an adventure in <Link className="text-accent hover:underline" to={`/campaign/${id}/settings`}>Campaign settings</Link> to play here.</p></Card></div>;
  if (flows.isLoading || adventures.isLoading || prog.isLoading || fate.isLoading) return <Spinner />;
  if (!flow) return <div className="space-y-4">{header}<Card><p className="text-sm">This adventure's story isn't ready for assisted mode yet.</p></Card></div>;
  if (!prog.data) return <ErrorText error={prog.error ?? "Couldn't load the campaign's progress"} />;

  const p = prog.data;
  const ch = flow.chapters.find((c) => c.id === p.chapter)!;
  const loc = locationOf(flow, p.location);
  const sc = sceneOf(loc, p.scene);
  const adventure = adventures.data?.find((a) => a.id === flow.id);
  const advLoc = adventure?.locations.find((l) => l.id === loc?.id);
  const areas = advLoc && loc ? advLoc.areas.filter((a) => sceneForArea(loc, a)?.key === sc?.key && a.groups.length > 0) : [];
  // places with a fight in them: their names stay hidden until the party gets there (no spoilers)
  const danger = new Set(advLoc && loc ? advLoc.areas.filter((a) => a.groups.length > 0).map((a) => `${loc.id}/${sceneForArea(loc, a)?.key ?? ""}`) : []);
  const list = proposals(flow, p, { partyLevel, advancement: settings.advancement, revivals: fate.data?.queue.length ?? 0 });
  const shownTitle = (x: Proposal) => (x.kind === "scene" || x.kind === "travel" ? wayTitle(flow, p, x, { danger }) : choiceText(x));
  const placeLabel = (s: { key: string; name: string }) => {
    const been = loc ? (p.visited[loc.id] ?? []).includes(s.key) : false;
    if (been || (!isAreaKey(s.key) && !danger.has(`${loc?.id}/${s.key}`))) return `${isAreaKey(s.key) ? `${s.key}. ` : ""}${s.name}`;
    return isAreaKey(s.key) ? `Area ${s.key}` : "Somewhere new";
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const take = (x: Proposal) => run(async () => {
    setNote(null);
    await prog.save((cur) => { const r = takeProposal(flow, cur, x, true); if (r.note) setNote(r.note); return r.progress; });
  });
  const fightsFor = (a: AdventureArea) => (fights.data ?? []).filter((e) => { const st = storyOf(e.data); return st && st.location === loc?.id && st.area === a.name; });
  // ---- approaches: the cards dealt before a fight (state in the story progress, shared by every page)
  const areaKey = (a: AdventureArea) => `${loc?.id}/${sc?.key ?? ""}/${a.name}`;
  const ap = p.approach;
  const apArea = ap ? areas.find((a) => areaKey(a) === ap.at) : undefined;
  const foeOf = (a: AdventureArea) => foeProfile(areaGroups(a.groups).flatMap((g) => { const m = byId.get(g.monster); return m ? [{ monster: m, count: g.count }] : []; }), Math.max(1, pcs.length));
  const apFoe = apArea ? foeOf(apArea) : undefined;
  const weights = Object.fromEntries(Object.entries(p.weights).filter(([k]) => k.startsWith("approach:")).map(([k, v]) => [k.slice(9), v])) as ApproachWeights;
  const apOptions = apFoe && ap ? approachOptions(apFoe, pcs, ap.tried, weights, p.learned ?? []) : [];
  const apCustom = apFoe && ap?.stage === "custom" && ap.custom ? customApproach(ap.custom.proposal, apFoe, pcs, ap.custom.dc) : undefined;
  const fight = (a: AdventureArea, o?: ApproachOutcome) => run(async () => {
    const start = o ? fightStart(o, settings.leniency) : undefined;
    const res = await createAreaFight(qc, id, { adventure: adventure!, flow, location: loc!.id, scene: sc?.key, area: a, party: party.map((c) => c.id), ...(start ? { start } : {}) });
    await prog.save((cur) => ({ ...cur, approach: undefined }));
    // in the live sheet the fight takes the story's place; on the Play page, to the tracker
    if (!embedded) void navigate(`/campaign/${id}/combat/${res.id}`);
  });
  // the Fight button: deal the cards first (no foes known, or no party: straight to the fight)
  const meet = (a: AdventureArea) => (!pcs.length || foeOf(a).count === 0 ? fight(a) : run(() => prog.save((cur) => (cur.approach?.at === areaKey(a) ? cur : { ...cur, approach: { at: areaKey(a), stage: "notice", tried: [] } }))));
  const withAp = (fn: (cur: FlowProgress, st: NonNullable<FlowProgress["approach"]>) => FlowProgress) => (cur: FlowProgress) => (cur.approach && cur.approach.at === ap?.at ? fn(cur, cur.approach) : cur);
  const noticeRoll = () => apFoe && run(() => prog.save(withAp((cur, st) => {
    const n = rollNotice(apFoe, pcs, cryptoRng);
    return { ...cur, approach: { ...st, notice: { dc: n.dc, rolls: n.rolls }, stage: n.noticed ? "choose" : "ambush", warning: n.noticed ? warningText(apFoe, cryptoRng) : ambushText(apFoe) } };
  })));
  const learned = (cur: FlowProgress, shown: ApproachId[], picked: ApproachId) => {
    const w = learnApproach(weights, shown, picked);
    const rest = Object.fromEntries(Object.entries(cur.weights).filter(([k]) => !k.startsWith("approach:")));
    return { ...rest, ...Object.fromEntries(Object.entries(w).map(([k, v]) => [`approach:${k}`, v])) };
  };
  const pickApproach = (a: Approach) => apArea && apFoe && run(async () => {
    const shown = apOptions.map((o) => o.id);
    if (a.id === "fight") { await prog.save((cur) => ({ ...cur, weights: learned(cur, shown, "fight") })); return fight(apArea); }
    const r = rollApproach(a, pcs, cryptoRng);
    const outcomes = r.success ? a.success : [a.failure ?? "fight"];
    const c = a.custom, own = c ? (r.success ? c.successText : c.failureText) : undefined;
    // a player's idea: the engine's own words for it, or the writer's (then marked AI-written, next to ours)
    const text = outcomes.length > 1 ? `${a.title}: it works. ${outcomes.includes("slip-past") ? "Nobody has seen you. Slip past, or strike first?" : ""}` : own && c?.by === "engine" ? own : c ? ideaOutcomeText(outcomes[0]!, apFoe) : outcomeText(outcomes[0]!, apFoe);
    const told = own && c?.by === "writer" ? { text: own, ...(c.model ? { model: c.model } : {}) } : undefined;
    await prog.save(withAp((cur, st) => ({
      ...cur, weights: learned(cur, [...shown, ...(c ? [a.id] : [])], a.id), ...(c ? { learned: rememberIdea(cur.learned ?? [], c) } : {}),
      log: [...cur.log, { at: new Date().toISOString(), text: `${a.title} (${apArea.name}): ${r.success ? "success" : "failure"}` }].slice(-200),
      approach: { ...st, stage: "result", tried: [...st.tried, a.id], result: { approach: a.id, title: a.title, ...(a.skill ? { skill: a.skill } : {}), ...(a.dc !== undefined ? { dc: a.dc } : {}), rolls: r.rolls, success: r.success, outcomes, text, ...(told ? { ai: told } : {}) } }, custom: undefined,
    })));
    // the AI writer tells it (game state only); it lands on the card if the card is still up
    if (settings.horde && !told) {
      const at = ap!.at, who = r.rolls.map((x) => x.name).join(" and ") || "the party";
      void hordeTry({
        label: "Telling what happened", maxLength: 90, stop: ["\n\n", "###", "\n#"],
        prompt: instructPrompt(
          "You are the narrator of a fantasy tabletop game. Write in second person, present tense, one or two vivid sentences. Describe only what is given: add no new creatures, numbers, items or events, and no game terms. Refer to characters by name or as you, never as he or she.",
          `Scene: ${apArea.name}. Foes: ${apFoe.count} hidden nearby (${[...new Set(apFoe.names)].map((n) => n.toLowerCase()).join(", ")}).\nThe party tries to ${a.title.toLowerCase()} (${who} ${a.group ? "lead" : "leads"} it). It ${r.success ? "works" : "fails"}.\nWhat happens: ${text}`),
      }).then((g) => {
        const words = g ? sentences(g.text, 2).slice(0, 400) : "";
        if (!g || !words) return;
        void prog.save((cur) => (cur.approach?.at === at && cur.approach.result?.approach === a.id ? { ...cur, approach: { ...cur.approach, result: { ...cur.approach.result, ai: { text: words, ...(g.model ? { model: g.model } : {}) } } } } : cur));
      });
    }
  });
  const settle = (a: AdventureArea, how: "slipped past" | "scared off") => run(async () => {
    await createAreaFight(qc, id, { adventure: adventure!, flow, location: loc!.id, scene: sc?.key, area: a, party: party.map((c) => c.id), settled: how });
    // dealt with: the story won't deal its cards again (before the fights list catches up, too)
    await prog.save((cur) => { const r = settleWithoutFight(flow, cur, { location: loc!.id, scene: sc?.key ?? "" }, a.name, how).progress; return { ...r, approach: undefined, dismissed: r.dismissed.includes(`danger:${areaKey(a)}`) ? r.dismissed : [...r.dismissed, `danger:${areaKey(a)}`] }; });
    setNote(how === "slipped past" ? `You slipped past: ${a.name}.` : `They ran: ${a.name} is clear.`);
  });
  const chooseOutcome = (o: ApproachOutcome) => {
    if (!apArea || !apFoe) return;
    if (o === "slip-past") return settle(apArea, "slipped past");
    if (o === "flee") return settle(apArea, "scared off");
    return fight(apArea, o);
  };
  const againChoose = () => apFoe && run(() => prog.save(withAp((cur, st) => ({ ...cur, approach: { ...st, stage: "choose", custom: undefined, ...(st.stage === "result" && st.result?.outcomes[0] === "reveal" ? { known: outcomeText("reveal", apFoe) } : {}) } }))));
  // "Something else…": the engine's reading at once; the writer's (checked against the catalogue) when it comes
  const me = party.find((c) => c.owner_id === profile.data?.id)?.name ?? profile.data?.display_name ?? "Someone";
  const propose = (idea: string) => apArea && apFoe && run(async () => {
    const guess = guessApproach(idea, apFoe, p.learned ?? []);
    const at = ap!.at;
    const writer = settings.horde && guess.uses === 0; // something learned needs no second opinion
    await prog.save(withAp((cur, st) => ({ ...cur, approach: { ...st, stage: "custom", custom: { idea, by: me, proposal: guess, dc: customApproach(guess, apFoe, pcs).dc!, ...(writer ? { pending: true } : {}) } } })));
    if (!writer) return;
    const q = writerApproachPrompt(idea, apFoe, apArea.name, pcs);
    void hordeTry({ label: "Weighing your idea", maxLength: 220, temperature: 0.5, stop: ["\n\n\n", "###"], prompt: instructPrompt(q.system, q.task) }).then((g) => {
      const parsed = g ? parseWriterApproach(g.text, guess, apFoe) : null;
      void prog.save((cur) => {
        const st = cur.approach;
        if (!st || st.at !== at || st.stage !== "custom" || st.custom?.proposal.id !== guess.id) return cur;
        return { ...cur, approach: { ...st, custom: { ...st.custom, pending: false, ...(parsed ? { proposal: { ...parsed.c, ...(g?.model ? { model: g.model } : {}) }, dc: parsed.dc } : {}) } } };
      });
    });
  });
  const setSkill = (k: Skill) => apFoe && run(() => prog.save(withAp((cur, st) => {
    if (!st.custom) return cur;
    const proposal = { ...st.custom.proposal, skill: k, ...(k === "stealth" ? { group: true } : {}) };
    if (k !== "stealth") delete proposal.group;
    return { ...cur, approach: { ...st, custom: { ...st.custom, proposal, dc: customApproach(proposal, apFoe, pcs).dc! } } };
  })));
  // put off: for every page (the story won't deal it again by itself; the Approach button still does)
  const closeDeck = () => run(() => prog.save((cur) => ({ ...cur, approach: undefined, dismissed: ap && !cur.dismissed.includes(`danger:${ap.at}`) ? [...cur.dismissed, `danger:${ap.at}`] : cur.dismissed })));
  const others = loc ? loc.scenes.filter((s) => s.key !== sc?.key) : [];
  const linked = new Set([...(sc?.links ?? []), ...(loc && sc && sc.links.length < 2 ? nearOnMap(loc, sc.key, 2) : [])]);
  const near = others.filter((s) => linked.has(s.key));
  const quests = flow.quests.filter((q) => p.quests[q.id] === "accepted" || p.quests[q.id] === "done");
  const texts = loc ? [...(loc.intro.length > 0 && (!sc || sc.key === loc.start || loc.scenes.length <= 1) ? loc.intro : []), ...(sc?.readAloud ?? [])] : [];

  // ---- the story director: read the segment, then danger (the approach cards), then move on or deal story cards
  const sceneKey = `${p.location ?? ""}/${p.scene ?? ""}`;
  const segDone = !texts.length || doneKey === sceneKey;
  const beat = storyBeat(flow, p, { partyLevel, advancement: settings.advancement, revivals: fate.data?.queue.length ?? 0, danger });
  const running = areas.some((a) => fightsFor(a).some((e) => !outcomeOf(e.data)));
  const pending = areas.find((a) => fightsFor(a).length === 0 && !p.dismissed.includes(`danger:${areaKey(a)}`));
  const takeStory = (o: StoryOption) => run(async () => {
    setNote(null);
    await prog.save((cur) => {
      // someone else's page got there first
      if (`${cur.location ?? ""}/${cur.scene ?? ""}` !== sceneKey || cur.approach) return cur;
      if (o.kind === "level" && cur.leveled?.includes(o.id)) return cur;
      if (o.kind === "chapter" && o.proposal?.act.do === "chapter" && cur.chapter === o.proposal.act.chapter) return cur;
      const r = takeStoryOption(flow, cur, o, pcs, cryptoRng, sc?.note);
      const told = r.note && o.kind !== "go" ? { key: sceneKey, title: o.kind === "level" ? "Level up" : o.title, text: r.note, ...(r.roll ? { roll: { ...r.roll, ...(o.check ? { dc: o.check.dc, skill: o.check.skill } : {}) } } : {}) } : undefined;
      return { ...r.progress, told };
    });
  });
  const told = p.told?.key === sceneKey ? p.told : undefined;
  // a story fight going on here: in the live sheet, combat takes the story's place until it ends
  const liveFight = (fights.data ?? []).find((e) => { const st = storyOf(e.data); return st && st.location === p.location && !outcomeOf(e.data); });
  if (embedded && liveFight) return (
    <div className="space-y-3">
      <CombatView key={liveFight.id} campaignId={id} encounterId={liveFight.id} embedded />
    </div>
  );
  // the full list holds back the same roads out the story does (the location's own places first)
  const offered = new Set(beat.kind === "choose" ? beat.options.map((o) => o.id) : beat.kind === "auto" ? [beat.option.id] : []);
  const allChoices = list.filter((x) => x.kind !== "travel" || offered.has(x.id));

  return (
    <div className={embedded ? "space-y-3" : "mx-auto max-w-3xl space-y-4"}>
      {header}
      <VoiceBar adventure={flow.id} suggestions={[...new Set(flow.quests.map((q) => q.giver.replace(/\s*\(.*\)\s*/, "").trim()))]} />
      {error && <ErrorText error={error} />}
      {note && <p className="rounded-md border border-sky-500/40 bg-sky-500/5 p-2 text-sm" role="status">{note}</p>}
      {landed && <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-sm">{landed}</p>}
      {!party.some((c) => c.owner_id === profile.data?.id) && <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-sm">You have no finished character in this campaign yet: <Link className="text-accent hover:underline" to={`/campaign/${id}`}>make one</Link> first.</p>}

      <Card title={loc ? `${loc.name}${sc && sc.name !== loc.name ? ` · ${isAreaKey(sc.key) ? `${sc.key}. ` : ""}${sc.name}` : ""}` : ch.name}
        actions={<span className="text-xs text-subtle">{ch.name}</span>}>
        {!loc ? <p className="text-sm text-muted">{ch.goal}</p> : (
          <div className="space-y-3">
            {texts.length ? <StorySegment key={sceneKey} adventure={flow.id} texts={texts} autoplay={autoRead} done={segDone} onDone={() => setDoneKey(sceneKey)} /> : <p className="text-sm text-muted">Nothing is read out here.</p>}
            {told && <p className="rounded-md border border-accent-line bg-accent-soft p-2 text-sm" role="status" aria-label="Story news"><b>{told.title}:</b> {told.text}</p>}
            {segDone && !ap && !running && beat.kind === "choose" && laterKey === sceneKey && <Button className="px-3 py-1 text-sm" onClick={() => setLaterKey(null)}>What's next?</Button>}
            {/* the book's DM note isn't shown: "Look around" turns it up as a clue when a roll earns it */}
          </div>
        )}
      </Card>

      <Director sceneKey={sceneKey} ready={segDone && !ap && !running && !busy} danger={pending ? areaKey(pending) : undefined} beat={beat}
        onDanger={() => pending && void meet(pending)} onAuto={(o) => void takeStory(o)}>
        {segDone && !ap && !running && !pending && beat.kind === "choose" && laterKey !== sceneKey && (
          <StoryDeck inline={embedded} title={loc ? `${loc.name}${sc && sc.name !== loc.name ? ` · ${sc.name}` : ""}` : ch.name} prompt={beat.prompt} options={beat.options} pcs={pcs} told={told} busy={busy}
            take={(o) => void takeStory(o)} close={() => setLaterKey(sceneKey)} />
        )}
      </Director>

      {ap && apArea && apFoe && (
        <ApproachDeck inline={embedded} title={ap.stage === "notice" ? (sc?.name ?? loc?.name ?? "") : apArea.name} st={ap} options={apOptions} pcs={pcs} busy={busy}
          noticeRoll={() => void noticeRoll()} pick={(a) => void pickApproach(a)} propose={(i) => void propose(i)} custom={apCustom} setSkill={(k) => void setSkill(k)} writer={settings.horde} choose={(o) => void chooseOutcome(o)} again={() => void againChoose()} close={() => void closeDeck()} />
      )}

      {areas.length > 0 && (
        <Card title="Danger">
          <ul className="space-y-2" aria-label="Fights here">
            {areas.map((a, i) => {
              const past = fightsFor(a);
              const running = past.find((e) => !outcomeOf(e.data));
              const last = [...past].reverse().map((e) => outcomeOf(e.data)).find(Boolean);
              const n = areaGroups(a.groups).reduce((t, g) => t + g.count, 0);
              return (
                <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  {/* nothing given away before the party notices it */}
                  <span className="min-w-0 flex-1">{past.length || (ap?.at === areaKey(a) && ap.stage !== "notice") ? <><b>{a.name}</b> <span className="text-xs text-muted">{n} {n === 1 ? "foe" : "foes"}</span></> : <b>Something doesn't feel right</b>}</span>
                  {last && <Badge tone={last.won ? "green" : "stone"}>{last.how === "slipped past" ? "Slipped past" : last.how === "scared off" ? "Scared off" : last.won ? "Won" : "Ended"}</Badge>}
                  {running
                    ? <Button className="px-2 py-0.5 text-xs" aria-label={`Resume the fight: ${a.name}`} onClick={() => void navigate(`/campaign/${id}/combat/${running.id}`)}>Resume the fight</Button>
                    : !last?.won && <Button className="px-2 py-0.5 text-xs" disabled={busy || !party.length} aria-label={`Fight: ${a.name}`} onClick={() => void meet(a)}>{last ? "Fight again" : "Approach"}</Button>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card title="All choices">
        {allChoices.length === 0 ? <p className="text-sm text-muted">Nothing stands out: look around below.</p> : (
          <ol className="space-y-1.5" aria-label="Choices">
            {allChoices.slice(0, 6).map((x) => (
              <li key={x.id}>
                <Button variant="secondary" className="w-full justify-start text-left" disabled={busy} aria-label={shownTitle(x)} onClick={() => void take(x)}>{shownTitle(x)}</Button>
                {x.kind === "quest" && <p className="mt-0.5 px-1 text-xs text-muted">{x.why}</p>}
              </li>
            ))}
          </ol>
        )}
        {loc && others.length > 0 && (
          <div className="mt-3">
            <div className="flex items-center gap-2">
              <p className="text-xs font-semibold uppercase text-subtle">{more ? "Everywhere here" : "Nearby"}</p>
              <Button variant="ghost" className="px-1.5 py-0 text-xs" onClick={() => setMore(!more)}>{more ? "Only nearby" : "Everywhere here"}</Button>
            </div>
            <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Places here">
              {(more ? others : near).map((s) => {
                const done = p.resolved.includes(`${loc.id}/${s.key}`), been = (p.visited[loc.id] ?? []).includes(s.key);
                return (
                  <li key={s.key}>
                    <Button variant="ghost" className={`px-2 py-0.5 text-xs ${been ? "opacity-70" : ""}`} disabled={busy} onClick={() => void run(() => prog.save((cur) => goTo(flow, cur, loc.id, s.key)))}>
                      {placeLabel(s)}{done ? " ✓" : ""}
                    </Button>
                  </li>
                );
              })}
              {!more && near.length === 0 && <li className="text-xs text-muted">No marked way on: see everywhere here.</li>}
            </ul>
          </div>
        )}
      </Card>

      {quests.length > 0 && (
        <Card title="Quests">
          <ul className="space-y-1 text-sm" aria-label="Your quests">
            {quests.map((q) => <li key={q.id}><b>{q.name}</b>{p.quests[q.id] === "done" ? <Badge tone="green"> done</Badge> : null} <span className="text-xs text-muted">{q.summary}</span></li>)}
          </ul>
        </Card>
      )}

      <Card title="Journal">
        {p.log.length === 0 ? <p className="text-sm text-muted">Your story starts here.</p> : (
          <ol className="space-y-0.5 text-xs text-muted" aria-label="Journal">
            {[...p.log].reverse().slice(0, 12).map((l, i) => <li key={i}>{l.text}</li>)}
          </ol>
        )}
      </Card>

      {adventure && (loc?.map || flow.region) && (
        <FlowMapCard flow={flow} book={adventure.source.book.toLowerCase()} p={p} loc={loc} busy={busy} mapNames={Object.fromEntries(adventure.maps.map((m) => [m.id, m.name]))}
          goScene={(l, k) => void run(() => prog.save((cur) => goTo(flow, cur, l, k)))} goLocation={(l) => void run(() => prog.save((cur) => goTo(flow, cur, l)))} />
      )}
    </div>
  );
}

/**
 * Runs the story on by itself: once the segment is read, unsettled danger here deals the approach cards, and a single
 * way on is taken after a moment (every page may try; the save only lands for the first).
 */
function Director({ sceneKey, ready, danger, beat, onDanger, onAuto, children }: {
  sceneKey: string; ready: boolean; danger?: string; beat: StoryBeat; onDanger: () => void; onAuto: (o: StoryOption) => void; children?: ReactNode;
}) {
  const fired = useRef<string | null>(null);
  const key = !ready ? null : danger ? `danger:${danger}` : beat.kind === "auto" ? `auto:${sceneKey}:${beat.option.id}` : null;
  useEffect(() => {
    if (!key || fired.current === key) return;
    let done = false;
    const t = setTimeout(() => { done = true; fired.current = key; if (danger) onDanger(); else if (beat.kind === "auto") onAuto(beat.option); }, danger ? 500 : 1400);
    return () => { if (!done) clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{children}</>;
}
