import type {
  Background, Class, ClassFeatureAddition, Feat, Item, MagicItem, OptionalFeature, Race, Spell, SpellEffect, Subclass, Subrace,
} from "@dnd/schema";
import { bookAllowed, type CampaignSettings } from "./settings.ts";

/** One row of the `content` table. */
export type ContentRow = { book: string; collection: string; id: string; data: unknown };

type SpellListAddition = { id: string; list: string; spells: string[]; optional?: boolean; source: { book: string; page: number } };

/** Collections the builder needs (monsters, magic items and tables are loaded separately later). */
export const BUILDER_COLLECTIONS = [
  "races", "subraces", "classes", "subclasses", "class-feature-additions", "optional-features",
  "backgrounds", "feats", "spells", "spell-list-additions", "items", "spell-effects", "magic-items",
] as const;

/**
 * Read-only lookups over the content rows a campaign may use.
 * Rows from books the campaign doesn't allow are dropped up front, so nothing downstream has to check.
 */
/** A magic item in the inventory, resolved: its name (tier included) and what it adds. */
export function magicItemView(content: Content, inv: { magic?: string; variant?: string; item?: string }) {
  const mi = inv.magic ? content.magicItems.get(inv.magic) : undefined;
  if (!mi) return undefined;
  const v = inv.variant ? mi.variants?.find((x) => x.id === inv.variant) : undefined;
  const baseName = inv.item ? content.items.get(inv.item)?.name : undefined;
  const name = v?.name ?? mi.name;
  return {
    item: mi, variant: v, name: baseName && !name.toLowerCase().includes(baseName.toLowerCase()) && (mi.type === "weapon" || mi.type === "armor") ? `${name} (${baseName})` : name,
    rarity: v?.rarity ?? mi.rarity, bonus: v?.bonus ?? mi.bonus, effects: [...mi.effects, ...(v?.effects ?? [])],
    attunement: mi.attunement !== false,
  };
}

export class Content {
  readonly races = new Map<string, Race>();
  readonly subraces = new Map<string, Subrace>();
  readonly classes = new Map<string, Class>();
  readonly subclasses = new Map<string, Subclass>();
  readonly classAdditions: ClassFeatureAddition[] = [];
  readonly optionalFeatures = new Map<string, OptionalFeature>();
  readonly backgrounds = new Map<string, Background>();
  readonly feats = new Map<string, Feat>();
  readonly spells = new Map<string, Spell>();
  readonly items = new Map<string, Item>();
  /** Buff/debuff mechanics per spell id (living sheet). */
  readonly spellEffects = new Map<string, SpellEffect>();
  /** Magic items from the allowed books plus the campaign's homebrew items (book HOMEBREW). */
  readonly magicItems = new Map<string, MagicItem>();
  private readonly listAdditions: SpellListAddition[] = [];
  private listCache = new Map<string, Set<string>>();

  readonly settings: CampaignSettings;

  constructor(rows: ContentRow[], settings: CampaignSettings) {
    this.settings = settings;
    for (const r of rows) {
      if (!bookAllowed(settings, r.book)) continue;
      const d = r.data as never;
      switch (r.collection) {
        case "races": this.races.set(r.id, d); break;
        case "subraces": this.subraces.set(r.id, d); break;
        case "classes": this.classes.set(r.id, d); break;
        case "subclasses": this.subclasses.set(r.id, d); break;
        case "class-feature-additions": if (settings.optionalClassFeatures) this.classAdditions.push(d); break;
        case "optional-features": this.optionalFeatures.set(r.id, d); break;
        case "backgrounds": this.backgrounds.set(r.id, d); break;
        case "feats": this.feats.set(r.id, d); break;
        case "spells": this.spells.set(r.id, d); break;
        case "spell-list-additions": {
          const a = d as SpellListAddition;
          if (!a.optional || settings.optionalClassFeatures) this.listAdditions.push(a);
          break;
        }
        case "items": this.items.set(r.id, d); break;
        case "spell-effects": this.spellEffects.set(r.id, d); break;
        case "magic-items": this.magicItems.set(r.id, d); break;
      }
    }
  }

  subracesOf(raceId: string) {
    return [...this.subraces.values()].filter((s) => s.race === raceId && (s.id !== "human/variant" || this.settings.variantHuman));
  }
  subclassesOf(classId: string) {
    return [...this.subclasses.values()].filter((s) => s.class === classId);
  }
  /** Tasha's optional features for a class (empty unless the campaign enables them). */
  optionalClassFeatures(classId: string) {
    return this.classAdditions.filter((a) => a.class === classId).flatMap((a) => a.features);
  }

  /** Spell ids on a class spell list, including later books' additions. */
  spellList(listId: string): Set<string> {
    let s = this.listCache.get(listId);
    if (!s) {
      s = new Set([...this.spells.values()].filter((sp) => sp.classes.includes(listId)).map((sp) => sp.id));
      for (const a of this.listAdditions) if (a.list === listId) for (const id of a.spells) if (this.spells.has(id)) s.add(id);
      this.listCache.set(listId, s);
    }
    return s;
  }

  /** Items in a group ("martial-weapon", "artisans-tools", "musical-instrument"…), by tag or category. */
  itemsInGroup(group: string): Item[] {
    return [...this.items.values()].filter((i) => i.tags.includes(group) || i.category === group);
  }

  /** Tool-like items a "tool" proficiency can name. */
  tools(): Item[] {
    return [...this.items.values()].filter((i) => ["tool", "artisans-tools", "gaming-set", "musical-instrument"].includes(i.category) || i.id.startsWith("vehicles-"));
  }

  name(kind: "item" | "spell" | "feat" | "optional", id: string): string {
    const m = { item: this.items, spell: this.spells, feat: this.feats, optional: this.optionalFeatures }[kind] as Map<string, { name: string }>;
    return m.get(id)?.name ?? id;
  }
}
