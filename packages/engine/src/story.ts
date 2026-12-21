/**
 * The story director (assisted mode, the AI DM): after each segment of the story (a scene read out), what happens
 * next. Either it moves on by itself (one obvious way on: the story carries the party through), or it stops at a
 * point of choice and deals cards: a quest offered (take it, ask more, turn it down), where to go next, a closer look
 * around (a roll, a clue). Danger in the scene comes first (the approach cards, web side). Every card changes the
 * story: where the party goes, which quests they carry, what they found out.
 */
import type { AdventureFlow, Skill } from "@cs/schema";
import { goTo, isAreaKey, locationOf, proposals, resolveScene, sceneOf, setQuest, startChapter, type FlowContext, type FlowProgress, type Proposal } from "./flow.ts";
import { rollDice, type Rng } from "./encounters.ts";

export type StoryOption = {
  id: string;
  kind: "go" | "quest-take" | "quest-ask" | "quest-decline" | "look" | "chapter" | "level";
  title: string; blurb: string;
  /** A roll first (best of the party). */
  check?: { skill: Skill; dc: number };
  proposal?: Proposal;
  quest?: string;
};
export type StoryBeat =
  /** Stop and choose (a point of interaction). */
  | { kind: "choose"; prompt: string; options: StoryOption[] }
  /** Only one way on: take it (after the segment is read). */
  | { kind: "auto"; option: StoryOption }
  /** Nothing more here: the story is at its end (or waits on the DM's tools). */
  | { kind: "none" };

const here = (p: FlowProgress) => `${p.location ?? ""}/${p.scene ?? ""}`;
const giverOf = (g: string) => g.replace(/\s*\([^)]*\)/g, "").trim();

/**
 * A way on as the party sees it (no spoilers): a place they've been, a town, a quest's destination or a harmless
 * spot in town keeps its name; somewhere unknown is only the road's label or "somewhere new".
 */
export function wayTitle(flow: AdventureFlow, p: FlowProgress, x: Proposal, ctx: Pick<FlowContext, "danger"> = {}): string {
  const a = x.act;
  if (a.do === "travel") {
    const to = locationOf(flow, a.location);
    const loc = locationOf(flow, p.location), sc = sceneOf(loc, p.scene);
    const exit = [...(sc?.exits ?? []), ...(loc?.exits ?? [])].find((e) => e.location === a.location);
    const known = !!p.visited[a.location]?.length || !!to?.rest || flow.quests.some((q) => (p.quests[q.id] === "accepted" || p.quests[q.id] === "done") && q.to.includes(a.location));
    if (exit?.label) return known && to && !exit.label.includes(to.name) ? `${exit.label}: ${to.name}` : exit.label;
    return known && to ? `Travel to ${to.name}` : "Take the road on";
  }
  if (a.do === "scene") {
    const loc = locationOf(flow, a.location), s = sceneOf(loc, a.scene);
    if (!s) return x.title;
    const known = (p.visited[a.location] ?? []).includes(a.scene) || (!isAreaKey(a.scene) && !ctx.danger?.has(`${a.location}/${a.scene}`));
    if (known) return `Go to ${s.name}`;
    return isAreaKey(a.scene) ? `Explore on (area ${a.scene})` : `Somewhere new in ${loc?.name ?? "here"}`;
  }
  return x.title;
}

/**
 * What comes after the current segment. `danger`: an unsettled fight here (the web side deals the approach cards
 * for it first, so it isn't a story card).
 */
export function storyBeat(flow: AdventureFlow, p: FlowProgress, ctx: FlowContext): StoryBeat {
  const list = proposals(flow, p, ctx);
  const loc = locationOf(flow, p.location), sc = sceneOf(loc, p.scene);
  // a new chapter: straight on, it's the book's own turn of the page
  const chapter = list.find((x) => x.kind === "chapter");
  if (chapter) return { kind: "auto", option: { id: chapter.id, kind: "chapter", title: chapter.title, blurb: chapter.why, proposal: chapter } };
  // milestone levels: the party grows, then the story goes on
  const level = list.find((x) => x.kind === "level" && !(p.leveled ?? []).includes(x.id));
  if (level) return { kind: "auto", option: { id: level.id, kind: "level", title: level.title, blurb: level.why, proposal: level } };
  // a quest offered here: the party decides
  const quest = list.find((x) => x.kind === "quest" && x.act.do === "quest" && (() => { const q = flow.quests.find((y) => y.id === (x.act as { quest: string }).quest); return q && (!q.from.scene || q.from.scene === p.scene); })());
  if (quest && quest.act.do === "quest") {
    const q = flow.quests.find((y) => y.id === (quest.act as { quest: string }).quest)!;
    const asked = (p.asked ?? []).includes(q.id);
    return {
      kind: "choose", prompt: `${giverOf(q.giver)} has a job for you: ${q.name}.`,
      options: [
        { id: `take:${q.id}`, kind: "quest-take", title: "Take the job", blurb: asked ? q.summary : "Say yes, and see where it leads.", quest: q.id, proposal: quest },
        ...(!asked ? [{ id: `ask:${q.id}`, kind: "quest-ask" as const, title: "Ask more first", blurb: "Read the person: what aren't they telling you?", check: { skill: "insight" as Skill, dc: 12 }, quest: q.id }] : []),
        { id: `decline:${q.id}`, kind: "quest-decline", title: "Turn it down", blurb: q.side ? "Not your business. Others may pick it up." : "Walk away from it. The story may find you anyway.", quest: q.id },
      ],
    };
  }
  // where next: the scene's own ways on, then places close by, then travel
  // new places first; one way back at most (no wandering in circles)
  const been = (x: Proposal) => (x.act.do === "scene" ? (p.visited[x.act.location] ?? []).includes(x.act.scene) : x.act.do === "travel" ? !!p.visited[x.act.location]?.length : false);
  const all = list.filter((x) => x.kind === "scene" || x.kind === "travel");
  // the location first: its own unexplored places before the roads out (other than this scene's own exits)
  const own = new Set((sc?.exits ?? []).map((e) => e.location));
  const freshHere = all.some((x) => x.kind === "scene" && !been(x));
  const fresh = all.filter((x) => !been(x) && !(freshHere && x.kind === "travel" && x.act.do === "travel" && !own.has(x.act.location))), back = all.filter(been);
  const ways = [...fresh.slice(0, 3), ...back.slice(0, fresh.length >= 3 ? 0 : fresh.length ? 1 : 3)];
  const options: StoryOption[] = ways.map((x) => ({ id: x.id, kind: "go", title: wayTitle(flow, p, x, ctx), blurb: x.why, proposal: x }));
  // the same title twice ("somewhere new"): number them
  const count = new Map<string, number>();
  for (const o of options) count.set(o.title, (count.get(o.title) ?? 0) + 1);
  const nth = new Map<string, number>();
  for (const o of options) if ((count.get(o.title) ?? 0) > 1) { const n = (nth.get(o.title) ?? 0) + 1; nth.set(o.title, n); o.title = `${o.title} (${n})`; }
  // a closer look, once per scene that has something to find
  if (sc?.note && !(p.looked ?? []).includes(here(p))) options.push({ id: `look:${here(p)}`, kind: "look", title: "Look around", blurb: "Search the place and ask about. Something here may matter.", check: { skill: "investigation", dc: 12 } });
  if (!options.length) return { kind: "none" };
  // one way on and nothing to look at, or the way on clearly the story's (its own exit, far ahead of the rest):
  // the story carries the party through
  const top = ways[0], second = ways[1];
  if (options.length === 1 && top) return { kind: "auto", option: options[0]! };
  if (top && second && top.score - second.score >= 2 && top.kind === "travel" && !options.some((o) => o.kind === "look")) return { kind: "auto", option: options[0]! };
  return { kind: "choose", prompt: options.some((o) => o.kind === "go") ? "Where to now?" : "What now?", options };
}

export type StoryRoll = { name: string; d20: number; total: number; ok: boolean };
/** Take a story card: the new progress, what to tell the party, and the roll if there was one. */
export function takeStoryOption(flow: AdventureFlow, p: FlowProgress, o: StoryOption, party: { name: string; skills: Record<Skill, number> }[], rng: Rng, clue?: string): { progress: FlowProgress; note?: string; roll?: StoryRoll } {
  const log = (x: FlowProgress, text: string): FlowProgress => ({ ...x, log: [...x.log, { at: new Date().toISOString(), text }].slice(-200) });
  let roll: StoryRoll | undefined;
  if (o.check && party.length) {
    const who = party.reduce((a, b) => (b.skills[o.check!.skill] > a.skills[o.check!.skill] ? b : a));
    const d20 = rollDice("d20", rng), total = d20 + who.skills[o.check.skill];
    roll = { name: who.name, d20, total, ok: total >= o.check.dc };
  }
  // leaving a scene with nothing left in it settles it (its flags, quests and chapters)
  const leave = (x: FlowProgress) => (x.location && x.scene && !x.resolved.includes(here(x)) ? resolveScene(flow, x, x.location, x.scene).progress : x);
  switch (o.kind) {
    case "chapter": return { progress: o.proposal?.act.do === "chapter" ? startChapter(flow, p, o.proposal.act.chapter) : p };
    case "level": {
      const lv = o.proposal?.act.do === "level" ? o.proposal.act.level : undefined;
      return { progress: log({ ...p, leveled: [...(p.leveled ?? []), o.id] }, `Level ${lv}: the party levels up`), note: `You've grown: level up to ${lv} on your character sheet.` };
    }
    case "go": {
      const a = o.proposal!.act;
      if (a.do !== "scene" && a.do !== "travel") return { progress: p };
      return { progress: goTo(flow, leave(p), a.location, a.scene) };
    }
    case "quest-take": return { progress: setQuest(flow, p, o.quest!, "accepted"), note: `You take on the job: ${flow.quests.find((q) => q.id === o.quest)?.name}.` };
    case "quest-decline": return { progress: setQuest(flow, p, o.quest!, "declined"), note: "You turn it down." };
    case "quest-ask": {
      const q = flow.quests.find((x) => x.id === o.quest)!;
      const next = log({ ...p, asked: [...(p.asked ?? []), q.id] }, `Asked about ${q.name}: ${roll?.ok ? "learned more" : "learned little"}`);
      return { progress: next, note: roll?.ok ? `${q.summary}${q.reward ? ` The reward: ${q.reward}.` : ""}` : `${giverOf(q.giver)} doesn't give much away.`, ...(roll ? { roll } : {}) };
    }
    case "look": {
      const next = log({ ...p, looked: [...(p.looked ?? []), here(p)] }, `Looked around ${sceneOf(locationOf(flow, p.location), p.scene)?.name ?? "here"}: ${roll?.ok ? "found something" : "nothing"}`);
      return { progress: next, note: roll?.ok ? (clue ?? "You find something worth knowing.") : "You find nothing of note.", ...(roll ? { roll } : {}) };
    }
  }
}
