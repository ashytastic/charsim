/**
 * Homebrew magic items (Milestone 5): a questionnaire for the campaign's DM (or the admin). Each answer becomes
 * structured data the sheet applies (bonuses, ability scores, speeds, resistances…); the description is shown as written.
 * Items are campaign-scoped: players find them in the backpack's item list.
 */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ABILITIES, ABILITY_NAMES, signed, titleCase } from "@dnd/engine";
import { CONDITIONS, DAMAGE_TYPES, MagicItem, RARITIES, type Ability, type Effect } from "@dnd/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { useHomebrewRows } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Badge, Button, Card, ErrorText, Field, Prose, Select, Spinner, TextArea } from "../components/ui";

const TYPES = ["wondrous", "weapon", "armor", "ring", "rod", "staff", "wand", "potion", "scroll"] as const;
type ItemType = (typeof TYPES)[number];

/** The questionnaire's answers. Stored next to the item (as `form`) so it can be edited again. */
type Form = {
  name: string; type: ItemType; subtype: string; rarity: (typeof RARITIES)[number];
  attunement: "no" | "yes" | "by"; attuneBy: string; text: string;
  plus: number; ac: number; saves: number; checks: number; initiative: number; hp: number;
  setAbility: Ability | ""; setValue: number;
  raiseAbility: Ability | ""; raiseBy: number; raiseMax: number;
  walk: number; fly: "" | "walk" | number; swim: "" | "walk" | number; darkvision: number;
  resist: string[]; immuneConditions: string[]; advantage: string;
  charges: number; recharge: string; cursed: boolean;
};
const EMPTY: Form = {
  name: "", type: "wondrous", subtype: "", rarity: "uncommon", attunement: "no", attuneBy: "", text: "",
  plus: 0, ac: 0, saves: 0, checks: 0, initiative: 0, hp: 0, setAbility: "", setValue: 19, raiseAbility: "", raiseBy: 2, raiseMax: 20,
  walk: 0, fly: "", swim: "", darkvision: 0, resist: [], immuneConditions: [], advantage: "", charges: 0, recharge: "", cursed: false,
};

const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";

/** Answers → effects the engine applies while the item is worn/wielded (and attuned when it needs it). */
function effectsOf(f: Form): Effect[] {
  const e: Effect[] = [];
  if (f.ac) e.push({ type: "ac-bonus", value: f.ac });
  if (f.saves) e.push({ type: "bonus", target: "save", value: f.saves });
  if (f.checks) e.push({ type: "bonus", target: "ability-check", value: f.checks });
  if (f.initiative) e.push({ type: "bonus", target: "initiative", value: f.initiative });
  if (f.hp) e.push({ type: "hp-bonus", per: "flat", value: f.hp });
  if (f.setAbility) e.push({ type: "ability-set", ability: f.setAbility, value: f.setValue });
  if (f.raiseAbility && f.raiseBy) {
    e.push({ type: "ability-bonus", ability: f.raiseAbility, bonus: f.raiseBy });
    if (f.raiseMax > 20) e.push({ type: "ability-max", ability: f.raiseAbility, max: f.raiseMax });
  }
  if (f.walk) e.push({ type: "speed", mode: "walk", value: f.walk, kind: "bonus" });
  if (f.fly !== "") e.push({ type: "speed", mode: "fly", value: f.fly, kind: "set" });
  if (f.swim !== "") e.push({ type: "speed", mode: "swim", value: f.swim, kind: "set" });
  if (f.darkvision) e.push({ type: "sense", sense: "darkvision", range: f.darkvision, kind: "set" });
  if (f.resist.length) e.push({ type: "resistance", damage: f.resist as never });
  if (f.immuneConditions.length) e.push({ type: "condition-immunity", conditions: f.immuneConditions as never });
  if (f.advantage.trim()) e.push({ type: "advantage", on: f.advantage.trim() });
  return e;
}

function toItem(f: Form, id: string) {
  const bonus = !f.plus ? undefined
    : f.type === "weapon" ? { attackDamage: f.plus }
    : f.type === "armor" ? { ac: f.plus }
    : { spellAttackDc: f.plus };
  return MagicItem.safeParse({
    id, name: f.name.trim(), source: { book: "HOMEBREW", page: 1 }, type: f.type,
    subtype: f.subtype.trim() || undefined, rarity: f.rarity,
    attunement: f.attunement === "no" ? false : f.attunement === "yes" ? true : { by: f.attuneBy.trim() || "a specific creature" },
    text: f.text.trim(), effects: effectsOf(f), bonus,
    charges: f.charges ? { max: f.charges, recharge: f.recharge.trim() || "see description" } : undefined,
    cursed: f.cursed || undefined,
  });
}

/** One line per thing the sheet will do, so the DM sees how the answers are read. */
function summary(f: Form): string[] {
  const out: string[] = [];
  if (f.plus) out.push(f.type === "weapon" ? `${signed(f.plus)} to attack and damage rolls` : f.type === "armor" ? `${signed(f.plus)} AC (on top of the armor or shield)` : `${signed(f.plus)} to spell attack rolls and spell save DC`);
  for (const e of effectsOf(f)) {
    switch (e.type) {
      case "ac-bonus": out.push(`${signed(e.value)} AC`); break;
      case "bonus": out.push(`${signed(e.value as number)} to ${e.target === "save" ? "saving throws" : e.target === "ability-check" ? "ability checks" : "initiative"}`); break;
      case "hp-bonus": out.push(`${signed(e.value)} hit point maximum`); break;
      case "ability-set": out.push(`${ABILITY_NAMES[e.ability]} becomes ${e.value} (no effect if already higher)`); break;
      case "ability-bonus": out.push(`${ABILITY_NAMES[e.ability]} ${signed(e.bonus)}${f.raiseMax > 20 ? `, up to ${f.raiseMax}` : ""}`); break;
      case "speed": out.push(e.kind === "bonus" ? `${signed(e.value as number)} ft. walking speed` : `${titleCase(e.mode)} speed ${e.value === "walk" ? "equal to walking speed" : `${e.value} ft.`}`); break;
      case "sense": out.push(`Darkvision ${e.range} ft.`); break;
      case "resistance": out.push(`Resistance to ${e.damage.join(", ")} damage`); break;
      case "condition-immunity": out.push(`Can't be ${e.conditions.join(", ")}`); break;
      case "advantage": out.push(`Advantage on ${e.on}`); break;
    }
  }
  if (f.charges) out.push(`${f.charges} charges (${f.recharge || "see description"})`);
  return out;
}

export default function Homebrew() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const rows = useHomebrewRows(id);
  const [form, setForm] = useState<Form | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (campaign.isLoading || profile.isLoading || mine.isLoading || rows.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const canEdit = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!canEdit) return <Card><p className="text-sm">Only the DM or admin can make homebrew items.</p></Card>;
  const items = (rows.data ?? []).map((r) => ({ id: r.id, data: r.data as MagicItem & { form?: Form } }));

  const f = form;
  const set = (patch: Partial<Form>) => setForm((x) => ({ ...(x ?? EMPTY), ...patch }));
  const save = async () => {
    if (!f) return;
    setError(null);
    let itemId = editing;
    if (!itemId) {
      itemId = `hb-${slug(f.name)}`;
      for (let n = 2; items.some((i) => i.id === itemId); n++) itemId = `hb-${slug(f.name)}-${n}`;
    }
    const parsed = toItem(f, itemId);
    if (!parsed.success) return setError(parsed.error.issues.map((i) => `${i.path.join(".") || "item"}: ${i.message}`).join("; "));
    setBusy(true);
    const data = { ...parsed.data, form: f } as unknown as NonNullable<Json>;
    const { error } = editing
      ? await supabase.from("homebrew_items").update({ data }).eq("campaign_id", id).eq("id", itemId)
      : await supabase.from("homebrew_items").insert({ campaign_id: id, id: itemId, data });
    setBusy(false);
    if (error) return setError(error.message);
    setForm(null); setEditing(null);
    void qc.invalidateQueries({ queryKey: ["homebrew", id] });
  };
  const remove = async (itemId: string, name: string) => {
    if (!confirm(`Delete ${name}? Characters who carry it keep the entry, but it stops working.`)) return;
    const { error } = await supabase.from("homebrew_items").delete().eq("campaign_id", id).eq("id", itemId);
    if (error) return setError(error.message);
    void qc.invalidateQueries({ queryKey: ["homebrew", id] });
  };
  const num = (label: string, key: keyof Form, hint?: string, min = -10, max = 30) => (
    <Field label={label} hint={hint} type="number" min={min} max={max} value={String(f![key] as number)} onChange={(e) => set({ [key]: Math.max(min, Math.min(max, Math.round(Number(e.target.value) || 0))) } as Partial<Form>)} />
  );
  const abilitySelect = (label: string, value: Ability | "", onChange: (v: Ability | "") => void) => (
    <Select label={label} value={value} onChange={(e) => onChange(e.target.value as Ability | "")}>
      <option value="">None</option>
      {ABILITIES.map((a) => <option key={a} value={a}>{ABILITY_NAMES[a]}</option>)}
    </Select>
  );
  const speedSelect = (label: string, value: Form["fly"], onChange: (v: Form["fly"]) => void) => (
    <Select label={label} value={String(value)} onChange={(e) => onChange(e.target.value === "" ? "" : e.target.value === "walk" ? "walk" : Number(e.target.value))}>
      <option value="">None</option><option value="walk">Equal to walking speed</option>
      {[10, 20, 30, 40, 50, 60, 80].map((n) => <option key={n} value={n}>{n} ft.</option>)}
    </Select>
  );
  const checks = (list: readonly string[], picked: string[], onChange: (v: string[]) => void) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {list.map((x) => (
        <label key={x} className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" className="accent-accent-solid" checked={picked.includes(x)} onChange={(e) => onChange(e.target.checked ? [...picked, x] : picked.filter((y) => y !== x))} /> {titleCase(x)}
        </label>
      ))}
    </div>
  );

  return (
    <>
      <div>
        <Link to={`/campaign/${id}`} className="text-sm text-subtle hover:underline">← {campaign.data.name}</Link>
        <h1 className="text-2xl font-semibold">Homebrew items</h1>
        <p className="text-sm text-muted">Magic items made for this campaign. Players find them in the backpack's item list; the sheet applies what you fill in here.</p>
      </div>

      {!f && (
        <Card title={`Items (${items.length})`} actions={<Button onClick={() => { setForm(EMPTY); setEditing(null); }}>New item</Button>}>
          {items.length === 0 ? <p className="text-sm text-muted">No homebrew items yet.</p> : (
            <ul className="divide-y divide-line text-sm">
              {items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-medium text-violet-700 dark:text-violet-300">{i.data.name}</span>
                  <span className="text-xs text-subtle">{titleCase(i.data.type)} · {i.data.rarity}{i.data.attunement ? " · requires attunement" : ""}</span>
                  {i.data.form && <span className="basis-full text-xs text-muted">{summary(i.data.form).join(" · ") || "Description only"}</span>}
                  <span className="ml-auto flex gap-1">
                    {i.data.form && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => { setForm({ ...EMPTY, ...i.data.form }); setEditing(i.id); }}>Edit</Button>}
                    <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => void remove(i.id, i.data.name)}>Delete</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {error && <ErrorText error={error} />}
        </Card>
      )}

      {f && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Card title={editing ? `Edit ${f.name || "item"}` : "New homebrew item"}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" required maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} />
              <Select label="Kind of item" value={f.type} onChange={(e) => set({ type: e.target.value as ItemType })}>
                {TYPES.map((t) => <option key={t} value={t}>{t === "wondrous" ? "Wondrous item" : titleCase(t)}</option>)}
              </Select>
              {(f.type === "weapon" || f.type === "armor") && (
                <Field label={f.type === "weapon" ? "Which weapons?" : "Which armor?"} hint={f.type === "weapon" ? 'e.g. "any sword", "longsword", or empty for any weapon' : 'e.g. "plate", "shield", "light or medium", or empty for any armor'}
                  maxLength={60} value={f.subtype} onChange={(e) => set({ subtype: e.target.value })} />
              )}
              <Select label="Rarity" value={f.rarity} onChange={(e) => set({ rarity: e.target.value as Form["rarity"] })}>
                {RARITIES.filter((r) => r !== "varies").map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}
              </Select>
              <Select label="Requires attunement?" value={f.attunement} onChange={(e) => set({ attunement: e.target.value as Form["attunement"] })}>
                <option value="no">No</option><option value="yes">Yes</option><option value="by">Yes, by a specific creature or class</option>
              </Select>
              {f.attunement === "by" && <Field label="Attunement by" hint='e.g. "a cleric or paladin"' maxLength={60} value={f.attuneBy} onChange={(e) => set({ attuneBy: e.target.value })} />}
            </div>
            <div className="mt-3">
              <TextArea label="Description (what players read)" required rows={5} maxLength={4000} value={f.text} onChange={(e) => set({ text: e.target.value })} />
            </div>
          </Card>

          <Card title="What it does while worn or wielded">
            <p className="mb-3 text-xs text-subtle">Fill in only what applies; the sheet adds these numbers automatically. Anything else goes in the description.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {num(f.type === "weapon" ? "Bonus to attack and damage" : f.type === "armor" ? "Bonus to AC (+1 armor)" : "Bonus to spell attacks and save DC", "plus", undefined, 0, 3)}
              {num("Bonus to AC", "ac", "Ring of Protection style", -5, 5)}
              {num("Bonus to saving throws", "saves", undefined, -5, 5)}
              {num("Bonus to ability checks", "checks", undefined, -5, 5)}
              {num("Bonus to initiative", "initiative", undefined, -10, 10)}
              {num("Extra hit point maximum", "hp", undefined, -50, 100)}
              {num("Extra walking speed (ft.)", "walk", undefined, -30, 60)}
              {speedSelect("Flying speed", f.fly, (v) => set({ fly: v }))}
              {speedSelect("Swimming speed", f.swim, (v) => set({ swim: v }))}
              {num("Darkvision (ft.)", "darkvision", undefined, 0, 300)}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {abilitySelect("Sets an ability score", f.setAbility, (v) => set({ setAbility: v }))}
              {f.setAbility && num("…to", "setValue", undefined, 1, 30)}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {abilitySelect("Raises an ability score", f.raiseAbility, (v) => set({ raiseAbility: v }))}
              {f.raiseAbility && num("…by", "raiseBy", undefined, 1, 10)}
              {f.raiseAbility && num("…up to a maximum of", "raiseMax", undefined, 20, 30)}
            </div>
            <div className="mt-4 space-y-3">
              <div><p className="mb-1 text-sm font-medium">Resistance to</p>{checks(DAMAGE_TYPES, f.resist, (v) => set({ resist: v }))}</div>
              <div><p className="mb-1 text-sm font-medium">Immune to these conditions</p>{checks(CONDITIONS, f.immuneConditions, (v) => set({ immuneConditions: v }))}</div>
              <Field label="Advantage on…" hint='e.g. "Stealth checks", "saving throws against spells"' maxLength={120} value={f.advantage} onChange={(e) => set({ advantage: e.target.value })} />
            </div>
          </Card>

          <Card title="Charges and other details">
            <div className="grid gap-3 sm:grid-cols-3">
              {num("Charges", "charges", "0 = none", 0, 50)}
              {f.charges > 0 && <Field label="Recharge" hint='e.g. "1d6 + 1 daily at dawn"' maxLength={80} value={f.recharge} onChange={(e) => set({ recharge: e.target.value })} />}
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-accent-solid" checked={f.cursed} onChange={(e) => set({ cursed: e.target.checked })} /> Cursed</label>
          </Card>

          <Card title="On the character sheet">
            <p className="font-medium text-violet-700 dark:text-violet-300">{f.name || "Unnamed item"} <Badge>{f.rarity}</Badge>{f.attunement !== "no" && <> <Badge tone="sky">attunement</Badge></>}</p>
            <ul className="mt-1 list-disc pl-5 text-sm">{summary(f).map((l) => <li key={l}>{l}</li>)}{summary(f).length === 0 && <li className="text-muted">Nothing automatic: description only.</li>}</ul>
            {f.text && <Prose text={f.text} className="mt-2 text-sm" />}
            {error && <ErrorText error={error} />}
            <div className="mt-3 flex gap-2">
              <Button type="submit" disabled={busy || !f.name.trim() || !f.text.trim()}>{editing ? "Save changes" : "Create item"}</Button>
              <Button type="button" variant="ghost" onClick={() => { setForm(null); setEditing(null); setError(null); }}>Cancel</Button>
            </div>
          </Card>
        </form>
      )}
    </>
  );
}
