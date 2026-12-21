import { describe, expect, it } from "vitest";
import type { Monster, Spell, SpellDamage, StatEntry } from "@cs/schema";
import { castOptions, parseCasting, spellIndex } from "./monster-spells.ts";
import { planTurn, type Unit } from "./ai.ts";
import { blankGrid } from "./grid.ts";

// Invented spells and casters (app/ is public: no book text here).
const spell = (id: string, name: string, level: number, range: Spell["range"], text = "", more: Partial<Spell> = {}): Spell => ({
  id, name, level, school: "evocation", ritual: false, castingTime: { amount: 1, unit: "action" }, range,
  components: { v: true, s: true }, duration: { kind: "instantaneous", concentration: false }, classes: ["wizard"], text, ...more,
}) as unknown as Spell;
const SPELLS = [
  spell("ember-dart", "Ember Dart", 0, { kind: "ranged", distance: 120, unit: "feet" }),
  spell("glow-burst", "Glow Burst", 0, { kind: "ranged", distance: 60, unit: "feet" }),
  spell("star-needles", "Star Needles", 1, { kind: "ranged", distance: 120, unit: "feet" }),
  spell("blast-globe", "Blast Globe", 3, { kind: "ranged", distance: 150, unit: "feet" }, "Each creature in a 20-foot-radius sphere centered on that point must save."),
  spell("frost-fan", "Frost Fan", 1, { kind: "self", area: "15-foot cone" }),
  spell("quiet-veil", "Quiet Veil", 2, { kind: "self" }, "", { duration: { kind: "timed", amount: 1, unit: "minute", concentration: true } } as Partial<Spell>),
];
const DAMAGE: SpellDamage[] = [
  { id: "ember-dart", spell: "ember-dart", kind: "damage", parts: [{ dice: "1d10", type: "fire" }], attack: "ranged" },
  { id: "glow-burst", spell: "glow-burst", kind: "damage", parts: [{ dice: "1d8", type: "radiant" }], save: { ability: "dex", half: false } },
  { id: "star-needles", spell: "star-needles", kind: "damage", parts: [{ dice: "1d4 + 1", type: "force" }], count: 3 },
  { id: "blast-globe", spell: "blast-globe", kind: "damage", parts: [{ dice: "8d6", type: "fire" }], save: { ability: "dex", half: true } },
  { id: "frost-fan", spell: "frost-fan", kind: "damage", parts: [{ dice: "3d6", type: "cold" }], save: { ability: "con", half: true } },
] as SpellDamage[];
const spells = new Map(SPELLS.map((s) => [s.id, s])), damage = new Map(DAMAGE.map((d) => [d.spell, d]));
const lookup = spellIndex(SPELLS);

const trait = (name: string, text: string) => ({ name, text }) as StatEntry;
const mon = (name: string, traits: StatEntry[], actions: StatEntry[] = []): Monster => ({
  id: name.toLowerCase(), name, size: "medium", type: "humanoid", tags: [], alignment: "any", ac: [{ value: 12 }], hp: { average: 40 },
  speed: { walk: 30 }, abilities: { str: 9, dex: 14, con: 11, int: 17, wis: 12, cha: 11 }, saves: {}, skills: {}, vulnerabilities: [], resistances: [], immunities: [],
  conditionImmunities: [], senses: { passivePerception: 11 }, languages: "—", cr: 6, xp: 2300, traits, actions, reactions: [],
}) as unknown as Monster;
const staff = { name: "Staff", text: "Melee Weapon Attack: +2 to hit, reach 5 ft., one target. Hit: 2 (1d6 − 1) bludgeoning damage.",
  attack: { kind: "melee-weapon", toHit: 2, reach: 5, target: "one target", damage: [{ average: 2, dice: "1d6-1", type: "bludgeoning" }] } } as StatEntry;

const sage = mon("Ash Sage", [trait("Spellcasting", "The sage is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). It has the following spells prepared:\nCantrips (at will): ember dart, glow burst\n1st level (4 slots): star needles, frost fan\n2nd level (3 slots): quiet veil\n3rd level (2 slots): blast globe, unknown thing")], [staff]);
const seer = mon("Dune Seer", [trait("Innate Spellcasting", "The seer's innate spellcasting ability is Charisma (spell save DC 12, +4 to hit with spell attacks). It can innately cast: At will: ember dort 1/day each: blast globe, star needles (self only)")]);

describe("monster spellcasting", () => {
  it("reads slots, cantrips and daily uses; scanned names match a letter off", () => {
    const c = parseCasting(sage, lookup);
    expect(c.pools.map((p) => `${p.key}=${p.max}`)).toEqual(["slot:1=4", "slot:2=3", "slot:3=2"]);
    expect(c.spells.find((s) => s.name === "Star Needles")).toMatchObject({ spell: "star-needles", minSlot: 1, pools: ["slot:1", "slot:2", "slot:3"], dc: 14, toHit: 6, casterLevel: 9 });
    expect(c.spells.find((s) => s.name === "unknown thing")?.spell).toBeUndefined();
    const i = parseCasting(seer, lookup);
    expect(i.spells.find((s) => s.spell === "ember-dart")?.pools).toEqual([]); // "ember dort" (scanned) is Ember Dart, at will
    expect(i.pools.map((p) => `${p.key}=${p.max}`)).toEqual(["day:0:blast globe=1", "day:0:star needles=1"]);
  });
  it("reads one-sentence innate casting and at-will spell levels", () => {
    const imp = mon("Cinder Imp", [trait("Innate Spellcasting (1/Day)", "The imp can innately cast blast globe (spell save DC 11), requiring no material components. Its innate spellcasting ability is Charisma.")]);
    expect(parseCasting(imp, lookup)).toMatchObject({ spells: [{ spell: "blast-globe", dc: 11, pools: ["day:0:blast globe"] }], pools: [{ max: 1 }] });
    const titan = mon("Ember Titan", [trait("Innate Spellcasting", "The titan can innately cast blast globe (spell save DC 19) at will, requiring no material components.")]);
    expect(parseCasting(titan, lookup).spells[0]?.pools).toEqual([]);
    const elder = mon("Elder", [trait("Spellcasting", "It is a 20th-level spellcaster (spell save DC 20, +12 to hit with spell attacks):\nCantrips (at will): ember dart\n1st level (at will): star needles\n3rd level (2 slots): blast globe")]);
    const c = parseCasting(elder, lookup);
    expect(c.spells.find((x) => x.spell === "star-needles")?.pools).toEqual([]);
    expect(c.pools.map((p) => p.key)).toEqual(["slot:3"]);
  });
  it("turns damage spells into entries: attack, save, darts, areas; cantrips grow; spent pools drop out", () => {
    const c = parseCasting(sage, lookup);
    const all = castOptions(c, {}, spells, damage);
    const by = (id: string) => all.find((x) => x.spell === id)!;
    expect(by("ember-dart").entry.attack).toMatchObject({ kind: "ranged-spell", toHit: 6, damage: [{ average: 11, dice: "2d10", type: "fire" }] }); // level 9: two dice
    expect(by("glow-burst")).toMatchObject({ area: false, save: { ability: "dex", dc: 14, half: false }, avg: 9 });
    expect(by("star-needles")).toMatchObject({ auto: true, count: 3, avg: 3, pool: "slot:1", slot: 1 });
    expect(by("blast-globe")).toMatchObject({ area: true, pool: "slot:3" });
    expect(by("blast-globe").entry.text).toMatch(/20-foot-radius sphere centered on a point within 150 feet/);
    expect(by("frost-fan").entry.text).toMatch(/15-foot cone/);
    expect(all.some((x) => x.spell === "quiet-veil")).toBe(false); // concentration, no damage: not planned
    // the 3rd-level slots spent: no globe; 1st-level slots spent: star needles takes a 2nd-level slot
    const later = castOptions(c, { "slot:3": 2, "slot:1": 4 }, spells, damage);
    expect(later.some((x) => x.spell === "blast-globe")).toBe(false);
    expect(later.find((x) => x.spell === "star-needles")?.pool).toBe("slot:2");
  });
});

const U = (uid: string, x: number, y: number, more: Partial<Unit> = {}): Unit =>
  ({ uid, name: uid, x, y, size: "medium", side: "party", pc: true, hp: 30, maxHp: 30, ac: 15, speeds: { walk: 30 }, saves: { dex: 1, con: 2 }, ...more });
const g = blankGrid(30, 30);

describe("planTurn with spells", () => {
  const casts = castOptions(parseCasting(sage, lookup), {}, spells, damage);
  it("a crowd gets the sphere", () => {
    const units = [U("me", 2, 2, { side: "monster", pc: false, hp: 40, maxHp: 40 }), U("a", 20, 10), U("b", 21, 11), U("c", 20, 12), U("d", 22, 10)];
    const p = planTurn({ grid: g, units, me: "me", monster: sage, casts, leniency: "off" });
    expect(p.kind).toBe("area");
    expect(p.area?.entry).toMatch(/^Blast Globe/);
    expect(p.area?.targets.length).toBeGreaterThanOrEqual(3);
    expect(p.why.some((w) => /level 3 slot/.test(w))).toBe(true);
  });
  it("one lone enemy gets a cantrip, not the big spell", () => {
    const units = [U("me", 2, 2, { side: "monster", pc: false, hp: 40, maxHp: 40 }), U("a", 14, 2)];
    const p = planTurn({ grid: g, units, me: "me", monster: sage, casts, leniency: "off" });
    expect(p.kind).toBe("attack");
    expect(p.attacks[0]!.entry).not.toMatch(/Blast Globe/);
    expect(p.summary).not.toMatch(/Staff/);
  });
  it("taught to save its slots, it keeps the sphere for a bigger crowd than two", () => {
    const units = [U("me", 2, 2, { side: "monster", pc: false, hp: 40, maxHp: 40 }), U("a", 20, 10), U("b", 21, 10)];
    const before = planTurn({ grid: g, units, me: "me", monster: sage, casts, leniency: "off" });
    expect(before.features.spell).toBe(1);
    const p = planTurn({ grid: g, units, me: "me", monster: sage, casts, leniency: "off", tactics: { spell: -6, area: -6 } });
    expect(p.features.spell ?? 0).toBeLessThan(1);
    expect(p.summary).not.toMatch(/Blast Globe/);
  });
  it("without spells it can only use its staff", () => {
    const units = [U("me", 2, 2, { side: "monster", pc: false, hp: 40, maxHp: 40 }), U("a", 3, 2)];
    const p = planTurn({ grid: g, units, me: "me", monster: sage, leniency: "off" });
    expect(p.attacks[0]?.entry).toBe("Staff");
  });
});
