/**
 * "Add item" picker: search and filter the whole catalogue (PHB gear, magic items, the campaign's homebrew), then
 * choose the version (plain, +1/+2/+3, a magic weapon that can be this sword…), base item, quantity, and whether
 * to wear and attune it straight away.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { baseCandidates, newUid, titleCase, type CharacterData, type Content, type InventoryItem } from "@dnd/engine";
import type { Item, MagicItem } from "@dnd/schema";
import { Badge, Button, Prose, Select } from "./ui";

/** One choosable version: a magic item, or one tier of it. */
type Version = { magic: string; variant?: string; name: string; rarity: string; mi: MagicItem };
const versionsOf = (mi: MagicItem): Version[] =>
  mi.variants?.length ? mi.variants.map((v) => ({ magic: mi.id, variant: v.id, name: v.name, rarity: v.rarity, mi }))
    : [{ magic: mi.id, name: mi.name, rarity: mi.rarity, mi }];

type Entry = { key: string; name: string; group: Group; item?: Item; mi?: MagicItem; detail: string };
type Group = "weapons" | "armor" | "gear" | "tools" | "magic" | "homebrew";
const GROUPS: [Group | "all", string][] = [["all", "All"], ["weapons", "Weapons"], ["armor", "Armor & shields"], ["gear", "Gear"], ["tools", "Tools"], ["magic", "Magic items"], ["homebrew", "Homebrew"]];

function itemGroup(it: Item): Group {
  if (it.weapon || it.category === "ammunition") return "weapons";
  if (it.armor || it.shield) return "armor";
  if (["tool", "artisans-tools", "gaming-set", "musical-instrument"].includes(it.category)) return "tools";
  return "gear";
}
function itemDetail(it: Item): string {
  const parts: string[] = [];
  if (it.weapon?.damage) parts.push(`${it.weapon.damage.dice} ${it.weapon.damage.type}`);
  if (it.armor) parts.push(`AC ${it.armor.baseAc}${it.armor.dexCap === null ? " + Dex" : it.armor.dexCap ? ` + Dex (max ${it.armor.dexCap})` : ""}`);
  if (it.shield) parts.push(`+${it.shield.acBonus} AC`);
  if (it.weightLb) parts.push(`${it.weightLb} lb.`);
  if (it.costCp) parts.push(it.costCp >= 100 ? `${+(it.costCp / 100).toFixed(2)} gp` : it.costCp >= 10 ? `${it.costCp / 10} sp` : `${it.costCp} cp`);
  return parts.join(" · ");
}
const miDetail = (mi: MagicItem) => [mi.type === "wondrous" ? "Wondrous item" : titleCase(mi.type), mi.subtype, mi.variants?.length ? mi.variants.map((v) => v.rarity).filter((r, i, a) => a.indexOf(r) === i).join("/") : mi.rarity, mi.attunement ? "attunement" : ""].filter(Boolean).join(" · ");

export function AddItemDialog({ content, data, add, close }: { content: Content; data: CharacterData; add: (entries: InventoryItem[]) => void; close: () => void }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<Group | "all">("all");
  const [picked, setPicked] = useState<Entry | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!picked) search.current?.focus(); }, [picked]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") (picked ? setPicked(null) : close()); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [picked, close]);

  // every magic weapon/armor → the mundane items it can be; inverted so a longsword knows its magic versions
  const magicFor = useMemo(() => {
    const m = new Map<string, Version[]>();
    for (const mi of content.magicItems.values()) for (const b of baseCandidates(mi, content)) m.set(b.id, [...(m.get(b.id) ?? []), ...versionsOf(mi)]);
    return m;
  }, [content]);
  const entries = useMemo<Entry[]>(() => [
    ...[...content.items.values()].map((it) => ({ key: `i:${it.id}`, name: it.name, group: itemGroup(it), item: it, detail: itemDetail(it) })),
    ...[...content.magicItems.values()].map((mi) => ({ key: `m:${mi.id}`, name: mi.name, group: (mi.source.book === "HOMEBREW" ? "homebrew" : "magic") as Group, mi, detail: miDetail(mi) })),
  ].sort((a, b) => a.name.localeCompare(b.name)), [content]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter((e) => (group === "all" || e.group === group || (group === "magic" && e.group === "homebrew"))
    && words.every((w) => `${e.name} ${e.detail} ${e.item?.category ?? ""}`.toLowerCase().replace(/-/g, " ").includes(w)));
  const attunedCount = data.inventory.filter((i) => i.attuned).length;

  const done = (entry: InventoryItem, label: string) => { add([entry]); setAdded((a) => [label, ...a].slice(0, 5)); setPicked(null); };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Add item" className="flex h-[92dvh] w-full max-w-2xl flex-col rounded-t-xl border border-line bg-surface shadow-xl sm:h-[85dvh] sm:rounded-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line p-3">
          {picked && <Button variant="ghost" className="px-2" onClick={() => setPicked(null)} aria-label="Back to the list">←</Button>}
          <h2 className="text-lg font-semibold">{picked ? picked.name : "Add item"}</h2>
          <Button variant="secondary" className="ml-auto" onClick={close}>Done</Button>
        </div>
        {added.length > 0 && !picked && <p className="border-b border-line bg-green-50 px-3 py-1.5 text-xs text-green-800 dark:bg-green-950/40 dark:text-green-300" aria-live="polite">Added: {added.join(", ")}</p>}

        {!picked ? (
          <>
            <div className="space-y-2 border-b border-line p-3">
              <input ref={search} type="search" aria-label="Search items" placeholder="Search: bag of holding, longsword, rope…" value={q} onChange={(e) => setQ(e.target.value)}
                className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base outline-none focus:border-accent" />
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind of item">
                {GROUPS.map(([g, label]) => (
                  <button key={g} type="button" role="radio" aria-checked={group === g} onClick={() => setGroup(g)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${group === g ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-ink"}`}>{label}</button>
                ))}
              </div>
            </div>
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {shown.slice(0, 300).map((e) => (
                <li key={e.key}>
                  <button type="button" className="flex w-full items-baseline gap-2 px-3 py-2 text-left hover:bg-raised" onClick={() => setPicked(e)}>
                    <span className={`font-medium ${e.mi ? "text-violet-700 dark:text-violet-300" : ""}`}>{e.name}</span>
                    {e.item && magicFor.has(e.item.id) && <span className="text-xs text-violet-600 dark:text-violet-400">magic versions</span>}
                    {e.group === "homebrew" && <Badge>homebrew</Badge>}
                    <span className="ml-auto text-right text-xs text-subtle">{e.detail}</span>
                  </button>
                </li>
              ))}
              {shown.length > 300 && <li className="px-3 py-2 text-xs text-subtle">{shown.length - 300} more: search to narrow the list.</li>}
              {shown.length === 0 && <li className="px-3 py-3 text-sm text-muted">Nothing matches.</li>}
              {q.trim() && (
                <li>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm text-accent hover:bg-raised" onClick={() => done({ uid: newUid(), name: q.trim().slice(0, 80), qty: 1 }, q.trim())}>
                    + Add "{q.trim().slice(0, 80)}" as your own item (no rules attached)
                  </button>
                </li>
              )}
            </ul>
          </>
        ) : (
          <Options entry={picked} content={content} magicFor={magicFor} attunedCount={attunedCount} add={done} />
        )}
      </div>
    </div>
  );
}

/** Second step: version, base item, quantity, wear and attune. */
function Options({ entry, content, magicFor, attunedCount, add }: {
  entry: Entry; content: Content; magicFor: Map<string, Version[]>; attunedCount: number; add: (e: InventoryItem, label: string) => void;
}) {
  // versions: from a mundane item, "plain" + every magic item it can be; from a magic item, its tiers
  const versions: (Version | null)[] = entry.item ? [null, ...(magicFor.get(entry.item.id) ?? [])] : versionsOf(entry.mi!);
  const [vi, setVi] = useState(0);
  const v = versions[vi] ?? null;
  const bases = v && !entry.item ? baseCandidates(v.mi, content) : [];
  const [base, setBase] = useState(bases.length === 1 ? bases[0]!.id : "");
  const baseId = entry.item?.id ?? (bases.length === 1 ? bases[0]!.id : bases.some((x) => x.id === base) ? base : undefined);
  const baseItem = baseId ? content.items.get(baseId) : undefined;
  const stackable = !v && !!entry.item && !entry.item.armor && !entry.item.shield;
  const [qty, setQty] = useState(1);
  const wearable = !!(v || baseItem?.armor || baseItem?.shield);
  const needsAttune = !!v && v.mi.attunement !== false;
  const [wear, setWear] = useState(wearable);
  const [attune, setAttune] = useState(needsAttune && attunedCount < 3);
  const mi = v?.mi;
  const variant = v?.variant ? mi?.variants?.find((x) => x.id === v.variant) : undefined;
  const missingBase = bases.length > 1 && !baseId;
  const label = v ? `${v.name}${baseItem && !v.name.toLowerCase().includes(baseItem.name.toLowerCase()) && (mi!.type === "weapon" || mi!.type === "armor") ? ` (${baseItem.name})` : ""}` : entry.name;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
      {versions.length > 1 && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{entry.item ? "Which version?" : "Which one?"}</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {versions.map((x, i) => (
              <label key={x ? `${x.magic}#${x.variant ?? ""}` : "plain"} className={`flex cursor-pointer items-baseline gap-2 rounded-md border px-2.5 py-1.5 text-sm ${vi === i ? "border-accent bg-accent-soft" : "border-line"}`}>
                <input type="radio" name="version" className="accent-accent-solid" checked={vi === i} onChange={() => { setVi(i); setWear(true); setAttune(!!x && x.mi.attunement !== false && attunedCount < 3); }} />
                <span className={x ? "font-medium text-violet-700 dark:text-violet-300" : "font-medium"}>{x ? x.name : `Plain ${entry.name.toLowerCase()}`}</span>
                {x && <span className="ml-auto text-xs text-subtle">{x.rarity}{x.mi.attunement ? " · attunement" : ""}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {bases.length > 1 && (
        <Select label={`Which ${mi!.type === "armor" ? (bases.every((b) => b.shield) ? "shield" : "armor") : "weapon"} is it?`} aria-label="Base item" value={base} onChange={(e) => setBase(e.target.value)}>
          <option value="">Choose…</option>
          {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      )}

      {stackable && (
        <label className="flex items-center gap-2 text-sm"><span className="font-medium">Quantity</span>
          <input type="number" min={1} max={999} className="w-20 rounded-md border border-line-strong bg-surface px-2 py-1 tabular-nums" value={qty} onChange={(e) => setQty(Math.max(1, Math.min(999, Math.floor(Number(e.target.value) || 1))))} />
        </label>
      )}
      {wearable && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-accent-solid" checked={wear} onChange={(e) => setWear(e.target.checked)} />
          {v && !baseItem ? "Wear it now" : "Equip it now"}{baseItem?.armor || baseItem?.shield ? <span className="text-xs text-subtle">(takes the place of what you wear now)</span> : null}
        </label>
      )}
      {needsAttune && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-accent-solid" disabled={attunedCount >= 3} checked={attune} onChange={(e) => setAttune(e.target.checked)} />
          Attune to it now {attunedCount >= 3 ? <span className="text-xs text-amber-700 dark:text-amber-300">(already attuned to 3 items: end one first)</span> : <span className="text-xs text-subtle">({attunedCount}/3 attuned; takes a short rest)</span>}
          {typeof mi!.attunement === "object" && <span className="text-xs text-subtle">· {mi!.attunement.by}</span>}
        </label>
      )}

      {mi && (
        <div className="rounded-md bg-raised p-3 text-sm">
          <p className="mb-1 text-xs text-subtle">{miDetail(mi)}{mi.weightLb ? ` · ${mi.weightLb} lb.` : ""}{mi.container ? ` · holds ${mi.container.capacityLb ? `${mi.container.capacityLb} lb.` : "a lot"}; contents weigh nothing` : ""}{mi.charges ? ` · ${mi.charges.max} charges` : ""}</p>
          {variant?.bonus && <p className="mb-1 font-medium">{variant.name}</p>}
          <Prose text={mi.text} />
        </div>
      )}
      {!mi && entry.item?.text && <Prose text={entry.item.text} className="text-sm" />}

      <div className="sticky bottom-0 flex gap-2 bg-surface pt-2">
        <Button disabled={missingBase} onClick={() => add({
          uid: newUid(), item: baseId, magic: v?.magic, variant: v?.variant, qty: stackable ? qty : 1,
          equipped: wearable && wear ? true : undefined, attuned: needsAttune && attune ? true : undefined,
        }, label)}>Add {label}</Button>
        {missingBase && <span className="self-center text-xs text-subtle">Choose which {mi!.type === "armor" ? "armor" : "weapon"} first.</span>}
      </div>
    </div>
  );
}
