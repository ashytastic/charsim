import { describe, expect, it } from "vitest";
import { Content, rechargeAtDawn, rollRecharge } from "./content.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { hasContent, loadRows } from "./load-test-content.ts";

it("recharge rolls: dice, a flat number, all, or nothing printed", () => {
  const max = () => 0.999999, min = () => 0;
  expect(rollRecharge("1d4 + 1 daily at dawn", max)).toBe(5);
  expect(rollRecharge("1d4 + 1 daily at dawn", min)).toBe(2);
  expect(rollRecharge("3 daily at dawn", min)).toBe(3);
  expect(rollRecharge("all daily at dawn", min)).toBe(Infinity);
  expect(rollRecharge("none", min)).toBeUndefined();
});

describe.skipIf(!hasContent)("charges at dawn", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  it("items that recharge at dawn regain rolled charges, never above their maximum; others don't", () => {
    const inv = [
      { uid: "a", magic: "hammer-of-thunderbolts", qty: 1, chargesUsed: 5 },
      { uid: "b", magic: "gem-of-seeing", qty: 1, chargesUsed: 1 },
      { uid: "c", magic: "gem-of-brightness", qty: 1, chargesUsed: 10 },
      { uid: "d", magic: "cubic-gate", qty: 1 },
    ];
    const r = rechargeAtDawn(content, inv, () => 0.999999);
    expect(r.inventory.map((i) => i.chargesUsed)).toEqual([0, 0, 10, undefined]);
    expect(r.regained.map((g) => [g.uid, g.back, g.left])).toEqual([["a", 5, 5], ["b", 1, 3]]);
  });
});
