import { describe, expect, it } from "vitest";
import { Content } from "./content.ts";
import { derive } from "./derive.ts";
import { DEFAULT_SETTINGS, type CampaignSettings } from "./settings.ts";
import { POINT_BUY_COST } from "./rules.ts";
import { POINT_BUY_SPREADS, generateCharacter, mulberry32 } from "./generator.ts";
import { hasContent, loadRows } from "./load-test-content.ts";
import { lifeGold, rollOnTable } from "./life.ts";
import { rollName } from "./names.ts";
import type { RollTable } from "@dnd/schema";

it("point-buy spreads cost exactly 27 points", () => {
  for (const s of POINT_BUY_SPREADS) expect(s.reduce((a, v) => a + POINT_BUY_COST[v]!, 0)).toBe(27);
});

describe.skipIf(!hasContent)("random character generator", () => {
  const rows = hasContent ? loadRows() : [];
  const variants: [string, Partial<CampaignSettings>][] = [
    ["defaults", {}],
    ["everything on", { optionalClassFeatures: true, customOrigin: true, hpMethod: "roll", startingEquipment: "gold" }],
    ["PHB only, no feats, array", { books: ["PHB"], feats: false, abilityMethods: ["standard-array"], variantHuman: false }],
    ["rolled only", { abilityMethods: ["rolled"] }],
  ];
  it.each(variants)("every character is complete (%s)", (_name, extra) => {
    const content = new Content(rows, { ...DEFAULT_SETTINGS, ...extra });
    const rng = mulberry32(12345);
    for (let i = 0; i < 120; i++) {
      const level = 1 + (i % 20);
      const g = generateCharacter(content, rng, { level });
      const d = derive(g.data, content);
      expect(d.issues, `${g.log.join(" · ")}`).toEqual([]);
      expect(d.level).toBe(level);
      expect(g.data.equipment.applied).toBe(true);
      expect(g.data.details.alignment).toBeTruthy();
      expect(g.data.details.bonds).toBeTruthy();
    }
  });

  it("puts the best score in the class's main ability and keeps fixed picks", () => {
    const content = new Content(rows, DEFAULT_SETTINGS);
    const rng = mulberry32(7);
    for (let i = 0; i < 20; i++) {
      const g = generateCharacter(content, rng, { class: "wizard", race: "dwarf", background: "sage", method: "standard-array", level: 3 });
      expect(g.data.abilities.base.int).toBe(15);
      expect(g.data.race.id).toBe("dwarf");
      expect(g.data.background).toBe("sage");
      expect(g.data.subclasses.wizard).toBeTruthy();
      expect(derive(g.data, content).issues).toEqual([]);
    }
  });

  it("skips evil ideals unless asked", () => {
    const content = new Content(rows, DEFAULT_SETTINGS);
    const rng = mulberry32(99);
    for (let i = 0; i < 200; i++) expect(generateCharacter(content, rng).data.details.alignment).not.toMatch(/evil/i);
  });
});

describe.skipIf(!hasContent)("XGE life story", () => {
  const rows = hasContent ? loadRows() : [];
  const tables = rows.filter((r) => r.collection === "tables").map((r) => r.data as RollTable).filter((t) => t.category === "life");
  const content = hasContent ? new Content(rows, DEFAULT_SETTINGS) : (null as never);

  it("open-ended rows catch modified rolls (Childhood Home with Wretched −40, XGE p. 64)", () => {
    const home = tables.find((t) => t.id === "life/childhood-home")!;
    expect(rollOnTable(home, () => 0, -40).row.cells[0]).toBe("On the streets");
    expect(rollOnTable(home, () => 0.999, 40).row.cells[0]).toBe("Palace or castle");
  });

  it("rolls origins, decisions and events into the backstory", () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 100; i++) {
      const g = generateCharacter(content, rng, { lifeTables: tables, background: i % 2 ? "acolyte" : undefined, class: i % 3 ? "fighter" : undefined });
      expect(g.life!.sections.map((s) => s.title)).toContain("Origins");
      expect(g.life!.sections.find((s) => s.title === "Life events")!.facts.length).toBeGreaterThanOrEqual(2);
      if (i % 2) expect(g.data.details.backstory).toMatch(/Acolyte \(background\)/);
      if (i % 3) expect(g.data.details.backstory).toMatch(/Fighter \(class\)/);
    }
  });

  it("gold from life events lands in the starting coins", () => {
    let seen = 0;
    for (let i = 0; i < 300 && seen < 5; i++) {
      const plain = generateCharacter(content, mulberry32(1000 + i), { race: "human", class: "fighter", background: "acolyte" });
      const g = generateCharacter(content, mulberry32(1000 + i), { race: "human", class: "fighter", background: "acolyte", lifeTables: tables });
      const gp = lifeGold(g.life!);
      if (!gp) continue;
      seen++;
      expect(g.data.coins.gp).toBe(plain.data.coins.gp + gp);
      expect(g.log.join("\n")).toContain(`Life events: +${gp} gp`);
      expect(g.data.details.backstory).toMatch(new RegExp(`rolled ${gp} gp|rolled \\d+ gp`));
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("variant backgrounds use their parent's table", () => {
    const g = generateCharacter(content, mulberry32(1), { lifeTables: tables, background: "criminal/spy" });
    expect(g.data.details.backstory).toMatch(/Criminal \(background\)/);
  });
});

describe.skipIf(!hasContent)("names (race name sections of every book)", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const lists = hasContent ? content.names : [];
  const all = (race: string) => lists.filter((n) => n.race === race).flatMap((n) => n.lists.flatMap((l) => l.names));

  it("dwarves get a given name and a clan name", () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 50; i++) {
      const r = rollName(lists, "dwarf", rng)!;
      const [given, clan] = r.name.split(" ");
      expect(all("dwarf")).toContain(given);
      expect(lists.find((n) => n.id === "names/dwarf")!.lists.find((l) => l.kind === "family")!.names).toContain(clan);
      expect(all("dwarf").filter((n) => n === given).length).toBeGreaterThan(0);
    }
  });

  it("dragonborn put the clan name first (PHB p. 33)", () => {
    const clans = lists.find((n) => n.id === "names/dragonborn")!.lists.find((l) => l.kind === "family")!.names;
    const r = rollName(lists, "dragonborn", mulberry32(2))!;
    expect(clans).toContain(r.name.split(" ")[0]);
  });

  it("gender follows the list the given name came from", () => {
    const female = lists.find((n) => n.id === "names/halfling")!.lists.find((l) => l.kind === "female")!.names;
    const r = rollName(lists, "halfling", mulberry32(9), "Female")!;
    expect(female).toContain(r.name.split(" ")[0]);
  });

  it("half-elves borrow elf or human names; races without lists get none", () => {
    const rng = mulberry32(11);
    const humanOrElf = [...all("human"), ...all("elf")];
    for (let i = 0; i < 30; i++) for (const part of rollName(lists, "half-elf", rng)!.name.split(" ")) expect(humanOrElf).toContain(part);
    expect(rollName(lists, "custom-lineage", rng)).toBeUndefined();
  });

  it("every race but the custom lineage has names, and none comes out empty", () => {
    const rng = mulberry32(21);
    for (const race of content.races.values()) {
      if (race.id === "custom-lineage") continue;
      const subs = [...content.subraces.values()].filter((x) => x.race === race.id).map((x) => x.id);
      for (const sub of subs.length ? subs : [undefined]) for (let i = 0; i < 10; i++) {
        const r = rollName(lists, race.id, rng, undefined, sub);
        expect(r, `${race.id} ${sub ?? ""}`).toBeDefined();
        expect(r!.name, race.id).not.toMatch(/undefined|^\s|\s$|\s\s/);
      }
    }
  });

  it("gith names follow the subrace; goliaths always carry a nickname; orcs sometimes an epithet", () => {
    const rng = mulberry32(3);
    const yanki = lists.filter((n) => n.id === "names/githyanki").flatMap((n) => n.lists.flatMap((l) => l.names));
    for (let i = 0; i < 20; i++) expect(yanki).toContain(rollName(lists, "gith", rng, undefined, "gith/githyanki")!.name);
    const nick = lists.find((n) => n.id === "names/goliath")!.lists.find((l) => l.kind === "nickname")!.names;
    for (let i = 0; i < 20; i++) { const g = rollName(lists, "goliath", rng)!.name; expect(nick.some((x) => g.includes(` ${x} `)), g).toBe(true); }
    const orcs = Array.from({ length: 40 }, () => rollName(lists, "orc", rng)!.name);
    expect(orcs.some((n) => n.includes(" "))).toBe(true);
    expect(orcs.some((n) => !n.includes(" "))).toBe(true);
    expect(orcs.join("|")).not.toMatch(/ The /);
  });

  it("the generator names PHB races and sets gender", () => {
    const g = generateCharacter(content, mulberry32(4), { race: "gnome" });
    expect(g.name).toBeTruthy();
    expect(g.data.details.gender).toMatch(/Male|Female/);
  });
});
