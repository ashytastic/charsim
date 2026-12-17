import { useState, type ReactNode } from "react";
import {
  ABILITIES, ABILITY_NAMES, SKILLS, SKILL_ABILITY, carriedWeight, entryWeight, magicItemView, newUid, profName, signed, titleCase,
  type CharacterData, type Content, type CustomAttack, type Derived, type InventoryItem,
} from "@dnd/engine";
import { rollDie } from "../lib/dice";
import { AddItemDialog } from "./AddItem";
import { Badge, Button, Card, Disclosure, Prose, Select, Source } from "./ui";

/** When present, the sheet's play parts (backpack, attacks, quick glance) can be changed. */
export type SheetEdit = { set: (fn: (d: CharacterData) => CharacterData) => void };

const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="rounded-md border border-line bg-surface px-3 py-2 text-center">
    <div className="text-xs text-subtle">{label}</div>
    <div className="text-xl font-semibold">{value}</div>
    {sub && <div className="text-xs text-subtle">{sub}</div>}
  </div>
);

/** Proficiency marker: same box size for every state so skill names line up. */
export function ProfDot({ level }: { level: 0 | 0.5 | 1 | 2 }) {
  const look = level === 2 ? "bg-current outline-1 outline-offset-1 outline-current outline" : level === 1 ? "bg-current" : level === 0.5 ? "bg-[linear-gradient(90deg,currentColor_50%,transparent_50%)]" : "";
  return <span aria-hidden="true" className={`inline-block size-2.5 shrink-0 rounded-full border border-current ${look} ${level ? "text-accent" : "text-faint"}`} />;
}

export const ordinal = (n: number) => ["", "1st", "2nd", "3rd"][n] ?? `${n}th`;

/** Clickable use counter: filled = available. Click a filled pip to spend one, an empty one to get one back. */
export function Pips({ total, used, onChange, label }: { total: number; used: number; onChange?: (used: number) => void; label: string }) {
  const avail = Math.max(0, total - used);
  return (
    <span className="inline-flex flex-wrap items-center gap-1" aria-label={`${label}: ${avail} of ${total} left`}>
      {Array.from({ length: total }, (_, i) => {
        const filled = i < avail;
        return (
          <button key={i} type="button" disabled={!onChange} title={filled ? `Use (${label})` : `Restore (${label})`}
            onClick={() => onChange?.(filled ? used + 1 : used - 1)}
            className={`size-3.5 rounded-full border border-accent ${filled ? "bg-accent" : ""} disabled:cursor-default`} />
        );
      })}
      <span className="ml-1 text-xs text-subtle">{avail}/{total}</span>
    </span>
  );
}

/** Read-only or editable overview of a derived character (until the living sheet arrives in Milestone 4). */
export function Summary({ d, content, data, edit }: { d: Derived; content: Content; data: CharacterData; edit?: SheetEdit }) {
  const list = (cat: string, ids: string[]) => ids.map((id) => profName(cat, id, content)).sort().join(", ") || "–";
  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <Stat label="Armor class" value={d.ac.value} />
        <Stat label="Hit points" value={d.hp.max} sub={Object.entries(d.hp.hitDice).map(([k, v]) => `${v}${k}`).join(" + ")} />
        <Stat label="Initiative" value={signed(d.initiative)} />
        <Stat label="Speed" value={`${d.speed.walk} ft.`} sub={Object.entries(d.speed).filter(([k]) => k !== "walk").map(([k, v]) => `${k} ${v}`).join(", ")} />
        <Stat label="Proficiency" value={signed(d.prof)} />
        <Stat label="Passive Perception" value={d.passive.perception} />
      </div>

      <QuickGlance d={d} content={content} data={data} edit={edit} />

      <Card title="Abilities and saving throws" collapseKey="abilities">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {ABILITIES.map((a) => (
            <div key={a} className="rounded-md border border-line px-2 py-2 text-center">
              <div className="text-xs font-medium tracking-wide text-subtle uppercase">{a}</div>
              <div className="text-2xl font-semibold">{signed(d.abilities[a].mod)}</div>
              <div className="text-sm text-muted">{d.abilities[a].score}</div>
              <div className={`mt-1 text-xs ${d.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle"}`}>save {signed(d.abilities[a].save)}</div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-subtle">AC: {d.ac.formula}</p>
      </Card>

      <div className="grid items-start gap-4 md:grid-cols-2">
        <Card title="Skills" collapseKey="skills">
          <ul className="grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
            {SKILLS.map((s) => {
              const k = d.skills[s];
              return (
                <li key={s} className="flex items-center gap-2 py-0.5">
                  <ProfDot level={k.prof} />
                  <span className={`min-w-0 flex-1 ${k.prof >= 1 ? "font-medium" : "text-muted"}`}>{titleCase(s)} <span className="text-xs text-subtle">{SKILL_ABILITY[s]}</span></span>
                  <span className="tabular-nums">{signed(k.bonus)}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtle">
            <span className="inline-flex items-center gap-1"><ProfDot level={1} /> proficient</span>
            <span className="inline-flex items-center gap-1"><ProfDot level={2} /> expertise</span>
            <span className="inline-flex items-center gap-1"><ProfDot level={0.5} /> half proficiency</span>
          </p>
        </Card>
        <Card title="Proficiencies & languages" collapseKey="proficiencies">
          <dl className="space-y-1.5 text-sm">
            <div><dt className="inline font-medium">Armor: </dt><dd className="inline">{list("armor", d.proficiencies.armor)}</dd></div>
            <div><dt className="inline font-medium">Weapons: </dt><dd className="inline">{list("weapon", d.proficiencies.weapons)}</dd></div>
            <div><dt className="inline font-medium">Tools: </dt><dd className="inline">{list("tool", d.proficiencies.tools)}</dd></div>
            <div><dt className="inline font-medium">Languages: </dt><dd className="inline">{list("language", d.proficiencies.languages)}</dd></div>
            {Object.keys(d.senses).length > 0 && <div><dt className="inline font-medium">Senses: </dt><dd className="inline">{Object.entries(d.senses).map(([k, v]) => `${k} ${v} ft.`).join(", ")}</dd></div>}
            {d.defenses.resistances.length > 0 && <div><dt className="inline font-medium">Resistances: </dt><dd className="inline">{d.defenses.resistances.join(", ")}</dd></div>}
            {d.defenses.immunities.length > 0 && <div><dt className="inline font-medium">Immunities: </dt><dd className="inline">{d.defenses.immunities.join(", ")}</dd></div>}
            {d.defenses.conditionImmunities.length > 0 && <div><dt className="inline font-medium">Condition immunities: </dt><dd className="inline">{d.defenses.conditionImmunities.join(", ")}</dd></div>}
            {d.advantages.length > 0 && <div><dt className="inline font-medium">Advantages: </dt><dd className="inline">{d.advantages.join("; ")}</dd></div>}
          </dl>
        </Card>
      </div>

      <Attacks d={d} data={data} edit={edit} />

      {(d.casters.length > 0 || d.innateSpells.length > 0) && (
        <Card title="Spellcasting" collapseKey="spellcasting">
          {d.casters.map((c) => {
            const s = data.spells[c.id] ?? { known: [], prepared: [] };
            const names = (ids: string[]) => ids.map((id) => content.name("spell", id)).sort().join(", ") || "–";
            return (
              <div key={c.id} className="mb-2 text-sm">
                <p className="font-medium">{c.name}: {ABILITY_NAMES[c.ability]}, save DC {c.dc}, attack {signed(c.attack)}</p>
                <p className="text-muted">{c.preparation === "spellbook" ? "Spellbook" : c.preparation === "known" ? "Known" : "Cantrips"}: {names(s.known)}</p>
                {c.prepared !== undefined && <p className="text-muted">Prepared: {names(s.prepared)}</p>}
              </div>
            );
          })}
          {d.innateSpells.length > 0 && <p className="text-sm text-muted">Also: {d.innateSpells.map((s) => `${content.name("spell", s.spell)} (${s.origin})`).join(", ")}</p>}
        </Card>
      )}

      <Backpack data={data} content={content} edit={edit} />

      <Card title={`Features & traits (${d.features.length})`} collapseKey="features" defaultOpen={false}>
        <div className="space-y-1.5">
          {d.features.map((f) => (
            <Disclosure key={f.key} summary={<span className="text-sm"><span className="font-medium">{f.name}</span> <span className="text-xs text-subtle">{f.origin}</span></span>}>
              <Prose text={f.text} /><Source source={f.source} />
            </Disclosure>
          ))}
        </div>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ quick glance

function QuickGlance({ d, data, edit }: { d: Derived; content: Content; data: CharacterData; edit?: SheetEdit }) {
  const play = data.play;
  const setPlay = (fn: (p: CharacterData["play"]) => CharacterData["play"]) => edit?.set((c) => ({ ...c, play: fn(c.play) }));
  const resources = d.resources.filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
  const byActivation = (a: string) => d.actions.filter((x, i, all) => x.activation === a && all.findIndex((y) => y.id === x.id) === i);
  const rest = (kind: "short" | "long") => setPlay((p) => ({
    ...p,
    pactUsed: 0,
    slotsUsed: kind === "long" ? [] : p.slotsUsed,
    resourcesUsed: Object.fromEntries(Object.entries(p.resourcesUsed).filter(([id]) => {
      const r = resources.find((x) => x.id === id);
      return r && (kind === "short" ? r.recharge !== "short-rest" : !["short-rest", "long-rest", "dawn", "dusk"].includes(r.recharge));
    })),
  }));
  const actionGroups: [string, string][] = [["action", "Actions"], ["bonus-action", "Bonus actions"], ["reaction", "Reactions"]];

  return (
    <Card title="Quick glance" collapseKey="quick-glance"
      actions={edit && (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => rest("short")} title="Restores Pact Magic and short-rest uses">Short rest</Button>
          <Button variant="secondary" onClick={() => rest("long")} title="Restores spell slots and all uses">Long rest</Button>
        </div>
      )}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-accent-solid" disabled={!edit} checked={play.inspiration} onChange={(e) => setPlay((p) => ({ ...p, inspiration: e.target.checked }))} />
            <span className="font-medium">Inspiration</span>
          </label>
          {d.extraAttack > 1 && <span><span className="font-medium">Attacks per action:</span> {d.extraAttack}</span>}
          {d.critMin < 20 && <span><span className="font-medium">Critical hit:</span> {d.critMin}–20</span>}
        </div>

        {(d.slots.length > 0 || d.pact) && (
          <div className="space-y-1">
            <p className="font-medium">Spell slots</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {d.slots.map((n, i) => (
                <span key={i} className="inline-flex items-center gap-2"><span className="w-8 text-xs text-muted">{ordinal(i + 1)}</span>
                  <Pips label={`${ordinal(i + 1)}-level slots`} total={n} used={play.slotsUsed[i] ?? 0}
                    onChange={edit && ((u) => setPlay((p) => { const s = [...p.slotsUsed]; s[i] = Math.max(0, Math.min(n, u)); return { ...p, slotsUsed: s }; }))} />
                </span>
              ))}
              {d.pact && (
                <span className="inline-flex items-center gap-2"><span className="text-xs text-muted">Pact ({ordinal(d.pact.level)})</span>
                  <Pips label="Pact Magic slots" total={d.pact.slots} used={play.pactUsed} onChange={edit && ((u) => setPlay((p) => ({ ...p, pactUsed: Math.max(0, Math.min(d.pact!.slots, u)) })))} />
                </span>
              )}
            </div>
          </div>
        )}

        {resources.length > 0 && (
          <div className="space-y-1">
            <p className="font-medium">Limited uses</p>
            <ul className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
              {resources.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-28">{r.name}{r.die ? ` (${r.die})` : ""}</span>
                  {r.uses <= 20
                    ? <Pips label={r.name} total={r.uses} used={play.resourcesUsed[r.id] ?? 0} onChange={edit && ((u) => setPlay((p) => ({ ...p, resourcesUsed: { ...p.resourcesUsed, [r.id]: Math.max(0, Math.min(r.uses, u)) } })))} />
                    : <span>{r.uses - (play.resourcesUsed[r.id] ?? 0)}/{r.uses}</span>}
                  <span className="text-xs text-subtle">{r.recharge.replace(/-/g, " ")}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="font-medium">Attacks</p>
            <ul className="text-muted">{d.attacks.map((a) => <li key={a.uid}>{a.name} <span className="text-ink-2 tabular-nums">{signed(a.bonus)}</span> · {a.damage}</li>)}</ul>
          </div>
          {actionGroups.map(([act, label]) => {
            const xs = byActivation(act);
            return xs.length ? (
              <div key={act}>
                <p className="font-medium">{label}</p>
                <ul className="text-muted">{xs.map((x) => <li key={x.id}>{x.name}</li>)}</ul>
              </div>
            ) : null;
          })}
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ attacks

const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const inputCls = "w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm outline-none focus:border-accent";

function Attacks({ d, data, edit }: { d: Derived; data: CharacterData; edit?: SheetEdit }) {
  const blank: CustomAttack = { uid: "", name: "", ability: "str", proficient: true, bonus: 0, damage: "", addMod: true, type: "", notes: "" };
  const [form, setForm] = useState<CustomAttack | null>(null);
  const save = () => {
    if (!form || !form.name.trim()) return;
    const a = { ...form, name: form.name.trim(), uid: form.uid || newUid() };
    edit?.set((c) => ({ ...c, customAttacks: c.customAttacks.some((x) => x.uid === a.uid) ? c.customAttacks.map((x) => (x.uid === a.uid ? a : x)) : [...c.customAttacks, a] }));
    setForm(null);
  };
  return (
    <Card title="Attacks" collapseKey="attacks" actions={edit && !form && <Button variant="secondary" onClick={() => setForm(blank)}>Add attack</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-subtle"><th className="py-1 font-medium">Name</th><th className="font-medium">To hit</th><th className="font-medium">Damage</th><th className="hidden font-medium sm:table-cell">Notes</th><th /></tr></thead>
          <tbody className="divide-y divide-line">
            {d.attacks.map((a) => (
              <tr key={a.uid}>
                <td className="py-1.5 pr-2 font-medium">{a.name}{a.notes.length > 0 && <span className="block text-xs font-normal text-muted sm:hidden">{a.notes.join(", ")}</span>}</td>
                <td className="pr-2 tabular-nums">{signed(a.bonus)}</td>
                <td className="pr-2">{a.damage} {a.type}</td>
                <td className="hidden text-xs text-muted sm:table-cell">{a.notes.join(", ")}</td>
                <td className="text-right whitespace-nowrap">
                  {edit && a.custom && (
                    <>
                      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setForm(data.customAttacks.find((x) => x.uid === a.uid) ?? null)}>Edit</Button>
                      <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => edit.set((c) => ({ ...c, customAttacks: c.customAttacks.filter((x) => x.uid !== a.uid) }))}>Remove</Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.extraAttack > 1 && <p className="mt-2 text-xs text-subtle">Attack {d.extraAttack} times when you take the Attack action.</p>}
      {d.conditional.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-muted">{d.conditional.map((c, i) => <li key={i}>{c.text} — {c.origin}</li>)}</ul>}
      <p className="mt-2 text-xs text-subtle">Weapons in your backpack appear here automatically.</p>

      {form && (
        <form className="mt-3 grid gap-2 rounded-md border border-line p-3 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label className="sm:col-span-2"><span className="text-xs text-muted">Name</span><input className={inputCls} value={form.name} maxLength={60} required autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Fire Bolt, claws…" /></label>
          <label><span className="text-xs text-muted">Ability</span>
            <Select className="px-2 py-1.5 text-sm" value={form.ability} onChange={(e) => setForm({ ...form, ability: e.target.value as CustomAttack["ability"] })}>
              {ABILITIES.map((a) => <option key={a} value={a}>{ABILITY_NAMES[a]}</option>)}<option value="none">None</option>
            </Select>
          </label>
          <label><span className="text-xs text-muted">Extra to hit</span><input type="number" className={inputCls} value={form.bonus} onChange={(e) => setForm({ ...form, bonus: Number(e.target.value) || 0 })} /></label>
          <label><span className="text-xs text-muted">Damage dice</span><input className={inputCls} value={form.damage} maxLength={20} onChange={(e) => setForm({ ...form, damage: e.target.value })} placeholder="1d10" /></label>
          <label><span className="text-xs text-muted">Damage type</span>
            <Select className="px-2 py-1.5 text-sm" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="">–</option>{DAMAGE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </Select>
          </label>
          <label className="sm:col-span-3"><span className="text-xs text-muted">Notes</span><input className={inputCls} value={form.notes} maxLength={120} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="range 120 ft., spell attack" /></label>
          <div className="flex flex-wrap items-end gap-4 text-sm sm:col-span-3">
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent-solid" checked={form.proficient} onChange={(e) => setForm({ ...form, proficient: e.target.checked })} /> Add proficiency</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-accent-solid" checked={form.addMod} onChange={(e) => setForm({ ...form, addMod: e.target.checked })} /> Add modifier to damage</label>
          </div>
          <div className="flex gap-2 sm:col-span-6">
            <Button type="submit">Save attack</Button>
            <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ backpack

const COINS = ["pp", "gp", "ep", "sp", "cp"] as const;

/** Backpack search: name, category, tags, weapon properties and damage type. */
function matchesItem(i: CharacterData["inventory"][number], query: string, content: Content): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const it = i.item ? content.items.get(i.item) : undefined;
  const mv = magicItemView(content, i);
  const hay = [mv ? `${mv.name} magic ${mv.rarity} ${i.attuned ? "attuned" : ""}` : "", it?.name ?? i.name ?? "", it?.category ?? "", ...(it?.tags ?? []), ...(it?.weapon?.properties ?? []), it?.weapon?.damage?.type ?? "", it?.armor ? "armor " + it.armor.type : "", i.equipped ? "equipped" : ""]
    .join(" ").toLowerCase().replace(/-/g, " ");
  return q.split(/\s+/).every((w) => hay.includes(w));
}

/** "1d6 + 1 daily at dawn" → regained charges; undefined when the recharge isn't a dice roll. */
function rollRecharge(text: string): number | undefined {
  const m = /(\d+)d(\d+)(?:\s*\+\s*(\d+))?/.exec(text);
  if (!m) return /\bdaily at dawn\b/.test(text) && /\ball\b/i.test(text) ? Infinity : undefined;
  let n = Number(m[3] ?? 0);
  for (let i = 0; i < Number(m[1]); i++) n += rollDie(Number(m[2]));
  return n;
}

export function Backpack({ data, content, edit }: { data: CharacterData; content: Content; edit?: SheetEdit }) {
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<{ uid: string; text: string } | null>(null);
  /** Containers whose contents are shown (Bag of Holding, Haversack, Portable Hole). */
  const [shownIn, setShownIn] = useState<string[]>([]);
  const coinCount = COINS.reduce((n, k) => n + data.coins[k], 0);
  const weight = carriedWeight(content, data.inventory, coinCount);
  const setInv = (fn: (inv: CharacterData["inventory"]) => CharacterData["inventory"]) => edit?.set((c) => ({ ...c, inventory: fn(c.inventory) }));
  const attunedCount = data.inventory.filter((i) => i.attuned).length;
  const containers = data.inventory.filter((i) => i.magic && content.magicItems.get(i.magic)?.container);

  const add = (entries: InventoryItem[]) => setInv((inv) => {
    let next = [...inv];
    for (const e of entries) {
      const it = e.item ? content.items.get(e.item) : undefined;
      // wearing armor or a shield takes the place of the one worn now
      if (e.equipped && (it?.armor || it?.shield)) next = next.map((x) => { const xi = x.item ? content.items.get(x.item) : undefined; return (it.armor && xi?.armor) || (it.shield && xi?.shield) ? { ...x, equipped: false } : x; });
      const same = !e.magic && !e.equipped && next.find((x) => !x.magic && !x.inside && !x.equipped && (e.item ? x.item === e.item : !x.item && x.name?.toLowerCase() === e.name?.toLowerCase()));
      next = same ? next.map((x) => (x === same ? { ...x, qty: x.qty + e.qty } : x)) : [...next, e];
    }
    return next;
  });
  // each container is followed by what's inside it
  const top = data.inventory.filter((i) => !i.inside || !data.inventory.some((c) => c.uid === i.inside));
  const inside = (uid: string) => data.inventory.filter((x) => x.inside === uid);
  const rows = top.flatMap((i) => [{ i, inner: false }, ...(shownIn.includes(i.uid) || query ? inside(i.uid).map((x) => ({ i: x, inner: true })) : [])])
    .filter(({ i }) => matchesItem(i, query, content));

  return (
    <Card title={`Backpack (${data.inventory.length})`} collapseKey="backpack" actions={edit && <Button className="py-1" onClick={() => setAdding(true)}>Add item</Button>}>
      {data.inventory.length > 5 && (
        <input type="search" className={`${inputCls} mb-2`} placeholder="Search the backpack…" aria-label="Search the backpack" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {data.inventory.length === 0 ? <p className="text-sm text-muted">Empty.{edit && " Use Add item to pick from the full list of gear and magic items."}</p> : (
        <ul className="@container divide-y divide-line text-sm">
          {rows.map(({ i, inner }) => {
            const it = i.item ? content.items.get(i.item) : undefined;
            const mv = magicItemView(content, i);
            const wearable = !!(it?.armor || it?.shield || mv);
            const label = mv?.name ?? it?.name ?? i.name ?? "Item";
            const each = entryWeight(content, { ...i, qty: 1 });
            const charges = mv?.item.charges;
            const cont = mv?.item.container;
            const detail = it?.weapon
              ? `${it.weapon.damage ? `${it.weapon.damage.dice} ${it.weapon.damage.type}` : ""}${it.weapon.properties.length ? ` · ${it.weapon.properties.join(", ")}` : ""}${it.weapon.range ? ` · ${it.weapon.range.normal}/${it.weapon.range.long} ft.` : ""}`
              : it?.armor ? `AC ${it.armor.baseAc}${it.armor.dexCap === null ? " + Dex" : it.armor.dexCap ? ` + Dex (max ${it.armor.dexCap})` : ""}${it.armor.stealthDisadvantage ? " · stealth disadvantage" : ""}`
              : it?.shield ? `+${it.shield.acBonus} AC` : "";
            return (
              <li key={i.uid} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 ${inner ? "ml-3 border-l-2 border-violet-400/50 pl-3" : ""}`}>
                <span className="min-w-0 basis-full @lg:basis-0 @lg:flex-1">
                  {mv ? (
                    <button type="button" className="font-medium text-violet-700 hover:underline dark:text-violet-300" aria-expanded={open === i.uid} onClick={() => setOpen(open === i.uid ? null : i.uid)}>{label}</button>
                  ) : <span className="font-medium">{label}</span>}
                  {mv && <span className="ml-2 text-xs text-subtle">{mv.rarity}{mv.attunement ? " · requires attunement" : ""}{mv.item.source.book === "HOMEBREW" ? " · homebrew" : ""}</span>}
                  {detail && <span className="ml-2 text-xs text-subtle">{detail}</span>}
                  {i.equipped && <Badge tone="green">{mv && !it ? "Worn" : "Equipped"}</Badge>}
                  {i.attuned && <Badge tone="sky">Attuned</Badge>}
                  {inner && <span className="ml-2 text-xs text-violet-700 dark:text-violet-300">in {magicItemView(content, data.inventory.find((c) => c.uid === i.inside)!)?.name}</span>}
                  {cont && (
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      <button type="button" aria-expanded={shownIn.includes(i.uid)} className="rounded-md border border-violet-400/60 px-2 py-0.5 text-xs font-medium text-violet-700 hover:bg-raised dark:text-violet-300"
                        onClick={() => setShownIn((s) => (s.includes(i.uid) ? s.filter((x) => x !== i.uid) : [...s, i.uid]))}>
                        {shownIn.includes(i.uid) ? "▾" : "▸"} Contents ({inside(i.uid).length})
                      </button>
                      {edit && shownIn.includes(i.uid) && inside(i.uid).length > 0 && (
                        <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.map((x) => (x.inside === i.uid ? { ...x, inside: undefined } : x)))}>Take everything out</Button>
                      )}
                      {shownIn.includes(i.uid) && inside(i.uid).length === 0 && <span className="text-xs text-subtle">Empty. Use "Put in {label}" on an item to store it here.</span>}
                    </span>
                  )}
                  {cont && (
                    <span className={`block text-xs ${cont.capacityLb && (weight.contents[i.uid] ?? 0) > cont.capacityLb ? "text-red-700 dark:text-red-300" : "text-subtle"}`}>
                      Holds {weight.contents[i.uid] ?? 0}{cont.capacityLb ? ` / ${cont.capacityLb}` : ""} lb.; contents don't count toward what you carry
                      {cont.capacityLb && (weight.contents[i.uid] ?? 0) > cont.capacityLb ? ". Overloaded: read the item's description." : ""}
                    </span>
                  )}
                  {mv && open === i.uid && (
                    <span className="mt-1 block rounded-md bg-raised-2 p-2 text-xs">
                      <Prose text={mv.item.text} />
                      {mv.attunement && !i.attuned && <span className="mt-1 block text-amber-700 dark:text-amber-300">Not attuned: it does nothing until you attune to it during a short rest.</span>}
                      {!i.equipped && mv.effects.length + (mv.bonus ? 1 : 0) > 0 && <span className="mt-1 block text-subtle">Its effects apply while you wear or wield it.</span>}
                    </span>
                  )}
                </span>
                {each ? <span className="text-xs text-subtle tabular-nums @max-lg:mr-auto">{+(each * i.qty).toFixed(2)} lb.</span> : null}
                {charges && (
                  <span className="flex items-center gap-1 text-xs">
                    <span className="text-subtle">Charges</span>
                    {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`Use a charge of ${label}`} disabled={(i.chargesUsed ?? 0) >= Number(charges.max)} onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, chargesUsed: (x.chargesUsed ?? 0) + 1 } : x)))}>−</Button>}
                    <span className="w-10 text-center tabular-nums">{Number(charges.max) - (i.chargesUsed ?? 0)}/{Number(charges.max)}</span>
                    {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`Regain a charge of ${label}`} disabled={!i.chargesUsed} onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, chargesUsed: Math.max(0, (x.chargesUsed ?? 0) - 1) } : x)))}>+</Button>}
                    {edit && rollRecharge(charges.recharge) !== undefined && (
                      <Button variant="ghost" className="px-2 py-0.5 text-xs" title={`Recharge: ${charges.recharge}`} disabled={!i.chargesUsed} onClick={() => {
                        const n = rollRecharge(charges.recharge)!;
                        const used = i.chargesUsed ?? 0, back = Math.min(used, n);
                        setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, chargesUsed: used - back } : x)));
                        setNote({ uid: i.uid, text: `${Number.isFinite(n) ? `Rolled ${n}: ` : ""}regained ${back}` });
                      }}>Recharge</Button>
                    )}
                    {note?.uid === i.uid && <span className="text-green-700 dark:text-green-300">{note.text}</span>}
                  </span>
                )}
                <span className="flex items-center gap-1">
                  {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`One less ${label}`} onClick={() => setInv((inv) => inv.flatMap((x) => (x.uid !== i.uid ? [x] : x.qty > 1 ? [{ ...x, qty: x.qty - 1 }] : [])).map((x) => (x.inside === i.uid && i.qty <= 1 ? { ...x, inside: undefined } : x)))}>−</Button>}
                  <span className="w-7 text-center tabular-nums">{i.qty}</span>
                  {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`One more ${label}`} onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, qty: x.qty + 1 } : x)))}>+</Button>}
                </span>
                {edit && wearable && (
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.map((x) => {
                    if (x.uid === i.uid) return { ...x, equipped: !x.equipped, inside: x.equipped ? x.inside : undefined };
                    const xi = x.item ? content.items.get(x.item) : undefined;
                    if (!i.equipped && ((it?.armor && xi?.armor) || (it?.shield && xi?.shield))) return { ...x, equipped: false };
                    return x;
                  }))}>{i.equipped ? (mv && !it ? "Take off" : "Unequip") : mv && !it ? "Wear" : "Equip"}</Button>
                )}
                {edit && mv?.attunement && (
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!i.attuned && attunedCount >= 3} title={!i.attuned && attunedCount >= 3 ? "You can be attuned to at most 3 items" : undefined}
                    onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, attuned: !x.attuned } : x)))}>{i.attuned ? "End attunement" : "Attune"}</Button>
                )}
                {edit && !cont && !i.equipped && (i.inside ? (
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, inside: undefined } : x)))}>Take out</Button>
                ) : containers.map((c) => (
                  <Button key={c.uid} variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => { setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, inside: c.uid } : x))); setShownIn((v) => (v.includes(c.uid) ? v : [...v, c.uid])); }}>Put in {magicItemView(content, c)?.name}</Button>
                )))}
                {edit && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.filter((x) => x.uid !== i.uid).map((x) => (x.inside === i.uid ? { ...x, inside: undefined } : x)))}>Remove</Button>}
              </li>
            );
          })}
          {query && rows.length === 0 && <li className="py-2 text-muted">Nothing in the backpack matches "{query}".</li>}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="font-medium">Coins</span>
        {COINS.map((k) => (
          <label key={k} className="flex items-center gap-1">
            <input type="number" min={0} disabled={!edit} className="w-20 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums" value={data.coins[k]}
              onChange={(e) => edit?.set((c) => ({ ...c, coins: { ...c.coins, [k]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } }))} />
            <span className="text-xs text-muted">{k}</span>
          </label>
        ))}
        <span className="ml-auto text-xs text-subtle">Total weight {+weight.total.toFixed(1)} lb.</span>
      </div>
      {adding && <AddItemDialog content={content} data={data} add={add} close={() => setAdding(false)} />}
    </Card>
  );
}
