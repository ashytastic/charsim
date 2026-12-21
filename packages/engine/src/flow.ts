/**
 * Campaign flow (AI DM milestone step 5): where the party is in a book adventure and what could come next. The book's
 * structure (chapters, locations, scenes, quests, flags) is content (AdventureFlow, behind login); this file only runs
 * it: progress state, moving between scenes, resolving them (flags, quests, chapters), and proposals for the DM —
 * scored, with per-kind weights nudged by what the DM takes or dismisses. The AI proposes; the DM decides.
 */
import type { AdventureFlow, FlowExit, FlowLocation, FlowMap, FlowScene } from "@cs/schema";
import type { ApproachId, ApproachOutcome, ApproachRoll, CustomApproach } from "./approach.ts";

export type QuestState = "offered" | "accepted" | "done" | "declined";
export type FlowProgress = {
  adventure: string;
  chapter: string;
  location?: string;
  scene?: string;
  /** location id → scene keys the party has been to */
  visited: Record<string, string[]>;
  /** "location/scene" the DM marked resolved */
  resolved: string[];
  flags: string[];
  quests: Record<string, QuestState>;
  log: { at: string; text: string }[];
  /** Proposal kinds → weight (1 = neutral), learned from the DM's choices. */
  weights: Record<string, number>;
  dismissed: string[];
  /** Quests the party asked more about, and "location/scene" they looked around (the story director). */
  asked?: string[];
  looked?: string[];
  /** Level-up proposals the story already gave ("level:N"). */
  leveled?: string[];
  /** The latest story card's result, for every page: what came of asking or looking. */
  told?: { key: string; title: string; text: string; roll?: { name: string; d20: number; total: number; ok: boolean; dc?: number; skill?: string } };
  /** The party's own ideas, kept and offered again against the same kind of foe (engine approach.ts). */
  learned?: CustomApproach[];
  /** A danger the party is meeting with an approach (shared by every player's page). */
  approach?: ApproachState;
};
/** The approach deck for one fight: noticing it, choosing how to meet it, and what came of it. */
export type ApproachState = {
  /** "location/scene/area": which fight. */
  at: string;
  stage: "notice" | "choose" | "result" | "ambush" | "custom";
  /** "Something else…": the idea, who had it, and the roll it was made into (the engine's at once, the writer's later). */
  custom?: { idea: string; by: string; proposal: CustomApproach; dc: number; pending?: boolean };
  notice?: { dc: number; rolls: ApproachRoll[] };
  warning?: string;
  /** What looking closer revealed. */
  known?: string;
  tried: ApproachId[];
  result?: {
    approach: ApproachId; title: string; skill?: string; dc?: number; rolls: ApproachRoll[]; success: boolean; outcomes: ApproachOutcome[]; text: string;
    /** The AI writer's telling of it, when it arrived (marked AI-written). */
    ai?: { text: string; model?: string };
  };
  /** Approaches the AI language model suggested (later steps). */
  ai?: boolean;
};

export function startProgress(flow: AdventureFlow): FlowProgress {
  return {
    adventure: flow.id, chapter: flow.chapters[0]!.id, location: flow.start.location, scene: flow.start.scene,
    visited: flow.start.scene ? { [flow.start.location]: [flow.start.scene] } : {}, resolved: [], flags: [], quests: {}, log: [], weights: {}, dismissed: [],
  };
}
export function normalizeProgress(raw: unknown, flow: AdventureFlow): FlowProgress {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<FlowProgress>;
  if (r.adventure !== flow.id) return startProgress(flow);
  return {
    adventure: flow.id,
    chapter: flow.chapters.some((c) => c.id === r.chapter) ? r.chapter! : flow.chapters[0]!.id,
    ...(r.location ? { location: r.location } : {}), ...(r.scene ? { scene: r.scene } : {}),
    visited: r.visited ?? {}, resolved: r.resolved ?? [], flags: r.flags ?? [], quests: r.quests ?? {},
    log: (r.log ?? []).slice(-200), weights: r.weights ?? {}, dismissed: r.dismissed ?? [],
    ...(r.approach && typeof r.approach.at === "string" ? { approach: r.approach } : {}),
    ...(Array.isArray(r.learned) ? { learned: r.learned } : {}),
    ...(Array.isArray(r.asked) ? { asked: r.asked } : {}), ...(Array.isArray(r.looked) ? { looked: r.looked } : {}),
    ...(Array.isArray(r.leveled) ? { leveled: r.leveled } : {}), ...(r.told && typeof r.told.text === "string" ? { told: r.told } : {}),
  };
}

export const locationOf = (flow: AdventureFlow, id?: string) => flow.locations.find((l) => l.id === id);
export const sceneOf = (loc: FlowLocation | undefined, key?: string) => loc?.scenes.find((s) => s.key === key);
const now = () => new Date().toISOString();
const logged = (p: FlowProgress, text: string): FlowProgress => ({ ...p, log: [...p.log, { at: now(), text }].slice(-200) });
const has = (p: FlowProgress, flags: string[] = []) => flags.every((f) => p.flags.includes(f));
export const exitOpen = (p: FlowProgress, e: FlowExit) => has(p, e.requires);

/** Go to a location (its start scene, unless a scene is named). */
export function goTo(flow: AdventureFlow, p: FlowProgress, location: string, scene?: string): FlowProgress {
  const loc = locationOf(flow, location);
  if (!loc) throw new Error(`No location ${location}`);
  const key = scene ?? loc.start ?? (loc.scenes.length === 1 ? loc.scenes[0]!.key : undefined);
  const seen = new Set(p.visited[location] ?? []);
  if (key) seen.add(key);
  const chapter = loc.chapter !== p.chapter && flow.chapters.findIndex((c) => c.id === loc.chapter) > flow.chapters.findIndex((c) => c.id === p.chapter) ? loc.chapter : p.chapter;
  const sc = sceneOf(loc, key);
  return logged({ ...p, chapter, location, scene: key, visited: { ...p.visited, [location]: [...seen] } },
    `${location === p.location ? "" : `${loc.name}: `}${sc ? (sc.name === loc.name ? loc.name : sc.name) : loc.name}`);
}

/** A keyed map area ("12", "4C", "Z2", "C16A"), not a named scene (a lowercase slug such as "arrival"). */
export const isAreaKey = (key: string) => /^[A-Z]?\d/.test(key);

export type Resolution = { progress: FlowProgress; flags: string[]; quests: string[]; chapterDone?: string };
/** Set flags (the scene's own, or given), and see what they finish: quests and the chapter. */
export function setFlags(flow: AdventureFlow, p: FlowProgress, flags: string[], why?: string): Resolution {
  const fresh = flags.filter((f) => !p.flags.includes(f));
  let next: FlowProgress = { ...p, flags: [...p.flags, ...fresh] };
  const quests = flow.quests.filter((q) => fresh.includes(q.done) && next.quests[q.id] !== "done").map((q) => q.id);
  if (quests.length) next = { ...next, quests: { ...next.quests, ...Object.fromEntries(quests.map((q) => [q, "done" as const])) } };
  const ch = flow.chapters.find((c) => c.id === next.chapter);
  const chapterDone = ch && has(next, ch.done) && !has(p, ch.done) ? ch.id : undefined;
  const names = fresh.map((f) => flow.flags.find((x) => x.id === f)?.name ?? f);
  if (names.length) next = logged(next, `${why ? `${why}: ` : ""}${names.join("; ")}`);
  for (const q of quests) next = logged(next, `Quest done: ${flow.quests.find((x) => x.id === q)!.name}`);
  if (chapterDone) next = logged(next, `Chapter done: ${ch!.name}`);
  return { progress: next, flags: fresh, quests, ...(chapterDone ? { chapterDone } : {}) };
}
export function unsetFlag(p: FlowProgress, flag: string): FlowProgress {
  return { ...p, flags: p.flags.filter((f) => f !== flag) };
}
export function resolveScene(flow: AdventureFlow, p: FlowProgress, location: string, key: string): Resolution {
  const sc = sceneOf(locationOf(flow, location), key);
  const id = `${location}/${key}`;
  const base = p.resolved.includes(id) ? p : { ...p, resolved: [...p.resolved, id] };
  return setFlags(flow, base, sc?.sets ?? [], sc?.name);
}
/** Where a fight started from the cockpit belongs in the story. */
export type StoryLink = { location: string; scene: string; area?: string };
/**
 * A fight that started from a scene is over: won resolves the scene (its story flags, quests and chapter follow);
 * otherwise (fled, talked their way out, called off) it's only logged and the scene stays open.
 */
export function endFight(flow: AdventureFlow, p: FlowProgress, story: StoryLink, name: string, won: boolean): Resolution {
  if (!won) return { progress: logged(p, `Fight ended: ${name}`), flags: [], quests: [] };
  const r = resolveScene(flow, logged(p, `Fight won: ${name}`), story.location, story.scene);
  return r;
}
/** A fight that didn't happen: the party slipped past or the foes fled. The scene counts as dealt with. */
export function settleWithoutFight(flow: AdventureFlow, p: FlowProgress, story: StoryLink, name: string, how: "slipped past" | "scared off"): Resolution {
  return resolveScene(flow, logged(p, `${how === "slipped past" ? "Slipped past" : "Scared off"}: ${name}`), story.location, story.scene);
}
export function setQuest(flow: AdventureFlow, p: FlowProgress, quest: string, state: QuestState): FlowProgress {
  const q = flow.quests.find((x) => x.id === quest);
  if (!q) return p;
  const next = { ...p, quests: { ...p.quests, [quest]: state } };
  return logged(state === "done" && !next.flags.includes(q.done) ? { ...next, flags: [...next.flags, q.done] } : next, `Quest ${state}: ${q.name}`);
}
export function startChapter(flow: AdventureFlow, p: FlowProgress, chapter: string): FlowProgress {
  const c = flow.chapters.find((x) => x.id === chapter);
  return c ? logged({ ...p, chapter }, `Chapter: ${c.name}`) : p;
}

// ---------------------------------------------------------------- proposals

export type ProposalKind = "scene" | "resolve" | "quest" | "travel" | "chapter" | "level" | "beat";
export type Proposal = {
  id: string; kind: ProposalKind; title: string; why: string; score: number;
  /** what taking it does */
  act:
    | { do: "scene"; location: string; scene: string }
    | { do: "resolve"; location: string; scene: string }
    | { do: "quest"; quest: string }
    | { do: "travel"; location: string; scene?: string }
    | { do: "chapter"; chapter: string }
    | { do: "level"; level: number }
    | { do: "beat"; beat: "long-rest" | "holy-place" | "quest-done" };
};
export type FlowContext = {
  partyLevel: number; advancement?: "xp" | "milestone"; revivals?: number;
  /** "location/scene" with a fight in it (assisted mode keeps their names from the party until they get there). */
  danger?: Set<string>;
};

const BASE: Record<ProposalKind, number> = { resolve: 3, scene: 2, quest: 2.2, travel: 1.5, chapter: 3.5, level: 3.2, beat: 2.8 };

/**
 * What could come next, best first. Linked scenes not yet visited beat other scenes; open quests point the travel
 * proposals; a finished chapter offers the next; a party below the chapter's level range under milestone advancement
 * offers a level; queued revivals offer a fitting beat (a safe rest, a holy place, a finished quest).
 */
export function proposals(flow: AdventureFlow, p: FlowProgress, ctx: FlowContext): Proposal[] {
  const out: Proposal[] = [];
  const loc = locationOf(flow, p.location), sc = sceneOf(loc, p.scene);
  const ch = flow.chapters.find((c) => c.id === p.chapter);
  const seen = (l: string, k: string) => (p.visited[l] ?? []).includes(k);
  if (loc && sc && !p.resolved.includes(`${loc.id}/${sc.key}`) && (sc.sets.length || sc.readAloud.length)) {
    const sets = sc.sets.filter((f) => !p.flags.includes(f)).map((f) => flow.flags.find((x) => x.id === f)?.name ?? f);
    out.push({ id: `resolve:${loc.id}/${sc.key}`, kind: "resolve", title: `Done with ${sc.name}`, why: sets.length ? `Marks: ${sets.join("; ")}` : "Mark the scene as played", score: BASE.resolve + (sets.length ? 0.5 : -1), act: { do: "resolve", location: loc.id, scene: sc.key } });
  }
  if (loc) {
    const linked = new Set(sc?.links ?? []);
    // the text names few ways on: the nearest areas on the location's map stand in
    const onMap = new Set(sc && linked.size < 2 ? nearOnMap(loc, sc.key, 2) : []);
    for (const s of loc.scenes) {
      if (s.key === sc?.key) continue;
      const near = linked.has(s.key), close = !near && onMap.has(s.key), been = seen(loc.id, s.key);
      if (!near && !close && been) continue;
      const quest = flow.quests.some((q) => p.quests[q.id] === "accepted" && q.from.location === loc.id && q.from.scene === s.key);
      out.push({
        id: `scene:${loc.id}/${s.key}`, kind: "scene", title: `${isAreaKey(s.key) ? `Area ${s.key}: ` : ""}${s.name}`,
        why: near ? (been ? "Next door; visited before" : "Next door; not explored yet") : close ? (been ? "Close by on the map; visited before" : "Close by on the map; not explored yet") : "Not explored yet",
        score: BASE.scene + (near ? 0.8 : close ? 0.5 : 0) - (been ? 0.9 : 0) + (s.sets.some((f) => !p.flags.includes(f)) ? 0.4 : 0) + (quest ? 0.3 : 0),
        act: { do: "scene", location: loc.id, scene: s.key },
      });
    }
    // quests given here
    for (const q of flow.quests) {
      if (q.from.location !== loc.id || p.quests[q.id] || !has(p, q.requires)) continue;
      const here = !q.from.scene || q.from.scene === sc?.key;
      out.push({ id: `quest:${q.id}`, kind: "quest", title: `Quest: ${q.name}`, why: `${q.giver}${q.reward ? ` · ${q.reward}` : ""} — ${q.summary}`, score: BASE.quest + (here ? 0.8 : -0.4), act: { do: "quest", quest: q.id } });
    }
    // travel
    // the scene's own ways out first: they are what the text offers from here, and once it is played, they lead on
    const own = new Set(sc?.exits ?? []);
    const played = !!(loc && sc && p.resolved.includes(`${loc.id}/${sc.key}`));
    const exits = [...(sc?.exits ?? []), ...loc.exits].filter((e) => exitOpen(p, e));
    const seenLoc = new Set<string>();
    for (const e of exits) {
      if (seenLoc.has(e.location) || e.location === loc.id) continue;
      seenLoc.add(e.location);
      const to = locationOf(flow, e.location);
      if (!to) continue;
      const forQuest = flow.quests.filter((q) => p.quests[q.id] === "accepted" && q.to.includes(to.id));
      const inChapter = ch?.locations.includes(to.id) ?? false;
      const been = !!p.visited[to.id]?.length;
      out.push({
        id: `travel:${to.id}`, kind: "travel", title: `${e.label ? `${e.label}: ` : "Travel to "}${to.name}`,
        why: forQuest.length ? `For ${forQuest.map((q) => q.name).join(", ")}` : inChapter ? (been ? "Part of this chapter; visited" : "Part of this chapter") : been ? "Visited before" : "Another lead",
        score: BASE.travel + (forQuest.length ? 1.2 : 0) + (inChapter && !been ? 0.5 : 0) - (been && !forQuest.length ? 0.6 : 0) + (e.scene ? 0.3 : 0) + (own.has(e) ? (played ? 2 : 1) : 0),
        act: { do: "travel", location: to.id, ...(e.scene ? { scene: e.scene } : {}) },
      });
    }
  }
  // chapter
  if (ch && has(p, ch.done) && ch.next) {
    const n = flow.chapters.find((c) => c.id === ch.next)!;
    out.push({ id: `chapter:${n.id}`, kind: "chapter", title: `Start ${n.name}`, why: `${ch.name} is done. Next: ${n.goal}`, score: BASE.chapter, act: { do: "chapter", chapter: n.id } });
  }
  // level (milestone advancement): the chapter's exit level when it's done, else its entry level
  if (ch && ctx.advancement === "milestone") {
    const want = has(p, ch.done) ? ch.levels[1] : ch.levels[0];
    if (ctx.partyLevel < want) out.push({ id: `level:${want}`, kind: "level", title: `Level up to ${want}`, why: `${ch.name} expects level ${ch.levels[0]}–${ch.levels[1]}; the party is level ${ctx.partyLevel}`, score: BASE.level, act: { do: "level", level: want } });
  }
  // fate beats for queued revivals
  if (ctx.revivals) {
    if (loc?.rest || sc?.rest) out.push({ id: "beat:long-rest", kind: "beat", title: "Long rest here: a fallen friend returns", why: `${ctx.revivals} waiting in the revival queue; ${sc?.rest ? sc.name : loc!.name} is a safe place to rest`, score: BASE.beat, act: { do: "beat", beat: "long-rest" } });
    if (sc?.holy || loc?.holy) out.push({ id: "beat:holy-place", kind: "beat", title: `${sc?.holy ? sc.name : loc!.name}: a fallen friend returns`, why: `${ctx.revivals} waiting in the revival queue; a holy place`, score: BASE.beat + 0.3, act: { do: "beat", beat: "holy-place" } });
    const lastDone = p.log.slice(-3).some((l) => l.text.startsWith("Quest done") || l.text.startsWith("Chapter done"));
    if (lastDone) out.push({ id: "beat:quest-done", kind: "beat", title: "The quest is done: a fallen friend returns", why: `${ctx.revivals} waiting in the revival queue`, score: BASE.beat + 0.2, act: { do: "beat", beat: "quest-done" } });
  }
  return out
    .filter((x) => !p.dismissed.includes(x.id))
    .map((x) => ({ ...x, score: Math.round(x.score * (p.weights[x.kind] ?? 1) * 100) / 100 }))
    .sort((a, b) => b.score - a.score);
}

/** The DM took or dismissed a proposal: nudge that kind's weight (kept within 0.5–1.5) and remember dismissals. */
export function learn(p: FlowProgress, x: Proposal, took: boolean): FlowProgress {
  const w = p.weights[x.kind] ?? 1;
  const weights = { ...p.weights, [x.kind]: Math.round(Math.min(1.5, Math.max(0.5, w + (took ? 0.05 : -0.05))) * 100) / 100 };
  return { ...p, weights, dismissed: took ? p.dismissed : [...p.dismissed, x.id].slice(-300) };
}

/**
 * The scenes printed nearest to this one on the location's map (labels' distance, nearest pair when an area is
 * printed twice), closest first. Straight-line: a wall between them isn't seen, so it's a hint, not a route.
 */
export function nearOnMap(loc: FlowLocation, key: string, n = 3): string[] {
  const pins = mapSheets(loc).find((m) => m.pins.some((q) => q.scene === key))?.pins ?? [];
  const mine = pins.filter((q) => q.scene === key);
  if (!mine.length) return [];
  const best = new Map<string, number>();
  for (const q of pins) {
    if (q.scene === key) continue;
    const d = Math.min(...mine.map((m) => Math.hypot(m.x - q.x, m.y - q.y)));
    if (d < (best.get(q.scene) ?? Infinity)) best.set(q.scene, d);
  }
  return [...best.entries()].sort((a, b) => a[1] - b[1]).slice(0, n).map(([k]) => k);
}

/** A location's map sheets: its main map, then the others (floors). */
export function mapSheets(loc: FlowLocation | undefined): FlowMap[] {
  return loc ? [...(loc.map ? [loc.map] : []), ...(loc.sheets ?? [])] : [];
}

/**
 * Which flow scene an adventure area (encounter) belongs to: same key (or a sub-area's room); for unkeyed areas, a scene that lists it, the
 * same name, or the name before a colon ("The Gate: second wave" is played in "The Gate").
 */
export function sceneForArea(loc: FlowLocation, area: { key?: string; name: string }): FlowScene | undefined {
  if (area.key) {
    // a sub-area ("4C") is played in its room ("4") when the flow has no scene of its own for it
    const parent = area.key.replace(/(?<=\d)[A-Z]+$/, "");
    return loc.scenes.find((s) => s.key === area.key) ?? (parent !== area.key ? loc.scenes.find((s) => s.key === parent) : undefined);
  }
  const n = area.name.toLowerCase(), head = n.split(":")[0]!.trim();
  return loc.scenes.find((s) => s.areas?.some((a) => a.toLowerCase() === n))
    ?? loc.scenes.find((s) => s.name.toLowerCase() === n)
    ?? loc.scenes.find((s) => s.name.toLowerCase() === head)
    ?? (loc.scenes.length === 1 ? loc.scenes[0] : undefined);
}
