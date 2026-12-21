import { describe, expect, it } from "vitest";
import type { Lair, Monster } from "@cs/schema";
import {
  addCharacter, addLair, addMonsters, applyCombatEvent, monsterTestBonus, rollMonsterTest, lairChoices, lairsInFight, pickLair, useLair, rollDamage, rollMonsterAttack, useAbility, combatOrder, damageCombatant, foesStanding, healCombatant, newCombat, nextTurn, previousTurn, removeCombatant, updateCombatant,
} from "./combat.ts";
import { mulberry32 } from "./generator.ts";

// stand-ins with only the fields the tracker reads (no book data)
const mon = (id: string, dex: number, hp: number, formula: string, ac: number) =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), abilities: { str: 10, dex, con: 10, int: 10, wis: 10, cha: 10 }, hp: { average: hp, formula }, ac: [{ value: ac }] }) as unknown as Monster;
const monsters = new Map([["goblin", mon("goblin", 14, 7, "2d6", 15)], ["ogre", mon("ogre", 8, 59, "7d10 + 21", 11)]]);
const wyrm = {
  ...mon("wyrm", 10, 200, "16d12+96", 18),
  traits: [{ name: "Legendary Resistance", text: "", usage: { perDay: 3 } }],
  actions: [{ name: "Breath", text: "", usage: { recharge: 5 } }, { name: "Bite", text: "" }],
  reactions: [],
  legendary: { count: 3, text: "", actions: [{ name: "Wing", text: "", usage: { cost: 2 } }] },
} as unknown as Monster;
for (const m of monsters.values()) Object.assign(m, { traits: [], actions: [], reactions: [] });
monsters.set("wyrm", wyrm);

describe("combat tracker", () => {
  it("adds numbered monsters with rolled initiative and average or rolled hit points", () => {
    const s = addMonsters(newCombat(), [{ monster: "goblin", count: 3 }, { monster: "ogre", count: 1 }], monsters, mulberry32(1));
    expect(s.combatants.map((c) => c.name)).toEqual(["Goblin 1", "Goblin 2", "Goblin 3", "Ogre"]);
    for (const c of s.combatants) expect(c.init! - c.dex).toBeGreaterThanOrEqual(1);
    expect(s.combatants.map((c) => [c.hp, c.ac])).toEqual([[7, 15], [7, 15], [7, 15], [59, 11]]);
    const more = addMonsters(s, [{ monster: "goblin", count: 1 }], monsters, mulberry32(2));
    expect(more.combatants.at(-1)!.name).toBe("Goblin 4");
    const rolled = addMonsters(newCombat("roll"), [{ monster: "ogre", count: 20 }], monsters, mulberry32(3));
    for (const c of rolled.combatants) { expect(c.hp).toBeGreaterThanOrEqual(28); expect(c.hp).toBeLessThanOrEqual(91); }
    expect(new Set(rolled.combatants.map((c) => c.hp)).size).toBeGreaterThan(1);
  });

  it("uses an adventure's printed names and hit points", () => {
    const s = addMonsters(newCombat(), [{ monster: "goblin", count: 1, name: "Yeemik", hp: 12 }, { monster: "goblin", count: 2 }], monsters, mulberry32(1));
    expect(s.combatants.map((c) => [c.name, c.hp, c.maxHp])).toEqual([["Yeemik", 12, 12], ["Goblin 1", 7, 7], ["Goblin 2", 7, 7]]);
  });

  it("orders by initiative, then Dexterity, then characters first; turns wrap into a new round and skip the fallen", () => {
    let s = newCombat();
    s = addCharacter(s, { id: "p1", name: "Bruenor", dex: 0, init: 12 });
    s = addCharacter(s, { id: "p1", name: "Bruenor", dex: 0, init: 12 });
    s = addMonsters(s, [{ monster: "goblin", count: 2 }], monsters, mulberry32(4));
    const [g1, g2] = s.combatants.filter((c) => c.kind === "monster");
    s = updateCombatant(s, g1!.uid, (c) => ({ ...c, init: 15 }));
    s = updateCombatant(s, g2!.uid, (c) => ({ ...c, init: 12, dex: 0 }));
    expect(s.combatants.length).toBe(3);
    expect(combatOrder(s).map((c) => c.name)).toEqual(["Goblin 1", "Bruenor", "Goblin 2"]);
    s = nextTurn(s);
    expect([s.round, combatOrder(s).find((c) => c.uid === s.active)!.name]).toEqual([1, "Goblin 1"]);
    s = updateCombatant(s, combatOrder(s)[1]!.uid, (c) => ({ ...c, out: true }));
    s = nextTurn(s);
    expect(combatOrder(s).find((c) => c.uid === s.active)!.name).toBe("Goblin 2");
    s = nextTurn(s);
    expect([s.round, combatOrder(s).find((c) => c.uid === s.active)!.name]).toEqual([2, "Goblin 1"]);
    s = previousTurn(s);
    expect([s.round, combatOrder(s).find((c) => c.uid === s.active)!.name]).toEqual([1, "Goblin 2"]);
    s = removeCombatant(s, s.active!);
    expect(combatOrder(s).find((c) => c.uid === s.active)?.name).toBe("Goblin 1");
  });

  it("counts the foes still standing: not out, above 0 hit points", () => {
    let s = addCharacter(addMonsters(newCombat(), [{ monster: "goblin", count: 3 }], monsters, mulberry32(1)), { id: "pc", name: "Pc", dex: 2 });
    expect(foesStanding(s).length).toBe(3);
    const [g1, g2] = s.combatants.filter((c) => c.kind === "monster");
    s = updateCombatant(s, g1!.uid, (c) => damageCombatant(c, 50));
    s = updateCombatant(s, g2!.uid, (c) => ({ ...c, out: true }));
    expect(foesStanding(s).map((c) => c.name)).toEqual(["Goblin 3"]);
  });
  it("damage takes temporary hit points first and stops at 0; healing stops at the maximum", () => {
    const g = { uid: "x", kind: "monster" as const, name: "G", dex: 2, hp: 7, maxHp: 7, temp: 3, conditions: [] };
    expect(damageCombatant(g, 5)).toMatchObject({ hp: 5, temp: undefined });
    expect(damageCombatant(g, 20).hp).toBe(0);
    expect(healCombatant({ ...g, hp: 2 }, 10).hp).toBe(7);
  });

  it("legendary actions return and recharges roll at the start of the monster's turn; lair acts on 20, losing ties", () => {
    let s = addMonsters(newCombat(), [{ monster: "wyrm", count: 1 }], monsters, mulberry32(5));
    s = addCharacter(s, { id: "p", name: "Hero", dex: 3, init: 20 });
    s = addLair(s);
    const w = s.combatants[0]!;
    expect([w.legendary, w.resist, w.recharge]).toEqual([{ max: 3, used: 0 }, { max: 3, used: 0 }, { Breath: 5 }]);
    s = updateCombatant(s, w.uid, (c) => ({ ...c, init: 20 }));
    expect(combatOrder(s).map((c) => c.kind)).toEqual(["pc", "monster", "lair"]);
    s = updateCombatant(s, w.uid, (c) => useAbility(useAbility(c, "Breath"), "Wing", 2));
    expect(s.combatants[0]).toMatchObject({ spent: ["Breath"], legendary: { used: 2 } });
    // a d6 of 6 (rng 0.99) recharges it, 1 (rng 0) doesn't
    s = nextTurn(s, () => 0.99); // Hero
    s = nextTurn(s, () => 0);    // wyrm: d6 = 1
    expect(s.combatants[0]).toMatchObject({ spent: ["Breath"], legendary: { used: 0 } });
    expect(s.log!.at(-1)).toMatch(/Breath not recharged \(d6: 1\)/);
    s = nextTurn(s, () => 0.99); // lair
    s = nextTurn(s, () => 0.99); // round 2, Hero
    s = nextTurn(s, () => 0.99); // wyrm: d6 = 6
    expect(s.combatants[0]!.spent).toBeUndefined();
    expect(s.round).toBe(2);
  });

  it("conditions with rounds end after that many of the creature's own turns", () => {
    let s = addCharacter(addCharacter(newCombat(), { id: "a", name: "A", dex: 2, init: 15 }), { id: "b", name: "B", dex: 0, init: 10 });
    const b = s.combatants[1]!.uid;
    s = updateCombatant(s, b, (c) => ({ ...c, conditions: ["prone", "frightened"], timers: { frightened: 2 } }));
    s = nextTurn(s); s = nextTurn(s); // A, B
    s = nextTurn(s); // end of B's 1st turn
    expect(s.combatants[1]!.timers).toEqual({ frightened: 1 });
    s = nextTurn(s); s = nextTurn(s); // end of B's 2nd turn
    expect(s.combatants[1]!.conditions).toEqual(["prone"]);
    expect(s.log).toContain("B: frightened ends");
  });

  it("monster attacks: natural 20 doubles the dice, not the modifier; natural 1 misses", () => {
    const bite = { toHit: 14, damage: [{ average: 19, dice: "2d10+8", type: "piercing" }, { average: 7, dice: "2d6", type: "fire" }] };
    const crit = rollMonsterAttack(bite, () => 0.999);
    expect(crit).toMatchObject({ d20: 20, total: 34, crit: true, miss: false });
    expect(crit.parts.map((p) => [p.dice, p.amount])).toEqual([["4d10+8", 48], ["4d6", 24]]);
    const fumble = rollMonsterAttack(bite, () => 0);
    expect([fumble.miss, fumble.parts[0]!.amount]).toEqual([true, 10]);
    const adv = rollMonsterAttack(bite, mulberry32(9), "advantage");
    expect(adv.d20).toBeGreaterThanOrEqual(adv.other!);
    expect(rollDamage([{ average: 5, type: "fire" }], () => 0.5)).toEqual([{ amount: 5, type: "fire", dice: "5" }]);
  });

  it("player damage on a monster: AC, its own save with Bane, resistances to nonmagical attacks, effects starting and ending", () => {
    const golem = {
      ...mon("golem", 10, 30, "4d10+8", 14), traits: [], actions: [], reactions: [],
      saves: { dex: 2 }, immunities: [{ types: ["poison"] }], vulnerabilities: [{ types: ["thunder"] }],
      resistances: [{ types: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks" }],
    } as unknown as Monster;
    const ms = new Map([["golem", golem]]);
    let s = addMonsters(newCombat(), [{ monster: "golem", count: 1 }], ms, mulberry32(1));
    const g = s.combatants[0]!.uid;
    const hp = () => s.combatants[0]!.hp;
    s = applyCombatEvent(s, g, { kind: "damage", spell: "Longsword", parts: [{ amount: 9, type: "slashing" }], attack: { total: 13, crit: false } }, ms, () => 0.5, "Bruenor");
    expect([hp(), s.log!.at(-1)]).toEqual([30, "Bruenor → Golem: Longsword misses (13 against AC 14)"]);
    s = applyCombatEvent(s, g, { kind: "damage", spell: "Longsword", parts: [{ amount: 9, type: "slashing" }], attack: { total: 14, crit: false } }, ms, () => 0.5);
    expect(hp()).toBe(26); // nonmagical: halved
    s = applyCombatEvent(s, g, { kind: "damage", spell: "+1 Longsword", parts: [{ amount: 9, type: "slashing" }], attack: { total: 20, crit: false }, magical: true }, ms, () => 0.5);
    expect(hp()).toBe(17);
    s = applyCombatEvent(s, g, { kind: "damage", spell: "Thunderwave", parts: [{ amount: 3, type: "thunder" }, { amount: 5, type: "poison" }], save: { ability: "con", dc: 13, half: true }, magical: true }, ms, () => 0.99);
    // d20 20 + 0 ≥ 13: made, half of 3 = 1, doubled (vulnerable) = 2; poison immune
    expect(hp()).toBe(15);
    // Bane from a player: −1d4 on its saves
    s = applyCombatEvent(s, g, { kind: "effect", effect: { castUid: "bane1", name: "Bane", from: "Elora", concentration: true, dice: { die: "1d4", sign: -1, on: ["attack", "save"] } } }, ms, () => 0.5);
    expect(s.combatants[0]!.effects!.map((e) => e.name)).toEqual(["Bane"]);
    // d20 = 12 (rng .55), +2 Dex, −3 (Bane d4 at .55) = 11 < 12: fails, full 10 fire
    s = applyCombatEvent(s, g, { kind: "damage", spell: "Fireball", parts: [{ amount: 10, type: "fire" }], save: { ability: "dex", dc: 12, half: true }, magical: true }, ms, () => 0.55);
    expect(hp()).toBe(5);
    expect(s.log!.at(-1)).toMatch(/Dexterity save 11 \(d20 12 \+ 2 − 3 \(Bane\)\) vs DC 12: failed/);
    s = applyCombatEvent(s, g, { kind: "effect-end", castUid: "bane1" }, ms, () => 0.5);
    expect(s.combatants[0]!.effects).toEqual([]);
    expect(s.log!.at(-1)).toBe("Bane ends on Golem");
    s = applyCombatEvent(s, g, { kind: "healing", spell: "Cure Wounds", parts: [{ amount: 100 }] }, ms, () => 0.5);
    expect(hp()).toBe(30);
    s = applyCombatEvent(s, "gone", { kind: "healing", spell: "Cure Wounds", parts: [{ amount: 1 }] }, ms, () => 0.5);
    expect(s.log!.at(-1)).toMatch(/has left the fight/);
  });
  it("a player ends their own turn, and only while it is theirs", () => {
    let s = addCharacter(addCharacter(newCombat(), { id: "a", name: "Ana", dex: 0, init: 15 }), { id: "b", name: "Bo", dex: 0, init: 10 });
    s = nextTurn(s, () => 0.5);
    const [ana, bo] = combatOrder(s);
    expect(s.active).toBe(ana!.uid);
    const ms = new Map();
    expect(applyCombatEvent(s, bo!.uid, { kind: "end-turn" }, ms, () => 0.5)).toBe(s);
    s = applyCombatEvent(s, ana!.uid, { kind: "end-turn" }, ms, () => 0.5);
    expect(s.active).toBe(bo!.uid);
  });
});

describe("monster saves and checks from the tracker", () => {
  const scout = { ...mon("scout", 14, 16, "3d8+3", 13), traits: [], actions: [], reactions: [], saves: { dex: 6 }, skills: { perception: 5 } } as unknown as Monster;
  const c = addMonsters(newCombat(), [{ monster: "scout", count: 1 }], new Map([["scout", scout]]), mulberry32(1)).combatants[0]!;
  it("printed save and skill bonuses, ability modifiers otherwise", () => {
    expect(monsterTestBonus(scout, { kind: "save", ability: "dex" })).toBe(6);
    expect(monsterTestBonus(scout, { kind: "save", ability: "str" })).toBe(0);
    expect(monsterTestBonus(scout, { kind: "check", ability: "wis", skill: "perception" })).toBe(5);
    expect(monsterTestBonus(scout, { kind: "check", ability: "dex", skill: "stealth" })).toBe(2);
  });
  it("rolls d20 + bonus; conditions fail saves or impose disadvantage; Bane comes off", () => {
    const r = rollMonsterTest(c, scout, { kind: "save", ability: "dex" }, "normal", () => 0.5);
    expect(r).toEqual({ total: 17, line: "Scout: Dexterity save 17 (d20 11 + 6)" });
    expect(rollMonsterTest({ ...c, conditions: ["stunned"] }, scout, { kind: "save", ability: "dex" }, "normal", () => 0.5).total).toBe("fail");
    expect(rollMonsterTest({ ...c, conditions: ["stunned"] }, scout, { kind: "save", ability: "wis" }, "normal", () => 0.5).total).toBe(11);
    let i = 0; const seq = () => [0.9, 0.1][i++ % 2]!;
    expect(rollMonsterTest({ ...c, conditions: ["poisoned"] }, scout, { kind: "check", ability: "wis", skill: "perception" }, "normal", seq).line).toBe("Scout: Perception (Wisdom) check 8 (d20 19/3 disadvantage + 5)");
    i = 0;
    expect(rollMonsterTest({ ...c, conditions: ["poisoned"] }, scout, { kind: "check", ability: "wis", skill: "perception" }, "advantage", seq).total).toBe(24);
    const baned = { ...c, effects: [{ castUid: "x", name: "Bane", from: "Cleric", summary: "", dice: { die: "1d4", sign: -1 as const, on: ["save"] } }] };
    expect(rollMonsterTest(baned, scout, { kind: "save", ability: "dex" }, "normal", () => 0.5).line).toBe("Scout: Dexterity save 14 (d20 11 + 6 − 3 (Bane))");
  });
});

describe("lair actions", () => {
  // an invented lair (no book text)
  const opt = (text: string, more: Partial<Lair["options"][number]> = {}) => ({ text, ...more });
  const lair = { id: "mire", name: "Mire", monsters: ["goblin"], rule: "", options: [
    opt("Fog rises."), opt("Mud grabs.", { save: { ability: "str", dc: 12, half: false } }), opt("Bubbles burst.", { save: { ability: "con", dc: 12, half: true }, damage: [{ average: 7, dice: "2d6", type: "acid" }], reach: "area" }),
  ] } as Lair;
  const cycling = { ...lair, id: "eye", cycle: true } as Lair;
  it("only lairs whose creature is still in the fight", () => {
    const s = addMonsters(newCombat(), [{ monster: "goblin", count: 1 }], monsters, mulberry32(1));
    expect(lairsInFight(s, [lair]).map((l) => l.id)).toEqual(["mire"]);
    expect(lairsInFight({ ...s, combatants: s.combatants.map((c) => ({ ...c, hp: 0 })) }, [lair])).toEqual([]);
  });
  it("no option twice in a row; cycling lairs use every option before repeating", () => {
    const c = { uid: "l", kind: "lair" as const, name: "Lair", dex: -99, conditions: [] };
    let x = useLair(c, lair, 2, 1);
    expect(lairChoices(lair, x.lairUsed, 2)).toEqual([0, 1]);
    expect(lairChoices(lair, x.lairUsed, 3)).toEqual([0, 1, 2]); // a round went by
    x = useLair(useLair(c, cycling, 0, 1), cycling, 1, 2);
    expect(lairChoices(cycling, x.lairUsed, 5)).toEqual([2]);
    x = useLair(x, cycling, 2, 3);
    expect(lairChoices(cycling, x.lairUsed, 4)).toEqual([0, 1]); // all used: a new cycle, but not last round's
  });
  it("the AI picks damage, then a save; a d20 gate can stop it", () => {
    expect(pickLair([lair], undefined, 1, () => 0.5)?.option).toBe(2);
    expect(pickLair([lair], { last: "mire:2", round: 1, done: [] }, 2, () => 0.5)?.option).toBe(1);
    expect(pickLair([{ ...lair, minRoll: 11 }], undefined, 1, () => 0.1)).toMatchObject({ option: -1, gate: 3 });
  });
});
