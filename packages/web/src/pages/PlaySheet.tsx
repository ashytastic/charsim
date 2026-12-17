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
import { useAuth } from "../lib/auth";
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
  turn: Turn;
};

/** Combat turn for this character: round, own initiative, movement spent, action economy. */
type Turn = { active: boolean; round: number; init?: number; moved: number; dash: number; difficult: boolean; action: boolean; bonus: boolean; reaction: boolean };
const NEW_TURN: Turn = { active: false, round: 0, moved: 0, dash: 0, difficult: false, action: false, bonus: false, reaction: false };

const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];

const PANELS = [
  ["skills", "Skills"], ["spells", "Spells"], ["backpack", "Backpack"], ["features", "Features & traits"],
  ["proficiencies", "Proficiencies & languages"], ["defenses", "Defenses"], ["personality", "Backstory & personality"], ["notes", "Notes"],
] as const;
type PanelId = (typeof PANELS)[number][0];

// ------------------------------------------------------------------ dice

/** One card in a toast: a rolled number, a roll to make with physical dice, or plain feedback (info). */
type Line = { label: string; detail: string; total?: number; crit?: "hit" | "miss"; info?: boolean; note?: string };
type Toast = { id: number; title: string; lines: Line[] };
type Mode = "normal" | "advantage" | "disadvantage";

/** All dice and feedback go through this, so digital and physical (real-life) dice behave the same everywhere. */
type Dice = {
  physical: boolean;
  /** d20 + mod using the Next roll mode. `nat` is the kept die (digital only). */
  d20: (label: string, mod: number) => { line: Line; nat?: number };
  damage: (label: string, expr: string, crit: boolean, type?: string) => Line;
  die: (label: string, sides: number, mod: number) => { line: Line; value?: number };
  /** Roll a d20 check and show it on its own. */
  check: (label: string, mod: number) => void;
  toast: (title: string, lines: Line[]) => void;
};
const fmtMod = (m: number) => (m === 0 ? "" : ` ${m < 0 ? "−" : "+"} ${Math.abs(m)}`);
const doubleDice = (expr: string) => expr.replace(/(\d+)d(\d+)/g, (_, n: string, sides: string) => `${Number(n) * 2}d${sides}`);
const info = (label: string, detail: string): Line => ({ label, detail, info: true });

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
  const { session } = useAuth();
  const row = useCharacter(id);
  const { content, isLoading, error } = useCampaignContent(row.data?.campaign?.settings);
  const [data, setData] = useState<CharacterData>();
  useEffect(() => { if (row.data && !data) setData(normalizeCharacter(row.data.data)); }, [row.data, data]);
  const d = useMemo(() => (content && data ? derive(data, content) : undefined), [content, data]);

  if (row.isLoading || isLoading) return <Spinner />;
  if (row.error || error) return <ErrorText error={row.error ?? error} />;
  if (!row.data || !content || !data || !d) return <Spinner />;
  return <Sheet name={row.data.name} id={id} d={d} data={data} setData={setData} content={content} isOwner={row.data.owner_id === session?.user.id} />;
}

function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query); const f = () => setOn(m.matches);
    m.addEventListener("change", f); return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

function Sheet({ name, id, d, data, setData, content, isOwner }: { name: string; id: string; d: Derived; data: CharacterData; setData: (fn: (x: CharacterData | undefined) => CharacterData | undefined) => void; content: Content; isOwner: boolean }) {
  const [p, setP] = useState<Proto>({ hp: d.hp.max, temp: 0, hitDiceUsed: {}, death: { ok: 0, fail: 0 }, conditions: [], exhaustion: 0, notes: "", turn: NEW_TURN });
  const edit = { set: (fn: (c: CharacterData) => CharacterData) => setData((x) => (x ? fn(x) : x)) };
  const setPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => edit.set((c) => ({ ...c, play: fn(c.play) }));

  // dice: digital rolls here, physical = the player rolls real dice and the toast says what to roll
  const [physical, setPhysical] = useState(() => localStorage.getItem("sheet:dice") === "physical");
  const [mode, setMode] = useState<Mode>("normal");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = (title: string, lines: Line[]) => setToasts((ts) => [{ id: Date.now() + Math.random(), title, lines }, ...ts].slice(0, 8));
  const dice: Dice = {
    physical,
    d20(label, mod) {
      const m = mode; setMode("normal");
      if (physical) return { line: { label, detail: m === "normal" ? `d20${fmtMod(mod)}` : `2d20, keep the ${m === "advantage" ? "higher" : "lower"}${fmtMod(mod)}` } };
      const a = rollDie(20), b = rollDie(20);
      const nat = m === "advantage" ? Math.max(a, b) : m === "disadvantage" ? Math.min(a, b) : a;
      return { nat, line: { label, total: nat + mod, detail: `d20 ${m === "normal" ? a : `${a}, ${b} (${m})`}${fmtMod(mod)}`, crit: nat === 20 ? "hit" : nat === 1 ? "miss" : undefined } };
    },
    damage(label, expr, crit, type) {
      if (physical) return { label, detail: `${crit ? doubleDice(expr.split("(")[0]!) : expr} ${type ?? ""}`.trim() };
      const r = rollDamage(expr, crit);
      return { label, total: r.total, detail: `${r.detail} ${type ?? ""}`.trim() };
    },
    die(label, sides, mod) {
      if (physical) return { line: { label, detail: `d${sides}${fmtMod(mod)}` } };
      const v = rollDie(sides);
      return { value: v, line: { label, total: Math.max(0, v + mod), detail: `d${sides} ${v}${fmtMod(mod)}` } };
    },
    check(label, mod) { toast(label, [dice.d20(label, mod).line]); },
    toast,
  };
  const setDice = (v: boolean) => { setPhysical(v); localStorage.setItem("sheet:dice", v ? "physical" : "digital"); };

  // panels: phone = bottom nav + full-height sheet, tablet = 1 docked panel, desktop = up to 2 pinned panels
  const tablet = useMedia("(min-width: 48rem)");
  const desktop = useMedia("(min-width: 80rem)");
  // Notes are the player's own: hidden from a DM or admin who opens the sheet.
  const panels = PANELS.filter(([k]) => (k !== "spells" || d.casters.length > 0 || d.innateSpells.length > 0) && (k !== "notes" || isOwner));
  const [slots, setSlots] = useState<[PanelId, PanelId | ""]>(() => {
    try { const s = JSON.parse(localStorage.getItem("sheet:panels") ?? ""); if (Array.isArray(s)) return s as [PanelId, PanelId | ""]; } catch { /* default */ }
    return ["skills", "backpack"];
  });
  useEffect(() => { localStorage.setItem("sheet:panels", JSON.stringify(slots)); }, [slots]);
  const [phonePanel, setPhonePanel] = useState<PanelId | "more" | null>(null);

  const panelBody = (k: PanelId) => <PanelBody k={panels.some(([x]) => x === k) ? k : "skills"} d={d} data={data} content={content} edit={edit} p={p} setP={setP} dice={dice} setPlay={setPlay} />;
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
          <Header name={name} d={d} data={data} p={p} setP={setP} dice={dice} setPlay={setPlay} />
          <Rolling physical={physical} setPhysical={setDice} mode={mode} setMode={setMode} />
          <TurnCard d={d} p={p} setP={setP} dice={dice} />
          <Abilities d={d} dice={dice} />
          <Actions d={d} data={data} p={p} setP={setP} setPlay={setPlay} dice={dice} />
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

      <Toasts toasts={toasts} clear={() => setToasts([])} phone={!tablet} />
    </div>
  );
}

// ------------------------------------------------------------------ header: HP, AC, init, speed, prof, inspiration, conditions

type SetP = (fn: (p: Proto) => Proto) => void;
type SetPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => void;

const Stat = ({ label, children, onClick, title }: { label: string; children: ReactNode; onClick?: () => void; title?: string }) => {
  const cls = "rounded-md border border-line bg-surface px-3 py-2 text-center";
  const inner = <><div className="text-xs text-subtle">{label}</div><div className="text-xl font-semibold tabular-nums">{children}</div></>;
  return onClick ? <button type="button" title={title} onClick={onClick} className={`${cls} hover:border-accent`}>{inner}</button> : <div className={cls}>{inner}</div>;
};

function Header({ name, d, data, p, setP, dice, setPlay }: { name: string; d: Derived; data: CharacterData; p: Proto; setP: SetP; dice: Dice; setPlay: SetPlay }) {
  const [amt, setAmt] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const damage = () => {
    if (!n) return;
    const fromTemp = Math.min(p.temp, n), rest = n - fromTemp;
    const hp = Math.max(0, p.hp - rest), overflow = rest - p.hp;
    const lines: Line[] = [info("Damage taken", `${n}${fromTemp ? ` (${fromTemp} from temporary HP)` : ""} · ${hp}/${d.hp.max} HP left`)];
    let endConc = false;
    if (p.hp > 0 && hp === 0 && overflow >= d.hp.max) lines.push(info("Instant death", `${overflow} damage left over is at least your hit point maximum`));
    else if (p.hp > 0 && hp === 0) lines.push(info("Down", "You fall unconscious and start making death saves"));
    else if (p.hp === 0) lines.push(info("Death save failed", "Damage at 0 hit points counts as a failure"));
    if (p.concentration && hp > 0) {
      const dc = Math.max(10, Math.floor(n / 2));
      const r = dice.d20(`Concentration save (DC ${dc})`, d.abilities.con.save);
      if (r.line.total !== undefined) { endConc = r.line.total < dc; r.line.detail += endConc ? ` · failed, ${p.concentration} ends` : " · concentration holds"; }
      lines.push(r.line);
    }
    setP((x) => ({ ...x, temp: x.temp - fromTemp, hp, death: x.hp === 0 ? { ...x.death, fail: Math.min(3, x.death.fail + 1) } : x.death, concentration: endConc || hp === 0 ? undefined : x.concentration }));
    dice.toast("Damage", lines);
    setAmt("");
  };
  const heal = () => {
    if (!n) return;
    setP((x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + n), death: { ok: 0, fail: 0 } }));
    dice.toast("Healing", [info("Healed", `${n} · ${Math.min(d.hp.max, p.hp + n)}/${d.hp.max} HP`)]);
    setAmt("");
  };
  const temp = () => {
    if (!n) return;
    setP((x) => ({ ...x, temp: Math.max(x.temp, n) }));
    dice.toast("Temporary hit points", [info("Temporary HP", n > p.temp ? `${n}${p.temp ? ` (replaces ${p.temp})` : ""}` : `Kept your ${p.temp}: they don't stack`)]);
    setAmt("");
  };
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
          {p.hp === 0 && <DeathSaves p={p} setP={setP} dice={dice} />}
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            <Stat label="Armor class">{d.ac.value}</Stat>
            <Stat label="Initiative" onClick={() => dice.check("Initiative", d.initiative)} title="Roll initiative">{signed(d.initiative)}</Stat>
            <Stat label="Speed">{d.speed.walk}<span className="text-sm font-normal text-subtle"> ft.</span></Stat>
            <Stat label="Proficiency">{signed(d.prof)}</Stat>
            <Stat label="Hit dice">{Object.entries(d.hp.hitDice).map(([k, v]) => <span key={k} className="block text-base leading-tight">{v - (p.hitDiceUsed[k] ?? 0)}/{v} {k}</span>)}</Stat>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-accent-solid" checked={data.play.inspiration} onChange={(e) => { const v = e.target.checked; setPlay((pl) => ({ ...pl, inspiration: v })); dice.toast("Inspiration", [info("Inspiration", v ? "Gained" : "Spent")]); }} /> <span className="font-medium">Inspiration</span></label>
            <label className="flex items-center gap-2"><span className="font-medium">Exhaustion</span>
              <Select aria-label="Exhaustion level" className="w-16 px-2 py-1 text-sm" value={p.exhaustion} onChange={(e) => { const v = Number(e.target.value); setP((x) => ({ ...x, exhaustion: v })); dice.toast("Exhaustion", [info("Exhaustion", `Level ${v}`)]); }}>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => <option key={i} value={i}>{i}</option>)}
              </Select>
            </label>
            {p.concentration && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/60 px-2 py-0.5 text-xs">Concentrating: <strong>{p.concentration}</strong>
                <button type="button" className="ml-1 text-subtle hover:text-ink" aria-label="End concentration" onClick={() => { setP((x) => ({ ...x, concentration: undefined })); dice.toast("Concentration", [info("Concentration", `${p.concentration} ends`)]); }}>×</button>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {p.conditions.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">{titleCase(c)}
                <button type="button" aria-label={`Remove ${c}`} onClick={() => { setP((x) => ({ ...x, conditions: x.conditions.filter((y) => y !== c) })); dice.toast("Condition", [info(titleCase(c), "Removed")]); }}>×</button>
              </span>
            ))}
            <Select aria-label="Add a condition" className="w-auto px-2 py-1 text-xs" value="" onChange={(e) => { const c = e.target.value; if (!c) return; setP((x) => ({ ...x, conditions: [...x.conditions, c] })); dice.toast("Condition", [info(titleCase(c), "Added")]); }}>
              <option value="">+ Condition</option>
              {CONDITIONS.filter((c) => !p.conditions.includes(c)).map((c) => <option key={c} value={c} disabled={immune.has(c)}>{titleCase(c)}{immune.has(c) ? " (immune)" : ""}</option>)}
            </Select>
          </div>
        </div>
      </div>
    </Card>
  );
}

function DeathSaves({ p, setP, dice }: { p: Proto; setP: SetP; dice: Dice }) {
  const dead = p.death.fail >= 3, stable = p.death.ok >= 3;
  const box = (filled: boolean, tone: string) => <span className={`inline-block size-3.5 rounded-full border ${tone} ${filled ? "bg-current" : ""}`} />;
  const apply = (v: number, line?: Line) => {
    const res = v === 20 ? "Natural 20: you regain 1 hit point" : v === 1 ? "Natural 1: two failures" : v >= 10 ? "Success" : "Failure";
    setP((x) => v === 20 ? { ...x, hp: 1, death: { ok: 0, fail: 0 } }
      : v === 1 ? { ...x, death: { ...x.death, fail: Math.min(3, x.death.fail + 2) } }
      : v >= 10 ? { ...x, death: { ...x.death, ok: x.death.ok + 1 } } : { ...x, death: { ...x.death, fail: x.death.fail + 1 } });
    dice.toast("Death save", line ? [{ ...line, detail: `${line.detail} · ${res}` }] : [info("Death save", res)]);
  };
  return (
    <div className="mt-3 rounded-md bg-raised p-2 text-sm">
      <div className="flex items-center gap-3">
        <span className="font-medium">Death saves</span>
        <span className="flex gap-1 text-green-600" aria-label={`${p.death.ok} successes`}>{[0, 1, 2].map((i) => <span key={i}>{box(i < p.death.ok, "border-green-600")}</span>)}</span>
        <span className="flex gap-1 text-accent" aria-label={`${p.death.fail} failures`}>{[0, 1, 2].map((i) => <span key={i}>{box(i < p.death.fail, "border-accent")}</span>)}</span>
      </div>
      {dead ? <p className="mt-1 font-medium text-accent">Dead.</p> : stable ? <p className="mt-1 text-muted">Stable at 0 hit points.</p>
        : dice.physical ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="w-full text-xs text-muted">Roll a d20, then tap what you rolled:</span>
            <Button variant="secondary" className="px-2 text-xs" onClick={() => apply(20)}>20</Button>
            <Button variant="secondary" className="px-2 text-xs" onClick={() => apply(10)}>10–19</Button>
            <Button variant="secondary" className="px-2 text-xs" onClick={() => apply(2)}>2–9</Button>
            <Button variant="secondary" className="px-2 text-xs" onClick={() => apply(1)}>1</Button>
          </div>
        ) : <Button variant="secondary" className="mt-2" onClick={() => { const r = dice.d20("Death save", 0); apply(r.nat!, r.line); }}>Roll death save</Button>}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-line-strong text-xs" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`px-2.5 py-1 ${value === v ? "bg-accent-solid text-white" : "bg-surface text-muted hover:bg-raised"}`}>{text}</button>
      ))}
    </div>
  );
}

function Rolling({ physical, setPhysical, mode, setMode }: { physical: boolean; setPhysical: (v: boolean) => void; mode: Mode; setMode: (m: Mode) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <span className="flex items-center gap-2"><span className="text-muted">Next roll</span>
        <Segmented label="Next roll" value={mode} onChange={setMode} options={[["disadvantage", "Disadvantage"], ["normal", "Normal"], ["advantage", "Advantage"]]} />
      </span>
      <span className="flex items-center gap-2" title="Real dice: you roll at the table and the sheet tells you what to roll">
        <span className="text-muted">Dice</span>
        <Segmented label="Dice" value={physical ? "physical" : "digital"} onChange={(v) => setPhysical(v === "physical")} options={[["digital", "Roll for me"], ["physical", "I roll real dice"]]} />
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ turn: initiative, round, movement, action economy

const NO_MOVE = ["grappled", "restrained", "paralyzed", "petrified", "stunned", "unconscious"];

function currentSpeed(d: Derived, p: Proto): { speed: number; why?: string } {
  const stop = p.conditions.find((c) => NO_MOVE.includes(c));
  if (stop) return { speed: 0, why: titleCase(stop) };
  if (p.hp === 0) return { speed: 0, why: "0 hit points" };
  if (p.exhaustion >= 5) return { speed: 0, why: "exhaustion 5" };
  if (p.exhaustion >= 2) return { speed: Math.floor(d.speed.walk / 2), why: "halved by exhaustion" };
  return { speed: d.speed.walk };
}

function TurnCard({ d, p, setP, dice }: { d: Derived; p: Proto; setP: SetP; dice: Dice }) {
  const t = p.turn;
  const [initIn, setInitIn] = useState("");
  const setT = (fn: (t: Turn) => Turn) => setP((x) => ({ ...x, turn: fn(x.turn) }));
  const { speed, why } = currentSpeed(d, p);
  const budget = speed * (1 + t.dash);
  const left = Math.max(0, budget - t.moved);
  const prone = p.conditions.includes("prone");
  const per5 = 5 * (1 + (t.difficult ? 1 : 0) + (prone ? 1 : 0)); // difficult terrain and crawling each cost 1 extra foot per foot
  const standCost = Math.floor(speed / 2);
  const others = Object.entries(d.speed).filter(([k]) => k !== "walk");

  const start = () => {
    let init: number | undefined;
    let line: Line;
    if (dice.physical) { init = Number(initIn) || 0; line = info("Initiative", `${init}`); }
    else { line = dice.d20("Initiative", d.initiative).line; init = line.total; }
    setP((x) => ({ ...x, turn: { ...NEW_TURN, active: true, round: 1, init } }));
    setInitIn("");
    dice.toast("Combat started", [line, info("Round 1", "Wait for your place in the initiative order")]);
  };
  const move = (feet: number) => {
    const cost = (feet / 5) * per5;
    setT((x) => ({ ...x, moved: x.moved + cost }));
    const why = [t.difficult && "difficult terrain", prone && "crawling"].filter(Boolean).join(", ");
    dice.toast("Movement", [info(`Moved ${feet} ft.`, `${cost !== feet ? `Costs ${cost} ft. (${why}) · ` : ""}${left - cost} ft. left`)]);
  };
  const toggle = (k: "action" | "bonus" | "reaction", label: string) => {
    setT((x) => ({ ...x, [k]: !x[k] }));
    dice.toast(label, [info(label, t[k] ? "Available again" : "Used")]);
  };
  const chip = (k: "action" | "bonus" | "reaction", label: string) => (
    <button type="button" aria-pressed={t[k]} onClick={() => toggle(k, label)}
      className={`rounded-full border px-3 py-1 text-xs font-medium ${t[k] ? "border-line text-faint line-through" : "border-accent text-accent"}`}>{label}</button>
  );
  const nextTurn = () => {
    setT((x) => ({ ...x, round: x.round + 1, moved: 0, dash: 0, action: false, bonus: false, reaction: false }));
    dice.toast("Your turn", [info(`Round ${t.round + 1}`, `Movement, action, bonus action and reaction are back · ${speed} ft. to move`)]);
  };

  return (
    <Card title="Turn & movement" collapseKey="play-turn"
      actions={t.active && (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={nextTurn}>Next turn</Button>
          <Button variant="ghost" onClick={() => { setP((x) => ({ ...x, turn: NEW_TURN })); dice.toast("Combat over", [info("Combat ended", `${t.round} round${t.round === 1 ? "" : "s"}`)]); }}>End combat</Button>
        </div>
      )}>
      <div className="space-y-3 text-sm">
        {!t.active ? (
          <div className="flex flex-wrap items-center gap-2">
            {dice.physical && <input type="number" aria-label="Your initiative roll" placeholder={`d20${fmtMod(d.initiative)}`} value={initIn} onChange={(e) => setInitIn(e.target.value)}
              className="w-28 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums" />}
            <Button onClick={start} disabled={dice.physical && !initIn}>{dice.physical ? "Start combat" : "Roll initiative & start combat"}</Button>
            <span className="text-xs text-subtle">Tracks your round, movement and actions.</span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span><span className="font-medium">Round {t.round}</span> <span className="text-muted">· initiative {t.init ?? "–"}</span></span>
            <span className="flex flex-wrap gap-1.5">{chip("action", "Action")}{chip("bonus", "Bonus action")}{chip("reaction", "Reaction")}</span>
          </div>
        )}

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">Movement</span>
            <span className="tabular-nums"><span className="text-lg font-semibold">{left}</span><span className="text-subtle"> / {budget} ft.{t.dash ? " (dashing)" : ""}</span></span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-raised-2" aria-hidden="true"><div className="h-full bg-sky-600" style={{ width: `${budget ? (left / budget) * 100 : 0}%` }} /></div>
          {why && <p className="mt-1 text-xs text-accent">Speed {speed} ft.: {why}.</p>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {[5, 10, 15, 30].map((ft) => <Button key={ft} variant="secondary" className="px-2 py-1 text-xs" disabled={(ft / 5) * per5 > left} onClick={() => move(ft)}>{ft} ft.</Button>)}
            <Button variant="secondary" className="px-2 py-1 text-xs" disabled={!speed || (t.active && t.action)} onClick={() => { setT((x) => ({ ...x, dash: x.dash + 1, action: x.active ? true : x.action })); dice.toast("Dash", [info("Dash", `+${speed} ft. this turn${t.active ? " · uses your action" : ""}`)]); }}>Dash</Button>
            {prone && <Button variant="secondary" className="px-2 py-1 text-xs" disabled={!speed || standCost > left} onClick={() => { setT((x) => ({ ...x, moved: x.moved + standCost })); setP((x) => ({ ...x, conditions: x.conditions.filter((c) => c !== "prone") })); dice.toast("Stand up", [info("Stood up", `Costs half your speed (${standCost} ft.)`)]); }}>Stand up ({standCost} ft.)</Button>}
            <label className="ml-1 flex items-center gap-1.5 text-xs"><input type="checkbox" className="accent-accent-solid" checked={t.difficult} onChange={(e) => setT((x) => ({ ...x, difficult: e.target.checked }))} /> Difficult terrain</label>
            {(t.moved > 0 || t.dash > 0) && <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setT((x) => ({ ...x, moved: 0, dash: 0 }))}>Reset</Button>}
          </div>
          {(others.length > 0 || prone) && <p className="mt-1 text-xs text-subtle">{[...others.map(([k, v]) => `${k} ${v} ft.`), prone && "prone: crawling costs double"].filter(Boolean).join(" · ")}</p>}
        </div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ abilities + saves

function Abilities({ d, dice }: { d: Derived; dice: Dice }) {
  return (
    <Card title="Abilities and saving throws" collapseKey="play-abilities">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {ABILITIES.map((a) => (
          <div key={a} className="overflow-hidden rounded-md border border-line text-center">
            <button type="button" className="w-full px-2 pt-2 pb-1 hover:bg-raised" onClick={() => dice.check(`${ABILITY_NAMES[a]} check`, d.abilities[a].mod)} title={`Roll a ${ABILITY_NAMES[a]} check`}>
              <div className="text-xs font-medium tracking-wide text-subtle uppercase">{a}</div>
              <div className="text-2xl font-semibold">{signed(d.abilities[a].mod)}</div>
              <div className="text-sm text-muted">{d.abilities[a].score}</div>
            </button>
            <button type="button" className={`w-full border-t border-line py-1 text-xs hover:bg-raised ${d.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle"}`}
              onClick={() => dice.check(`${ABILITY_NAMES[a]} saving throw`, d.abilities[a].save)}>save {signed(d.abilities[a].save)}</button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-subtle">Passive Perception {d.passive.perception} · Investigation {d.passive.investigation} · Insight {d.passive.insight}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ actions, resources, slots, rests

function Actions({ d, data, p, setP, setPlay, dice }: { d: Derived; data: CharacterData; p: Proto; setP: SetP; setPlay: SetPlay; dice: Dice }) {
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
    dice.toast("Long rest", [info("Long rest", `Back to ${d.hp.max} HP; spell slots and uses restored; half your hit dice back${p.exhaustion ? "; exhaustion −1" : ""}`)]);
  };
  const attack = (a: Derived["attacks"][number]) => {
    const hit = dice.d20("To hit", a.bonus);
    const crit = hit.nat !== undefined && hit.nat >= d.critMin;
    let dmg: Line;
    if (hit.nat === 1) dmg = info("Damage", "Natural 1: the attack misses");
    else if (dice.physical) { const l = dice.damage("Damage", a.damage, false, a.type); dmg = { ...l, note: `On a critical hit: ${doubleDice(a.damage.split("(")[0]!)}` }; }
    else dmg = dice.damage(crit ? "Damage (critical: dice doubled)" : "Damage", a.damage, crit, a.type);
    if (crit) hit.line.crit = "hit";
    dice.toast(a.name, [hit.line, dmg]);
  };
  const useSlot = (label: string, total: number, before: number, after: number, set: () => void) => {
    set();
    const left = Math.max(0, total - Math.max(0, Math.min(total, after)));
    dice.toast(label, [info(label, after > before ? `Used one · ${left}/${total} left` : `Restored one · ${left}/${total} left`)]);
  };

  return (
    <Card title="Actions" collapseKey="play-actions"
      actions={<div className="flex gap-2"><Button variant="secondary" onClick={() => setResting(true)}>Short rest</Button><Button variant="secondary" onClick={longRest}>Long rest</Button></div>}>
      {resting && <ShortRest d={d} p={p} setP={setP} done={() => { restore("short"); setResting(false); dice.toast("Short rest", [info("Short rest", "Short-rest uses and Pact Magic slots restored")]); }} cancel={() => setResting(false)} dice={dice} />}
      <div className="space-y-4 text-sm">
        <div>
          <h3 className="mb-1 font-medium">Attacks{d.extraAttack > 1 && <span className="font-normal text-subtle"> · {d.extraAttack} per Attack action</span>}</h3>
          <ul className="divide-y divide-line">
            {d.attacks.map((a) => (
              <li key={a.uid}>
                <button type="button" onClick={() => attack(a)} className="flex w-full flex-wrap items-baseline gap-x-3 py-1.5 text-left hover:bg-raised">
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
                    onChange={(u) => useSlot(`${ordinal(i + 1)}-level slot`, n, play.slotsUsed[i] ?? 0, u, () => setPlay((pl) => { const s = [...pl.slotsUsed]; s[i] = Math.max(0, Math.min(n, u)); return { ...pl, slotsUsed: s }; }))} />
                </span>
              ))}
              {d.pact && <span className="inline-flex items-center gap-2"><span className="text-xs text-muted">Pact ({ordinal(d.pact.level)})</span>
                <Pips label="Pact Magic slots" total={d.pact.slots} used={play.pactUsed} onChange={(u) => useSlot("Pact slot", d.pact!.slots, play.pactUsed, u, () => setPlay((pl) => ({ ...pl, pactUsed: Math.max(0, Math.min(d.pact!.slots, u)) })))} /></span>}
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
                    ? <Pips label={r.name} total={r.uses} used={play.resourcesUsed[r.id] ?? 0} onChange={(u) => useSlot(r.name, r.uses, play.resourcesUsed[r.id] ?? 0, u, () => setPlay((pl) => ({ ...pl, resourcesUsed: { ...pl.resourcesUsed, [r.id]: Math.max(0, Math.min(r.uses, u)) } })))} />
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

function ShortRest({ d, p, setP, done, cancel, dice }: { d: Derived; p: Proto; setP: SetP; done: () => void; cancel: () => void; dice: Dice }) {
  const con = d.abilities.con.mod;
  const spend = (die: string) => {
    const r = dice.die(`Hit die (${die})`, Number(die.slice(1)), con);
    const gain = r.line.total ?? 0;
    setP((x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + gain), hitDiceUsed: { ...x.hitDiceUsed, [die]: (x.hitDiceUsed[die] ?? 0) + 1 } }));
    dice.toast("Hit die", dice.physical ? [r.line, info("Then", "Enter the total under Hit points and press Heal")] : [r.line, info("Hit points", `${Math.min(d.hp.max, p.hp + gain)}/${d.hp.max}`)]);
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

function PanelBody({ k, d, data, content, edit, p, setP, dice, setPlay }: { k: PanelId; d: Derived; data: CharacterData; content: Content; edit: { set: (fn: (c: CharacterData) => CharacterData) => void }; p: Proto; setP: SetP; dice: Dice; setPlay: SetPlay }) {
  const list = (cat: string, ids: string[]) => ids.map((id) => profName(cat, id, content)).sort().join(", ") || "–";
  switch (k) {
    case "skills": return (
      <Card title="Skills">
        <ul className="text-sm">
          {SKILLS.map((s) => (
            <li key={s}>
              <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-raised" onClick={() => dice.check(titleCase(s), d.skills[s].bonus)}>
                <ProfDot level={d.skills[s].prof} />
                <span className={`min-w-0 flex-1 ${d.skills[s].prof >= 1 ? "font-medium" : "text-muted"}`}>{titleCase(s)} <span className="text-xs text-subtle">{SKILL_ABILITY[s]}</span></span>
                <span className="tabular-nums">{signed(d.skills[s].bonus)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    );
    case "spells": return <SpellsPanel d={d} data={data} content={content} p={p} setP={setP} setPlay={setPlay} dice={dice} />;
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
        <p className="mt-1 text-xs text-subtle">Only you can see these: not your DM, not other players.</p>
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

function SpellsPanel({ d, data, content, p, setP, setPlay, dice }: { d: Derived; data: CharacterData; content: Content; p: Proto; setP: SetP; setPlay: SetPlay; dice: Dice }) {
  const free = (lvl: number) => d.slots.map((n, i) => ({ level: i + 1, left: n - (data.play.slotsUsed[i] ?? 0) })).filter((s) => s.level >= lvl && s.left > 0);
  const pactOk = (lvl: number) => !!d.pact && d.pact.level >= lvl && data.play.pactUsed < d.pact.slots;
  const cast = (id: string, slot: string, c: Derived["casters"][number]) => {
    const s = content.spells.get(id); if (!s) return;
    const lines: Line[] = [];
    if (slot === "pact") {
      setPlay((pl) => ({ ...pl, pactUsed: pl.pactUsed + 1 }));
      lines.push(info(`Pact slot (${ordinal(d.pact!.level)} level)`, `${d.pact!.slots - data.play.pactUsed - 1}/${d.pact!.slots} left`));
    } else if (slot === "ritual") lines.push(info("Ritual", "No slot used · takes 10 minutes longer"));
    else if (slot !== "free") {
      const i = Number(slot) - 1;
      setPlay((pl) => { const u = [...pl.slotsUsed]; u[i] = (u[i] ?? 0) + 1; return { ...pl, slotsUsed: u }; });
      lines.push(info(`${ordinal(i + 1)}-level slot${i + 1 > s.level ? ` (upcast from ${ordinal(s.level)})` : ""}`, `${d.slots[i]! - (data.play.slotsUsed[i] ?? 0) - 1}/${d.slots[i]} left`));
    } else lines.push(info("Cantrip", "No slot needed"));
    if (/\bspell attack\b/i.test(s.text)) lines.push(dice.d20("Spell attack", c.attack).line);
    const save = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/.exec(s.text);
    if (save) lines.push(info("Saving throw", `Targets make a ${save[1]} save against DC ${c.dc}`));
    if (/\d+d\d+/.test(s.text)) lines.push(info("Dice", "Damage or healing dice are listed in the spell"));
    if (s.duration.kind === "timed" && s.duration.concentration) {
      lines.push(info("Concentration", p.concentration && p.concentration !== s.name ? `Started · ${p.concentration} ends` : "Started"));
      setP((x) => ({ ...x, concentration: s.name }));
    }
    dice.toast(`Cast ${s.name}`, lines);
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
                <button type="button" className="text-muted hover:text-ink" onClick={() => dice.check(`${c.name} spell attack`, c.attack)}>attack {signed(c.attack)}</button>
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
                              {opts.map((o) => <Button key={o.level} variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, String(o.level), c)}>Cast at {ordinal(o.level)} ({o.left} left)</Button>)}
                              {pactOk(lvl) && <Button variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, "pact", c)}>Cast with Pact slot</Button>}
                              {s.ritual && <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => cast(sid, "ritual", c)}>Cast as ritual</Button>}
                              {opts.length === 0 && !pactOk(lvl) && !s.ritual && <span className="text-xs text-subtle">No slots left.</span>}
                            </div>
                          )}
                          {lvl === 0 && <Button variant="secondary" className="mb-2 px-2 py-0.5 text-xs" onClick={() => cast(sid, "free", c)}>Cast</Button>}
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

// ------------------------------------------------------------------ toasts

const LineCard = ({ l, title }: { l: Line; title?: string }) => (
  <div className="rounded-lg border border-line bg-surface p-3 pr-14 shadow-lg">
    {title && <p className="text-sm font-semibold">{title}</p>}
    <p className="text-xs text-subtle">{l.label}{l.total === undefined && !l.info ? " · roll" : ""}</p>
    {l.total !== undefined ? (
      <p className="text-3xl font-semibold tabular-nums">{l.total}
        {l.crit === "hit" && <span className="ml-2 align-middle text-xs font-medium text-green-600">critical</span>}
        {l.crit === "miss" && <span className="ml-2 align-middle text-xs font-medium text-accent">natural 1</span>}
      </p>
    ) : l.info ? <p className="text-sm">{l.detail}</p> : <p className="text-xl font-semibold">{l.detail}</p>}
    {l.total !== undefined && <p className="text-xs text-muted">{l.detail}</p>}
    {l.note && <p className="text-xs text-muted">{l.note}</p>}
  </div>
);

const summary = (t: Toast) => t.lines.filter((l) => !l.info).map((l) => l.total ?? l.detail).join(" / ") || t.lines[0]?.detail || "";

/** Latest action as stacked cards (to hit + damage together), older ones in a short history. Folds to a pill after a few seconds. */
function Toasts({ toasts, clear, phone }: { toasts: Toast[]; clear: () => void; phone: boolean }) {
  const latest = toasts[0];
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!latest) return;
    setOpen(true);
    const t = setTimeout(() => setOpen(false), 8000);
    return () => clearTimeout(t);
  }, [latest]);
  if (!latest) return null;
  const pos = `fixed right-4 z-30 ${phone ? "bottom-16 left-4" : "bottom-6 w-80"}`;
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className={`${pos} truncate rounded-full border border-line bg-surface px-3 py-1.5 text-left text-xs shadow-lg`}>
      <span className="font-medium">{latest.title}</span> <span className="text-muted">{summary(latest)}</span>
    </button>
  );
  return (
    <div className={`${pos} space-y-2`} aria-live="polite">
      <div className="relative space-y-1.5">
        <div className="absolute top-2 right-2 flex gap-1">
          <button type="button" className="px-1 text-subtle hover:text-ink" aria-label="Fold" onClick={() => setOpen(false)}>–</button>
          <button type="button" className="px-1 text-subtle hover:text-ink" aria-label="Clear the roll log" onClick={clear}>×</button>
        </div>
        {latest.lines.map((l, i) => <LineCard key={i} l={l} title={i === 0 ? latest.title : undefined} />)}
      </div>
      {toasts.length > 1 && (
        <ul className="space-y-0.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs text-muted shadow-lg">
          {toasts.slice(1, phone ? 3 : 6).map((t) => <li key={t.id} className="flex justify-between gap-2"><span className="shrink-0">{t.title}</span><span className="min-w-0 truncate text-right tabular-nums">{summary(t)}</span></li>)}
        </ul>
      )}
    </div>
  );
}
