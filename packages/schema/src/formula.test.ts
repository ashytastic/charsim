import { describe, expect, it } from "vitest";
import { evaluateFormula, isValidFormula } from "./formula.ts";
import { Effect } from "./effects.ts";

const scope = {
  level: 7, classLevel: 5, prof: 3,
  mod: { str: 3, dex: 2, con: 1, int: 0, wis: -1, cha: 4 },
  score: { str: 16, dex: 14, con: 12, int: 10, wis: 8, cha: 18 },
  col: { rages: 3 },
};

describe("formula", () => {
  it("evaluates book-style expressions", () => {
    expect(evaluateFormula("max(1, mod.cha)", scope)).toBe(4);
    expect(evaluateFormula("max(1, mod.wis)", scope)).toBe(1);
    expect(evaluateFormula("10 + mod.dex + mod.con", scope)).toBe(13);
    expect(evaluateFormula("floor(classLevel / 2)", scope)).toBe(2);
    expect(evaluateFormula("col.rages", scope)).toBe(3);
    expect(evaluateFormula("-(2 - prof) * 2", scope)).toBe(2);
  });
  it("rejects anything else", () => {
    for (const bad of ["", "mod.luck", "alert(1)", "1 +", "level level", "pow(2,3)"]) {
      expect(isValidFormula(bad), bad).toBe(false);
    }
  });
});

describe("effects", () => {
  it("parses representative effects", () => {
    const ok = [
      { type: "ability-bonus", ability: "con", bonus: 2 },
      { type: "resistance", damage: ["poison"] },
      { type: "sense", sense: "darkvision", range: 60 },
      { type: "resource", id: "rage", name: "Rage", uses: "col.rages", recharge: "long-rest" },
      { type: "ac-base", formula: "10 + mod.dex + mod.con" },
    ];
    for (const e of ok) expect(Effect.safeParse(e).success, JSON.stringify(e)).toBe(true);
    expect(Effect.safeParse({ type: "ac-base", formula: "10 + hack()" }).success).toBe(false);
  });
});
