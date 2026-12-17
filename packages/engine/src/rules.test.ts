import { describe, expect, it } from "vitest";
import { FULL_CASTER_SLOTS, levelForXp, modifier, multiclassCasterLevel, proficiencyBonus, singleClassCasterLevel } from "./rules.ts";

describe("rules tables", () => {
  it("modifiers and proficiency (PHB p. 13, 15)", () => {
    expect([1, 8, 9, 10, 11, 17, 20, 30].map(modifier)).toEqual([-5, -1, -1, 0, 0, 3, 5, 10]);
    expect([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(proficiencyBonus)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
    expect([0, 299, 300, 355000].map(levelForXp)).toEqual([1, 1, 2, 20]);
  });
  it("single-class half and third casters match their class tables", () => {
    // paladin 5: 4 first, 2 second (PHB p. 84); eldritch knight 7: 4/2 (PHB p. 75); artificer 1: 2 first (TCE p. 10)
    expect(FULL_CASTER_SLOTS[singleClassCasterLevel("half", 5) - 1]).toEqual([4, 2]);
    expect(FULL_CASTER_SLOTS[singleClassCasterLevel("third", 7) - 1]).toEqual([4, 2]);
    expect(FULL_CASTER_SLOTS[singleClassCasterLevel("artificer", 1) - 1]).toEqual([2]);
    expect(singleClassCasterLevel("half", 1)).toBe(0);
  });
  it("multiclass caster level (PHB p. 164)", () => {
    // wizard 3 / paladin 3 / eldritch knight 4 → 3 + 1 + 1 = 5
    expect(multiclassCasterLevel("full", 3) + multiclassCasterLevel("half", 3) + multiclassCasterLevel("third", 4)).toBe(5);
  });
});
