import type { Spell } from "@dnd/schema";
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
