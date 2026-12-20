import { describe, expect, it } from "vitest";
import type { AdventureFlow } from "@cs/schema";
import { endFight, goTo, isAreaKey, learn, mapSheets, nearOnMap, normalizeProgress, proposals, resolveScene, sceneForArea, setQuest, startChapter, startProgress } from "./flow.ts";

// an invented adventure (no book content in this public repo)
const sc = (key: string, name: string, links: string[] = [], extra = {}) => ({ key, name, page: 1, readAloud: [`You see ${name}.`], links, exits: [], sets: [], ...extra });
const flow: AdventureFlow = {
  id: "test-tale", name: "Test Tale", source: { book: "PHB", page: 1 },
  start: { location: "road", scene: "road" },
  chapters: [
    { id: "c1", name: "Chapter 1", page: 1, levels: [1, 2], goal: "Find the cave.", locations: ["road", "cave"], done: ["boss-down"], next: "c2" },
    { id: "c2", name: "Chapter 2", page: 2, levels: [2, 3], goal: "Go home.", locations: ["town"], done: ["home"] },
  ],
  locations: [
    { id: "road", name: "Road", page: 1, chapter: "c1", intro: [], scenes: [sc("road", "Road", [], { sets: ["ambushed"] })], exits: [{ location: "cave" }, { location: "town", requires: ["boss-down"] }] },
    { id: "cave", name: "Cave", page: 2, chapter: "c1", intro: [], start: "1", scenes: [sc("1", "Mouth", ["2"]), sc("2", "Hall", ["1", "3"]), sc("3", "Lair", ["2"], { sets: ["boss-down"] }), sc("4", "Pit")], exits: [{ location: "road" }] },
    { id: "town", name: "Town", page: 3, chapter: "c2", intro: [], rest: true, scenes: [sc("inn", "Inn", [], { rest: true }), sc("temple", "Temple", [], { holy: true })], exits: [] },
  ],
  quests: [{ id: "q", name: "Kill the boss", page: 1, giver: "Ana", from: { location: "road" }, to: ["cave"], requires: [], done: "boss-down", summary: "Go." }],
  flags: [{ id: "ambushed", name: "Ambushed" }, { id: "boss-down", name: "Boss down" }, { id: "home", name: "Home" }],
};

describe("flow", () => {
  it("starts at the start, offers the quest and the road's resolution", () => {
    const p = startProgress(flow);
    expect([p.location, p.scene, p.chapter]).toEqual(["road", "road", "c1"]);
    const ids = proposals(flow, p, { partyLevel: 1 }).map((x) => x.id);
    expect(ids).toContain("quest:q");
    expect(ids).toContain("resolve:road/road");
    expect(ids).toContain("travel:cave");
    expect(ids).not.toContain("travel:town"); // needs the boss down
  });
  it("moves through linked scenes, resolves flags, finishes quests and the chapter", () => {
    let p = setQuest(flow, startProgress(flow), "q", "accepted");
    const travel = proposals(flow, p, { partyLevel: 1 }).find((x) => x.id === "travel:cave")!;
    expect(travel.why).toMatch(/Kill the boss/);
    p = goTo(flow, p, "cave");
    expect(p.scene).toBe("1");
    const next = proposals(flow, p, { partyLevel: 1 }).filter((x) => x.kind === "scene");
    expect(next[0]!.id).toBe("scene:cave/2"); // linked beats unlinked
    p = goTo(flow, p, "cave", "3");
    const r = resolveScene(flow, p, "cave", "3");
    expect([r.flags, r.quests, r.chapterDone]).toEqual([["boss-down"], ["q"], "c1"]);
    const after = proposals(flow, r.progress, { partyLevel: 1, advancement: "milestone" });
    expect(after[0]!.id).toBe("chapter:c2");
    expect(after.map((x) => x.id)).toContain("level:2");
    p = startChapter(flow, r.progress, "c2");
    expect(proposals(flow, p, { partyLevel: 1, advancement: "milestone" }).map((x) => x.id)).toContain("level:2");
    expect(proposals(flow, p, { partyLevel: 2, advancement: "milestone" }).map((x) => x.id)).not.toContain("level:3");
  });
  it("a scene's own way out outranks the unexplored areas around it", () => {
    const cave = flow.locations.find((l) => l.id === "cave")!;
    const withDoor: AdventureFlow = { ...flow, locations: flow.locations.map((l) => (l === cave ? { ...l, scenes: l.scenes.map((s) => (s.key === "4" ? { ...s, exits: [{ location: "town", label: "Climb out" }] } : s)) } : l)) };
    const p = goTo(withDoor, startProgress(withDoor), "cave", "4");
    const xs = proposals(withDoor, p, { partyLevel: 1 });
    const out = xs.find((x) => x.id === "travel:town")!;
    expect(out.title).toBe("Climb out: Town"); // an unvisited place the scene itself leads to
    expect(xs.indexOf(out)).toBeLessThan(xs.findIndex((x) => x.kind === "scene"));
  });

  it("once a scene is played, its way out leads even back to a place already visited", () => {
    const cave = flow.locations.find((l) => l.id === "cave")!;
    const withDoor: AdventureFlow = { ...flow, locations: flow.locations.map((l) => (l === cave ? { ...l, scenes: l.scenes.map((s) => (s.key === "4" ? { ...s, exits: [{ location: "road", label: "Back up" }] } : s)) } : l)) };
    let p = goTo(withDoor, startProgress(withDoor), "cave", "4"); // the road was the start: visited
    const before = proposals(withDoor, p, { partyLevel: 1 });
    expect(before.findIndex((x) => x.id === "travel:road")).toBeGreaterThan(before.findIndex((x) => x.kind === "scene"));
    p = resolveScene(withDoor, p, "cave", "4").progress;
    expect(proposals(withDoor, p, { partyLevel: 1 })[0]!.id).toBe("travel:road");
  });
  it("offers fate beats for queued revivals in safe and holy places", () => {
    let p = goTo(flow, startProgress(flow), "town", "temple");
    const ids = proposals(flow, p, { partyLevel: 2, revivals: 1 }).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(["beat:long-rest", "beat:holy-place"]));
    p = goTo(flow, p, "town", "inn");
    expect(proposals(flow, p, { partyLevel: 2 }).map((x) => x.id)).not.toContain("beat:long-rest");
  });
  it("learns from the DM: dismissed proposals go, weights move within bounds", () => {
    const p = startProgress(flow);
    const x = proposals(flow, p, { partyLevel: 1 }).find((y) => y.kind === "travel")!;
    let q = learn(p, x, false);
    expect(proposals(flow, q, { partyLevel: 1 }).map((y) => y.id)).not.toContain(x.id);
    expect(q.weights.travel).toBe(0.95);
    for (let i = 0; i < 30; i++) q = learn(q, x, true);
    expect(q.weights.travel).toBe(1.5);
    expect(normalizeProgress({ adventure: "other" }, flow).location).toBe("road");
  });
  it("a won fight resolves its scene; a fight that ends otherwise is only logged", () => {
    const p = setQuest(flow, goTo(flow, startProgress(flow), "cave", "3"), "q", "accepted");
    const lost = endFight(flow, p, { location: "cave", scene: "3" }, "Lair fight", false);
    expect(lost.progress.resolved).not.toContain("cave/3");
    expect(lost.progress.log.at(-1)!.text).toBe("Fight ended: Lair fight");
    const won = endFight(flow, p, { location: "cave", scene: "3" }, "Lair fight", true);
    expect(won.progress.resolved).toContain("cave/3");
    expect(won.flags).toEqual(["boss-down"]);
    expect(won.quests).toEqual(["q"]);
    expect(won.chapterDone).toBe("c1");
    expect(won.progress.log.map((l) => l.text)).toContain("Fight won: Lair fight");
  });
  it("map pins: nearest areas on the map, and they stand in when the text gives no ways on", () => {
    const cave = flow.locations.find((l) => l.id === "cave")!;
    const mapped: AdventureFlow = { ...flow, locations: flow.locations.map((l) => (l.id !== "cave" ? l : {
      ...l, scenes: l.scenes.map((x) => (x.key === "4" ? x : { ...x, links: [] })),
      map: { map: "cave", pins: [{ scene: "1", x: 0.1, y: 0.1 }, { scene: "2", x: 0.5, y: 0.5 }, { scene: "3", x: 0.9, y: 0.9 }, { scene: "4", x: 0.15, y: 0.1 }, { scene: "3", x: 0.12, y: 0.2 }] },
    })) };
    const loc = mapped.locations.find((l) => l.id === "cave")!;
    expect(nearOnMap(loc, "1")).toEqual(["4", "3", "2"]); // 3 is printed twice: its nearer label counts
    expect(nearOnMap(cave, "1")).toEqual([]); // no map
    const p = goTo(mapped, startProgress(mapped), "cave", "1");
    const near = proposals(mapped, p, { partyLevel: 1 }).filter((x) => x.kind === "scene");
    expect(near.slice(0, 2).map((x) => x.id).sort()).toEqual(["scene:cave/3", "scene:cave/4"]);
    expect(near[0]!.why).toMatch(/Close by on the map/);
  });
  it("map sheets: nearest areas on the scene's own sheet (floors)", () => {
    const cave = flow.locations.find((l) => l.id === "cave")!;
    const floors = { ...cave, map: { map: "cave-1", pins: [{ scene: "1", x: 0.1, y: 0.1 }, { scene: "2", x: 0.9, y: 0.9 }] },
      sheets: [{ map: "cave-2", pins: [{ scene: "3", x: 0.1, y: 0.1 }, { scene: "4", x: 0.12, y: 0.12 }] }] };
    expect(mapSheets(floors).map((m) => m.map)).toEqual(["cave-1", "cave-2"]);
    expect(mapSheets(cave)).toEqual([]);
    expect(nearOnMap(floors, "3")).toEqual(["4"]); // 1 is as close on paper, but on the other floor
    expect(nearOnMap(floors, "1")).toEqual(["2"]);
  });
  it("matches unkeyed encounters to scenes by listed name, name, or the name before a colon", () => {
    const town = { ...flow.locations.find((l) => l.id === "town")!, scenes: [sc("inn", "Inn"), sc("temple", "Temple", [], { areas: ["Mob at the doors"] })] };
    expect(sceneForArea(town, { name: "Inn" })?.key).toBe("inn");
    expect(sceneForArea(town, { name: "Inn: the brawl" })?.key).toBe("inn");
    expect(sceneForArea(town, { name: "mob at the doors" })?.key).toBe("temple");
    expect(sceneForArea(town, { name: "Market" })).toBeUndefined();
    expect(sceneForArea(town, { key: "inn", name: "Whatever" })?.key).toBe("inn");
    const cave = flow.locations.find((l) => l.id === "cave")!;
    expect(sceneForArea(cave, { key: "2B", name: "Alcove" })?.key).toBe("2"); // a sub-area falls back to its room
    expect(sceneForArea(cave, { key: "9", name: "Nowhere" })).toBeUndefined();
  });
  it("tells keyed map areas from named scenes", () => {
    for (const k of ["12", "4C", "Z2", "C16A", "X34"]) expect(isAreaKey(k)).toBe(true);
    for (const k of ["arrival", "side-quests", "spring", "villain-x"]) expect(isAreaKey(k)).toBe(false);
  });
});
