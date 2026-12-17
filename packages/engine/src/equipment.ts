import type { CharacterData, Coins, InventoryItem } from "./character.ts";
import type { Content } from "./content.ts";

type Ref =
  | { item: string; qty?: number }
  | { anyOf: string; qty?: number }
  | { coins: Partial<Coins> }
  | { custom: string; qty?: number };

/** One "(a) … or (b) …" line from a class or background. */
export type EquipmentLine = { key: string; origin: string; options: Ref[][] };

export function equipmentLines(ch: CharacterData, content: Content, mode: "packages" | "gold"): EquipmentLine[] {
  const lines: EquipmentLine[] = [];
  const cls = content.classes.get(ch.levels[0]?.class ?? "");
  if (cls && mode === "packages") cls.equipment.forEach((l, i) => lines.push({ key: `class:${i}`, origin: cls.name, options: l.options as Ref[][] }));
  const bg = ch.background ? content.backgrounds.get(ch.background) : undefined;
  // Background equipment is kept with either option (PHB p. 143 only replaces class equipment with gold).
  if (bg) bg.equipment.forEach((l, i) => lines.push({ key: `bg:${i}`, origin: bg.name, options: l.options as Ref[][] }));
  return lines;
}

/** Keys of the "any X" picks inside the chosen option of a line (one per unit, so two martial weapons can differ). */
export function anyOfSlots(line: EquipmentLine, optionIndex: number): { key: string; group: string }[] {
  const out: { key: string; group: string }[] = [];
  (line.options[optionIndex] ?? []).forEach((r, ri) => {
    if ("anyOf" in r) for (let n = 0; n < (r.qty ?? 1); n++) out.push({ key: `${line.key}/${optionIndex}/${ri}.${n}`, group: r.anyOf });
  });
  return out;
}

export function refLabel(r: Ref, content: Content): string {
  if ("item" in r) return `${(r.qty ?? 1) > 1 ? r.qty + " × " : ""}${content.items.get(r.item)?.name ?? r.item}`;
  if ("anyOf" in r) return `${(r.qty ?? 1) > 1 ? r.qty + " × " : ""}any ${r.anyOf.replace(/-/g, " ")}`;
  if ("custom" in r) return `${(r.qty ?? 1) > 1 ? r.qty + " × " : ""}${r.custom}`;
  return Object.entries(r.coins).map(([k, v]) => `${v} ${k}`).join(", ");
}

let counter = 0;
export const newUid = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Build the starting inventory and purse from the equipment picks. Replaces anything applied before. */
export function applyStartingEquipment(ch: CharacterData, content: Content): CharacterData {
  const mode = ch.equipment.mode ?? "packages";
  const inv: InventoryItem[] = [];
  const coins: Coins = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  const add = (item: string | undefined, name: string | undefined, qty: number) => {
    const it = item ? content.items.get(item) : undefined;
    if (it?.contents) { for (const c of it.contents) add(c.item, undefined, c.qty * qty); return; }
    const same = inv.find((x) => (item ? x.item === item : x.name === name));
    if (same) same.qty += qty;
    else inv.push({ uid: newUid(), item, name, qty, equipped: !!(it?.armor || it?.shield) });
  };
  for (const line of equipmentLines(ch, content, mode)) {
    const oi = ch.equipment.picks[line.key] ?? 0;
    (line.options[oi] ?? []).forEach((r, ri) => {
      if ("item" in r) add(r.item, undefined, r.qty ?? 1);
      else if ("custom" in r) add(undefined, r.custom, r.qty ?? 1);
      else if ("coins" in r) for (const [k, v] of Object.entries(r.coins)) coins[k as keyof Coins] += v ?? 0;
      else for (let n = 0; n < (r.qty ?? 1); n++) {
        const picked = ch.equipment.anyOf[`${line.key}/${oi}/${ri}.${n}`];
        if (picked) add(picked, undefined, 1);
      }
    });
  }
  if (mode === "gold") coins.gp += ch.equipment.gold ?? 0;
  // only one armor and one shield start equipped
  let armorSeen = false, shieldSeen = false;
  for (const i of inv) {
    const it = i.item ? content.items.get(i.item) : undefined;
    if (it?.armor) { i.equipped = !armorSeen; armorSeen = true; }
    if (it?.shield) { i.equipped = !shieldSeen; shieldSeen = true; }
  }
  return { ...ch, inventory: inv, coins, equipment: { ...ch.equipment, applied: true } };
}
