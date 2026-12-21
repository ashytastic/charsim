import { describe, expect, it } from "vitest";
import type { Monster, Skill } from "@cs/schema";
import { applyFightStart, addCharacter, addMonsters, newCombat, nextTurn } from "./combat.ts";
import { approachOptions, fightStart, foeProfile, learnApproach, outcomeText, rollApproach, rollNotice, type ApproachPc } from "./approach.ts";
import { SKILLS } from "./derive.ts";

// invented creatures (no book data)
const mon = (id: string, more: Partial<Monster> = {}) => ({
  id, name: id[0]!.toUpperCase() + id.slice(1), size: "small", type: "humanoid", tags: ["goblinoid"], cr: 0.25,
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 }, saves: {}, skills: { stealth: 6 }, senses: { passivePerception: 9 },
  conditionImmunities: [], actions: [{ name: "Sling", text: "", attack: { kind: "ranged-weapon", toHit: 4, damage: [] } }], traits: [], reactions: [],
  hp: { average: 7, formula: "2d6" }, ac: [{ value: 13 }], ...more,
}) as unknown as Monster;
const snag = mon("snag");
const pc = (id: string, bonus: Partial<Record<Skill, number>>): ApproachPc => ({ id, name: id, skills: Object.fromEntries(SKILLS.map((s) => [s, bonus[s] ?? 0])) as Record<Skill, number>, passive: 10 + (bonus.perception ?? 0) });
const party = [pc("Ada", { stealth: 5, perception: 3 }), pc("Bo", { intimidation: 4, investigation: 2 })];

describe("approaches", () => {
  const foe = foeProfile([{ monster: snag, count: 3 }], 2);
  it("profiles the foes from their stat blocks", () => {
    expect(foe).toMatchObject({ count: 3, kind: "goblinoid", stealth: 6, passive: 9, fearless: false, ranged: 3 });
    expect(foe.nerve).toBe(12); // 11 − 1 (Wisdom) + 1 (CR 3 × 1/4) + 1 (they outnumber the party)
    expect(foeProfile([{ monster: mon("husk", { type: "undead", tags: [], abilities: { str: 10, dex: 8, con: 10, int: 3, wis: 6, cha: 5 } }), count: 2 }], 2).fearless).toBe(true);
  });
  it("offers investigate, sneak, taunt and fight, with odds; tried ones drop out", () => {
    const opts = approachOptions(foe, party);
    expect(opts.map((o) => o.id).sort()).toEqual(["fight", "intimidate", "investigate", "sneak"]);
    expect(opts.at(-1)!.id).toBe("fight");
    expect(opts.find((o) => o.id === "sneak")).toMatchObject({ group: true, dc: 9, success: ["slip-past", "strike-first"], failure: "ambushed" });
    expect(opts.find((o) => o.id === "investigate")!.dc).toBe(16);
    expect(approachOptions(foe, party, ["investigate"]).some((o) => o.id === "investigate")).toBe(false);
  });
  it("rolls: the best of the party, or everyone for a group check (half must succeed)", () => {
    const sneak = approachOptions(foe, party).find((o) => o.id === "sneak")!;
    const r = rollApproach(sneak, party, () => 0.3); // d20 7: Ada 12 ok, Bo 7 not: one of two is enough
    expect(r.rolls.map((x) => [x.name, x.total, x.ok])).toEqual([["Ada", 12, true], ["Bo", 7, false]]);
    expect(r.success).toBe(true);
    const taunt = approachOptions(foe, party).find((o) => o.id === "intimidate")!;
    expect(rollApproach(taunt, party, () => 0.3).rolls.map((x) => x.name)).toEqual(["Bo"]);
    expect(rollNotice(foe, party, () => 0.6)).toMatchObject({ dc: 16, noticed: true }); // d20 13 + 3 = 16
  });
  it("outcomes start the fight: surprise either way, advantage, softened by leniency", () => {
    expect(fightStart("strike-first", "gentle")).toMatchObject({ surprise: "foes" });
    expect(fightStart("ambushed", "off")).toMatchObject({ surprise: "party" });
    expect(fightStart("ambushed", "gentle")).toMatchObject({ edge: true });
    expect(fightStart("ambushed", "kind")).toEqual({});
    expect(fightStart("ambushed-hyped", "off")).toMatchObject({ surprise: "party", edge: true });
    expect(outcomeText("reveal", foe)).toMatch(/3 foes: Snag\. They all carry ranged weapons/);
  });
  it("learns which approaches the party likes", () => {
    let w = learnApproach({}, ["sneak", "intimidate", "fight"], "intimidate");
    expect(w).toEqual({ sneak: -0.05, intimidate: 0.15 });
    for (let i = 0; i < 30; i++) w = learnApproach(w, ["intimidate"], "intimidate");
    expect(w.intimidate).toBe(2);
  });
  it("surprised creatures lose their first turn; advantage ends after round 1", () => {
    let s = addMonsters(newCombat(), [{ monster: "snag", count: 1 }], new Map([["snag", snag]]), () => 0.5);
    s = addCharacter(s, { id: "c1", name: "Ada", dex: 2, init: 1 });
    s = applyFightStart(s, { surprise: "foes", edge: true });
    s = nextTurn(s, () => 0.5);
    expect(s.combatants.find((c) => c.uid === s.active)!.name).toBe("Ada"); // the goblin (higher init) was skipped
    expect(s.log!.at(-1)).toBe("Snag is surprised and loses its first turn");
    s = nextTurn(s, () => 0.5);
    expect([s.round, s.combatants.some((c) => c.surprised || c.edge)]).toEqual([2, false]);
  });
});
