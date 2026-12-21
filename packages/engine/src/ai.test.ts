import { describe, expect, it } from "vitest";
import type { Monster, StatEntry } from "@cs/schema";
import { areaOf, attackMode, describeTactics, fightsAtRange, hitChance, learnFromDismiss, learnTactics, legendaryUse, planLegendary, planTurn, saveChance, tacticsFor, type Unit } from "./ai.ts";
import { blankGrid, distanceFt } from "./grid.ts";

// Invented creatures (app/ is public: no book text here).
const melee = (name: string, toHit: number, average: number, dice: string, reach = 5): StatEntry => ({
  name, text: `Melee Weapon Attack: +${toHit} to hit, reach ${reach} ft., one target. Hit: ${average} (${dice}) slashing damage.`,
  attack: { kind: "melee-weapon", toHit, reach, target: "one target", damage: [{ average, dice, type: "slashing" }] },
}) as StatEntry;
const ranged = (name: string, toHit: number, average: number, dice: string, normal: number, long: number): StatEntry => ({
  name, text: `Ranged Weapon Attack: +${toHit} to hit, range ${normal}/${long} ft., one target. Hit: ${average} (${dice}) piercing damage.`,
  attack: { kind: "ranged-weapon", toHit, range: { normal, long }, target: "one target", damage: [{ average, dice, type: "piercing" }] },
}) as StatEntry;
const mon = (name: string, actions: StatEntry[], more: Partial<Monster> = {}): Monster => ({
  id: name.toLowerCase(), name, size: "medium", type: "monstrosity", tags: [], alignment: "unaligned", ac: [{ value: 13 }], hp: { average: 40 },
  speed: { walk: 30 }, abilities: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 8 }, saves: {}, skills: {}, vulnerabilities: [], resistances: [], immunities: [],
  conditionImmunities: [], senses: { passivePerception: 10 }, languages: "—", cr: 2, xp: 450, traits: [], actions, reactions: [], ...more,
}) as unknown as Monster;

const brute = mon("Brute", [melee("Cleaver", 5, 9, "1d12+3")]);
const archer = mon("Archer", [ranged("Longbow", 5, 7, "1d8+3", 150, 600), melee("Knife", 5, 5, "1d4+3")]);
const drake = mon("Drake", [
  { name: "Multiattack", text: "The drake makes two claw attacks." } as StatEntry,
  melee("Claw", 4, 6, "1d8+2"),
  { name: "Fire Breath", text: "The drake exhales fire in a 15-foot cone. Each creature in that area must make a DC 13 Dexterity saving throw, taking 22 (4d10) fire damage on a failed save, or half as much damage on a successful one.",
    usage: { recharge: 5 }, save: { ability: "dex", dc: 13, damage: [{ average: 22, dice: "4d10", type: "fire" }], half: true } } as unknown as StatEntry,
]);

const U = (uid: string, x: number, y: number, more: Partial<Unit> = {}): Unit =>
  ({ uid, name: uid, x, y, size: "medium", side: "party", pc: true, hp: 30, maxHp: 30, ac: 15, speeds: { walk: 30 }, ...more });
const M = (uid: string, x: number, y: number, more: Partial<Unit> = {}): Unit => U(uid, x, y, { side: "monster", pc: false, hp: 40, maxHp: 40, ac: 13, ...more });
const g = blankGrid(20, 20);

describe("odds", () => {
  it("hit and save chances", () => {
    expect(hitChance(5, 15)).toBeCloseTo(0.55);
    expect(hitChance(5, 15, "advantage")).toBeCloseTo(0.7975);
    expect(hitChance(5, 15, "disadvantage")).toBeCloseTo(0.3025);
    expect(hitChance(20, 10)).toBe(0.95); // a natural 1 still misses
    expect(saveChance(13, 2)).toBeCloseTo(0.5);
  });
  it("conditions and distance set advantage", () => {
    expect(attackMode({}, { conditions: ["prone"] }, 5)).toBe("advantage");
    expect(attackMode({}, { conditions: ["prone"] }, 30)).toBe("disadvantage");
    expect(attackMode({ conditions: ["poisoned"] }, { conditions: ["restrained"] }, 5)).toBe("normal");
    expect(attackMode({}, {}, 100, true)).toBe("disadvantage");
  });
  it("reads areas from the text", () => {
    expect(areaOf("exhales fire in a 15-foot cone")).toEqual({ shape: "cone", length: 15 });
    expect(areaOf("in a 60-foot line that is 5 feet wide")).toEqual({ shape: "line", length: 60, width: 5 });
    expect(areaOf("Each creature within 10 feet of the beast must succeed")).toEqual({ shape: "aura", radius: 10, choice: false });
    expect(areaOf("Each creature of the beast's choice that is within 60 feet of it")).toMatchObject({ shape: "aura", radius: 60, choice: true });
  });
});

describe("planTurn", () => {
  it("a brute closes in and hits the easier target", () => {
    const units = [M("b", 0, 0), U("fighter", 5, 0, { ac: 18 }), U("wizard", 5, 3, { ac: 11, hp: 20, maxHp: 20 })];
    const p = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(p.kind).toBe("attack");
    expect(p.attacks).toEqual([expect.objectContaining({ entry: "Cleaver", target: "wizard" })]);
    expect(p.move!.cost).toBeLessThanOrEqual(30);
    expect(distanceFt({ x: p.move!.to[0], y: p.move!.to[1], size: "medium" }, units[2]!)).toBe(5);
  });
  it("spreads damage instead of dropping a character, unless leniency is off", () => {
    const units = [M("b", 3, 1), U("fighter", 4, 0, { ac: 15 }), U("wizard", 4, 2, { ac: 11, hp: 4, maxHp: 20 })];
    expect(planTurn({ grid: g, units, me: "b", monster: brute }).attacks[0]!.target).toBe("fighter");
    expect(planTurn({ grid: g, units, me: "b", monster: brute, leniency: "off" }).attacks[0]!.target).toBe("wizard");
  });
  it("leaves a downed character alone", () => {
    const units = [M("b", 3, 1), U("wizard", 4, 1, { hp: 0 }), U("fighter", 9, 1)];
    const p = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(p.attacks.map((a) => a.target)).toEqual(["fighter"]);
    expect(p.why.join(" ")).toMatch(/wizard is down/);
  });
  it("an archer shoots from where it stands instead of walking into melee", () => {
    const units = [M("a", 0, 0), U("fighter", 8, 0)];
    const p = planTurn({ grid: g, units, me: "a", monster: archer });
    expect(p.attacks[0]!.entry).toBe("Longbow");
    const at = p.move ? { x: p.move.to[0], y: p.move.to[1] } : { x: 0, y: 0 };
    expect(distanceFt({ ...at, size: "medium" }, units[1]!)).toBeGreaterThan(5);
  });
  it("Dashes when nothing is in reach", () => {
    const units = [M("b", 0, 0), U("fighter", 19, 19)];
    const p = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(p.kind).toBe("dash");
    expect(p.move!.cost).toBe(60);
    expect(p.move!.dash).toBe(true);
  });
  it("Multiattack spreads its claws over targets with the planned count", () => {
    const units = [M("d", 5, 5, { size: "large" }), U("fighter", 7, 5, { ac: 16 })];
    const p = planTurn({ grid: g, units, me: "d", monster: drake, spent: ["Fire Breath"] });
    expect(p.attacks.map((a) => a.entry)).toEqual(["Claw", "Claw"]);
    expect(p.summary).toMatch(/^Multiattack/);
  });
  it("breathes on a group, and holds back while the party is struggling under kind leniency", () => {
    const units = [M("d", 2, 5), U("p1", 4, 4), U("p2", 4, 5), U("p3", 4, 6)];
    const p = planTurn({ grid: g, units, me: "d", monster: drake });
    expect(p.kind).toBe("area");
    expect(p.area!.targets.length).toBeGreaterThanOrEqual(2);
    const down = [...units, U("p4", 15, 15, { hp: 0 })];
    const k = planTurn({ grid: g, units: down, me: "d", monster: drake, leniency: "kind" });
    expect(k.kind).toBe("attack");
  });
  it("flees when the fight is lost", () => {
    const units = [M("b", 5, 5, { hp: 6 }), U("fighter", 6, 5), U("cleric", 4, 5)];
    const p = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(p.kind).toBe("flee");
    expect(p.move!.disengage).toBe(true);
    expect(p.move!.cost).toBeLessThanOrEqual(30);
    const mindless = planTurn({ grid: g, units, me: "b", monster: { ...brute, type: "undead" } as Monster });
    expect(mindless.kind).toBe("attack");
  });
});

describe("learning and the back line", () => {
  it("tells who fights from the back", () => {
    expect(fightsAtRange(archer)).toBe(true);
    expect(fightsAtRange(brute)).toBe(false);
    const caster = mon("Hedge Mage", [melee("Staff", 3, 3, "1d6")], { traits: [{ name: "Spellcasting", text: "It is a spellcaster." } as StatEntry] });
    expect(fightsAtRange(caster)).toBe(true);
  });
  it("learnTactics steps toward the DM's pick, within bounds; the proposal itself changes nothing", () => {
    expect(learnTactics({}, { approach: 1, distance: 0 }, { approach: 0, distance: 1 })).toEqual({ approach: 1, distance: -1 });
    expect(learnTactics({ focus: 5.5 }, { focus: 1 }, { focus: 0 })).toEqual({ focus: 6 });
    expect(learnTactics({ area: 0.5 }, { area: 1 }, { area: 1 })).toEqual({ area: 0.5 });
    expect(describeTactics({ backline: 0.9, risk: -0.05 })).toEqual(["go for the archers and casters (+0.9)"]);
  });
  it("offers alternatives as full turns with features", () => {
    const units = [M("b", 0, 0), U("fighter", 5, 0, { ac: 18 }), U("wizard", 5, 3, { ac: 11, back: true })];
    const p = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(p.features.approach).toBeGreaterThan(0);
    expect(p.alternatives.length).toBeGreaterThan(0);
    for (const a of p.alternatives) expect(a.summary).not.toBe(p.summary);
  });
  it("the DM's picks change its mind: taught to leave the back line alone, the brute goes for the fighter", () => {
    // the wizard is easier to hit (AC 11 vs 18): untaught, the brute swings at the wizard
    const units = [M("b", 0, 0), U("fighter", 4, 0, { ac: 18 }), U("wizard", 4, 2, { ac: 11, back: true })];
    const before = planTurn({ grid: g, units, me: "b", monster: brute });
    expect(before.attacks[0]!.target).toBe("wizard");
    const p = planTurn({ grid: g, units, me: "b", monster: brute, tactics: { backline: -5 } });
    expect(p.attacks[0]!.target).toBe("fighter");
    expect(p.why.some((w) => /earlier picks changed its mind/.test(w))).toBe(true);
  });
});

describe("archers keep behind their melee allies", () => {
  it("an archer that stands in front of its brute steps back behind it and shoots", () => {
    // party to the east at x=14; the brute holds x=6, the archer stands ahead of it at x=8
    const units = [M("a", 8, 5), M("b", 6, 5), U("fighter", 14, 5), U("cleric", 14, 7)];
    const p = planTurn({ grid: g, units, me: "a", monster: archer });
    expect(p.attacks[0]?.entry).toBe("Longbow");
    expect(p.move?.to[0]).toBeLessThanOrEqual(5); // at least 5 ft behind the brute's line
    expect(p.why.some((w) => /behind its allies in melee/.test(w))).toBe(true);
  });
  it("with no melee ally there's no line to keep behind", () => {
    const p = planTurn({ grid: g, units: [M("a", 8, 5), U("fighter", 14, 5)], me: "a", monster: archer });
    expect(p.why.some((w) => /behind its allies/.test(w))).toBe(false);
  });
});

describe("dismissals and per-kind weights", () => {
  it("a dismissal with a reason nudges the weights half a pick's step", () => {
    const p = { approach: 1, risk: 1.2, exposed: 2, distance: 0, focus: 0, backline: 1 };
    const r = learnFromDismiss({}, "reckless", p);
    expect(r.risk).toBeLessThan(0);
    expect(r.exposed).toBe(-0.5);
    expect(r.approach).toBeLessThan(0);
    expect(learnFromDismiss({}, "timid", p)).toMatchObject({ approach: 0.25 });
    expect(learnFromDismiss({}, "target", p)).toEqual({ focus: 0.5, backline: -0.5 });
    expect(learnFromDismiss({}, "spell", { spell: 1, area: 1 })).toEqual({ spell: -0.5, area: -0.5 });
  });
  it("a monster plays by the campaign's weights plus its own kind's", () => {
    expect(tacticsFor({ focus: 1, risk: -1 }, { focus: 0.5, risk: 1 })).toEqual({ focus: 1.5 });
    expect(tacticsFor(undefined, { area: 2 })).toEqual({ area: 2 });
  });
});

describe("legendary actions", () => {
  const wyrm = mon("Wyrm", [melee("Bite", 9, 17, "2d10+6", 10), melee("Tail", 9, 15, "2d8+6", 15)], {
    legendary: { count: 3, text: "", actions: [
      { name: "Sense", text: "The wyrm makes a Wisdom (Perception) check." } as StatEntry,
      { name: "Tail Attack", text: "The wyrm makes a tail attack." } as StatEntry,
      { name: "Sweep", text: "The wyrm beats its wings. Each creature within 10 feet of it must succeed on a DC 17 Dexterity saving throw or take 13 (2d6 + 6) bludgeoning damage.",
        usage: { cost: 2 }, save: { ability: "dex", dc: 17, damage: [{ average: 13, dice: "2d6+6", type: "bludgeoning" }], half: false } } as unknown as StatEntry,
    ] },
  });
  it("finds the action a legendary action names", () => {
    expect(legendaryUse(wyrm, wyrm.legendary!.actions[1]!)?.name).toBe("Tail");
    expect(legendaryUse(wyrm, wyrm.legendary!.actions[0]!)).toBeUndefined();
  });
  it("swings its tail at a hero in reach, without moving", () => {
    const units = [M("w", 5, 5), U("hero", 5, 8)]; // 15 ft away: only the tail reaches
    const c = planLegendary({ grid: g, units, me: "w", monster: wyrm, left: 3 })!;
    expect(c.legendary).toBe("Tail Attack");
    expect(c.attacks.map((a) => [a.entry, a.target])).toEqual([["Tail", "hero"]]);
  });
  it("spends two actions on a sweep when it catches several heroes, and nothing when no one is near", () => {
    const crowd = [M("w", 5, 5), U("a", 4, 5), U("b", 6, 5), U("c", 5, 4), U("d", 5, 6)];
    expect(planLegendary({ grid: g, units: crowd, me: "w", monster: wyrm, left: 3 })!.legendary).toBe("Sweep");
    expect(planLegendary({ grid: g, units: crowd, me: "w", monster: wyrm, left: 1 })!.legendary).toBe("Tail Attack");
    expect(planLegendary({ grid: g, units: [M("w", 5, 5), U("far", 15, 15)], me: "w", monster: wyrm, left: 3 })).toBeUndefined();
  });
});
