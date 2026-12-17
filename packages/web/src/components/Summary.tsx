import { useState, type ReactNode } from "react";
import {
  ABILITIES, ABILITY_NAMES, SKILLS, SKILL_ABILITY, magicItemView, newUid, profName, signed, titleCase,
  type CharacterData, type Content, type CustomAttack, type Derived,
} from "@dnd/engine";
import type { Item, MagicItem } from "@dnd/schema";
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

/** Magic items to pick from: one entry per tier for "rarity varies" items. */
type MagicOption = { label: string; magic: string; variant?: string; mi: MagicItem };
function magicOptions(content: Content): MagicOption[] {
  const out: MagicOption[] = [];
  for (const mi of content.magicItems.values()) {
    if (mi.variants?.length) for (const v of mi.variants) out.push({ label: v.name, magic: mi.id, variant: v.id, mi });
    else out.push({ label: mi.name, magic: mi.id, mi });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** Mundane items a magic weapon or armor can be ("any sword", "plate", "light, medium, or heavy", "shield"). */
export function baseCandidates(mi: MagicItem, content: Content): Item[] {
  if (mi.type !== "weapon" && mi.type !== "armor") return [];
  const all = [...content.items.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (mi.baseItems?.length) return all.filter((it) => mi.baseItems!.includes(it.id) || it.tags.some((t) => mi.baseItems!.includes(t)));
  const sub = (mi.subtype ?? "").toLowerCase();
  const named = (list: Item[]) => list.filter((it) => sub.includes(it.name.toLowerCase()));
  if (mi.type === "weapon") {
    if (sub.includes("ammunition")) return all.filter((it) => it.category === "ammunition");
    const weapons = all.filter((it) => it.weapon);
    if (/\bsword\b/.test(sub)) return weapons.filter((it) => /sword|rapier|scimitar/i.test(it.name));
    if (/\baxe\b/.test(sub)) return weapons.filter((it) => /axe/i.test(it.name));
    const n = named(weapons);
    return n.length ? n : weapons;
  }
  if (sub.includes("shield")) return all.filter((it) => it.shield);
  const armors = all.filter((it) => it.armor);
  const n = named(armors);
  if (n.length) return n;
  const types = (["light", "medium", "heavy"] as const).filter((t) => sub.includes(t));
  return types.length ? armors.filter((it) => types.includes(it.armor!.type)) : armors;
}

export function Backpack({ data, content, edit }: { data: CharacterData; content: Content; edit?: SheetEdit }) {
  const [name, setName] = useState("");
  const [qty, setQty] = useState(1);
  const [query, setQuery] = useState("");
  const items = [...content.items.values()].sort((a, b) => a.name.localeCompare(b.name));
  const magic = magicOptions(content);
  const [base, setBase] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const typedMagic = items.some((x) => x.name.toLowerCase() === name.trim().toLowerCase()) ? undefined : magic.find((m) => m.label.toLowerCase() === name.trim().toLowerCase());
  const bases = typedMagic ? baseCandidates(typedMagic.mi, content) : [];
  const attunedCount = data.inventory.filter((i) => i.attuned).length;
  const weight = data.inventory.reduce((w, i) => w + (i.item ? content.items.get(i.item)?.weightLb ?? 0 : 0) * i.qty, 0)
    + COINS.reduce((n, k) => n + data.coins[k], 0) / 50;
  const setInv = (fn: (inv: CharacterData["inventory"]) => CharacterData["inventory"]) => edit?.set((c) => ({ ...c, inventory: fn(c.inventory) }));
  const add = () => {
    const n = name.trim();
    if (!n) return;
    const it = items.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!it && typedMagic) {
      const baseId = bases.length === 1 ? bases[0]!.id : bases.some((b) => b.id === base) ? base : undefined;
      if (bases.length > 1 && !baseId) return;
      setInv((inv) => [...inv, { uid: newUid(), item: baseId, magic: typedMagic.magic, variant: typedMagic.variant, qty }]);
      setName(""); setQty(1); setBase("");
      return;
    }
    setInv((inv) => {
      const same = inv.find((x) => (it ? x.item === it.id : !x.item && x.name?.toLowerCase() === n.toLowerCase()));
      if (same) return inv.map((x) => (x === same ? { ...x, qty: x.qty + qty } : x));
      return [...inv, { uid: newUid(), item: it?.id, name: it ? undefined : n, qty }];
    });
    setName(""); setQty(1);
  };

  return (
    <Card title={`Backpack (${data.inventory.length})`} collapseKey="backpack">
      {data.inventory.length > 5 && (
        <input type="search" className={`${inputCls} mb-2`} placeholder="Search the backpack…" aria-label="Search the backpack" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {data.inventory.length === 0 ? <p className="text-sm text-muted">Empty.</p> : (
        <ul className="@container divide-y divide-line text-sm">
          {data.inventory.filter((i) => matchesItem(i, query, content)).map((i) => {
            const it = i.item ? content.items.get(i.item) : undefined;
            const mv = magicItemView(content, i);
            const wearable = !!(it?.armor || it?.shield || mv);
            const detail = it?.weapon
              ? `${it.weapon.damage ? `${it.weapon.damage.dice} ${it.weapon.damage.type}` : ""}${it.weapon.properties.length ? ` · ${it.weapon.properties.join(", ")}` : ""}${it.weapon.range ? ` · ${it.weapon.range.normal}/${it.weapon.range.long} ft.` : ""}`
              : it?.armor ? `AC ${it.armor.baseAc}${it.armor.dexCap === null ? " + Dex" : it.armor.dexCap ? ` + Dex (max ${it.armor.dexCap})` : ""}${it.armor.stealthDisadvantage ? " · stealth disadvantage" : ""}`
              : it?.shield ? `+${it.shield.acBonus} AC` : "";
            return (
              <li key={i.uid} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-0 basis-full @lg:basis-0 @lg:flex-1">
                  {mv ? (
                    <button type="button" className="font-medium text-violet-700 hover:underline dark:text-violet-300" aria-expanded={open === i.uid} onClick={() => setOpen(open === i.uid ? null : i.uid)}>{mv.name}</button>
                  ) : <span className="font-medium">{it?.name ?? i.name}</span>}
                  {mv && <span className="ml-2 text-xs text-subtle">{mv.rarity}{mv.attunement ? " · requires attunement" : ""}{mv.item.source.book === "HOMEBREW" ? " · homebrew" : ""}</span>}
                  {detail && <span className="ml-2 text-xs text-subtle">{detail}</span>}
                  {i.equipped && <Badge tone="green">{mv && !it ? "Worn" : "Equipped"}</Badge>}
                  {i.attuned && <Badge tone="sky">Attuned</Badge>}
                  {mv && open === i.uid && (
                    <span className="mt-1 block rounded-md bg-raised-2 p-2 text-xs">
                      <Prose text={mv.item.text} />
                      {mv.attunement && !i.attuned && <span className="mt-1 block text-amber-700 dark:text-amber-300">Not attuned: it does nothing until you attune to it during a short rest.</span>}
                      {!i.equipped && <span className="mt-1 block text-subtle">Its effects apply while you wear or wield it.</span>}
                    </span>
                  )}
                </span>
                {it?.weightLb ? <span className="text-xs text-subtle tabular-nums @max-lg:mr-auto">{+(it.weightLb * i.qty).toFixed(2)} lb.</span> : null}
                <span className="flex items-center gap-1">
                  {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`One less ${it?.name ?? i.name}`} onClick={() => setInv((inv) => inv.flatMap((x) => (x.uid !== i.uid ? [x] : x.qty > 1 ? [{ ...x, qty: x.qty - 1 }] : [])))}>−</Button>}
                  <span className="w-7 text-center tabular-nums">{i.qty}</span>
                  {edit && <Button variant="secondary" className="px-2 py-0" aria-label={`One more ${it?.name ?? i.name}`} onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, qty: x.qty + 1 } : x)))}>+</Button>}
                </span>
                {edit && wearable && (
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.map((x) => {
                    if (x.uid === i.uid) return { ...x, equipped: !x.equipped };
                    const xi = x.item ? content.items.get(x.item) : undefined;
                    if (!i.equipped && ((it?.armor && xi?.armor) || (it?.shield && xi?.shield))) return { ...x, equipped: false };
                    return x;
                  }))}>{i.equipped ? (mv && !it ? "Take off" : "Unequip") : mv && !it ? "Wear" : "Equip"}</Button>
                )}
                {edit && mv?.attunement && (
                  <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={!i.attuned && attunedCount >= 3} title={!i.attuned && attunedCount >= 3 ? "You can be attuned to at most 3 items" : undefined}
                    onClick={() => setInv((inv) => inv.map((x) => (x.uid === i.uid ? { ...x, attuned: !x.attuned } : x)))}>{i.attuned ? "End attunement" : "Attune"}</Button>
                )}
                {edit && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setInv((inv) => inv.filter((x) => x.uid !== i.uid))}>Remove</Button>}
              </li>
            );
          })}
          {query && !data.inventory.some((i) => matchesItem(i, query, content)) && <li className="py-2 text-muted">Nothing in the backpack matches "{query}".</li>}
        </ul>
      )}

      {edit && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label className="min-w-48 flex-1"><span className="text-xs text-muted">Add item (pick from the list or type your own)</span>
            <input className={inputCls} list="item-catalogue" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <datalist id="item-catalogue">
            {items.map((it) => <option key={it.id} value={it.name} />)}
            {magic.map((m) => <option key={`${m.magic}#${m.variant ?? ""}`} value={m.label}>{m.mi.source.book === "HOMEBREW" ? "homebrew magic item" : "magic item"}</option>)}
          </datalist>
          {bases.length > 1 && (
            <label className="min-w-40"><span className="text-xs text-muted">Which {typedMagic!.mi.type === "armor" ? "armor" : "weapon"}?</span>
              <Select aria-label="Base item" value={base} onChange={(e) => setBase(e.target.value)}>
                <option value="">Choose…</option>
                {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </label>
          )}
          <label className="w-20"><span className="text-xs text-muted">Qty</span><input type="number" min={1} className={inputCls} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} /></label>
          <Button type="submit" className="py-1.5" disabled={bases.length > 1 && !base}>Add</Button>
        </form>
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
        <span className="ml-auto text-xs text-subtle">Total weight {+weight.toFixed(1)} lb.</span>
      </div>
    </Card>
  );
}
