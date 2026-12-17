import { beforeAll, describe, expect, it } from "vitest";
import { Content } from "./content.ts";
import { emptyCharacter, type CharacterData } from "./character.ts";
import { derive } from "./derive.ts";
import { applyStartingEquipment, equipmentLines } from "./equipment.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { hasContent, loadRows } from "./load-test-content.ts";

// PHB chapter 1 "Building Bruenor" (p. 11–15): mountain dwarf fighter, folk hero, standard array.
describe.skipIf(!hasContent)("Bruenor (PHB ch. 1 walkthrough)", () => {
  let content: Content;
  let ch: CharacterData;
  beforeAll(() => {
    content = new Content(loadRows(), DEFAULT_SETTINGS);
    ch = emptyCharacter();
    ch.race = { id: "dwarf", subrace: "dwarf/mountain-dwarf" };
    ch.levels = [{ class: "fighter" }];
    ch.background = "folk-hero";
    ch.abilities = { method: "standard-array", base: { str: 15, dex: 10, con: 14, int: 8, wis: 13, cha: 12 } };
    // pick every open choice with its first allowed option, the way a quick player would
    for (let i = 0; i < 5; i++) {
      for (const c of derive(ch, content).choices) {
        if (c.selected.length) continue;
        const opts = c.options.filter((o) => !o.disabled).map((o) => o.id);
        ch.choices[c.key] = opts.slice(0, c.kind === "asi" ? 2 : c.count);
      }
    }
    // Step 5: chain mail, battleaxe + shield, two handaxes, a pack
    const lines = equipmentLines(ch, content, "packages");
    ch.equipment = { mode: "packages", picks: { "class:0": 0, "class:1": 0, "class:2": 1, "class:3": 0 }, anyOf: { "class:1/0/0.0": "battleaxe" } };
    expect(lines.filter((l) => l.key.startsWith("class:")).length).toBe(4);
    ch = applyStartingEquipment(ch, content);
  });

  it("ability scores after racial increases (step 3)", () => {
    const d = derive(ch, content);
    const s = Object.fromEntries(Object.entries(d.abilities).map(([k, v]) => [k, v.score]));
    expect(s).toEqual({ str: 17, dex: 10, con: 16, int: 8, wis: 13, cha: 12 });
    expect(d.abilities.str.mod).toBe(3);
    expect(d.abilities.int.mod).toBe(-1);
  });
  it("proficiency bonus +2, 13 hit points, 1d10 hit die (steps 2–3)", () => {
    const d = derive(ch, content);
    expect(d.prof).toBe(2);
    expect(d.hp.max).toBe(13);
    expect(d.hp.hitDice).toEqual({ d10: 1 });
  });
  it("AC 18 in chain mail and shield (step 5)", () => {
    expect(derive(ch, content).ac.value).toBe(18);
  });
  it("battleaxe +5, 1d8 + 3 slashing; handaxe +5, 1d6 + 3 (step 5)", () => {
    const a = derive(ch, content).attacks;
    expect(a.find((x) => x.name === "Battleaxe")).toMatchObject({ bonus: 5, damage: "1d8 + 3", type: "slashing" });
    expect(a.find((x) => x.name === "Handaxe")).toMatchObject({ bonus: 5, damage: "1d6 + 3" });
  });
  it("dwarf traits: speed 25 unaffected by heavy armor, darkvision, poison resistance, saves", () => {
    const d = derive(ch, content);
    expect(d.speed.walk).toBe(25);
    expect(d.senses.darkvision).toBe(60);
    expect(d.defenses.resistances).toContain("poison");
    expect(d.proficiencies.saves.sort()).toEqual(["con", "str"]);
    expect(d.abilities.str.save).toBe(5);
    expect(d.proficiencies.armor).toEqual(expect.arrayContaining(["light", "medium", "heavy", "shield"]));
    expect(d.proficiencies.languages).toEqual(expect.arrayContaining(["common", "dwarvish"]));
  });
  it("is complete: no outstanding issues", () => {
    expect(derive(ch, content).issues).toEqual([]);
  });
});
