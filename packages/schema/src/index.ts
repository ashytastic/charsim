import { z } from "zod";
import {
  Adventure, AdventureFlow, Background, Class, ClassFeatureAddition, Feat, Item, MagicItem, Monster, NameList, OptionalFeature, RollTable, Race, Spell, SpellDamage, SpellEffect, Lair, SpellListAddition,
  Subclass, Subrace,
} from "./entities.ts";

export * from "./common.ts";
export * from "./effects.ts";
export * from "./entities.ts";
export * from "./formula.ts";

/** One content file per entity kind per book, e.g. data/content/phb/races.json */
export const COLLECTIONS = {
  races: Race,
  subraces: Subrace,
  classes: Class,
  subclasses: Subclass,
  "class-feature-additions": ClassFeatureAddition,
  "optional-features": OptionalFeature,
  backgrounds: Background,
  feats: Feat,
  spells: Spell,
  "spell-list-additions": SpellListAddition,
  "spell-effects": SpellEffect,
  "spell-damage": SpellDamage,
  items: Item,
  "magic-items": MagicItem,
  monsters: Monster,
  lairs: Lair,
  tables: RollTable,
  names: NameList,
  adventures: Adventure,
  flows: AdventureFlow,
} as const;

export type CollectionName = keyof typeof COLLECTIONS;

export function collectionFile<K extends CollectionName>(name: K) {
  return z.array(COLLECTIONS[name]);
}
