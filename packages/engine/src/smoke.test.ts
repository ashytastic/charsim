import { describe, expect, it } from "vitest";
import { Content, baseCandidates, carriedWeight } from "./content.ts";
import { emptyCharacter, type CharacterData } from "./character.ts";
import { derive } from "./derive.ts";
import { spellOptions } from "./spells.ts";
import { CHAIN_FORMS, FAMILIAR_FORMS, STEED_FORMS, companionOptions, creatureView, inForm, wildShapeLimits, wildShapeOptions } from "./forms.ts";
import type { Monster } from "@cs/schema";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { autoPick, hasContent, loadRows } from "./load-test-content.ts";


describe.skipIf(!hasContent)("every class and subclass derives without errors", () => {
  const content = hasContent ? new Content(loadRows(), { ...DEFAULT_SETTINGS, optionalClassFeatures: true }) : (null as never);
  const subclasses = hasContent ? [...content.subclasses.values()] : [];
  it.each(subclasses.map((s) => [s.id, s.class]))("%s", (sub, cls) => {
    for (const level of [1, 5, 11, 20]) {
      const ch = emptyCharacter();
      ch.race = { id: "human" };
      ch.background = "acolyte";
      ch.abilities = { method: "manual", base: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 } };
      ch.levels = Array.from({ length: level }, () => ({ class: cls }));
      ch.subclasses = { [cls]: sub };
      autoPick(ch, content);
      const d = derive(ch, content);
      expect(d.level).toBe(level);
      expect(d.hp.max).toBeGreaterThan(0);
      const bad = d.issues.filter((i) => !/more cantrip|more spell|spellbook|choose .* more|manual/i.test(i) && !/ability score method/.test(i));
      expect(bad, `${sub} L${level}`).toEqual([]);
      for (const r of d.resources) expect(Number.isFinite(r.uses), `${sub} ${r.id}`).toBe(true);
    }
  });

  it("multiclass wizard 3 / cleric 2 has caster level 5 slots", () => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "sage";
    ch.abilities = { method: "manual", base: { str: 10, dex: 14, con: 14, int: 15, wis: 15, cha: 10 } };
    ch.levels = [{ class: "wizard" }, { class: "wizard" }, { class: "cleric" }, { class: "wizard" }, { class: "cleric" }];
    ch.subclasses = { wizard: "wizard/school-of-evocation", cleric: "cleric/life-domain" };
    autoPick(ch, content);
    const d = derive(ch, content);
    expect(d.slots).toEqual([4, 3, 2]);
    expect(d.casters.map((c) => c.id).sort()).toEqual(["cleric", "wizard"]);
    expect(d.proficiencies.saves.sort()).toEqual(["int", "wis"]);
    // HP: 6 + 4 + 5 + 4 + 5 (averages) + 5 × CON 2
    expect(d.hp.max).toBe(6 + 4 + 5 + 4 + 5 + 10);
  });
});

describe.skipIf(!hasContent)("option lists follow class and campaign rules", () => {
  const rows = hasContent ? loadRows() : [];
  const styles = (cls: string, ocf: boolean) => {
    const content = new Content(rows, { ...DEFAULT_SETTINGS, optionalClassFeatures: ocf });
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "soldier";
    ch.levels = Array.from({ length: 2 }, () => ({ class: cls }));
    const slot = derive(ch, content).choices.find((c) => c.title === "Fighting Style")!;
    return slot.options.map((o) => o.id.split("/")[1]).sort();
  };
  it("PHB only without Tasha's optional class features", () => {
    expect(styles("fighter", false)).toEqual(["archery", "defense", "dueling", "great-weapon-fighting", "protection", "two-weapon-fighting"]);
    expect(styles("paladin", false)).toEqual(["defense", "dueling", "great-weapon-fighting", "protection"]);
  });
  it("each class gets its own Tasha's styles (TCE p. 41, 53, 57)", () => {
    expect(styles("fighter", true)).toEqual(["archery", "blind-fighting", "defense", "dueling", "great-weapon-fighting", "interception", "protection", "superior-technique", "thrown-weapon-fighting", "two-weapon-fighting", "unarmed-fighting"]);
    expect(styles("paladin", true)).toEqual(["blessed-warrior", "blind-fighting", "defense", "dueling", "great-weapon-fighting", "interception", "protection"]);
    expect(styles("ranger", true)).toEqual(["archery", "blind-fighting", "defense", "druidic-warrior", "dueling", "thrown-weapon-fighting", "two-weapon-fighting"]);
  });
});

describe.skipIf(!hasContent)("spell choices that belong to the Spells step", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  it("wizard spellbook is not a separate feature choice", () => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "sage"; ch.levels = [{ class: "wizard" }];
    const d = derive(ch, content);
    expect(d.choices.filter((c) => c.kind === "spell")).toEqual([]);
    expect(d.casters[0]).toMatchObject({ preparation: "spellbook", spellbookMin: 6, cantrips: 3 });
  });
  it("Magical Secrets picks count toward bard spells known (bard 10: 14 = 12 + 2 secrets)", () => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "entertainer";
    ch.levels = Array.from({ length: 10 }, () => ({ class: "bard" }));
    const d = derive(ch, content);
    expect(d.choices.filter((c) => c.kind === "spell" && c.origin.startsWith("Bard 10")).map((c) => c.count)).toEqual([2]);
    expect(d.casters[0]!.known).toBe(12);
  });
  it("dunamancy spells reach only Chronurgy/Graviturgy wizards (EGW p. 186)", () => {
    if (!content.subclasses.has("wizard/chronurgy")) return;
    const wizard = (sub?: string) => {
      const ch = emptyCharacter();
      ch.race = { id: "human" }; ch.background = "sage"; ch.levels = [{ class: "wizard" }, { class: "wizard" }];
      if (sub) ch.subclasses = { wizard: sub };
      return spellOptions(derive(ch, content).casters[0]!, content).map((s) => s.id);
    };
    expect(wizard("wizard/chronurgy")).toEqual(expect.arrayContaining(["sapping-sting", "gift-of-alacrity", "magnify-gravity"]));
    expect(wizard("wizard/graviturgy")).toContain("sapping-sting");
    expect(wizard("wizard/evocation")).not.toContain("sapping-sting");
  });
});

describe.skipIf(!hasContent)("Explorer's Guide to Wildemount options", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const fighter = (race: CharacterData["race"]) => {
    const ch = emptyCharacter();
    ch.race = race; ch.background = "soldier"; ch.levels = [{ class: "fighter" }];
    return derive(ch, content);
  };
  it("draconblood replaces the dragonborn ability scores and damage resistance (EGW p. 168)", () => {
    if (!content.subraces.has("dragonborn/draconblood")) return;
    const d = fighter({ id: "dragonborn", subrace: "dragonborn/draconblood" });
    expect([d.abilities.int.bonus, d.abilities.cha.bonus, d.abilities.str.bonus]).toEqual([2, 1, 0]);
    expect(d.senses.darkvision).toBe(60);
    const ids = d.features.map((f) => f.id);
    expect(ids).not.toContain("dragonborn/damage-resistance");
    expect(ids).toEqual(expect.arrayContaining(["dragonborn/breath-weapon", "dragonborn/draconblood/forceful-presence"]));
  });
  it("the Wildemount orc has no Intelligence penalty and two Primal Intuition skills (EGW p. 178)", () => {
    if (!content.races.has("orc-exandria")) return;
    const d = fighter({ id: "orc-exandria" });
    expect([d.abilities.str.bonus, d.abilities.con.bonus, d.abilities.int.bonus]).toEqual([2, 1, 0]);
    expect(d.choices.find((c) => c.kind === "proficiency" && c.origin.includes("Orc"))?.count).toBe(2);
  });
});

describe.skipIf(!hasContent)("living sheet buffs (spell-effects)", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const withBuffs = (...spells: string[]) => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "soldier"; ch.levels = [{ class: "fighter" }];
    ch.play.effects = spells.map((s, i) => ({ uid: `b${i}`, name: s, spell: s, from: "you", effects: content.spellEffects.get(s)!.effects }));
    return derive(ch, content);
  };
  it("Shield of Faith adds 2 AC; Haste adds 2 AC and doubles speed; Slow takes 2 from Dex saves (PHB pp. 275, 250, 277)", () => {
    if (!content.spellEffects.has("shield-of-faith")) return;
    const plain = withBuffs();
    expect(withBuffs("shield-of-faith").ac.value).toBe(plain.ac.value + 2);
    const h = withBuffs("haste");
    expect([h.ac.value, h.speed.walk]).toEqual([plain.ac.value + 2, plain.speed.walk * 2]);
    const s = withBuffs("slow");
    expect([s.abilities.dex.save, s.abilities.str.save, s.speed.walk, s.ac.value]).toEqual([plain.abilities.dex.save - 2, plain.abilities.str.save, plain.speed.walk / 2, plain.ac.value - 2]);
  });
  it("Barkskin sets a minimum AC of 16, Aid adds 5 hit points, Warding Bond adds 1 to every save", () => {
    if (!content.spellEffects.has("barkskin")) return;
    const plain = withBuffs();
    expect(withBuffs("barkskin").ac.value).toBe(Math.max(16, plain.ac.value));
    expect(withBuffs("aid").hp.max).toBe(plain.hp.max + 5);
    const w = withBuffs("warding-bond");
    expect(w.abilities.wis.save).toBe(plain.abilities.wis.save + 1);
    expect(w.defenses.resistances).toContain("fire");
  });
});

describe.skipIf(!hasContent)("living sheet: carrying, exhaustion, conditions", () => {
  const rows = hasContent ? loadRows() : [];
  const make = (race: string, enc: "none" | "standard" | "variant", play: Partial<CharacterData["play"]> = {}, gold = 0) => {
    const content = new Content(rows, { ...DEFAULT_SETTINGS, encumbrance: enc });
    const ch = emptyCharacter();
    ch.race = { id: race }; ch.background = "soldier"; ch.levels = [{ class: "fighter" }];
    ch.abilities.base = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
    ch.coins.gp = gold;
    ch.play = { ...ch.play, ...play };
    return derive(ch, content);
  };
  it("capacity is Str × 15, doubled by Powerful Build (PHB p. 176, VGM goliath)", () => {
    const h = make("human", "none");
    expect(h.encumbrance.capacity).toBe(h.abilities.str.score * 15);
    if (rows.some((r) => r.id === "goliath")) { const g = make("goliath", "none"); expect(g.encumbrance.capacity).toBe(g.abilities.str.score * 30); }
  });
  it("variant encumbrance slows by 10 and 20 feet (PHB p. 176)", () => {
    const light = make("human", "variant");
    const str = light.abilities.str.score;
    expect(make("human", "variant", {}, (str * 5 + 1) * 50).speed.walk).toBe(light.speed.walk - 10); // coins: 50 per lb.
    const heavy = make("human", "variant", {}, (str * 10 + 1) * 50);
    expect([heavy.speed.walk, heavy.encumbrance.status]).toEqual([light.speed.walk - 20, "heavily-encumbered"]);
    expect(make("human", "none", {}, (str * 10 + 1) * 50).speed.walk).toBe(light.speed.walk);
  });
  it("exhaustion halves speed at 2 and hit point maximum at 4; grappled means speed 0 (PHB p. 291, 290)", () => {
    const fresh = make("human", "none");
    expect(make("human", "none", { exhaustion: 2 }).speed.walk).toBe(fresh.speed.walk / 2);
    expect(make("human", "none", { exhaustion: 4 }).hp.max).toBe(Math.floor(fresh.hp.max / 2));
    expect(make("human", "none", { conditions: ["grappled"] }).speed.walk).toBe(0);
  });
});

describe.skipIf(!hasContent)("magic items (DMG p. 136–138)", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const fighter = (inventory: CharacterData["inventory"]) => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "soldier"; ch.levels = [{ class: "fighter" }];
    ch.abilities.base = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
    ch.inventory = inventory;
    return derive(ch, content);
  };
  it("Gauntlets of Ogre Power set Strength to 19, but only while worn and attuned", () => {
    expect(fighter([{ uid: "g", magic: "gauntlets-of-ogre-power", qty: 1, equipped: true, attuned: true }]).abilities.str.score).toBe(19);
    expect(fighter([{ uid: "g", magic: "gauntlets-of-ogre-power", qty: 1, equipped: true }]).abilities.str.score).toBe(11);
  });
  it("Cloak of Protection: +1 AC and saving throws", () => {
    const plain = fighter([]);
    const cloak = fighter([{ uid: "c", magic: "cloak-of-protection", qty: 1, equipped: true, attuned: true }]);
    expect([cloak.ac.value, cloak.abilities.wis.save]).toEqual([plain.ac.value + 1, plain.abilities.wis.save + 1]);
  });
  it("+2 longsword adds to attack and damage; +1 shield adds to AC", () => {
    const plain = fighter([{ uid: "w", item: "longsword", qty: 1 }, { uid: "s", item: "shield", qty: 1, equipped: true }]);
    const magic = fighter([{ uid: "w", item: "longsword", magic: "weapon-plus", variant: "weapon-plus-2", qty: 1 }, { uid: "s", item: "shield", magic: "shield-plus", variant: "shield-plus-1", qty: 1, equipped: true }]);
    const a = (d: typeof plain) => d.attacks.find((x) => x.uid === "w")!;
    expect(a(magic).bonus).toBe(a(plain).bonus + 2);
    expect(a(magic).name).toMatch(/\+2/);
    expect(magic.ac.value).toBe(plain.ac.value + 1);
  });
  it("more than 3 attuned items is flagged", () => {
    const four = ["cloak-of-protection", "gauntlets-of-ogre-power", "cloak-of-protection", "cloak-of-protection"].map((m, i) => ({ uid: `a${i}`, magic: m, qty: 1, attuned: true }));
    expect(fighter(four).issues.some((x) => /limit is 3/.test(x))).toBe(true);
  });
});

describe.skipIf(!hasContent)("containers (DMG p. 153)", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  it("Bag of Holding weighs 15 lb. and its contents count for nothing", () => {
    const inv = [
      { uid: "bag", magic: "bag-of-holding", qty: 1 },
      { uid: "rope", item: "hempen-rope", qty: 2, inside: "bag" },
      { uid: "rations", item: "rations", qty: 5 },
    ];
    const rope = content.items.get("hempen-rope")!.weightLb!, ration = content.items.get("rations")!.weightLb!;
    const w = carriedWeight(content, inv, 0);
    expect(w.total).toBe(15 + 5 * ration);
    expect(w.contents.bag).toBe(2 * rope);
  });
});

describe.skipIf(!hasContent)("what a magic weapon or armor can be", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const names = (id: string) => baseCandidates(content.magicItems.get(id)!, content).map((i) => i.name);
  it("reads the printed parenthetical", () => {
    expect(names("arrow-of-slaying")).toEqual(["Arrow"]);
    expect(names("vorpal-sword")).toEqual(expect.arrayContaining(["Greatsword", "Longsword", "Scimitar"]));
    expect(names("vorpal-sword")).not.toEqual(expect.arrayContaining(["Rapier"]));
    expect(names("vorpal-sword")).not.toContain("Shortsword");
    expect(names("giant-slayer")).toEqual(expect.arrayContaining(["Battleaxe", "Greataxe", "Handaxe", "Longsword", "Rapier"]));
    expect(names("sun-blade")).toEqual(["Longsword"]);
    expect(names("glamoured-studded-leather")).toEqual(["Studded leather"]);
    expect(names("hunters-coat")).toEqual(["Leather"]);
    expect(names("mithral-armor")).not.toContain("Hide");
    expect(names("mithral-armor")).toContain("Plate");
    expect(names("shield-plus")).toEqual(["Shield"]);
  });
  it("every magic weapon and armor can be at least one item", () => {
    for (const mi of content.magicItems.values()) if (mi.type === "weapon" || mi.type === "armor") expect(baseCandidates(mi, content).length, mi.id).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasContent)("Wild Shape and companions (PHB pp. 66–69, 93, 107, 240)", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const rows = hasContent ? loadRows() : [];
  const monsters = rows.filter((r) => r.collection === "monsters").map((r) => r.data as Monster);
  const byId = (id: string) => monsters.find((m) => m.id === id)!;
  const make = (cls: string, level: number, sub?: string) => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "acolyte"; ch.levels = Array.from({ length: level }, () => ({ class: cls }));
    if (sub) ch.subclasses = { [cls]: sub };
    ch.abilities.base = { str: 8, dex: 12, con: 14, int: 10, wis: 16, cha: 10 };
    return derive(ch, content);
  };
  const ids = (d: ReturnType<typeof make>) => wildShapeOptions(monsters, wildShapeLimits(d)!).map((m) => m.id);

  it("the Beast Shapes table matches the printed one", () => {
    const text = content.classes.get("druid")!.features.find((f) => f.id === "druid/wild-shape")!.text;
    expect(text).toContain("| 2nd | 1/4 | No flying or swimming speed | Wolf |");
    expect(text).toContain("| 4th | 1/2 | No flying speed | Crocodile |");
    expect(text).toContain("| 8th | 1 | — | Giant eagle |");
    expect(text).toContain("half your druid level (rounded down)");
  });
  it("limits by druid level: wolf at 2, crocodile at 4, giant eagle at 8", () => {
    expect(wildShapeLimits(make("fighter", 2))).toBeUndefined();
    const d2 = ids(make("druid", 2)), d4 = ids(make("druid", 4)), d8 = ids(make("druid", 8));
    expect(d2).toContain("wolf"); expect(d2).not.toContain("crocodile"); expect(d2).not.toContain("giant-eagle");
    expect(d4).toContain("crocodile"); expect(d4).not.toContain("giant-eagle");
    expect(d8).toContain("giant-eagle");
    expect(wildShapeLimits(make("druid", 8))!.hours).toBe(4);
  });
  it("Circle of the Moon: CR 1 at 2nd level, level ÷ 3 from 6th, elementals at 10th", () => {
    expect(wildShapeLimits(make("druid", 2, "druid/moon"))!.maxCr).toBe(1);
    expect(wildShapeLimits(make("druid", 9, "druid/moon"))!.maxCr).toBe(3);
    expect(ids(make("druid", 2, "druid/moon"))).toContain("brown-bear");
    expect(ids(make("druid", 10, "druid/moon"))).toContain("fire-elemental");
  });
  it("in wild shape: the beast's body, your mind and proficiencies", () => {
    const d = make("druid", 2);
    const v = creatureView(byId("wolf"), { mode: "wild-shape", d });
    expect([v.abilities.str.score, v.abilities.dex.score, v.abilities.con.score]).toEqual([12, 15, 12]);
    expect([v.abilities.wis.score, v.abilities.int.score]).toEqual([d.abilities.wis.score, d.abilities.int.score]);
    expect(v.abilities.wis.save).toBe(d.abilities.wis.save); // druid is proficient in Wisdom saves
    expect([v.hpMax, v.ac, v.attacks[0]!.toHit]).toEqual([11, 13, 4]);
    // the sheet's panels in the form: the wolf's Dexterity, its Perception +3 against the druid's own
    const f = inForm(d, v);
    expect([f.abilities.dex.score, f.abilities.dex.mod, f.abilities.wis.score]).toEqual([15, 2, d.abilities.wis.score]);
    expect(f.initiative).toBe(d.initiative - d.abilities.dex.mod + 2);
    expect(f.skills.perception.bonus).toBe(Math.max(3, d.skills.perception.bonus));
    expect(f.skills.stealth.bonus).toBeGreaterThanOrEqual(4);
    expect(f.abilities.wis.save).toBe(d.abilities.wis.save);
  });
  it("Ranger's Companion adds proficiency and has at least 4 × ranger level hit points", () => {
    const d = make("ranger", 3, "ranger/beast-master");
    const v = creatureView(byId("wolf"), { mode: "companion", companion: { uid: "c", kind: "beast", monster: "wolf" }, d });
    expect([v.hpMax, v.ac, v.attacks[0]!.toHit, v.attacks[0]!.damage]).toEqual([12, 15, 6, "2d4+4"]);
    expect(companionOptions(monsters, "beast").every((m) => m.cr <= 0.25 && m.type === "beast")).toBe(true);
  });
  it("familiar, chain and steed forms exist and are the printed ones", () => {
    const ff = content.spells.get("find-familiar")!.text.toLowerCase(), fs = content.spells.get("find-steed")!.text.toLowerCase();
    for (const id of FAMILIAR_FORMS) { expect(byId(id), id).toBeDefined(); expect(ff).toContain(id === "quipper" ? "fish (quipper)" : id === "frog" ? "frog (toad)" : id.replace(/-/g, " ")); }
    for (const id of STEED_FORMS) { expect(byId(id), id).toBeDefined(); expect(fs).toContain(id); }
    for (const id of CHAIN_FORMS) expect(byId(id), id).toBeDefined();
    expect(companionOptions(monsters, "chain")).toHaveLength(FAMILIAR_FORMS.length + CHAIN_FORMS.length);
  });
});

describe.skipIf(!hasContent)("Customizing Your Origin: proficiency and language swaps", () => {
  const content = hasContent ? new Content(loadRows(), { ...DEFAULT_SETTINGS, customOrigin: true }) : (null as never);
  const elf = (choices: Record<string, string[]> = {}, custom = true) => {
    const ch = emptyCharacter();
    ch.race = { id: "elf", subrace: "elf/high-elf", customOrigin: custom }; ch.background = "sage"; ch.levels = [{ class: "wizard" }];
    ch.choices = choices;
    return derive(ch, content);
  };
  it("a slot per racial proficiency, kept by default and not an open issue", () => {
    const d = elf();
    const swaps = d.choices.filter((c) => c.kind === "origin-swap");
    expect(swaps.map((s) => s.swapOf)).toEqual(expect.arrayContaining(["perception", "longsword", "common", "elvish"]));
    expect(swaps.every((s) => s.selected[0] === s.swapOf)).toBe(true);
    expect(d.issues.filter((i) => /Customizing Your Origin/.test(i) && !/racial increases/.test(i))).toEqual([]);
    expect(elf({}, false).choices.some((c) => c.kind === "origin-swap")).toBe(false);
  });
  it("follows the Proficiency Swaps table", () => {
    const d = elf();
    const opts = (id: string) => d.choices.find((c) => c.kind === "origin-swap" && c.swapOf === id)!.options.map((o) => o.id);
    expect(opts("perception")).toContain("performance");
    expect(opts("perception")).not.toContain("longsword");
    expect(opts("longsword")).toEqual(expect.arrayContaining(["dagger", "rapier", "thieves-tools"]));
    expect(opts("elvish")).toContain("draconic");
    expect(opts("elvish")).not.toContain("thieves-cant");
  });
  it("a swap replaces the proficiency on the sheet", () => {
    const base = elf();
    const key = (id: string) => base.choices.find((c) => c.kind === "origin-swap" && c.swapOf === id)!.key;
    const d = elf({ [key("perception")]: ["performance"], [key("longsword")]: ["thieves-tools"], [key("elvish")]: ["draconic"] });
    expect(d.proficiencies.skills).not.toContain("perception");
    expect(d.proficiencies.skills).toContain("performance");
    expect(d.proficiencies.tools).toContain("thieves-tools");
    expect(d.proficiencies.weapons).not.toContain("longsword");
    expect(d.proficiencies.languages).toEqual(expect.arrayContaining(["common", "draconic"]));
    expect(d.proficiencies.languages).not.toContain("elvish");
  });
});
