import type {
  Background, Class, ClassFeatureAddition, Feat, Item, MagicItem, NameList, OptionalFeature, Race, Spell, SpellDamage, SpellEffect, Subclass, Subrace,
} from "@dnd/schema";
import { bookAllowed, type CampaignSettings } from "./settings.ts";

/** One row of the `content` table. */
export type ContentRow = { book: string; collection: string; id: string; data: unknown };

type SpellListAddition = { id: string; list: string; spells: string[]; optional?: boolean; source: { book: string; page: number } };

/** Collections the builder needs (monsters, magic items and tables are loaded separately later). */
export const BUILDER_COLLECTIONS = [
  "races", "subraces", "classes", "subclasses", "class-feature-additions", "optional-features",
  "backgrounds", "feats", "spells", "spell-list-additions", "items", "spell-effects", "spell-damage", "magic-items", "names",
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

/** Charges an item regains from its recharge text: "1d6 + 1 daily at dawn" rolled; "all" = Infinity; undefined = no roll printed. */
export function rollRecharge(text: string, rng: () => number = Math.random): number | undefined {
  const m = /(\d+)d(\d+)(?:\s*\+\s*(\d+))?/.exec(text);
  if (!m) return /\bdaily at dawn\b/.test(text) && /\ball\b/i.test(text) ? Infinity : /^\d+ daily at dawn/.test(text) ? Number(/^\d+/.exec(text)![0]) : undefined;
  let n = Number(m[3] ?? 0);
  for (let i = 0; i < Number(m[1]); i++) n += 1 + Math.floor(rng() * Number(m[2]));
  return n;
}

/**
 * A new dawn (DMG p. 141: most charged items regain charges daily at dawn): every inventory item whose recharge
 * text says "at dawn" regains its rolled charges. Returns the new inventory and what each item got back.
 */
export function rechargeAtDawn<T extends { uid: string; magic?: string; variant?: string; item?: string; chargesUsed?: number }>(
  content: Content, inventory: T[], rng: () => number = Math.random,
): { inventory: T[]; regained: { uid: string; name: string; back: number; left: number; max: number }[] } {
  const regained: { uid: string; name: string; back: number; left: number; max: number }[] = [];
  const next = inventory.map((i) => {
    const mv = magicItemView(content, i);
    const ch = mv?.item.charges;
    if (!mv || !ch || !i.chargesUsed || !/\bdawn\b/i.test(ch.recharge)) return i;
    const n = rollRecharge(ch.recharge, rng);
    if (n === undefined) return i;
    const back = Math.min(i.chargesUsed, n), max = Number(ch.max);
    regained.push({ uid: i.uid, name: mv.name, back, left: max - (i.chargesUsed - back), max });
    return { ...i, chargesUsed: i.chargesUsed - back };
  });
  return { inventory: next, regained };
}

/** Weight of one inventory entry (all of its quantity), in lb.: printed magic item weight, else the base item's. */
export function entryWeight(content: Content, inv: { item?: string; magic?: string; qty: number }): number {
  const mi = inv.magic ? content.magicItems.get(inv.magic) : undefined;
  const each = mi?.weightLb ?? (inv.item ? content.items.get(inv.item)?.weightLb ?? 0 : 0);
  return each * inv.qty;
}

/**
 * Carried weight (PHB p. 176): every entry plus coins (50 to the pound). Entries inside an extradimensional
 * container (Bag of Holding, DMG p. 153) don't count; the container's own printed weight does.
 * `contents` gives each container's load, to check against its capacity.
 */
export function carriedWeight(content: Content, inventory: { uid: string; item?: string; magic?: string; qty: number; inside?: string }[], coins: number) {
  const weightless = new Set(inventory.filter((i) => i.magic && content.magicItems.get(i.magic)?.container?.weightless).map((i) => i.uid));
  const contents: Record<string, number> = {};
  let total = coins / 50;
  for (const i of inventory) {
    const w = entryWeight(content, i);
    if (i.inside && weightless.has(i.inside)) contents[i.inside] = (contents[i.inside] ?? 0) + w;
    else total += w;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { total: round(total), contents: Object.fromEntries(Object.entries(contents).map(([k, v]) => [k, round(v)])) };
}

/** Mundane items a magic weapon or armor can be, from its printed parenthetical ("any sword that deals slashing
 * damage", "any axe or sword", "arrow", "medium or heavy, but not hide", "studded leather", "shield"). */
export function baseCandidates(mi: MagicItem, content: Content): Item[] {
  if (mi.type !== "weapon" && mi.type !== "armor") return [];
  const all = [...content.items.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (mi.baseItems?.length) return all.filter((it) => mi.baseItems!.includes(it.id) || it.tags.some((t) => mi.baseItems!.includes(t)));
  const sub = (mi.subtype ?? "").toLowerCase().trim();
  const plain = (it: Item) => it.name.toLowerCase().replace(/\s*\(.*\)$/, "");
  /** "studded leather" → Studded leather only (not Leather); "arrow" → Arrows. */
  const named = (list: Item[]) => {
    const exact = list.filter((it) => plain(it) === sub || plain(it) === `${sub}s`);
    return exact.length ? exact : list.filter((it) => sub.split(/,|\bor\b/).map((x) => x.trim()).filter(Boolean).some((x) => plain(it) === x || plain(it) === `${x}s`));
  };
  if (mi.type === "weapon") {
    if (/\bammunition\b/.test(sub)) return all.filter((it) => it.category === "ammunition");
    const weapons = all.filter((it) => it.weapon);
    const ammo = all.filter((it) => it.category === "ammunition");
    if (/\b(swords?|axes?)\b/.test(sub)) {
      return weapons.filter((it) => (/\bswords?\b/.test(sub) && /sword|rapier|scimitar/i.test(it.name)) || (/\baxes?\b/.test(sub) && /axe/i.test(it.name)))
        .filter((it) => !/slashing/.test(sub) || it.weapon!.damage?.type === "slashing");
    }
    if (sub === "any" || !sub) return weapons;
    const n = named([...weapons, ...ammo]);
    return n.length ? n : weapons;
  }
  if (sub.includes("shield")) return all.filter((it) => it.shield);
  const armors = all.filter((it) => it.armor);
  const types = (["light", "medium", "heavy"] as const).filter((t) => new RegExp(`\\b${t}\\b`).test(sub));
  if (types.length) {
    const not = /but not ([a-z ]+)/.exec(sub)?.[1]?.trim();
    return armors.filter((it) => types.includes(it.armor!.type) && (!not || plain(it) !== not));
  }
  if (sub === "any" || !sub) return armors;
  const n = named(armors);
  return n.length ? n : armors;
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
  /** Damage or healing roll per spell id (living sheet: rolled from the cast toast). */
  readonly spellDamage = new Map<string, SpellDamage>();
  /** Magic items from the allowed books plus the campaign's homebrew items (book HOMEBREW). */
  readonly magicItems = new Map<string, MagicItem>();
  /** Race name lists (PHB "Names" sections). */
  readonly names: NameList[] = [];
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
        case "spell-damage": this.spellDamage.set((d as SpellDamage).spell, d); break;
        case "magic-items": this.magicItems.set(r.id, d); break;
        case "names": this.names.push(d); break;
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
