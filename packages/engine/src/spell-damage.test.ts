import { describe, expect, it } from "vitest";
import type { SpellDamage } from "@dnd/schema";
import { Content } from "./content.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { cantripTier, spellRoll } from "./spells.ts";
import { hasContent, loadRows } from "./load-test-content.ts";

const sd = (x: Partial<SpellDamage>): SpellDamage => ({ id: "t", spell: "t", kind: "damage", parts: [{ dice: "1d6" }], check: "x", source: { book: "PHB", page: 1 }, ...x });

describe("spell damage rolls", () => {
  it("cantrip tiers", () => {
    expect([1, 4, 5, 10, 11, 16, 17, 20].map(cantripTier)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(spellRoll(sd({ parts: [{ dice: "1d10", type: "fire" }], cantrip: "dice" }), 0, 0, 11, 3).parts).toEqual([{ expr: "3d10", type: "fire" }]);
    const beams = spellRoll(sd({ parts: [{ dice: "1d10" }], count: 1, cantrip: "count" }), 0, 0, 17, 3);
    expect([beams.count, beams.parts[0]!.expr]).toEqual([4, "1d10"]);
  });
  it("upcasting adds dice, darts or flat healing", () => {
    expect(spellRoll(sd({ parts: [{ dice: "8d6" }], upcast: { dice: "1d6" } }), 3, 5, 9, 4).parts[0]!.expr).toBe("10d6");
    expect(spellRoll(sd({ parts: [{ dice: "1d8", mod: true }], upcast: { dice: "1d8", every: 2 } }), 2, 5, 9, 4).parts[0]!.expr).toBe("2d8 + 4");
    expect(spellRoll(sd({ kind: "healing", parts: [{ dice: "70" }], upcast: { dice: "10" } }), 6, 8, 17, 5).parts[0]!.expr).toBe("90");
    const darts = spellRoll(sd({ parts: [{ dice: "1d4 + 1" }], count: 3, upcast: { count: 1 } }), 1, 3, 5, 3);
    expect([darts.count, darts.parts[0]!.expr]).toEqual([5, "1d4 + 1"]);
    // the extra die goes on the part with the same die size
    expect(spellRoll(sd({ parts: [{ dice: "2d8" }, { dice: "1d6" }], upcast: { dice: "1d6" } }), 1, 3, 5, 3).parts.map((p) => p.expr)).toEqual(["2d8", "3d6"]);
  });
  it("healing adds the spellcasting modifier", () => {
    expect(spellRoll(sd({ kind: "healing", parts: [{ dice: "1d8" }], addMod: true, upcast: { dice: "1d8" } }), 1, 2, 3, -1).parts[0]!.expr).toBe("2d8 − 1");
  });
});

describe.skipIf(!hasContent)("spell damage data", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : undefined;
  it("rolls for every entry at every legal level", () => {
    expect(content!.spellDamage.size).toBeGreaterThan(150);
    for (const [id, e] of content!.spellDamage) {
      const s = content!.spells.get(id)!;
      for (let lvl = Math.max(1, s.level); lvl <= 9; lvl++) {
        const r = spellRoll(e, s.level, lvl, 20, 5);
        expect(r.count, id).toBeGreaterThan(0);
        for (const p of r.parts) expect(p.expr, id).toMatch(/^(\d+d\d+( [+−] \d+)?|\d+)$/);
      }
    }
  });
  it("matches a few printed spells", () => {
    const at = (id: string, lvl: number, cl = 5) => { const s = content!.spells.get(id)!; return spellRoll(content!.spellDamage.get(id)!, s.level, lvl, cl, 3); };
    expect(at("fireball", 3).parts).toEqual([{ expr: "8d6", type: "fire" }]);
    expect(at("cure-wounds", 1)).toMatchObject({ kind: "healing", parts: [{ expr: "1d8 + 3" }] });
    expect(at("magic-missile", 2).count).toBe(4);
    expect(at("eldritch-blast", 0, 11).count).toBe(3);
    expect(at("flame-strike", 5).parts.map((p) => p.type)).toEqual(["fire", "radiant"]);
    expect(content!.spellDamage.get("hex")!.when).toBe("later");
    expect(content!.spellDamage.get("power-word-heal")!.full).toBe(true);
  });
});
