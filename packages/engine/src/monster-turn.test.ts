import { describe, expect, it } from "vitest";
import { hitDamage, multiattackPlan } from "./monster-turn.ts";

const atk = (text: string, damage: [number, string | undefined, string][]) =>
  ({ name: "X", text, attack: { kind: "melee-weapon" as const, toHit: 5, target: "one target", damage: damage.map(([average, dice, type]) => ({ average, dice, type })) } }) as never;

describe("hitDamage", () => {
  it("splits two-handed alternatives into options", () => {
    const d = hitDamage(atk("Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage, or 8 (1d10 + 3) slashing damage if used with two hands.", [[7, "1d8+3", "slashing"], [8, "1d10+3", "slashing"]]));
    expect(d.rider).toBe(false);
    expect(d.options.map((o) => [o.label, o.parts.map((p) => p.dice)])).toEqual([["one hand", ["1d8+3"]], ["two hands", ["1d10+3"]]]);
  });
  it("adds a trailing plus to every option", () => {
    const d = hitDamage(atk("Hit: 7 (1d8 + 3) bludgeoning damage, or 8 (1d10 + 3) bludgeoning damage if used with two hands to make a melee attack, plus 3 (1d6) fire damage.", [[7, "1d8+3", "bludgeoning"], [8, "1d10+3", "bludgeoning"], [3, "1d6", "fire"]]));
    expect(d.options.map((o) => o.parts.map((p) => p.dice))).toEqual([["1d8+3", "1d6"], ["1d10+3", "1d6"]]);
  });
  it("keeps plus damage together and leaves the saving throw rider out", () => {
    expect(hitDamage(atk("Hit: 12 (2d6 + 5) slashing damage plus 7 (2d6) cold damage, and the target must succeed on a DC 15 Strength saving throw or be knocked prone.", [[12, "2d6+5", "slashing"], [7, "2d6", "cold"]])).options)
      .toEqual([{ label: "", parts: [{ average: 12, dice: "2d6+5", type: "slashing" }, { average: 7, dice: "2d6", type: "cold" }] }]);
    const spider = hitDamage(atk("Hit: 6 (1d6 + 3) piercing damage, and the target must make a DC 12 Constitution saving throw, taking 10 (3d6) poison damage on a failed save, or half as much damage on a successful one.", [[6, "1d6+3", "piercing"], [10, "3d6", "poison"]]));
    expect([spider.rider, spider.options.length, spider.options[0]!.parts.length]).toEqual([true, 1, 1]);
  });
  it("labels other alternatives from their clauses, and a part without dice", () => {
    const d = hitDamage(atk("Hit: 6 (1d6 + 3) bludgeoning damage plus 7 (2d6) lightning damage, or 1 bludgeoning damage and 10 (3d6) lightning damage while shrunk.", [[6, "1d6+3", "bludgeoning"], [7, "2d6", "lightning"], [1, undefined, "bludgeoning"], [10, "3d6", "lightning"]]));
    expect(d.options.map((o) => [o.label, o.parts.length])).toEqual([["normal", 2], ["while shrunk", 2]]);
    expect(hitDamage(atk("Hit: 10 (2d6 + 3) piercing damage in melee or 6 (1d6 + 3) piercing damage at range.", [[10, "2d6+3", "piercing"], [6, "1d6+3", "piercing"]])).options.map((o) => o.label)).toEqual(["in melee", "at range"]);
  });
  it("keeps everything when the text doesn't match", () => {
    expect(hitDamage(atk("Hit: something else.", [[7, "1d8+3", "slashing"], [8, "1d10+3", "slashing"]])).options[0]!.parts).toHaveLength(2);
  });
});

describe("multiattackPlan", () => {
  const A = (name: string, kind = "melee-weapon") => ({ name, attack: { kind, toHit: 1, target: "", damage: [] } }) as never;
  const dragon = [A("Bite"), A("Claw"), A("Tail")];
  it("reads counts and attack names", () => {
    expect(multiattackPlan("The sentry makes two longsword attacks. If it holds a dagger, it can also make a dagger attack.", [A("Longsword"), A("Dagger")])).toEqual([{ name: "Longsword", count: 2 }]);
    expect(multiattackPlan("The wyvernling can use its Dread Roar. It then makes three attacks: one with its bite and two with its claws.", dragon)).toEqual([{ name: "Bite", count: 1 }, { name: "Claw", count: 2 }]);
    expect(multiattackPlan("Grubb attacks twice, once with his bite and once with his spear.", [A("Bite"), A("Spear")])).toEqual([{ name: "Bite", count: 1 }, { name: "Spear", count: 1 }]);
    expect(multiattackPlan("The beast can use its Icy Stare and makes two claw attacks.", [A("Claw")])).toEqual([{ name: "Claw", count: 2 }]);
    expect(multiattackPlan("The beast makes a tail attack.", dragon)).toEqual([{ name: "Tail", count: 1 }]);
    expect(multiattackPlan("The beast makes a Wisdom (Perception) check.", dragon)).toBeUndefined();
    expect(multiattackPlan("Mira attacks twice with her shortswords.", [A("Shortsword")])).toEqual([{ name: "Shortsword", count: 2 }]);
    expect(multiattackPlan("The brute makes two attacks: one with its battleaxe and one with its morningstar.", [A("Battleaxe"), A("Morningstar")])).toEqual([{ name: "Battleaxe", count: 1 }, { name: "Morningstar", count: 1 }]);
    expect(multiattackPlan("The lurker makes four attacks with its tendrils.", [A("Tendril"), A("Bite")])).toEqual([{ name: "Tendril", count: 4 }]);
  });
  it("handles 'melee attacks' with one choice, and gives up on choices", () => {
    expect(multiattackPlan("The mimicker makes two melee attacks.", [A("Slam")])).toEqual([{ name: "Slam", count: 2 }]);
    expect(multiattackPlan("The fishman makes two melee attacks.", [A("Bite"), A("Spear")])).toBeUndefined();
    expect(multiattackPlan("The genie makes two fist attacks or two maul attacks.", [A("Fist"), A("Maul")])).toBeUndefined();
  });
});
