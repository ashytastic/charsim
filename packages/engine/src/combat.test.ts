import { describe, expect, it } from "vitest";
import type { Monster } from "@dnd/schema";
import {
  addCharacter, addMonsters, combatOrder, damageCombatant, healCombatant, newCombat, nextTurn, previousTurn, removeCombatant, updateCombatant,
} from "./combat.ts";
import { mulberry32 } from "./generator.ts";

// stand-ins with only the fields the tracker reads (no book data)
const mon = (id: string, dex: number, hp: number, formula: string, ac: number) =>
  ({ id, name: id[0]!.toUpperCase() + id.slice(1), abilities: { str: 10, dex, con: 10, int: 10, wis: 10, cha: 10 }, hp: { average: hp, formula }, ac: [{ value: ac }] }) as unknown as Monster;
const monsters = new Map([["goblin", mon("goblin", 14, 7, "2d6", 15)], ["ogre", mon("ogre", 8, 59, "7d10 + 21", 11)]]);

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

  it("damage takes temporary hit points first and stops at 0; healing stops at the maximum", () => {
    const g = { uid: "x", kind: "monster" as const, name: "G", dex: 2, hp: 7, maxHp: 7, temp: 3, conditions: [] };
    expect(damageCombatant(g, 5)).toMatchObject({ hp: 5, temp: undefined });
    expect(damageCombatant(g, 20).hp).toBe(0);
    expect(healCombatant({ ...g, hp: 2 }, 10).hp).toBe(7);
  });
});
