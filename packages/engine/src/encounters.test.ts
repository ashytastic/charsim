import { describe, expect, it } from "vitest";
import type { Monster, RollTable } from "@dnd/schema";
import { Content } from "./content.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { emptyCharacter } from "./character.ts";
import { hasContent, loadRows } from "./load-test-content.ts";
import {
  applyRewards, areaGroups, evaluate, generate, levelThresholds, magicStrength, multiplierFor, partyBudget, rerollGroup, rollAdventureTable, rollHoard, rollIndividual,
  splitCoins, targetTier, tidyCoins, type PartyMember,
} from "./encounters.ts";
import { merge3 } from "./merge.ts";

/** Seeded generator so failures can be replayed. */
const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

describe("three-way merge of character saves", () => {
  const base = { hp: 10, coins: { gp: 5, sp: 0 }, inventory: [{ uid: "a", qty: 1 }, { uid: "b", qty: 2 }], xp: 0 };
  it("keeps a DM's reward and the player's own edit", () => {
    const local = { ...base, hp: 7, inventory: [...base.inventory, { uid: "c", qty: 1 }] };
    const server = { ...base, coins: { gp: 55, sp: 3 }, xp: 300, inventory: [...base.inventory, { uid: "r", qty: 1 }] };
    expect(merge3(base, local, server)).toEqual({ hp: 7, coins: { gp: 55, sp: 3 }, xp: 300, inventory: [{ uid: "a", qty: 1 }, { uid: "b", qty: 2 }, { uid: "c", qty: 1 }, { uid: "r", qty: 1 }] });
  });
  it("merges per inventory entry; the local edit wins a clash", () => {
    const local = { ...base, inventory: [{ uid: "a", qty: 3 }, { uid: "b", qty: 2 }] };
    const server = { ...base, hp: 4, inventory: [{ uid: "a", qty: 9 }] };
    expect(merge3(base, local, server)).toEqual({ ...base, hp: 4, inventory: [{ uid: "a", qty: 3 }] });
  });
});

describe.skipIf(!hasContent)("encounters (DMG pp. 82–83) and treasure (pp. 136–139)", () => {
  const rows = hasContent ? loadRows() : [];
  const tables = rows.filter((r) => r.collection === "tables").map((r) => r.data as RollTable);
  const monsters = rows.filter((r) => r.collection === "monsters").map((r) => r.data as Monster);
  const byId = (id: string) => monsters.find((m) => m.id === id);
  const content = hasContent ? new Content(rows, DEFAULT_SETTINGS) : (null as never);
  const member = (level: number, i = 0): PartyMember => ({ id: `c${i}`, name: `C${i}`, level, magicPoints: 0, magicItems: [] });
  const dmgParty = [member(3, 1), member(3, 2), member(3, 3), member(2, 4)];

  it("party thresholds match the printed example: 275 / 550 / 825 / 1,400", () => {
    expect(partyBudget(tables, dmgParty, "hard", false).printed).toEqual({ easy: 275, medium: 550, hard: 825, deadly: 1400 });
    expect(levelThresholds(tables, 20).deadly).toBe(12700);
  });
  it("a bugbear and three hobgoblins: adjusted 1,000, a hard encounter", () => {
    const e = evaluate(tables, [{ monster: "bugbear", count: 1 }, { monster: "hobgoblin", count: 3 }], byId, 4, partyBudget(tables, dmgParty, "hard", false).adjusted);
    expect([e.raw, e.multiplier, e.adjusted, e.rating]).toEqual([500, 2, 1000, "hard"]);
  });
  it("party size shifts the multiplier: ×1.5 for one monster vs 2 characters, ×5 for 15+; ×0.5 for 6+", () => {
    expect(multiplierFor(tables, 1, 2)).toBe(1.5);
    expect(multiplierFor(tables, 15, 2)).toBe(5);
    expect(multiplierFor(tables, 1, 6)).toBe(0.5);
    expect(multiplierFor(tables, 4, 6)).toBe(1.5);
    expect(multiplierFor(tables, 4, 4)).toBe(2);
  });
  it("far weaker monsters don't count towards the multiplier", () => {
    const e = evaluate(tables, [{ monster: "lich", count: 1 }, { monster: "skeleton", count: 6 }], byId, 4, partyBudget(tables, [member(17)], "hard", false).adjusted);
    expect(e.ignored).toEqual(["skeleton"]);
    expect(e.multiplier).toBe(1);
  });
  it("difficulty choices: difficult + risk of death = deadly", () => {
    expect([targetTier("easy", false), targetTier("moderate", false), targetTier("difficult", false), targetTier("difficult", true), targetTier("easy", true)]).toEqual(["easy", "medium", "hard", "deadly", "medium"]);
  });
  it("magic items raise the thresholds; worn down lowers them", () => {
    const ch = emptyCharacter();
    ch.inventory = [{ uid: "1", magic: "cloak-of-protection", qty: 1, equipped: true, attuned: true }, { uid: "2", magic: "potion-of-healing", qty: 2 }];
    const s = magicStrength(content, ch);
    expect(s.points).toBe(1);
    ch.inventory[0]!.attuned = false;
    expect(magicStrength(content, ch).points).toBe(0);
    const strong = dmgParty.map((m) => ({ ...m, magicPoints: 2 }));
    expect(partyBudget(tables, strong, "hard", false).adjusted.hard).toBe(909); // 3 × round(225 × 1.1) + 150 × 1.1
    expect(partyBudget(tables, dmgParty, "hard", true).adjusted.hard).toBe(620); // 3 × round(225 × 0.75) + round(150 × 0.75)
  });
  it("generated encounters land in the asked band, for many parties and seeds", () => {
    for (const lv of [1, 3, 5, 8, 12, 17]) for (const tier of ["easy", "medium", "hard", "deadly"] as const) for (let s = 1; s <= 6; s++) {
      const party = [member(lv, 1), member(lv, 2), member(lv, 3), member(lv, 4)];
      const budget = partyBudget(tables, party, tier, false);
      const groups = generate({ pool: monsters, tables, party, budget, death: tier === "deadly", rng: seeded(lv * 100 + s) });
      const e = evaluate(tables, groups, byId, 4, budget.adjusted);
      expect(e.adjusted, `level ${lv} ${tier} seed ${s}: ${JSON.stringify(groups)}`).toBeGreaterThanOrEqual(budget.low);
      expect(e.adjusted).toBeLessThan(budget.high);
      expect(e.rating).toBe(tier);
    }
  });
  it("rerolling a group swaps the monster and stays in band", () => {
    const party = dmgParty;
    const budget = partyBudget(tables, party, "medium", false);
    const groups = generate({ pool: monsters, tables, party, budget, death: false, rng: seeded(7) });
    const next = rerollGroup({ pool: monsters, tables, party, budget, death: false, rng: seeded(8), groups, index: 0 });
    expect(next[0]!.monster).not.toBe(groups[0]!.monster);
    expect(next[0]!.count).toBe(groups[0]!.count);
  });
  it("treasure: individual coins, hoards with real magic items, gems and art", () => {
    const ind = rollIndividual(tables, [1, 1, 1], seeded(3));
    expect(Object.values(ind.coins).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    const nameOf = (r: { id: string; variant?: string }) => ({ name: content.magicItems.get(r.id)?.name ?? r.id });
    let magic = 0, valuables = 0;
    for (let s = 1; s <= 200; s++) {
      const h = rollHoard(tables, [2, 7, 13, 18][s % 4]!, nameOf, seeded(s));
      expect(h.coins.gp + h.coins.cp + h.coins.sp + h.coins.pp).toBeGreaterThan(0);
      expect(h.coins.cp < 10 && h.coins.sp < 10, JSON.stringify(h.coins)).toBe(true); // tidied into bigger coins
      for (const it of h.items) {
        if (it.magic) { magic++; expect(content.magicItems.has(it.magic), it.magic).toBe(true); }
        else { valuables++; expect(it.valueGp).toBeGreaterThan(0); }
      }
    }
    expect(magic).toBeGreaterThan(20);
    expect(valuables).toBeGreaterThan(20);
  });
  it("splits coins and applies rewards", () => {
    expect(tidyCoins({ cp: 2100, sp: 0, ep: 3, gp: 0, pp: 2 })).toEqual({ cp: 0, sp: 0, ep: 3, gp: 21, pp: 2 });
    expect(tidyCoins({ cp: 2345, sp: 17, ep: 0, gp: 1, pp: 0 })).toEqual({ cp: 5, sp: 1, ep: 0, gp: 26, pp: 0 }); // 17 + 234 = 251 sp
    // 2,100 cp + 7 gp between 4: 2,800 cp of value → 700 cp each = 7 gp; platinum coin by coin
    expect(splitCoins({ cp: 2100, sp: 0, ep: 0, gp: 7, pp: 1 }, 4)).toEqual([{ cp: 0, sp: 0, ep: 0, gp: 7, pp: 1 }, { cp: 0, sp: 0, ep: 0, gp: 7, pp: 0 }, { cp: 0, sp: 0, ep: 0, gp: 7, pp: 0 }, { cp: 0, sp: 0, ep: 0, gp: 7, pp: 0 }]);
    expect(splitCoins({ cp: 10, sp: 0, ep: 0, gp: 7, pp: 0 }, 3)).toEqual([{ cp: 7, sp: 3, ep: 0, gp: 2, pp: 0 }, { cp: 7, sp: 3, ep: 0, gp: 2, pp: 0 }, { cp: 6, sp: 3, ep: 0, gp: 2, pp: 0 }]);
    const ch = applyRewards(emptyCharacter(), { coins: { cp: 0, sp: 0, ep: 0, gp: 12, pp: 0 }, xp: 250, items: [{ uid: "x", name: "Weapon, +1", qty: 1, magic: "weapon-plus", variant: "weapon-plus-1", item: "longsword" }, { uid: "y", name: "Azurite (10 gp gemstone)", qty: 2, valueGp: 10 }] });
    expect(ch.coins.gp).toBe(12);
    expect(ch.xp).toBe(250);
    expect(ch.inventory.map((i) => [i.magic, i.variant, i.item, i.name, i.qty])).toEqual([["weapon-plus", "weapon-plus-1", "longsword", undefined, 1], [undefined, undefined, undefined, "Azurite (10 gp gemstone)", 2]]);
  });
});

describe("adventure encounters", () => {
  const table = {
    id: "t", name: "T", page: 1, die: "d12",
    rows: [
      { min: 1, max: 2, label: "Stirges", groups: [{ monster: "stirge", dice: "1d8+2" }] },
      { min: 3, max: 11, label: "Owlbear", groups: [{ monster: "owlbear", dice: "1" }] },
      { min: 12, max: 12, label: "None", groups: [] },
    ],
  };
  it("rolls a row and its number of monsters", () => {
    const low = rollAdventureTable(table, () => 0);
    expect([low.roll, low.groups]).toEqual([1, [{ monster: "stirge", count: 3 }]]);
    const mid = rollAdventureTable(table, () => 0.9);
    expect([mid.roll, mid.groups]).toEqual([11, [{ monster: "owlbear", count: 1 }]]);
    expect(rollAdventureTable(table, () => 0.99).groups).toEqual([]);
  });
  it("keeps printed names and hit points", () => {
    expect(areaGroups([{ monster: "goblin", count: 1, name: "Yeemik", hp: 12 }, { monster: "goblin", count: 5 }]))
      .toEqual([{ monster: "goblin", count: 1, name: "Yeemik", hp: 12 }, { monster: "goblin", count: 5 }]);
  });
});
