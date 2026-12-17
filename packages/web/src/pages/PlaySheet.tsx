/**
 * Living sheet — CLICKABLE PROTOTYPE (Milestone 4, for sign-off).
 * Everything you click here changes a local copy only: nothing is saved. Once the layout and interactions are
 * signed off, the play state (current HP, hit dice, conditions, death saves, notes…) moves into CharacterData.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import {
  ABILITIES, ABILITY_NAMES, SKILLS, SKILL_ABILITY, derive, profName, signed, titleCase,
  normalizeCharacter, type CharacterData, type Content, type Derived,
} from "@dnd/engine";
import { useCharacter } from "../lib/characters";
import { useCampaignContent } from "../lib/content";
import { rollDie } from "../lib/dice";
import { Badge, Button, Card, Disclosure, ErrorText, Prose, Select, Source, Spinner } from "../components/ui";
import { Backpack, Pips, ProfDot, ordinal } from "../components/Summary";
import { SpellCard } from "../components/SpellCard";

// ------------------------------------------------------------------ local play state (prototype only)

type Proto = {
  hp: number; temp: number;
  hitDiceUsed: Record<string, number>;
  death: { ok: number; fail: number };
  conditions: string[]; exhaustion: number;
  concentration?: string;
  notes: string;
};

const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];

const PANELS = [
  ["skills", "Skills"], ["spells", "Spells"], ["backpack", "Backpack"], ["features", "Features & traits"],
  ["proficiencies", "Proficiencies & languages"], ["defenses", "Defenses"], ["personality", "Backstory & personality"], ["notes", "Notes"],
] as const;
type PanelId = (typeof PANELS)[number][0];

// ------------------------------------------------------------------ dice

type Roll = { id: number; label: string; detail: string; total: number; crit?: "hit" | "miss" };
type Mode = "normal" | "advantage" | "disadvantage";

/** "1d8 + 3", "2d6 − 1", "4" → rolled total and a readable breakdown. Versatile "(…)" alternatives are ignored. */
function rollDamage(expr: string, crit = false): { total: number; detail: string } {
  const main = expr.split("(")[0]!.replace(/−/g, "-").replace(/\s+/g, "");
  let total = 0; const parts: string[] = [];
  for (const m of main.matchAll(/([+-]?)(\d+)(?:d(\d+))?/g)) {
    const sign = m[1] === "-" ? -1 : 1;
    if (m[3]) {
      const n = Number(m[2]) * (crit ? 2 : 1);
      const dice = Array.from({ length: n }, () => rollDie(Number(m[3])));
      total += sign * dice.reduce((a, b) => a + b, 0);
      parts.push(`${n}d${m[3]} [${dice.join(", ")}]`);
    } else { total += sign * Number(m[2]); parts.push(`${sign < 0 ? "− " : parts.length ? "+ " : ""}${m[2]}`); }
  }
  return { total: Math.max(0, total), detail: parts.join(" ") };
}

// ------------------------------------------------------------------ page

export default function PlaySheet() {
  const { id = "" } = useParams();
  const row = useCharacter(id);
  const { content, isLoading, error } = useCampaignContent(row.data?.campaign?.settings);
  const [data, setData] = useState<CharacterData>();
  useEffect(() => { if (row.data && !data) setData(normalizeCharacter(row.data.data)); }, [row.data, data]);
  const d = useMemo(() => (content && data ? derive(data, content) : undefined), [content, data]);

  if (row.isLoading || isLoading) return <Spinner />;
  if (row.error || error) return <ErrorText error={row.error ?? error} />;
  if (!row.data || !content || !data || !d) return <Spinner />;
  return <Sheet name={row.data.name} id={id} d={d} data={data} setData={setData} content={content} />;
}

function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query); const f = () => setOn(m.matches);
    m.addEventListener("change", f); return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

function Sheet({ name, id, d, data, setData, content }: { name: string; id: string; d: Derived; data: CharacterData; setData: (fn: (x: CharacterData | undefined) => CharacterData | undefined) => void; content: Content }) {
  const [p, setP] = useState<Proto>({ hp: d.hp.max, temp: 0, hitDiceUsed: {}, death: { ok: 0, fail: 0 }, conditions: [], exhaustion: 0, notes: "" });
  const edit = { set: (fn: (c: CharacterData) => CharacterData) => setData((x) => (x ? fn(x) : x)) };
  const setPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => edit.set((c) => ({ ...c, play: fn(c.play) }));

  // dice
  const [clickRoll, setClickRoll] = useState(() => localStorage.getItem("sheet:roll") !== "0");
  const [mode, setMode] = useState<Mode>("normal");
  const [rolls, setRolls] = useState<Roll[]>([]);
  const push = (r: Omit<Roll, "id">) => setRolls((rs) => [{ ...r, id: Date.now() + Math.random() }, ...rs].slice(0, 6));
  const d20 = (label: string, mod: number) => {
    if (!clickRoll) return undefined;
    const a = rollDie(20), b = rollDie(20);
    const pick = mode === "advantage" ? Math.max(a, b) : mode === "disadvantage" ? Math.min(a, b) : a;
    const shown = mode === "normal" ? `${a}` : `${a}, ${b} (${mode})`;
    push({ label, detail: `d20 ${shown} ${mod < 0 ? "−" : "+"} ${Math.abs(mod)}`, total: pick + mod, crit: pick === 20 ? "hit" : pick === 1 ? "miss" : undefined });
    setMode("normal");
    return pick;
  };

  // panels: phone = bottom nav + full-height sheet, tablet = 1 docked panel, desktop = up to 2 pinned panels
  const tablet = useMedia("(min-width: 48rem)");
  const desktop = useMedia("(min-width: 80rem)");
  const panels = PANELS.filter(([k]) => k !== "spells" || d.casters.length > 0 || d.innateSpells.length > 0);
  const [slots, setSlots] = useState<[PanelId, PanelId | ""]>(() => {
    try { const s = JSON.parse(localStorage.getItem("sheet:panels") ?? ""); if (Array.isArray(s)) return s as [PanelId, PanelId | ""]; } catch { /* default */ }
    return ["skills", "backpack"];
  });
  useEffect(() => { localStorage.setItem("sheet:panels", JSON.stringify(slots)); }, [slots]);
  const [phonePanel, setPhonePanel] = useState<PanelId | "more" | null>(null);

  const panelBody = (k: PanelId) => <PanelBody k={k} d={d} data={data} content={content} edit={edit} p={p} setP={setP} d20={d20} setPlay={setPlay} />;
  const picker = (value: string, onChange: (v: string) => void, allowNone: boolean) => (
    <Select aria-label="Panel" className="py-1.5 text-sm font-medium" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone && <option value="">— no second panel —</option>}
      {panels.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </Select>
  );

  return (
    <div className="pb-24 md:pb-6">
      <div className="mb-3 rounded-md border border-amber-400/60 bg-amber-100/60 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
        <strong>Prototype for sign-off.</strong> Click around freely: nothing on this page is saved. <Link to={`/character/${id}`} className="underline">Back to the character</Link>
      </div>

      <div className={`grid items-start gap-4 ${desktop && slots[1] ? "grid-cols-[minmax(0,1fr)_24rem_24rem]" : tablet ? "grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]" : ""}`}>
        <div className="min-w-0 space-y-4">
          <Header name={name} d={d} data={data} p={p} setP={setP} d20={d20} setPlay={setPlay} push={push} />
          <Rolling clickRoll={clickRoll} setClickRoll={(v) => { setClickRoll(v); localStorage.setItem("sheet:roll", v ? "1" : "0"); }} mode={mode} setMode={setMode} />
          <Abilities d={d} d20={d20} />
          <Actions d={d} data={data} p={p} setP={setP} setPlay={setPlay} d20={d20} push={push} clickRoll={clickRoll} />
        </div>

        {tablet && (
          <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] space-y-2 overflow-y-auto">
            {picker(slots[0], (v) => setSlots([v as PanelId, slots[1]]), false)}
            {panelBody(slots[0])}
            {!desktop && <p className="text-xs text-subtle">Wider screens show two panels side by side.</p>}
            {desktop && !slots[1] && <Button variant="secondary" className="w-full" onClick={() => setSlots([slots[0], slots[0] === "backpack" ? "skills" : "backpack"])}>Pin a second panel</Button>}
          </aside>
        )}
        {desktop && slots[1] && (
          <aside className="sticky top-4 max-h-[calc(100dvh-2rem)] space-y-2 overflow-y-auto">
            {picker(slots[1], (v) => setSlots([slots[0], v as PanelId | ""]), true)}
            {panelBody(slots[1])}
          </aside>
        )}
      </div>

      {/* phone: full-height sheet + bottom nav */}
      {!tablet && phonePanel && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-canvas px-4 pt-4 pb-24" role="dialog" aria-label="Panel">
          {phonePanel === "more" ? (
            <ul className="space-y-2">
              {panels.filter(([k]) => !["skills", "spells", "backpack"].includes(k)).map(([k, label]) => (
                <li key={k}><Button variant="secondary" className="w-full py-3 text-left" onClick={() => setPhonePanel(k)}>{label}</Button></li>
              ))}
            </ul>
          ) : panelBody(phonePanel)}
        </div>
      )}
      {!tablet && (
        <nav className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-line bg-surface text-xs">
          {([[null, "Sheet"], ["skills", "Skills"], [panels.some(([k]) => k === "spells") ? "spells" : "features", panels.some(([k]) => k === "spells") ? "Spells" : "Features"], ["backpack", "Bag"], ["more", "More"]] as [PanelId | "more" | null, string][]).map(([k, label]) => (
            <button key={label} type="button" onClick={() => setPhonePanel(k)}
              className={`py-3 font-medium ${phonePanel === k || (k === "more" && phonePanel && !["skills", "spells", "backpack", "features"].includes(phonePanel)) ? "text-accent" : "text-muted"}`}>{label}</button>
          ))}
        </nav>
      )}

      <RollLog rolls={rolls} clear={() => setRolls([])} raised={!tablet} />
    </div>
  );
}

// ------------------------------------------------------------------ header: HP, AC, init, speed, prof, inspiration, conditions

type D20 = (label: string, mod: number) => number | undefined;
type SetP = (fn: (p: Proto) => Proto) => void;
type SetPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => void;
type Push = (r: Omit<Roll, "id">) => void;

const Stat = ({ label, children, onClick, title }: { label: string; children: ReactNode; onClick?: () => void; title?: string }) => {
  const cls = "rounded-md border border-line bg-surface px-3 py-2 text-center";
  const inner = <><div className="text-xs text-subtle">{label}</div><div className="text-xl font-semibold tabular-nums">{children}</div></>;
  return onClick ? <button type="button" title={title} onClick={onClick} className={`${cls} hover:border-accent`}>{inner}</button> : <div className={cls}>{inner}</div>;
};

function Header({ name, d, data, p, setP, d20, setPlay, push }: { name: string; d: Derived; data: CharacterData; p: Proto; setP: SetP; d20: D20; setPlay: SetPlay; push: Push }) {
  const [amt, setAmt] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const damage = () => {
    if (!n) return;
    setP((x) => {
      const fromTemp = Math.min(x.temp, n), rest = n - fromTemp;
      const hp = Math.max(0, x.hp - rest);
      const overflow = rest - x.hp;
      const death = x.hp === 0 ? { ...x.death, fail: Math.min(3, x.death.fail + 1) } : x.death;
      if (x.hp > 0 && hp === 0 && overflow >= d.hp.max) push({ label: "Instant death", detail: `${overflow} damage left over ≥ hit point maximum`, total: 0, crit: "miss" });
      return { ...x, temp: x.temp - fromTemp, hp, death };
    });
    if (p.concentration) push({ label: `Concentration (${p.concentration})`, detail: `Constitution save, DC ${Math.max(10, Math.floor(n / 2))}`, total: Math.max(10, Math.floor(n / 2)) });
    setAmt("");
  };
  const heal = () => { if (n) setP((x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + n), death: { ok: 0, fail: 0 } })); setAmt(""); };
  const temp = () => { setP((x) => ({ ...x, temp: Math.max(x.temp, n) })); setAmt(""); };
  const pct = Math.round((p.hp / Math.max(1, d.hp.max)) * 100);
  const immune = new Set(d.defenses.conditionImmunities.map((c) => c.toLowerCase()));

  return (
    <Card>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">{name}</h1>
        <span className="text-sm text-muted">Level {d.level} · {[d.race?.name, d.classes.map((c) => `${c.name} ${c.level}`).join(" / ")].filter(Boolean).join(" · ")}</span>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,18rem)_1fr]">
        {/* hit points */}
        <div className="rounded-md border border-line p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-subtle">Hit points</span>
            {p.temp > 0 && <span className="text-xs font-medium text-sky-600 dark:text-sky-400">+{p.temp} temporary</span>}
          </div>
          <div className="text-3xl font-semibold tabular-nums">{p.hp}<span className="text-lg text-subtle"> / {d.hp.max}</span></div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-raised-2" aria-hidden="true">
            <div className={`h-full ${pct > 50 ? "bg-green-600" : pct > 25 ? "bg-amber-500" : "bg-accent-solid"}`} style={{ width: `${pct}%` }} />
          </div>
          <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); damage(); }}>
            <input type="number" min={0} inputMode="numeric" aria-label="Amount" placeholder="0" value={amt} onChange={(e) => setAmt(e.target.value)}
              className="w-16 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums" />
            <Button type="submit" variant="danger" className="px-2">Damage</Button>
            <Button type="button" variant="secondary" className="px-2" onClick={heal}>Heal</Button>
            <Button type="button" variant="ghost" className="px-2" onClick={temp} title="Temporary hit points don't stack: the higher number stays">Temp</Button>
          </form>
          {p.hp === 0 && <DeathSaves p={p} setP={setP} d20={d20} push={push} />}
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            <Stat label="Armor class">{d.ac.value}</Stat>
            <Stat label="Initiative" onClick={() => d20("Initiative", d.initiative)} title="Roll initiative">{signed(d.initiative)}</Stat>
            <Stat label="Speed">{d.speed.walk}<span className="text-sm font-normal text-subtle"> ft.</span></Stat>
            <Stat label="Proficiency">{signed(d.prof)}</Stat>
            <Stat label="Hit dice">{Object.entries(d.hp.hitDice).map(([k, v]) => <span key={k} className="block text-base leading-tight">{v - (p.hitDiceUsed[k] ?? 0)}/{v} {k}</span>)}</Stat>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-accent-solid" checked={data.play.inspiration} onChange={(e) => setPlay((pl) => ({ ...pl, inspiration: e.target.checked }))} /> <span className="font-medium">Inspiration</span></label>
            <label className="flex items-center gap-2"><span className="font-medium">Exhaustion</span>
              <Select aria-label="Exhaustion level" className="w-16 px-2 py-1 text-sm" value={p.exhaustion} onChange={(e) => setP((x) => ({ ...x, exhaustion: Number(e.target.value) }))}>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => <option key={i} value={i}>{i}</option>)}
              </Select>
            </label>
            {p.concentration && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/60 px-2 py-0.5 text-xs">Concentrating: <strong>{p.concentration}</strong>
                <button type="button" className="ml-1 text-subtle hover:text-ink" aria-label="End concentration" onClick={() => setP((x) => ({ ...x, concentration: undefined }))}>×</button>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {p.conditions.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">{titleCase(c)}
                <button type="button" aria-label={`Remove ${c}`} onClick={() => setP((x) => ({ ...x, conditions: x.conditions.filter((y) => y !== c) }))}>×</button>
              </span>
            ))}
            <Select aria-label="Add a condition" className="w-auto px-2 py-1 text-xs" value="" onChange={(e) => e.target.value && setP((x) => ({ ...x, conditions: [...x.conditions, e.target.value] }))}>
              <option value="">+ Condition</option>
              {CONDITIONS.filter((c) => !p.conditions.includes(c)).map((c) => <option key={c} value={c} disabled={immune.has(c)}>{titleCase(c)}{immune.has(c) ? " (immune)" : ""}</option>)}
            </Select>
          </div>
        </div>
      </div>
    </Card>
  );
}

function DeathSaves({ p, setP, d20, push }: { p: Proto; setP: SetP; d20: D20; push: Push }) {
  const dead = p.death.fail >= 3, stable = p.death.ok >= 3;
  const box = (filled: boolean, tone: string) => <span className={`inline-block size-3.5 rounded-full border ${tone} ${filled ? "bg-current" : ""}`} />;
  const roll = () => {
    const r = d20("Death saving throw", 0);
    const v = r ?? rollDie(20);
    if (r === undefined) push({ label: "Death saving throw", detail: `d20 ${v}`, total: v });
    setP((x) => v === 20 ? { ...x, hp: 1, death: { ok: 0, fail: 0 } }
      : v === 1 ? { ...x, death: { ...x.death, fail: Math.min(3, x.death.fail + 2) } }
      : v >= 10 ? { ...x, death: { ...x.death, ok: x.death.ok + 1 } } : { ...x, death: { ...x.death, fail: x.death.fail + 1 } });
  };
  return (
    <div className="mt-3 rounded-md bg-raised p-2 text-sm">
      <div className="flex items-center gap-3">
        <span className="font-medium">Death saves</span>
        <span className="flex gap-1 text-green-600" aria-label={`${p.death.ok} successes`}>{[0, 1, 2].map((i) => <span key={i}>{box(i < p.death.ok, "border-green-600")}</span>)}</span>
        <span className="flex gap-1 text-accent" aria-label={`${p.death.fail} failures`}>{[0, 1, 2].map((i) => <span key={i}>{box(i < p.death.fail, "border-accent")}</span>)}</span>
      </div>
      {dead ? <p className="mt-1 font-medium text-accent">Dead.</p> : stable ? <p className="mt-1 text-muted">Stable at 0 hit points.</p>
        : <Button variant="secondary" className="mt-2" onClick={roll}>Roll death save</Button>}
    </div>
  );
}

function Rolling({ clickRoll, setClickRoll, mode, setMode }: { clickRoll: boolean; setClickRoll: (v: boolean) => void; mode: Mode; setMode: (m: Mode) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent-solid" checked={clickRoll} onChange={(e) => setClickRoll(e.target.checked)} /> Click a bonus to roll</label>
      {clickRoll && (
        <div className="inline-flex overflow-hidden rounded-md border border-line-strong text-xs" role="radiogroup" aria-label="Next roll">
          {(["disadvantage", "normal", "advantage"] as Mode[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={`px-2.5 py-1 capitalize ${mode === m ? "bg-accent-solid text-white" : "bg-surface text-muted hover:bg-raised"}`}>{m}</button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ abilities + saves

function Abilities({ d, d20 }: { d: Derived; d20: D20 }) {
  return (
    <Card title="Abilities and saving throws" collapseKey="play-abilities">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {ABILITIES.map((a) => (
          <div key={a} className="overflow-hidden rounded-md border border-line text-center">
            <button type="button" className="w-full px-2 pt-2 pb-1 hover:bg-raised" onClick={() => d20(`${ABILITY_NAMES[a]} check`, d.abilities[a].mod)} title={`Roll a ${ABILITY_NAMES[a]} check`}>
              <div className="text-xs font-medium tracking-wide text-subtle uppercase">{a}</div>
              <div className="text-2xl font-semibold">{signed(d.abilities[a].mod)}</div>
              <div className="text-sm text-muted">{d.abilities[a].score}</div>
            </button>
            <button type="button" className={`w-full border-t border-line py-1 text-xs hover:bg-raised ${d.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle"}`}
              onClick={() => d20(`${ABILITY_NAMES[a]} saving throw`, d.abilities[a].save)}>save {signed(d.abilities[a].save)}</button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-subtle">Passive Perception {d.passive.perception} · Investigation {d.passive.investigation} · Insight {d.passive.insight}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ actions, resources, slots, rests

function Actions({ d, data, p, setP, setPlay, d20, push, clickRoll }: { d: Derived; data: CharacterData; p: Proto; setP: SetP; setPlay: SetPlay; d20: D20; push: Push; clickRoll: boolean }) {
  const [resting, setResting] = useState(false);
  const play = data.play;
  const resources = d.resources.filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
  const by = (a: string) => d.actions.filter((x, i, all) => x.activation === a && all.findIndex((y) => y.id === x.id) === i);
  const restore = (kind: "short" | "long") => setPlay((pl) => ({
    ...pl, pactUsed: 0, slotsUsed: kind === "long" ? [] : pl.slotsUsed,
    resourcesUsed: Object.fromEntries(Object.entries(pl.resourcesUsed).filter(([rid]) => {
      const r = resources.find((x) => x.id === rid);
      return r && (kind === "short" ? r.recharge !== "short-rest" : !["short-rest", "long-rest", "dawn", "dusk"].includes(r.recharge));
    })),
  }));
  const longRest = () => {
    restore("long");
    setP((x) => {
      const total = Object.values(d.hp.hitDice).reduce((a, b) => a + b, 0);
      let back = Math.max(1, Math.floor(total / 2));
      const used = { ...x.hitDiceUsed };
      for (const k of Object.keys(used).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))) { const r = Math.min(back, used[k]!); used[k]! -= r; back -= r; }
      return { ...x, hp: d.hp.max, temp: 0, hitDiceUsed: used, death: { ok: 0, fail: 0 }, exhaustion: Math.max(0, x.exhaustion - 1) };
    });
    push({ label: "Long rest", detail: "Hit points, spell slots and uses restored; half your hit dice back; exhaustion −1", total: d.hp.max });
  };
  const attack = (a: Derived["attacks"][number]) => {
    const r = d20(`${a.name} attack`, a.bonus);
    if (r === undefined || r === 1) return;
    const dmg = rollDamage(a.damage, r >= d.critMin);
    push({ label: `${a.name} damage${r >= d.critMin ? " (critical)" : ""}`, detail: `${dmg.detail} ${a.type ?? ""}`, total: dmg.total });
  };

  return (
    <Card title="Actions" collapseKey="play-actions"
      actions={<div className="flex gap-2"><Button variant="secondary" onClick={() => setResting(true)}>Short rest</Button><Button variant="secondary" onClick={longRest}>Long rest</Button></div>}>
      {resting && <ShortRest d={d} p={p} setP={setP} done={() => { restore("short"); setResting(false); }} cancel={() => setResting(false)} push={push} />}
      <div className="space-y-4 text-sm">
        <div>
          <h3 className="mb-1 font-medium">Attacks{d.extraAttack > 1 && <span className="font-normal text-subtle"> · {d.extraAttack} per Attack action</span>}</h3>
          <ul className="divide-y divide-line">
            {d.attacks.map((a) => (
              <li key={a.uid}>
                <button type="button" disabled={!clickRoll} onClick={() => attack(a)} className="flex w-full flex-wrap items-baseline gap-x-3 py-1.5 text-left enabled:hover:bg-raised">
                  <span className="min-w-0 flex-1 font-medium">{a.name}</span>
                  <span className="w-10 tabular-nums">{signed(a.bonus)}</span>
                  <span className="w-36 text-muted">{a.damage} {a.type}</span>
                  {a.notes.length > 0 && <span className="basis-full text-xs text-subtle">{a.notes.join(", ")}</span>}
                </button>
              </li>
            ))}
          </ul>
          {d.conditional.length > 0 && <ul className="mt-1 space-y-0.5 text-xs text-muted">{d.conditional.map((c, i) => <li key={i}>{c.text} — {c.origin}</li>)}</ul>}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {([["action", "Actions"], ["bonus-action", "Bonus actions"], ["reaction", "Reactions"]] as const).map(([act, label]) => (
            <div key={act}>
              <h3 className="font-medium">{label}</h3>
              <ul className="text-muted">{act === "action" && <li>Attack, Cast a Spell, Dash, Disengage, Dodge, Help, Hide, Ready, Search, Use an Object</li>}
                {by(act).map((x) => <li key={x.id}>{x.name}</li>)}
                {act === "reaction" && <li>Opportunity attack</li>}
              </ul>
            </div>
          ))}
        </div>

        {(d.slots.length > 0 || d.pact) && (
          <div>
            <h3 className="mb-1 font-medium">Spell slots</h3>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {d.slots.map((n, i) => (
                <span key={i} className="inline-flex items-center gap-2"><span className="w-8 text-xs text-muted">{ordinal(i + 1)}</span>
                  <Pips label={`${ordinal(i + 1)}-level slots`} total={n} used={play.slotsUsed[i] ?? 0}
                    onChange={(u) => setPlay((pl) => { const s = [...pl.slotsUsed]; s[i] = Math.max(0, Math.min(n, u)); return { ...pl, slotsUsed: s }; })} />
                </span>
              ))}
              {d.pact && <span className="inline-flex items-center gap-2"><span className="text-xs text-muted">Pact ({ordinal(d.pact.level)})</span>
                <Pips label="Pact Magic slots" total={d.pact.slots} used={play.pactUsed} onChange={(u) => setPlay((pl) => ({ ...pl, pactUsed: Math.max(0, Math.min(d.pact!.slots, u)) }))} /></span>}
            </div>
          </div>
        )}

        {resources.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">Limited uses</h3>
            <ul className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
              {resources.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-28">{r.name}{r.die ? ` (${r.die})` : ""}</span>
                  {r.uses <= 20
                    ? <Pips label={r.name} total={r.uses} used={play.resourcesUsed[r.id] ?? 0} onChange={(u) => setPlay((pl) => ({ ...pl, resourcesUsed: { ...pl.resourcesUsed, [r.id]: Math.max(0, Math.min(r.uses, u)) } }))} />
                    : <span className="tabular-nums">{r.uses - (play.resourcesUsed[r.id] ?? 0)}/{r.uses}</span>}
                  <span className="text-xs text-subtle">{r.recharge.replace(/-/g, " ")}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

function ShortRest({ d, p, setP, done, cancel, push }: { d: Derived; p: Proto; setP: SetP; done: () => void; cancel: () => void; push: Push }) {
  const con = d.abilities.con.mod;
  const spend = (die: string) => {
    const r = rollDie(Number(die.slice(1)));
    const gain = Math.max(0, r + con);
    setP((x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + gain), hitDiceUsed: { ...x.hitDiceUsed, [die]: (x.hitDiceUsed[die] ?? 0) + 1 } }));
    push({ label: `Hit die (${die})`, detail: `${die} ${r} ${con < 0 ? "−" : "+"} ${Math.abs(con)} Con`, total: gain });
  };
  return (
    <div className="mb-4 rounded-md border border-accent-line bg-accent-soft p-3 text-sm">
      <p className="font-medium">Short rest</p>
      <p className="text-muted">Spend hit dice to heal: each die rolls + your Constitution modifier. HP {p.hp}/{d.hp.max}.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {Object.entries(d.hp.hitDice).map(([k, v]) => {
          const left = v - (p.hitDiceUsed[k] ?? 0);
          return <Button key={k} variant="secondary" disabled={left <= 0 || p.hp >= d.hp.max} onClick={() => spend(k)}>Spend {k} ({left} left)</Button>;
        })}
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={done}>Finish short rest</Button><Button variant="ghost" onClick={cancel}>Cancel</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------ panels

function PanelBody({ k, d, data, content, edit, p, setP, d20, setPlay }: { k: PanelId; d: Derived; data: CharacterData; content: Content; edit: { set: (fn: (c: CharacterData) => CharacterData) => void }; p: Proto; setP: SetP; d20: D20; setPlay: SetPlay }) {
  const list = (cat: string, ids: string[]) => ids.map((id) => profName(cat, id, content)).sort().join(", ") || "–";
  switch (k) {
    case "skills": return (
      <Card title="Skills">
        <ul className="text-sm">
          {SKILLS.map((s) => (
            <li key={s}>
              <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-raised" onClick={() => d20(titleCase(s), d.skills[s].bonus)}>
                <ProfDot level={d.skills[s].prof} />
                <span className={`min-w-0 flex-1 ${d.skills[s].prof >= 1 ? "font-medium" : "text-muted"}`}>{titleCase(s)} <span className="text-xs text-subtle">{SKILL_ABILITY[s]}</span></span>
                <span className="tabular-nums">{signed(d.skills[s].bonus)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    );
    case "spells": return <SpellsPanel d={d} data={data} content={content} p={p} setP={setP} setPlay={setPlay} d20={d20} />;
    case "backpack": return <Backpack data={data} content={content} edit={edit} />;
    case "features": return <FeaturesPanel d={d} />;
    case "proficiencies": return (
      <Card title="Proficiencies & languages">
        <dl className="space-y-1.5 text-sm">
          <div><dt className="inline font-medium">Armor: </dt><dd className="inline">{list("armor", d.proficiencies.armor)}</dd></div>
          <div><dt className="inline font-medium">Weapons: </dt><dd className="inline">{list("weapon", d.proficiencies.weapons)}</dd></div>
          <div><dt className="inline font-medium">Tools: </dt><dd className="inline">{list("tool", d.proficiencies.tools)}</dd></div>
          <div><dt className="inline font-medium">Languages: </dt><dd className="inline">{list("language", d.proficiencies.languages)}</dd></div>
        </dl>
      </Card>
    );
    case "defenses": {
      const rows: [string, string[]][] = [["Resistances", d.defenses.resistances], ["Immunities", d.defenses.immunities], ["Vulnerabilities", d.defenses.vulnerabilities], ["Condition immunities", d.defenses.conditionImmunities], ["Advantages", d.advantages], ["Senses", Object.entries(d.senses).map(([s, v]) => `${s} ${v} ft.`)]];
      return (
        <Card title="Defenses">
          <dl className="space-y-1.5 text-sm">{rows.map(([l, v]) => <div key={l}><dt className="inline font-medium">{l}: </dt><dd className="inline text-muted">{v.join(", ") || "–"}</dd></div>)}</dl>
          <p className="mt-2 text-xs text-subtle">AC: {d.ac.formula}</p>
        </Card>
      );
    }
    case "personality": {
      const x = data.details;
      const rows: [string, string | undefined][] = [["Alignment", x.alignment], ["Personality traits", x.personalityTraits], ["Ideals", x.ideals], ["Bonds", x.bonds], ["Flaws", x.flaws], ["Appearance", x.appearance], ["Backstory", x.backstory]];
      return (
        <Card title="Backstory & personality">
          <dl className="space-y-2 text-sm">{rows.map(([l, v]) => <div key={l}><dt className="font-medium">{l}</dt><dd className="whitespace-pre-line text-muted">{v || "–"}</dd></div>)}</dl>
          <p className="mt-2 text-xs text-subtle">Edited in the builder's Details step.</p>
        </Card>
      );
    }
    case "notes": return (
      <Card title="Notes">
        <textarea aria-label="Notes" className="min-h-48 w-full rounded-md border border-line-strong bg-surface p-2 text-sm" value={p.notes} onChange={(e) => setP((y) => ({ ...y, notes: e.target.value }))} placeholder="Session notes, NPC names, loot to split…" />
        <p className="mt-1 text-xs text-subtle">Private: your DM can't read these.</p>
      </Card>
    );
  }
}

function FeaturesPanel({ d }: { d: Derived }) {
  const [q, setQ] = useState("");
  const shown = d.features.filter((f) => !q || `${f.name} ${f.origin}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Card title={`Features & traits (${d.features.length})`}>
      <input type="search" aria-label="Search features" placeholder="Search features…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />
      <div className="space-y-1.5">
        {shown.map((f) => (
          <Disclosure key={f.key} summary={<span className="text-sm"><span className="font-medium">{f.name}</span> <span className="text-xs text-subtle">{f.origin}</span></span>}>
            <Prose text={f.text} /><Source source={f.source} />
          </Disclosure>
        ))}
      </div>
    </Card>
  );
}

function SpellsPanel({ d, data, content, p, setP, setPlay, d20 }: { d: Derived; data: CharacterData; content: Content; p: Proto; setP: SetP; setPlay: SetPlay; d20: D20 }) {
  const free = (lvl: number) => d.slots.map((n, i) => ({ level: i + 1, left: n - (data.play.slotsUsed[i] ?? 0) })).filter((s) => s.level >= lvl && s.left > 0);
  const pactOk = (lvl: number) => !!d.pact && d.pact.level >= lvl && data.play.pactUsed < d.pact.slots;
  const cast = (id: string, slot: string) => {
    const s = content.spells.get(id); if (!s) return;
    if (slot === "pact") setPlay((pl) => ({ ...pl, pactUsed: pl.pactUsed + 1 }));
    else if (slot !== "free") { const i = Number(slot) - 1; setPlay((pl) => { const u = [...pl.slotsUsed]; u[i] = (u[i] ?? 0) + 1; return { ...pl, slotsUsed: u }; }); }
    if (s.duration.kind === "timed" && s.duration.concentration) setP((x) => ({ ...x, concentration: s.name }));
  };
  return (
    <Card title="Spells">
      <div className="space-y-4">
        {d.casters.map((c) => {
          const picked = data.spells[c.id] ?? { known: [], prepared: [] };
          const ids = [...new Set([...picked.known.filter((sid) => content.spells.get(sid)?.level === 0), ...(c.preparation === "known" ? picked.known : picked.prepared)])];
          const byLevel = new Map<number, string[]>();
          for (const sid of ids) { const l = content.spells.get(sid)?.level ?? 0; byLevel.set(l, [...(byLevel.get(l) ?? []), sid]); }
          return (
            <div key={c.id} className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
                <span className="font-medium">{c.name}</span>
                <span className="text-muted">save DC {c.dc}</span>
                <button type="button" className="text-muted hover:text-ink" onClick={() => d20(`${c.name} spell attack`, c.attack)}>attack {signed(c.attack)}</button>
              </div>
              {[...byLevel.keys()].sort((a, b) => a - b).map((lvl) => (
                <div key={lvl}>
                  <p className="text-xs font-medium tracking-wide text-subtle uppercase">{lvl === 0 ? "Cantrips" : `${ordinal(lvl)} level`}</p>
                  <div className="mt-1 space-y-1">
                    {byLevel.get(lvl)!.sort((a, b) => content.name("spell", a).localeCompare(content.name("spell", b))).map((sid) => {
                      const s = content.spells.get(sid)!;
                      const opts = lvl === 0 ? [] : free(lvl);
                      return (
                        <Disclosure key={sid} summary={
                          <span className="flex items-center gap-2 text-sm">
                            <span className="min-w-0 flex-1 font-medium">{s.name}</span>
                            {s.duration.kind === "timed" && s.duration.concentration && <Badge>C</Badge>}
                            {s.ritual && <Badge>R</Badge>}
                          </span>
                        }>
                          {lvl > 0 && (
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              {opts.map((o) => <Button key={o.level} variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, String(o.level))}>Cast at {ordinal(o.level)} ({o.left} left)</Button>)}
                              {pactOk(lvl) && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, "pact")}>Cast with Pact slot</Button>}
                              {s.ritual && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, "free")}>Cast as ritual</Button>}
                              {opts.length === 0 && !pactOk(lvl) && !s.ritual && <span className="text-xs text-subtle">No slots left.</span>}
                            </div>
                          )}
                          {lvl === 0 && <Button variant="secondary" className="mb-2 px-2 py-0.5 text-xs" onClick={() => cast(sid, "free")}>Cast</Button>}
                          <SpellCard spell={s} />
                        </Disclosure>
                      );
                    })}
                  </div>
                </div>
              ))}
              {ids.length === 0 && <p className="text-sm text-muted">No spells chosen yet.</p>}
            </div>
          );
        })}
        {d.innateSpells.length > 0 && (
          <div className="text-sm"><p className="font-medium">Other spells</p>
            <ul className="text-muted">{d.innateSpells.map((s) => <li key={s.spell + s.origin}>{content.name("spell", s.spell)} <span className="text-xs text-subtle">({s.origin}{s.usage ? `, ${s.usage}` : ""})</span></li>)}</ul>
          </div>
        )}
        {p.concentration && <p className="text-xs text-subtle">Concentrating on {p.concentration}. Casting another concentration spell ends it.</p>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ roll log

function RollLog({ rolls, clear, raised }: { rolls: Roll[]; clear: () => void; raised: boolean }) {
  if (!rolls.length) return null;
  const [last, ...older] = rolls;
  return (
    <div className={`fixed right-4 z-30 w-72 rounded-lg border border-line bg-surface p-3 shadow-lg ${raised ? "bottom-20" : "bottom-6"}`} aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-subtle">{last!.label}</p>
          <p className="text-3xl font-semibold tabular-nums">{last!.total}
            {last!.crit === "hit" && <span className="ml-2 align-middle text-xs font-medium text-green-600">natural 20</span>}
            {last!.crit === "miss" && <span className="ml-2 align-middle text-xs font-medium text-accent">natural 1</span>}
          </p>
          <p className="text-xs text-muted">{last!.detail}</p>
        </div>
        <button type="button" className="text-subtle hover:text-ink" aria-label="Close roll log" onClick={clear}>×</button>
      </div>
      {older.length > 0 && <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs text-muted">{older.map((r) => <li key={r.id} className="flex justify-between gap-2"><span className="truncate">{r.label}</span><span className="tabular-nums">{r.total}</span></li>)}</ul>}
    </div>
  );
}
