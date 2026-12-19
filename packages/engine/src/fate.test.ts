import { describe, expect, it } from "vitest";
import { FATE_TEMPLATES, fateTriggers, fireRevival, letItStand, narrate, normalizeFate, spendFate, templateOf } from "./fate.ts";
import { mulberry32 } from "./generator.ts";

const pc = (id: string, hp: number, deathFail = 0) => ({ id, name: id, hp, maxHp: 30, deathFail, deathOk: 0 });
const foe = (name: string, hp: number, threat: number) => ({ name, hp, threat });

describe("fate triggers", () => {
  it("a death, once, until that character lives again", () => {
    const { triggers } = fateTriggers([pc("Ana", 0, 3), pc("Bo", 20)], [foe("Ogre", 30, 13)], "e1");
    expect(triggers).toEqual([{ kind: "death", key: "death:Ana", character: "Ana", name: "Ana" }]);
    expect(fateTriggers([pc("Ana", 0, 3), pc("Bo", 20)], [foe("Ogre", 30, 13)], "e1", ["death:Ana"]).triggers).toEqual([]);
    // revived: the dismissal is dropped, so a later death is offered again
    expect(fateTriggers([pc("Ana", 5), pc("Bo", 20)], [], "e1", ["death:Ana"]).dismissed).toEqual([]);
  });
  it("a wipe coming: everyone down, or half down and outmatched", () => {
    const all = fateTriggers([pc("Ana", 0), pc("Bo", 0)], [foe("Ogre", 30, 13)], "e1").triggers;
    expect(all).toMatchObject([{ kind: "wipe", down: ["Ana", "Bo"], standing: [], foe: "Ogre" }]);
    expect(fateTriggers([pc("Ana", 0), pc("Bo", 10)], [foe("Ogre", 30, 13)], "e1").triggers[0]?.kind).toBe("wipe");
    expect(fateTriggers([pc("Ana", 0), pc("Bo", 25)], [foe("Ogre", 30, 13)], "e1").triggers).toEqual([]);
    expect(fateTriggers([pc("Ana", 0), pc("Bo", 0)], [foe("Ogre", 0, 13)], "e1").triggers).toEqual([]);
  });
});

describe("spending fate", () => {
  const death = { kind: "death" as const, key: "death:Ana", character: "Ana", name: "Ana" };
  it("costs budget, records it, and queues a revival", () => {
    let f = normalizeFate({}, "gentle");
    expect(f.budget).toBe(3);
    f = spendFate(f, "revival", death, "text");
    expect([f.budget, f.queue.length, f.history[0]!.kind, f.dismissed]).toEqual([2, 1, "revival", ["death:Ana"]]);
    expect(() => spendFate({ ...f, budget: 1 }, "back-up", death, "t")).toThrow(/Not enough fate/);
    const done = fireRevival(f, f.queue[0]!.id, "long-rest", "back");
    expect([done.queue.length, done.history.at(-1)!.kind]).toEqual([0, "revived-long-rest"]);
    expect(letItStand(normalizeFate({}), death).dismissed).toEqual(["death:Ana"]);
  });
});

describe("narration", () => {
  it("fills names and the foe, from the DM's own tellings when there are some", () => {
    const t = narrate("captured", { names: ["Ana", "Bo", "Cy"], foe: "the ogre" }, mulberry32(1));
    expect(t).toMatch(/Ana, Bo and Cy|the ogre/);
    expect(t).not.toMatch(/\{/);
    expect(narrate("stabilize", { name: "Ana" }, mulberry32(2), { stabilize: ["{name} lives."] })).toBe("Ana lives.");
    const first = narrate("rescue", { foe: "X" }, mulberry32(3));
    expect(templateOf("rescue", first)).toBeDefined();
    expect(narrate("rescue", { foe: "X" }, mulberry32(3), undefined, templateOf("rescue", first))).not.toBe(first);
  });
  it("every telling uses only known placeholders", () => {
    for (const list of Object.values(FATE_TEMPLATES)) for (const t of list) expect(t.replace(/\{(name|names|foe)\}/g, "")).not.toMatch(/[{}]/);
  });
});
