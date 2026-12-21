import { describe, expect, it } from "vitest";
import type { AdventureFlow, FlowScene, Skill } from "@cs/schema";
import { startProgress, type FlowProgress } from "./flow.ts";
import { storyBeat, takeStoryOption, wayTitle } from "./story.ts";
import { proposals } from "./flow.ts";
import { SKILLS } from "./derive.ts";

// an invented tale (no book data)
const sc = (key: string, name: string, links: string[] = [], more: Partial<FlowScene> = {}): FlowScene => ({ key, name, page: 1, readAloud: ["Words."], links, exits: [], sets: [], ...more });
const flow: AdventureFlow = {
  id: "test-tale", name: "Test Tale", source: { book: "PHB", page: 1 },
  start: { location: "road", scene: "road" },
  chapters: [{ id: "c1", name: "Chapter 1", page: 1, levels: [1, 2], goal: "Find the cave.", locations: ["road", "cave"], done: ["boss-down"] }],
  locations: [
    { id: "road", name: "Road", page: 1, chapter: "c1", intro: [], scenes: [sc("road", "Road", [], { note: "A hidden path leads off the road." })], exits: [{ location: "cave" }] },
    { id: "cave", name: "Cave", page: 2, chapter: "c1", intro: [], start: "1", scenes: [sc("1", "Mouth", ["2"]), sc("2", "Hall", ["1", "3"]), sc("3", "Lair", ["2"], { sets: ["boss-down"] })], exits: [{ location: "road" }] },
  ],
  quests: [{ id: "q", name: "Kill the boss", page: 1, giver: "Ana (the mayor)", from: { location: "road" }, to: ["cave"], requires: [], done: "boss-down", summary: "The boss hides in the cave's lair.", reward: "50 gp" }],
  flags: [{ id: "boss-down", name: "Boss down" }],
} as AdventureFlow;
const party = [{ name: "Ada", skills: Object.fromEntries(SKILLS.map((s) => [s, 2])) as Record<Skill, number> }];
const ctx = { partyLevel: 1 };

describe("the story director", () => {
  it("stops at a quest: take, ask (a roll, once), decline", () => {
    let p = startProgress(flow);
    const b = storyBeat(flow, p, ctx);
    expect(b.kind === "choose" && b.prompt).toBe("Ana has a job for you: Kill the boss.");
    const ask = b.kind === "choose" ? b.options.find((o) => o.kind === "quest-ask")! : undefined;
    const r = takeStoryOption(flow, p, ask!, party, () => 0.9); // d20 19 + 2
    expect(r.roll).toMatchObject({ name: "Ada", total: 21, ok: true });
    expect(r.note).toBe("The boss hides in the cave's lair. The reward: 50 gp.");
    p = r.progress;
    const again = storyBeat(flow, p, ctx);
    expect(again.kind === "choose" && again.options.map((o) => o.kind)).toEqual(["quest-take", "quest-decline"]);
    p = takeStoryOption(flow, p, again.kind === "choose" ? again.options[0]! : ask!, party, () => 0.5).progress;
    expect(p.quests.q).toBe("accepted");
  });
  it("then where to: a look around (once), the ways on; leaving settles the scene", () => {
    let p: FlowProgress = { ...startProgress(flow), quests: { q: "accepted" } };
    const b = storyBeat(flow, p, ctx);
    expect(b.kind === "choose" && b.options.map((o) => o.title)).toEqual(["Travel to Cave", "Look around"]);
    const look = takeStoryOption(flow, p, b.kind === "choose" ? b.options[1]! : (null as never), party, () => 0.9, "A hidden path leads off the road.");
    expect(look.note).toBe("A hidden path leads off the road.");
    p = look.progress;
    const after = storyBeat(flow, p, ctx);
    expect(after.kind).toBe("auto"); // one way on, nothing left to look at: the story carries on
    p = takeStoryOption(flow, p, after.kind === "auto" ? after.option : (null as never), party, () => 0.5).progress;
    expect([p.location, p.resolved]).toEqual(["cave", ["road/road"]]);
  });
  it("new places before old ones, one way back at most", () => {
    let p: FlowProgress = { ...startProgress(flow), quests: { q: "accepted" }, location: "cave", scene: "2", visited: { road: ["road"], cave: ["1", "2"] } };
    const b = storyBeat(flow, p, ctx);
    expect(b.kind === "choose" && b.options.map((o) => o.title)).toEqual(["Explore on (area 3)", "Go to Mouth"]); // an unvisited room keeps its name
    p = { ...p, leveled: [] };
    expect(storyBeat(flow, { ...p, flags: ["boss-down"] }, { partyLevel: 1, advancement: "milestone" })).toMatchObject({ kind: "auto", option: { kind: "level" } });
  });
  it("keeps unknown places' names from the party", () => {
    const p = startProgress(flow);
    const travel = proposals(flow, p, ctx).find((x) => x.id === "travel:cave")!;
    expect(wayTitle(flow, p, travel)).toBe("Take the road on");
    expect(wayTitle(flow, { ...p, quests: { q: "accepted" } }, travel)).toBe("Travel to Cave"); // the quest names it
  });
});
