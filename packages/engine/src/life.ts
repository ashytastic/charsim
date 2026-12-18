import type { RollTable } from "@dnd/schema";
import type { CharacterData } from "./character.ts";
import type { Content } from "./content.ts";
import { rollDice, type Rng } from "./encounters.ts";

/** XGE "This Is Your Life" (pp. 61-73): one rolled fact, with what its row sent us on to. */
/** gp = starting gold the row granted (XGE: "Start the game with an extra 2d6 gp"), already rolled. */
export type LifeFact = { label: string; text: string; more?: LifeFact[]; gp?: number };
type Saves = Partial<Record<"str" | "dex" | "con" | "int" | "wis" | "cha", number>>;
export type LifeStory = { sections: { title: string; facts: LifeFact[] }[] };

type Row = RollTable["rows"][number];

/** Roll a table's die (plus a modifier) and find the row; open-ended rows catch modified rolls. */
export function rollOnTable(t: RollTable, rng: Rng, modifier = 0): { roll: number; row: Row } {
  const roll = rollDice(t.die ?? "d100", rng) + modifier;
  const row = t.rows.find((r) => (r.min ?? -Infinity) <= roll && roll <= (r.max ?? Infinity)) ?? (roll < (t.rows[0]!.min ?? 0) ? t.rows[0]! : t.rows.at(-1)!);
  return { roll, row };
}

/** XGE p. 70-72: row texts that say "Roll on the X table" are followed (two levels deep). */
function fact(tables: Map<string, RollTable>, id: string, rng: Rng, modifier = 0, depth = 0, saves: Saves = {}): LifeFact | undefined {
  const t = tables.get(`life/${id}`);
  if (!t) return undefined;
  const { row } = rollOnTable(t, rng, modifier);
  const more = depth < 2 ? (row.next ?? []).map((n) => fact(tables, n.replace(/^life\//, ""), rng, 0, depth + 1, saves)).filter((f): f is LifeFact => !!f) : [];
  let text = row.cells.join(" — "), gp: number | undefined;
  if (row.gold) {
    // a devil's gold comes only with a failed save (XGE p. 72)
    const save = row.gold.save && rollDice("d20", rng) + (saves[row.gold.save.ability] ?? 0);
    if (row.gold.save && save! >= row.gold.save.dc) text += ` (save ${save}: made it, no gold)`;
    else { gp = rollDice(row.gold.dice, rng); text += ` (${row.gold.save ? `save ${save}: failed; ` : ""}rolled ${gp} gp)`; }
  }
  return { label: t.name, text, ...(more.length ? { more } : {}), ...(gp ? { gp } : {}) };
}

/** Background variants use their parent's table (Spy → Criminal, Knight → Noble…). */
function backgroundTable(content: Content, id: string | undefined, tables: Map<string, RollTable>) {
  let bg = id ? content.backgrounds.get(id) : undefined;
  for (let i = 0; bg && i < 3; i++) {
    if (tables.has(`life/background/${bg.id}`)) return bg.id;
    bg = bg.variantOf ? content.backgrounds.get(bg.variantOf) : undefined;
  }
  return undefined;
}

/**
 * Roll a character's life story with the XGE tables, in the book's order: origins, personal
 * decisions, life events. `tables` = the "life" category rows of the tables collection.
 */
export function rollLifeStory(allTables: RollTable[], ch: CharacterData, content: Content, rng: Rng, chaMod = 0, saves: Saves = {}): LifeStory {
  const tables = new Map(allTables.filter((t) => t.category === "life").map((t) => [t.id, t]));
  const f = (id: string, mod = 0) => fact(tables, id, rng, mod, 0, saves);
  const raceId = ch.race.id ?? "";
  const origins: LifeFact[] = [];

  // Parents (p. 62)
  const parents = f("parents");
  const knowParents = !!parents && /know who/.test(parents.text) && !/not know/.test(parents.text);
  if (parents) origins.push(parents);
  const mixed = { "half-elf": "half-elf-parents", "half-orc": "half-orc-parents", tiefling: "tiefling-parents" }[raceId.split("/")[0]!];
  if (knowParents && mixed) { const p = f(mixed); if (p) origins.push(p); }

  // Birthplace; on a percentile 00 a strange event coincided with the birth (p. 62)
  const birth = f("birthplace");
  if (birth) {
    if (rollDice("d100", rng) === 100) birth.more = [{ label: "At your birth", text: "A strange event coincided with your birth (your choice of what happened)." }];
    origins.push(birth);
  }

  // Siblings: dwarves and elves subtract 2 (p. 62); each gets birth order, occupation, status and attitude
  const longLived = raceId === "dwarf" || raceId === "elf";
  const sib = tables.get("life/number-of-siblings");
  if (sib) {
    const { row } = rollOnTable(sib, rng, longLived ? -2 : 0);
    const expr = row.cells[0]!.replace(/\s+/g, "");
    const n = /d/.test(expr) ? rollDice(expr, rng) : 0;
    const more: LifeFact[] = [];
    for (let i = 0; i < n; i++) {
      const parts = ["birth-order", "occupation", "status", "relationship"].map((id) => f(id)).filter((x): x is LifeFact => !!x);
      more.push({ label: `Sibling ${i + 1}`, text: parts.map((p) => [p.text, ...(p.more ?? []).map((m) => m.text)].join(": ")).join("; ") });
    }
    origins.push({ label: "Siblings", text: n ? `${n} sibling${n > 1 ? "s" : ""}` : "None", ...(more.length ? { more } : {}) });
  }

  // Family, absent parents, lifestyle → childhood home, memories (p. 63-64)
  const family = f("family");
  if (family) {
    origins.push(family);
    if (knowParents) {
      const missing = /Mother and father/.test(family.text) ? [] : /father/.test(family.text) ? ["mother"] : /mother/.test(family.text) ? ["father"] : ["mother", "father"];
      for (const who of missing) { const a = f("absent-parent"); if (a) origins.push({ ...a, label: `Absent parent (${who})` }); }
    }
  }
  const lifestyle = f("family-lifestyle");
  if (lifestyle) {
    origins.push(lifestyle);
    const mod = Number(/\(([-+\u2212\u2013]?\d+)\)/.exec(lifestyle.text)?.[1]?.replace(/[\u2212\u2013]/, "-") ?? 0);
    const home = f("childhood-home", mod);
    if (home) origins.push(home);
  }
  const memories = f("childhood-memories", chaMod);
  if (memories) origins.push(memories);

  // Personal decisions (p. 64-69)
  const decisions: LifeFact[] = [];
  const bgId = backgroundTable(content, ch.background, tables);
  if (bgId) { const b = f(`background/${bgId}`); if (b) decisions.push({ ...b, label: `${b.label} (background)` }); }
  const cls = ch.levels[0]?.class;
  if (cls) { const c = f(`class/${cls}`); if (c) decisions.push({ ...c, label: `${c.label} (class)` }); }

  // Life events (p. 69): the number depends on the age band rolled
  const events: LifeFact[] = [];
  const byAge = tables.get("life/life-events-by-age");
  if (byAge) {
    const { row } = rollOnTable(byAge, rng);
    const count = /d/.test(row.cells[1]!) ? rollDice(row.cells[1]!, rng) : Number(row.cells[1]) || 1;
    events.push({ label: "Age", text: `${row.cells[0]} (${count} life event${count > 1 ? "s" : ""})` });
    for (let i = 0; i < count; i++) { const e = f("life-events"); if (e) events.push({ ...e, label: `Event ${i + 1}` }); }
  }

  return {
    sections: [
      { title: "Origins", facts: origins },
      { title: "Personal decisions", facts: decisions },
      { title: "Life events", facts: events },
    ].filter((s) => s.facts.length),
  };
}

/** The story as plain text for the Backstory field (a textarea): section titles, "•" facts, "–" follow-up rolls. */
export function lifeStoryText(story: LifeStory): string {
  const lines: string[] = [];
  const put = (x: LifeFact, depth: number) => {
    lines.push(`${depth ? "    ".repeat(depth) + "– " : "• "}${x.label}: ${x.text}`);
    for (const m of x.more ?? []) put(m, depth + 1);
  };
  for (const s of story.sections) {
    lines.push(s.title.toUpperCase());
    for (const x of s.facts) put(x, 0);
    lines.push("");
  }
  return lines.join("\n").trim() + "\n\n(Rolled on the \"This Is Your Life\" tables, Xanathar's Guide to Everything pp. 61-73.)";
}

/** Starting gold the life events granted, in gp. */
export function lifeGold(story: LifeStory): number {
  const sum = (fs: LifeFact[]): number => fs.reduce((n, x) => n + (x.gp ?? 0) + sum(x.more ?? []), 0);
  return story.sections.reduce((n, sec) => n + sum(sec.facts), 0);
}
