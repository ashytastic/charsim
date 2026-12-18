import type { Spell, SpellDamage } from "@dnd/schema";
import type { Content } from "./content.ts";
import type { Caster } from "./derive.ts";

/** Spells a caster may learn or prepare: its class list plus additions, up to the highest level it can cast. */
export function spellOptions(c: Caster, content: Content): Spell[] {
  const ids = new Set<string>();
  for (const l of c.lists) for (const id of content.spellList(l)) ids.add(id);
  for (const id of c.extraSpells) ids.add(id);
  return [...ids].map((id) => content.spells.get(id)).filter((s): s is Spell => !!s && s.level <= c.maxSpellLevel)
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

export const SPELL_LEVEL_NAMES = ["Cantrips", "1st level", "2nd level", "3rd level", "4th level", "5th level", "6th level", "7th level", "8th level", "9th level"];

/** "3d8", "4d8 + 15", "70" → dice count, die size (0 for a flat number) and flat bonus. */
function parseDice(expr: string): { n: number; sides: number; flat: number } {
  const m = /^(\d+)(?:d(\d+))?(?: \+ (\d+))?$/.exec(expr.trim());
  if (!m) throw new Error(`bad dice ${expr}`);
  return m[2] ? { n: Number(m[1]), sides: Number(m[2]), flat: Number(m[3] ?? 0) } : { n: 0, sides: 0, flat: Number(m[1]) };
}
const showDice = (d: { n: number; sides: number; flat: number }, mod?: number) => {
  const flat = d.flat + (mod ?? 0);
  const dice = d.n ? `${d.n}d${d.sides}` : "";
  return dice ? (flat ? `${dice} ${flat < 0 ? "−" : "+"} ${Math.abs(flat)}` : dice) : String(flat);
};

/** Cantrip tier by character level: the dice (or beams) grow at 5th, 11th and 17th level (PHB p. 201). */
export const cantripTier = (characterLevel: number) => (characterLevel >= 17 ? 3 : characterLevel >= 11 ? 2 : characterLevel >= 5 ? 1 : 0);

export type SpellRoll = {
  kind: SpellDamage["kind"];
  /** Separate rolls (darts, rays, beams); each roll is every part added up. */
  count: number;
  parts: { expr: string; type?: string }[];
};

/**
 * The dice for one casting: upcast adds to the part with the same die (Chaos Bolt's extra d6 goes on the d6),
 * cantrips multiply dice or beams by tier, and the spellcasting modifier is added where the spell says so.
 */
export function spellRoll(sd: SpellDamage, spellLevel: number, castLevel: number, characterLevel: number, mod: number): SpellRoll {
  const parts = sd.parts.map((p) => ({ ...parseDice(p.dice), type: p.type, mod: p.mod }));
  let count = sd.count ?? 1;
  if (sd.cantrip) {
    const t = cantripTier(characterLevel);
    if (sd.cantrip === "count") count *= 1 + t;
    else for (const p of parts) p.n *= 1 + t;
  }
  const steps = sd.upcast ? Math.floor(Math.max(0, castLevel - spellLevel) / (sd.upcast.every ?? 1)) : 0;
  if (steps && sd.upcast?.dice) {
    const add = parseDice(sd.upcast.dice);
    const into = parts.find((p) => add.sides && p.sides === add.sides) ?? parts[0]!;
    if (add.sides) { into.n += add.n * steps; into.sides = add.sides; } else into.flat += add.flat * steps;
  }
  if (steps && sd.upcast?.count) count += sd.upcast.count * steps;
  return {
    kind: sd.kind, count,
    parts: parts.map((p, i) => ({ expr: showDice(p, p.mod || (sd.addMod && i === 0) ? mod : undefined), type: p.type })),
  };
}
