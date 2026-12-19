/**
 * Living sheet (Milestone 4). Play state (HP, hit dice, conditions, death saves, turn, buffs) lives in
 * CharacterData.play and saves like the builder does. Notes are in character_notes (owner only). Buffs other
 * characters put on this one are rows in character_effects, delivered live.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Ability, Effect } from "@dnd/schema";
import {
  ABILITIES, ABILITY_NAMES, SKILLS, SKILL_ABILITY, derive, profName, signed, titleCase,
  newUid, normalizeSettings, rechargeAtDawn, spellRoll, XP_FOR_LEVEL, COMPANION_KINDS, companionOptions, companionsOf, creatureView, crText, wildShapeLimits, wildShapeOptions,
  type Companion, type CompanionKind, type CreatureView, type WildShapeState, type ActiveEffect, type CastRecord, type CharacterData, type Content, type Derived, type TurnState,
  type Foe,
} from "@dnd/engine";
import { useAuth } from "../lib/auth";
import { useCharacter, useCharacterDraft, type Draft } from "../lib/characters";
import type { Json } from "../lib/database.types";
import { SaveIndicator } from "./builder/Builder";
import { supabase } from "../lib/supabase";
import { SharedMaps } from "../components/MapView";
import { useCampaignContent, useMonsters } from "../lib/content";
import { cryptoRng, rollDie } from "../lib/dice";
import { Badge, Button, Card, Disclosure, ErrorText, Prose, Select, Source, Spinner } from "../components/ui";
import { Backpack, Pips, ProfDot, ordinal } from "../components/Summary";
import { SpellCard } from "../components/SpellCard";

// ------------------------------------------------------------------ play state: the sheet's view of CharacterData.play + notes + buffs from others

type Proto = {
  hp: number; temp: number;
  hitDiceUsed: Record<string, number>;
  death: { ok: number; fail: number };
  conditions: string[]; exhaustion: number;
  concentration?: string;
  notes: string;
  turn: Turn;
  /** Buffs and debuffs on this character (fed to derive()). */
  effects: ActiveEffect[];
  /** Spells/effects this character put on others: party members or enemies. */
  cast: CastRecord[];
  /** Wild Shape in progress. */
  form?: WildShapeState;
};

/** enemy with foe = a monster in the DM's combat tracker (campaign_enemies); without = "an enemy", noted for the DM. */
type Target = { kind: "self" } | { kind: "ally"; id: string; name: string } | { kind: "enemy"; foe?: Foe } | { kind: "none" };
/** A monster in a started combat of this campaign, as players may see it. */
type EnemyRow = { encounter_id: string; encounter_name: string; uid: string; name: string; down: boolean; effects: { castUid: string; fromId: string | null }[] };
const targetName = (t: Target) => (t.kind === "self" ? "you" : t.kind === "ally" ? t.name : t.kind === "enemy" ? t.foe?.name ?? "an enemy" : "");
/** initiative = a Dexterity check that also takes initiative-only dice (Gift of Alacrity). */
type RollKind = "attack" | "save" | "check" | "initiative";

/** Concentration ends: your own concentration buffs on yourself and on others end with it. */
const dropConc = (x: Proto): Proto => ({ ...x, concentration: undefined, effects: x.effects.filter((e) => !(e.concentration && e.from === "you")), cast: x.cast.filter((c) => !c.concentration) });

/** Stat colour: light blue when an active effect raises it, amber when one lowers it. */
const tone = (now: number, was: number) => (now > was ? "text-sky-600 dark:text-sky-400" : now < was ? "text-amber-600 dark:text-amber-400" : "");

const DAMAGE_ALL = 13;
/** One readable line per engine effect, for the Buffs tab and toasts. */
function describe(e: Effect): string {
  switch (e.type) {
    case "ac-bonus": return `${signed(e.value)} AC`;
    case "ac-base": return `AC ${e.formula.replace(/mod\.(\w+)/g, (_, a: string) => titleCase(a))} without armor`;
    case "ac-min": return `AC at least ${e.value}`;
    case "speed-multiplier": return e.factor === 2 ? "Speed doubled" : e.factor === 0.5 ? "Speed halved" : `Speed ×${e.factor}`;
    case "speed": return e.kind === "bonus" ? `${signed(Number(e.value))} ft. ${e.mode === "walk" ? "" : e.mode + " "}speed` : `${titleCase(e.mode)} speed ${e.value === "walk" ? "equal to walking speed" : `${e.value} ft.`}`;
    case "hp-bonus": return `${signed(e.value)} hit point maximum`;
    case "bonus": return `${signed(typeof e.value === "number" ? e.value : 0)} to ${e.ability ? ABILITY_NAMES[e.ability] + " " : ""}${e.target === "save" ? "saving throws" : e.target.replace(/-/g, " ") + "s"}`;
    case "resistance": return `Resistance to ${e.damage.length >= DAMAGE_ALL ? "all damage" : e.damage.join(", ")}${e.condition ? ` (${e.condition})` : ""}`;
    case "immunity": return `Immunity to ${e.damage.join(", ")}`;
    case "condition-immunity": return `Can't be ${e.conditions.join(", ")}`;
    case "sense": return `${titleCase(e.sense)} ${e.range} ft.`;
    case "advantage": return `Advantage on ${e.on}`;
    case "disadvantage": return `Disadvantage on ${e.on}`;
    default: return titleCase(e.type);
  }
}
const describeDice = (x: NonNullable<ActiveEffect["dice"]>) => `${x.sign > 0 ? "+" : "−"}${x.die} to ${x.on.map((o) => (o === "check" ? "ability checks" : o === "save" ? "saving throws" : "attack rolls")).join(" and ")}${x.once ? " (one roll)" : ""}`;
const summarize = (a: Pick<ActiveEffect, "effects" | "dice">) => [...a.effects.map(describe), ...(a.dice ? [describeDice(a.dice)] : [])].join(" · ");

/** Combat turn for this character: round, own initiative, movement spent, action economy. */
type Turn = TurnState;
const NEW_TURN: Turn = { active: false, round: 0, moved: 0, dash: 0, difficult: false, action: false, bonus: false, reaction: false };

const CONDITIONS = ["blinded", "charmed", "deafened", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];

const PANELS = [
  ["skills", "Skills"], ["buffs", "Buffs"], ["spells", "Spells"], ["backpack", "Backpack"], ["maps", "Maps"], ["wildshape", "Wild Shape"], ["companions", "Companions"], ["features", "Features & traits"],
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
  d20: (label: string, mod: number, kind?: RollKind) => { line: Line; nat?: number };
  damage: (label: string, expr: string, crit: boolean, type?: string) => Line;
  die: (label: string, sides: number, mod: number) => { line: Line; value?: number };
  /** Roll a d20 check and show it on its own. */
  check: (label: string, mod: number, kind?: RollKind) => void;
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

// ------------------------------------------------------------------ hit points

type HpCtx = { d: Derived; fv?: CreatureView; dice: Dice };
/** What a hit-point change shows (toast lines) and does (a play-state update). */
type HpResult = { lines: Line[]; apply: (x: Proto) => Proto };

/**
 * Damage (PHB p. 197): temporary hit points first, then a Wild Shape form (PHB p. 67: at 0 you revert and the rest carries
 * over), then your own; dropping to 0 or taking damage at 0; a concentration save (DC 10 or half the damage).
 */
function takeDamage(p: Proto, n: number, { d, fv, dice }: HpCtx): HpResult {
  const fromTemp = Math.min(p.temp, n);
  let rest = n - fromTemp;
  const lines: Line[] = [];
  let form = p.form;
  if (form && fv) {
    const toForm = Math.min(form.hp, rest);
    const left = form.hp - toForm;
    rest -= toForm;
    lines.push(info(`${fv.name} form`, `${toForm} damage · ${left}/${fv.hpMax} HP left`));
    if (left === 0) { lines.push(info("You revert", rest ? `${rest} damage carries over to your normal form` : "Back in your normal form")); form = undefined; }
    else form = { ...form, hp: left };
    if (!rest) {
      const dc = Math.max(10, Math.floor(n / 2));
      const r = p.concentration ? dice.d20(`Concentration save (DC ${dc})`, fv.abilities.con.save, "save") : undefined;
      let endConc = false;
      if (r) { if (r.line.total !== undefined) { endConc = r.line.total < dc; r.line.detail += endConc ? ` · failed, ${p.concentration} ends` : " · concentration holds"; } lines.push(r.line); }
      return { lines, apply: (x) => { const y = { ...x, temp: x.temp - fromTemp, form }; return endConc ? dropConc(y) : y; } };
    }
  }
  const hp = Math.max(0, p.hp - rest), overflow = rest - p.hp;
  lines.push(info("Damage taken", `${n}${fromTemp ? ` (${fromTemp} from temporary HP)` : ""} · ${hp}/${d.hp.max} HP left`));
  let endConc = false;
  if (p.hp > 0 && hp === 0 && overflow >= d.hp.max) lines.push(info("Instant death", `${overflow} damage left over is at least your hit point maximum`));
  else if (p.hp > 0 && hp === 0) lines.push(info("Down", "You fall unconscious and start making death saves"));
  else if (p.hp === 0) lines.push(info("Death save failed", "Damage at 0 hit points counts as a failure"));
  if (p.concentration && hp > 0) {
    const dc = Math.max(10, Math.floor(n / 2));
    const r = dice.d20(`Concentration save (DC ${dc})`, d.abilities.con.save, "save");
    if (r.line.total !== undefined) { endConc = r.line.total < dc; r.line.detail += endConc ? ` · failed, ${p.concentration} ends` : " · concentration holds"; }
    lines.push(r.line);
  }
  return {
    lines,
    apply: (x) => {
      // instant death (PHB p. 197) is kept as three failed death saves: dead, as far as the sheet and the DM's tracker know
      const instant = x.hp > 0 && x.hp - rest <= 0 && rest - x.hp >= d.hp.max;
      const death = instant ? { ok: 0, fail: 3 } : x.hp === 0 ? { ...x.death, fail: Math.min(3, x.death.fail + 1) } : x.death;
      const y = { ...x, form: hp === 0 ? undefined : form, temp: x.temp - fromTemp, hp, death };
      return endConc || (hp === 0 && x.concentration) ? dropConc(y) : y;
    },
  };
}

/**
 * Healing: a Wild Shape form heals first; your own hit points reset death saves. A dead character (three failed death
 * saves) isn't healed: only the DM's fate system brings them back (`fate`: "revive" heals them, "stabilize" leaves them
 * stable at 0 hit points).
 */
function takeHealing(p: Proto, n: number, { d, fv }: HpCtx, fate?: "revive" | "stabilize"): HpResult {
  if (fate === "stabilize") return { lines: [info("Fate", "You cling to life: stable at 0 hit points")], apply: (x) => ({ ...x, hp: 0, death: { ok: 3, fail: 0 } }) };
  if (p.death.fail >= 3 && !fate) return { lines: [info("Dead", "Healing has no effect on the dead")], apply: (x) => x };
  if (p.form && fv) return {
    lines: [info(`${fv.name} form healed`, `${n} · ${Math.min(fv.hpMax, p.form.hp + n)}/${fv.hpMax} HP`)],
    apply: (x) => (x.form ? { ...x, form: { ...x.form, hp: Math.min(fv.hpMax, x.form.hp + n) } } : x),
  };
  return { lines: [info("Healed", `${n} · ${Math.min(d.hp.max, p.hp + n)}/${d.hp.max} HP`)], apply: (x) => ({ ...x, hp: Math.min(d.hp.max, x.hp + n), death: { ok: 0, fail: 0 } }) };
}

/** A spell's damage or healing on one character, as sent between sheets (character_hp_events.event): numbers only. */
type HpEvent = {
  kind: "damage" | "healing"; spell: string;
  parts: { amount: number; type?: string }[];
  /** Healing: every hit point (Power Word Heal). */
  full?: boolean;
  save?: { ability: Ability; dc: number; half: boolean };
  attack?: { total: number; crit: boolean };
  /** Spells and magic weapons (monsters' "nonmagical attacks" resistances don't apply). */
  magical?: boolean;
  /** The DM's fate system: "revive" heals even the dead, "stabilize" leaves the character stable at 0 hit points. */
  fate?: "revive" | "stabilize";
};
const sumParts = (e: HpEvent) => e.parts.reduce((n, x) => n + x.amount, 0);

/** Apply a spell to this character: the attack against its AC or its own saving throw, then resistances (PHB p. 197), then the damage. */
function hpOutcome(ev: HpEvent, p: Proto, ctx: HpCtx): HpResult {
  const { d, fv, dice } = ctx;
  if (ev.kind === "healing") return takeHealing(p, ev.full ? (fv ? fv.hpMax : d.hp.max) : sumParts(ev), ctx, ev.fate);
  const lines: Line[] = [];
  let parts = ev.parts.map((x) => ({ ...x }));
  if (ev.attack) {
    const ac = fv ? fv.ac : d.ac.value;
    if (!ev.attack.crit && ev.attack.total < ac) return { lines: [info("Missed", `Attack ${ev.attack.total} against your AC ${ac}`)], apply: (x) => x };
    lines.push(info(ev.attack.crit ? "Critical hit" : "Hit", `Attack ${ev.attack.total} against your AC ${ac}`));
  }
  if (ev.save) {
    const mod = fv ? fv.abilities[ev.save.ability].save : d.abilities[ev.save.ability].save;
    const r = dice.d20(`${ABILITY_NAMES[ev.save.ability]} save (DC ${ev.save.dc})`, mod, "save");
    const total = sumParts(ev);
    if (r.line.total === undefined) {
      r.line.note = ev.save.half ? `Full damage applied. If you make it, use Heal to give back ${total - Math.floor(total / 2)}` : `Full damage applied. If you make it, use Heal to give back ${total}`;
      lines.push(r.line);
    } else {
      const ok = r.line.total >= ev.save.dc;
      r.line.detail += ok ? (ev.save.half ? " · made it: half damage" : " · made it: no damage") : " · failed";
      lines.push(r.line);
      if (ok) parts = parts.map((x) => ({ ...x, amount: ev.save!.half ? Math.floor(x.amount / 2) : 0 }));
    }
  }
  const has = (list: string[], t: string) => list.some((x) => x.toLowerCase() === t);
  for (const x of parts) {
    if (!x.type || !x.amount) continue;
    if (has(d.defenses.immunities, x.type)) { lines.push(info("Immune", `No ${x.type} damage`)); x.amount = 0; }
    else if (has(d.defenses.resistances, x.type)) { lines.push(info("Resistant", `${x.type} damage ${x.amount} → ${Math.floor(x.amount / 2)}`)); x.amount = Math.floor(x.amount / 2); }
    else if (has(d.defenses.vulnerabilities, x.type)) { lines.push(info("Vulnerable", `${x.type} damage ${x.amount} → ${x.amount * 2}`)); x.amount *= 2; }
  }
  const n = parts.reduce((a, x) => a + x.amount, 0);
  if (!n) return { lines: [...lines, info("No damage", "")], apply: (x) => x };
  const r = takeDamage(p, n, ctx);
  return { lines: [...lines, ...r.lines], apply: r.apply };
}

// ------------------------------------------------------------------ page

export default function PlaySheet() {
  const { id = "" } = useParams();
  const { session } = useAuth();
  const row = useCharacter(id);
  const { content, isLoading, error } = useCampaignContent(row.data?.campaign);
  const readOnly = !!row.data?.archived_at;
  const { draft, update, state, error: saveError } = useCharacterDraft(row.data, readOnly);

  if (row.isLoading || isLoading) return <Spinner />;
  if (row.error || error) return <ErrorText error={row.error ?? error} />;
  if (!row.data || !content || !draft) return <Spinner />;
  return (
    <Sheet name={draft.name} id={id} campaignId={row.data.campaign_id} data={draft.data} update={update} content={content}
      isOwner={row.data.owner_id === session?.user.id} readOnly={readOnly} xpRule={normalizeSettings(row.data.campaign?.settings).advancement === "xp"}
      saveState={<SaveIndicator state={state} error={saveError} />} />
  );
}

type RemoteRow = { id: string; from_name: string; effect: Json };
type HpRow = { id: string; from_name: string; event: Json };
/** A number the player rolled with real dice, typed into the roll entry dialog. */
type EntryField = { key: string; label: string; hint?: string; kind: "number" | "check" };
type Entry = { title: string; hint?: string; fields: EntryField[]; confirm: (v: Record<string, number | boolean>) => void };

function useMedia(query: string) {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query); const f = () => setOn(m.matches);
    m.addEventListener("change", f); return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

function Sheet({ name, id, campaignId, data, update, content, isOwner, readOnly, xpRule, saveState }: {
  name: string; id: string; campaignId: string; data: CharacterData; update: (fn: (d: Draft) => Draft) => void; content: Content;
  isOwner: boolean; readOnly: boolean; xpRule: boolean; saveState: ReactNode;
}) {
  const qc = useQueryClient();
  // buffs other characters put on this one: character_effects rows, refreshed live
  const remoteQ = useQuery({
    queryKey: ["effects", id],
    queryFn: async () => ((await supabase.from("character_effects").select("id, from_name, effect").eq("character_id", id).order("created_at")).data ?? []) as RemoteRow[],
    refetchInterval: 60_000,
  });
  useEffect(() => {
    const ch = supabase.channel(`effects:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "character_effects" }, () => void qc.invalidateQueries({ queryKey: ["effects", id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, qc]);
  const remote = useMemo<ActiveEffect[]>(() => (remoteQ.data ?? []).map((r) => ({ ...(r.effect as unknown as ActiveEffect), uid: r.id, from: r.from_name, remoteId: r.id })), [remoteQ.data]);

  // notes: the owner's own table row, saved a moment after typing stops
  const notesQ = useQuery({
    queryKey: ["notes", id], enabled: isOwner,
    queryFn: async () => (await supabase.from("character_notes").select("body").eq("character_id", id).maybeSingle()).data?.body ?? "",
  });
  const [notes, setNotes] = useState<string | null>(null);
  const notesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveNotes = (body: string) => {
    setNotes(body); clearTimeout(notesTimer.current);
    notesTimer.current = setTimeout(async () => {
      const upd = await supabase.from("character_notes").update({ body }).eq("character_id", id).select("character_id");
      if (!upd.error && !upd.data?.length) await supabase.from("character_notes").insert({ character_id: id, body });
    }, 800);
  };

  // `base` = the character without buffs; `d` = with every active effect applied. Comparing them colours the stats.
  const own = data.play.effects ?? [];
  const effects = useMemo(() => [...own, ...remote], [own, remote]);
  const base = useMemo(() => derive({ ...data, play: { ...data.play, effects: [] } }, content), [data, content]);
  const d = useMemo(() => derive({ ...data, play: { ...data.play, effects } }, content), [data, content, effects]);
  const p: Proto = {
    hp: Math.min(data.play.hp ?? d.hp.max, d.hp.max), temp: data.play.tempHp ?? 0, hitDiceUsed: data.play.hitDiceUsed ?? {},
    death: data.play.deathSaves ?? { ok: 0, fail: 0 }, conditions: data.play.conditions ?? [], exhaustion: data.play.exhaustion ?? 0,
    concentration: data.play.concentration, notes: notes ?? notesQ.data ?? "", turn: data.play.turn ?? NEW_TURN, effects, cast: data.play.cast ?? [], form: data.play.form,
  };
  const monsters = useMonsters(!!p.form);
  const formMonster = p.form ? monsters.data?.find((m) => m.id === p.form!.monster) : undefined;
  const fv = formMonster ? creatureView(formMonster, { mode: "wild-shape", d }) : undefined;
  const live = useRef({ remote, notes: p.notes, max: d.hp.max });
  live.current = { remote, notes: p.notes, max: d.hp.max };

  /** Change play state: saves CharacterData.play, the notes row, and ends buffs on others or from others that were removed. */
  const setP: SetP = (fn) => update((dr) => {
    const pl = dr.data.play, L = live.current;
    const prev: Proto = {
      hp: Math.min(pl.hp ?? L.max, L.max), temp: pl.tempHp ?? 0, hitDiceUsed: pl.hitDiceUsed ?? {}, death: pl.deathSaves ?? { ok: 0, fail: 0 },
      conditions: pl.conditions ?? [], exhaustion: pl.exhaustion ?? 0, concentration: pl.concentration, notes: L.notes,
      turn: pl.turn ?? NEW_TURN, effects: [...(pl.effects ?? []), ...L.remote], cast: pl.cast ?? [], form: pl.form,
    };
    const next = fn(prev);
    if (next.notes !== prev.notes) saveNotes(next.notes);
    const gone = L.remote.filter((r) => !next.effects.some((e) => e.uid === r.uid)).map((r) => r.remoteId!);
    if (gone.length) {
      qc.setQueryData<RemoteRow[]>(["effects", id], (rows) => rows?.filter((r) => !gone.includes(r.id)));
      void supabase.from("character_effects").delete().in("id", gone);
    }
    const endedRecs = prev.cast.filter((c) => !next.cast.some((x) => x.uid === c.uid));
    const ended = endedRecs.map((c) => c.uid);
    if (ended.length) void supabase.from("character_effects").delete().eq("from_character_id", id).in("effect->>castUid", ended);
    const foeEnds = endedRecs.flatMap((c) => (c.foes ?? []).map((f) => ({ f, castUid: c.uid })));
    if (foeEnds.length) void endOnFoes(foeEnds);
    return { ...dr, data: { ...dr.data, play: {
      ...pl, hp: next.hp, tempHp: next.temp, hitDiceUsed: next.hitDiceUsed, deathSaves: next.death, conditions: next.conditions,
      exhaustion: next.exhaustion, concentration: next.concentration, turn: next.turn, effects: next.effects.filter((e) => !e.remoteId), cast: next.cast, form: next.form,
    } } };
  });
  useEffect(() => { if (data.play.hp !== undefined && data.play.hp > d.hp.max) setP((x) => ({ ...x, hp: d.hp.max })); }, [d.hp.max, data.play.hp]);
  const party = useQuery({
    queryKey: ["party", campaignId],
    queryFn: async () => (await supabase.rpc("campaign_party", { p_campaign: campaignId })).data ?? [],
  });
  const allies = (party.data ?? []).filter((c) => c.id !== id).map((c) => ({ id: c.id, name: c.name }));
  // monsters in the DM's started combats (names only): targets for spells, attacks and effects
  const enemiesQ = useQuery({
    queryKey: ["enemies", campaignId], refetchInterval: 30_000,
    queryFn: async () => ((await supabase.rpc("campaign_enemies", { p_campaign: campaignId })).data ?? []) as unknown as EnemyRow[],
  });
  const foes: (Foe & { down: boolean; encounterName: string })[] = (enemiesQ.data ?? []).map((e) => ({ encounter: e.encounter_id, uid: e.uid, name: e.name, down: e.down, encounterName: e.encounter_name }));
  const [asking, setAskingRaw] = useState<{ title: string; hint?: string; attack?: boolean; confirm: (t: Target[]) => void } | null>(null);
  const setAsking = (a: typeof asking) => { if (a) void enemiesQ.refetch(); setAskingRaw(a); };
  const [entering, setEntering] = useState<Entry | null>(null);
  const edit = { set: (fn: (c: CharacterData) => CharacterData) => update((dr) => ({ ...dr, data: fn(dr.data) })) };
  const setPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => edit.set((c) => ({ ...c, play: fn(c.play) }));

  // dice: digital rolls here, physical = the player rolls real dice and the toast says what to roll
  const [physical, setPhysical] = useState(() => localStorage.getItem("sheet:dice") === "physical");
  const [mode, setMode] = useState<Mode>("normal");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = (title: string, lines: Line[]) => setToasts((ts) => [{ id: Date.now() + Math.random(), title, lines }, ...ts].slice(0, 8));
  const dice: Dice = {
    physical,
    d20(label, mod, kind) {
      const m = mode; setMode("normal");
      // Bless, Bane, Guidance…: dice from active effects that apply to this kind of roll
      const applies = (on: RollKind[]) => !!kind && (on.includes(kind) || (kind === "initiative" && on.includes("check")));
      const extra = kind ? p.effects.filter((e) => e.dice && applies(e.dice.on)) : [];
      if (extra.some((e) => e.dice!.once)) setP((x) => ({ ...x, effects: x.effects.filter((e) => !(e.dice?.once && applies(e.dice.on))) }));
      const sign = (n: number) => (n > 0 ? "+" : "−");
      if (physical) {
        const plus = extra.map((e) => ` ${sign(e.dice!.sign)} ${e.dice!.die} (${e.name})`).join("");
        return { line: { label, detail: (m === "normal" ? `d20${fmtMod(mod)}` : `2d20, keep the ${m === "advantage" ? "higher" : "lower"}${fmtMod(mod)}`) + plus } };
      }
      const a = rollDie(20), b = rollDie(20);
      const nat = m === "advantage" ? Math.max(a, b) : m === "disadvantage" ? Math.min(a, b) : a;
      let total = nat + mod, plus = "";
      for (const e of extra) { const r = rollDamage(e.dice!.die); total += e.dice!.sign * r.total; plus += ` ${sign(e.dice!.sign)} ${r.detail} ${e.name}`; }
      return { nat, line: { label, total, detail: `d20 ${m === "normal" ? a : `${a}, ${b} (${m})`}${fmtMod(mod)}${plus}`, crit: nat === 20 ? "hit" : nat === 1 ? "miss" : undefined } };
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
    check(label, mod, kind = "check") { toast(label, [dice.d20(label, mod, kind).line]); },
    toast,
  };
  const setDice = (v: boolean) => { setPhysical(v); localStorage.setItem("sheet:dice", v ? "physical" : "digital"); };

  // Aid and other flat hit point bonuses from a party member raise current HP too (PHB p. 211), once per effect row
  useEffect(() => {
    if (!isOwner || readOnly || !remoteQ.data) return;
    const granted = data.play.hpGranted ?? [];
    const fresh = remote.filter((e) => !granted.includes(e.remoteId!));
    const gain = fresh.reduce((n, e) => n + e.effects.reduce((m, x) => m + (x.type === "hp-bonus" && x.per === "flat" ? x.value : 0), 0), 0);
    const live = granted.filter((g) => remote.some((e) => e.remoteId === g));
    if (!fresh.length && live.length === granted.length) return;
    // no stored HP = at full, and the new maximum already counts the bonus
    update((dr) => ({ ...dr, data: { ...dr.data, play: { ...dr.data.play, hp: gain && dr.data.play.hp !== undefined ? dr.data.play.hp + gain : dr.data.play.hp, hpGranted: [...live, ...fresh.map((e) => e.remoteId!)] } } }));
    const each = (e: ActiveEffect) => e.effects.reduce((m, x) => m + (x.type === "hp-bonus" && x.per === "flat" ? x.value : 0), 0);
    if (gain) toast("Hit points", fresh.filter((e) => each(e) > 0).map((e) => info(`${e.name} from ${e.from}`, `+${each(e)} hit points (maximum and current)`)));
  }, [remote]); // eslint-disable-line react-hooks/exhaustive-deps

  // spell damage and healing other characters sent here (character_hp_events): the owner's open sheet claims each row
  // by deleting it (so it lands once), then rolls the save or checks the attack against this AC and applies it
  const hpQ = useQuery({
    queryKey: ["hp-events", id], enabled: isOwner && !readOnly, refetchInterval: 60_000,
    queryFn: async () => ((await supabase.from("character_hp_events").select("id, from_name, event").eq("character_id", id).order("created_at")).data ?? []) as HpRow[],
  });
  useEffect(() => {
    if (!isOwner || readOnly) return;
    const ch = supabase.channel(`hp:${id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "character_hp_events" }, () => void qc.invalidateQueries({ queryKey: ["hp-events", id] }))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, qc, isOwner, readOnly]);
  const current = useRef({ p, d, fv, dice });
  current.current = { p, d, fv, dice };

  /** Send something to monsters in the DM's tracker (combat_events); the tracker applies it. */
  const sendFoes = async (rows: { f: Foe; event: Record<string, unknown> }[], what: string) => {
    if (!rows.length) return;
    const { error } = await supabase.from("combat_events").insert(rows.map(({ f, event }) => ({
      encounter_id: f.encounter, campaign_id: campaignId, target: f.uid, from_character_id: id, from_name: name, event: event as unknown as NonNullable<Json>,
    })));
    if (error) current.current.dice.toast(`${what} not delivered`, [info("Couldn't reach the DM's combat tracker", error.message)]);
  };
  /** Tell the tracker that effects this character put on monsters have ended. */
  async function endOnFoes(ends: { f: Foe; castUid: string }[]) {
    await sendFoes(ends.map(({ f, castUid }) => ({ f, event: { kind: "effect-end", castUid } })), "End of effect");
  }

  // Concentration and ended effects, made sure: effects this character put on others (party members' sheets,
  // monsters in the tracker) whose cast record is gone are ended, whatever ended it (a failed save, another
  // spell, another device) and even if an earlier request failed. Rows younger than 15 s are left alone (in flight).
  const castKey = p.cast.map((c) => c.uid).join(",");
  useEffect(() => {
    if (!isOwner || readOnly) return;
    const t = setTimeout(async () => {
      const live = () => new Set(current.current.p.cast.map((c) => c.uid));
      const cutoff = Date.now() - 15_000;
      const rows = (await supabase.from("character_effects").select("id, created_at, effect").eq("from_character_id", id)).data ?? [];
      const stale = rows.filter((r) => { const u = (r.effect as { castUid?: string } | null)?.castUid; return u && !live().has(u) && Date.parse(r.created_at) < cutoff; }).map((r) => r.id);
      if (stale.length) await supabase.from("character_effects").delete().in("id", stale);
      const enemies = ((await supabase.rpc("campaign_enemies", { p_campaign: campaignId })).data ?? []) as unknown as EnemyRow[];
      const ends = enemies.flatMap((e) => e.effects.filter((x) => x.fromId === id && !live().has(x.castUid)).map((x) => ({ f: { encounter: e.encounter_id, uid: e.uid, name: e.name }, castUid: x.castUid })));
      if (!ends.length) return;
      // not twice: an end already waiting for the tracker
      const waiting = new Set(((await supabase.from("combat_events").select("event").eq("from_character_id", id)).data ?? [])
        .map((r) => r.event as { kind?: string; castUid?: string }).filter((e) => e.kind === "effect-end").map((e) => e.castUid));
      await endOnFoes(ends.filter((x) => !waiting.has(x.castUid)));
    }, 2000);
    return () => clearTimeout(t);
  }, [castKey, isOwner, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const claiming = useRef(false);
  useEffect(() => {
    const r = hpQ.data?.[0];
    if (!r || claiming.current) return;
    claiming.current = true;
    void (async () => {
      const del = await supabase.from("character_hp_events").delete().eq("id", r.id).select("id");
      if (del.data?.length) {
        const { p: cp, d: cd, fv: cfv, dice: cdice } = current.current;
        const ev = r.event as unknown as HpEvent;
        const out = hpOutcome(ev, cp, { d: cd, fv: cfv, dice: cdice });
        setP(out.apply);
        cdice.toast(`${ev.spell} from ${r.from_name}`, out.lines);
      }
      qc.setQueryData<HpRow[]>(["hp-events", id], (rows) => rows?.filter((x) => x.id !== r.id));
      claiming.current = false;
    })();
  }, [hpQ.data]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The slot level each spell was last cast at, so "Roll again" (Spiritual Weapon's bonus action, Moonbeam's turns) matches it. */
  const castAt = useRef<Record<string, number>>({});
  /**
   * Roll a spell's damage or healing (spell-damage data) and deal it out: yourself here, party members through their own
   * sheets, enemies as a note for the DM. One roll covers every target (PHB p. 196); darts and rays go to a single target.
   */
  const spellHp = (sid: string, level: number, c: Derived["casters"][number], targets: Target[], lines: Line[], atk?: { line: Line; nat?: number }, entered?: Record<string, number | boolean>): ((x: Proto) => Proto) => {
    const s = content.spells.get(sid)!, sd = content.spellDamage.get(sid)!;
    const roll = spellRoll(sd, s.level, level, d.level, d.abilities[c.ability].mod);
    const healing = sd.kind === "healing" && !sd.multiplier;
    const what = sd.kind === "healing" ? (sd.multiplier ? "Damage to you" : "Healing") : "Damage";
    const show = (crit: boolean) => roll.parts.map((x) => `${crit ? doubleDice(x.expr) : x.expr}${x.type ? ` ${x.type}` : ""}`).join(" + ");
    const save = sd.save && { ability: sd.save.ability, dc: c.dc, half: sd.save.half };
    const saveText = save ? ` · DC ${save.dc} ${ABILITY_NAMES[save.ability]} save${save.half ? " for half" : " or none"}` : "";
    const real = targets.filter((t) => t.kind !== "none");
    if (sd.full) {
      const ev: HpEvent = { kind: "healing", spell: s.name, parts: [{ amount: 0 }], full: true };
      return deal(ev, real, lines, "all hit points");
    }
    if (dice.physical && !entered) {
      // real dice: the player types what they rolled, then it is dealt out like a digital roll
      const needs = real.some((t) => t.kind === "self" || t.kind === "ally" || (t.kind === "enemy" && t.foe));
      lines.push({ label: what, detail: `${roll.count > 1 ? `${roll.count} × ` : ""}${show(false)}`, note: `${sd.attack && sd.kind === "damage" ? `On a critical hit: ${show(true)}. ` : ""}${needs ? "Enter what you rolled in the box that opened" : "Tell your DM the total"}${saveText}` });
      if (needs) {
        const fields: EntryField[] = [];
        for (let i = 0; i < roll.count; i++) {
          const n = roll.count > 1 ? ` ${i + 1}` : "";
          if (sd.attack) {
            fields.push({ key: `atk${i}`, label: `Spell attack${n}: total`, hint: `d20 + ${c.attack}${i === 0 && atk?.line.detail ? ` (${atk.line.detail})` : ""}`, kind: "number" });
            if (sd.kind === "damage") fields.push({ key: `crit${i}`, label: `Attack${n} was a natural 20 (critical hit: dice doubled)`, kind: "check" });
          }
          roll.parts.forEach((x, j) => fields.push({ key: `dmg${i}_${j}`, label: `${what}${n}${x.type ? ` (${x.type})` : ""}`, hint: `${x.expr}${sd.attack && sd.kind === "damage" ? `; critical: ${doubleDice(x.expr)}` : ""}`, kind: "number" }));
        }
        setEntering({ title: `${s.name}: what did you roll?`, hint: saveText ? saveText.slice(3) : undefined, fields, confirm: (v) => {
          const l: Line[] = [];
          setP(spellHp(sid, level, c, targets, l, undefined, v));
          dice.toast(s.name, l);
        } });
      }
      return (x) => x;
    }
    // one roll per dart or ray; each ray after the first gets its own attack roll
    const events: HpEvent[] = [];
    for (let i = 0; i < roll.count; i++) {
      const typed = (k: string) => Math.max(0, Math.floor(Number(entered?.[k]) || 0));
      const a = !sd.attack ? undefined
        : entered ? { line: { label: `Spell attack${roll.count > 1 ? ` ${i + 1}` : ""}`, total: typed(`atk${i}`), detail: "your roll", crit: entered[`crit${i}`] ? "hit" as const : undefined }, nat: entered[`crit${i}`] ? 20 : undefined }
        : (i === 0 ? atk : dice.d20(`Spell attack ${i + 1}`, c.attack, "attack"));
      if (a && (i > 0 || entered)) lines.push(a.line);
      const crit = sd.kind === "damage" && a?.nat === 20;
      const rolled = entered
        ? roll.parts.map((x, j) => ({ total: typed(`dmg${i}_${j}`), detail: "your roll", type: x.type }))
        : roll.parts.map((x) => ({ ...rollDamage(x.expr, crit), type: x.type }));
      lines.push({ label: `${what}${roll.count > 1 ? ` ${i + 1}` : ""}${crit ? " (critical: dice doubled)" : ""}`, total: rolled.reduce((n, x) => n + x.total, 0), detail: rolled.map((x) => `${x.detail}${x.type ? ` ${x.type}` : ""}`).join(" + ") });
      events.push({ kind: sd.kind, spell: s.name, parts: rolled.map((x) => ({ amount: x.total, type: x.type })), save, attack: a?.line.total !== undefined ? { total: a.line.total, crit } : undefined, magical: true });
    }
    if (sd.note) lines.push(info("Note", sd.note));
    if (sd.multiplier) {
      // Life Transference: you take the damage, the target heals a multiple of it
      const taken = sumParts(events[0]!);
      const self = hpOutcome({ kind: "damage", spell: s.name, parts: events[0]!.parts }, p, { d, fv, dice });
      lines.push(...self.lines);
      const next = deal({ kind: "healing", spell: s.name, parts: [{ amount: taken * sd.multiplier }] }, real.filter((t) => t.kind !== "self"), lines, `${taken * sd.multiplier} healing`);
      return (x) => next(self.apply(x));
    }
    if (events.length > 1 && real.length > 1) {
      lines.push(info("Several targets", `Split the ${roll.count} rolls between them: each enters what hits them on their own sheet`));
      return (x) => x;
    }
    if (events.length > 1 && real.length === 1 && real[0]!.kind === "self") {
      // darts or rays at yourself: one combined change (each one computed from the same hit points would overwrite the last)
      const ac = fv ? fv.ac : d.ac.value;
      const hits = events.filter((e) => !e.attack || e.attack.crit || e.attack.total >= ac);
      if (hits.length < events.length) lines.push(info("Missed", `${events.length - hits.length} of ${events.length} against your AC ${ac}`));
      if (!hits.length) return (x) => x;
      events.splice(0, events.length, { ...hits[0]!, attack: undefined, parts: hits.flatMap((e) => e.parts) });
    }
    let next = (x: Proto) => x;
    for (const ev of events) {
      const total = sumParts(ev);
      const step = deal(ev, real, lines, `${total}${healing ? " healing" : " damage"}${ev.attack ? ` if attack ${ev.attack.total} hits` : ""}${saveText}`);
      const prev = next; next = (x) => step(prev(x));
    }
    return next;
  };
  /** Send one roll to each target. */
  const deal = (ev: HpEvent, targets: Target[], lines: Line[], summary: string): ((x: Proto) => Proto) => {
    let next = (x: Proto) => x;
    const allies = targets.flatMap((t) => (t.kind === "ally" ? [t] : []));
    if (allies.length) {
      void supabase.from("character_hp_events").insert(allies.map((t) => ({ character_id: t.id, campaign_id: campaignId, from_character_id: id, from_name: name, event: ev as unknown as NonNullable<Json> })))
        .then(({ error }) => { if (error) toast(`${ev.spell} not delivered`, [info("Couldn't reach their sheet", error.message)]); });
    }
    void sendFoes(targets.flatMap((t) => (t.kind === "enemy" && t.foe ? [{ f: t.foe, event: { ...ev } }] : [])), ev.spell);
    for (const t of targets) {
      if (t.kind === "self") {
        const r = hpOutcome(ev, p, { d, fv, dice });
        lines.push(info("You", ""), ...r.lines);
        next = r.apply;
      } else if (t.kind === "ally") lines.push(info(t.name, `${ev.kind === "healing" ? "Healing" : ev.save ? "Their save is rolled" : ev.attack ? "Checked against their AC" : "Damage"} on their sheet`));
      else if (t.kind === "enemy" && t.foe) lines.push(info(t.foe.name, `${summary} · sent to the DM's combat tracker (${ev.kind === "healing" ? "it heals" : ev.save ? "it rolls its save" : ev.attack ? "checked against its AC" : "it takes the damage"})`));
      else if (t.kind === "enemy") lines.push(info("An enemy", `${summary} · your DM applies it`));
    }
    return next;
  };

  /** Put an effect on the chosen targets: yourself (applied here), party members or enemies (recorded under Buffs). */
  const applyTo = (fx: Omit<ActiveEffect, "uid" | "from">, targets: Target[], lines: Line[], extra?: { hpGain?: number; tempHp?: string }) => {
    const sum = summarize(fx);
    let next = (x: Proto) => x;
    const others: string[] = [];
    const castUid = newUid();
    const allyIds = targets.flatMap((t) => (t.kind === "ally" ? [t.id] : []));
    if (allyIds.length) {
      const effect = { ...fx, castUid } as unknown as NonNullable<Json>;
      void supabase.from("character_effects").insert(allyIds.map((cid) => ({ character_id: cid, campaign_id: campaignId, from_character_id: id, from_name: name, effect })))
        .then(({ error }) => { if (error) toast(`${fx.name} not delivered`, [info("Couldn't reach their sheet", error.message)]); });
    }
    for (const t of targets) {
      if (t.kind === "self") {
        const own: ActiveEffect = { ...fx, uid: newUid(), from: "you" };
        const prev = next;
        next = (x) => { const y = prev(x); return { ...y, effects: [...y.effects.filter((e) => !(e.spell && e.spell === own.spell && e.from === "you")), own], hp: y.hp + (extra?.hpGain ?? 0) }; };
        lines.push(info("You", sum || fx.note || "Affected"));
        if (extra?.tempHp) {
          if (physical) lines.push({ label: "Temporary hit points", detail: extra.tempHp, note: "Roll it, then enter the total under Temp" });
          else { const r = rollDamage(extra.tempHp); const p2 = next; next = (x) => { const y = p2(x); return { ...y, temp: Math.max(y.temp, r.total) }; }; lines.push({ label: "Temporary hit points", total: r.total, detail: r.detail }); }
        }
      } else if (t.kind === "ally") { others.push(t.name); lines.push(info(t.name, `${sum || fx.name} · added to their sheet`)); }
      else if (t.kind === "enemy" && t.foe) { others.push(t.foe.name); lines.push(info(t.foe.name, `${sum || fx.name} · shown in the DM's combat tracker`)); }
      else if (t.kind === "enemy") { others.push("an enemy"); lines.push(info("An enemy", `${sum || fx.name} · your DM tracks it on their side`)); }
    }
    const foeTargets = targets.flatMap((t) => (t.kind === "enemy" && t.foe ? [t.foe] : []));
    void sendFoes(foeTargets.map((f) => ({ f, event: { kind: "effect", effect: { castUid, name: fx.name, from: name, fromId: id, concentration: !!fx.concentration, summary: sum || fx.note || "", ...(fx.dice ? { dice: fx.dice } : {}) } } })), fx.name);
    if (others.length) {
      const rec: CastRecord = { uid: castUid, name: fx.name, targets: others, summary: sum || fx.note || "", concentration: !!fx.concentration, ...(foeTargets.length ? { foes: foeTargets } : {}) };
      const prev = next;
      next = (x) => { const y = prev(x); return { ...y, cast: [...y.cast, rec] }; };
    }
    return next;
  };

  const performCast = (sid: string, slot: string, c: Derived["casters"][number], targets: Target[]) => {
    const s = content.spells.get(sid); if (!s) return;
    const fx = content.spellEffects.get(sid);
    const lines: Line[] = [];
    let level = s.level;
    if (slot === "pact") {
      level = d.pact!.level;
      setPlay((pl) => ({ ...pl, pactUsed: pl.pactUsed + 1 }));
      lines.push(info(`Pact slot (${ordinal(d.pact!.level)} level)`, `${d.pact!.slots - data.play.pactUsed - 1}/${d.pact!.slots} left`));
    } else if (slot === "ritual") lines.push(info("Ritual", "No slot used · takes 10 minutes longer"));
    else if (slot !== "free") {
      const i = Number(slot) - 1;
      level = i + 1;
      setPlay((pl) => { const u = [...pl.slotsUsed]; u[i] = (u[i] ?? 0) + 1; return { ...pl, slotsUsed: u }; });
      lines.push(info(`${ordinal(i + 1)}-level slot${i + 1 > s.level ? ` (upcast from ${ordinal(s.level)})` : ""}`, `${d.slots[i]! - (data.play.slotsUsed[i] ?? 0) - 1}/${d.slots[i]} left`));
    } else lines.push(info("Cantrip", "No slot needed"));
    const sd = content.spellDamage.get(sid);
    const atk = /\bspell attack\b/i.test(s.text) ? dice.d20("Spell attack", c.attack, "attack") : undefined;
    if (atk) lines.push(atk.line);
    const save = /\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/.exec(s.text);
    if (save) lines.push(info("Saving throw", `Targets make a ${save[1]} save against DC ${c.dc}`));
    if (/\d+d\d+/.test(s.text) && !fx?.tempHp && !sd) lines.push(info("Dice", "Damage or healing dice are listed in the spell"));
    castAt.current[sid] = level;
    const conc = s.duration.kind === "timed" && s.duration.concentration;
    if (conc) lines.push(info("Concentration", p.concentration && p.concentration !== s.name ? `Started · ${p.concentration} ends` : "Started"));
    let next = (x: Proto) => x;
    if (fx) {
      const up = Math.max(0, level - s.level);
      const effects = fx.effects.map((e) => (e.type === "hp-bonus" && fx.upcastHpBonus ? { ...e, value: e.value + fx.upcastHpBonus * up } : e));
      const hpGain = effects.reduce((n, e) => n + (e.type === "hp-bonus" && e.per === "flat" ? e.value : 0), 0);
      const tempHp = fx.tempHp && fx.upcastTempHp && up ? fx.tempHp.replace(/\+ (\d+)$/, (_, n: string) => `+ ${Number(n) + fx.upcastTempHp! * up}`) : fx.tempHp;
      next = applyTo({ name: s.name, spell: sid, effects, dice: fx.dice, concentration: conc, note: fx.note }, targets, lines, { hpGain, tempHp });
    } else {
      const names = targets.map(targetName).filter(Boolean);
      if (names.length) lines.push(info("Target", names.join(", ")));
      const others = names.filter((n) => n !== "you");
      if (others.length && conc) {
        // a concentration spell on monsters (Hold Person…): the tracker shows it until your concentration ends
        const uid = newUid();
        const foeTargets = targets.flatMap((t) => (t.kind === "enemy" && t.foe ? [t.foe] : []));
        void sendFoes(foeTargets.map((f) => ({ f, event: { kind: "effect", effect: { castUid: uid, name: s.name, from: name, fromId: id, concentration: true, summary: "concentration" } } })), s.name);
        next = (x) => ({ ...x, cast: [...x.cast, { uid, name: s.name, targets: others, summary: "", concentration: true, ...(foeTargets.length ? { foes: foeTargets } : {}) }] });
      }
    }
    if (sd?.when === "later") {
      const r = spellRoll(sd, s.level, level, d.level, d.abilities[c.ability].mod);
      lines.push(info(sd.kind === "healing" ? "Healing later" : "Damage later", `${r.count > 1 ? `${r.count} × ` : ""}${r.parts.map((x) => `${x.expr}${x.type ? ` ${x.type}` : ""}`).join(" + ")} · press Roll on the spell when it happens`));
    } else if (sd) { const hp = spellHp(sid, level, c, targets, lines, atk); const prev = next; next = (x) => hp(prev(x)); }
    setP((x) => { const y = conc ? { ...dropConc(x), concentration: s.name } : x; return next(y); });
    dice.toast(`Cast ${s.name}`, lines);
  };

  /** Spells that only affect the caster (or have no creature target) cast straight away; others ask who. */
  const startCast = (sid: string, slot: string, c: Derived["casters"][number]) => {
    const s = content.spells.get(sid); if (!s) return;
    const fx = content.spellEffects.get(sid);
    if (fx?.target === "self") return performCast(sid, slot, c, [{ kind: "self" }]);
    if (!fx && s.range.kind === "self" && !content.spellDamage.has(sid)) return performCast(sid, slot, c, [{ kind: "none" }]);
    setAsking({ title: `Cast ${s.name}`, hint: fx ? summarize(fx) || fx.note : undefined, confirm: (t) => performCast(sid, slot, c, t) });
  };
  /** Roll a spell's damage or healing again without a slot: a later hit, a new turn in the area, a bonus-action attack. */
  const rollAgain = (sid: string, c: Derived["casters"][number]) => {
    const s = content.spells.get(sid), sd = content.spellDamage.get(sid); if (!s || !sd) return;
    const level = castAt.current[sid] ?? s.level;
    setAsking({ title: `Roll ${s.name}${s.level ? ` (${ordinal(level)} level)` : ""}`, hint: sd.kind === "healing" ? "Who regains hit points?" : "Who takes the damage?", confirm: (t) => {
      const lines: Line[] = [];
      const atk = sd.attack ? dice.d20("Spell attack", c.attack, "attack") : undefined;
      if (atk) lines.push(atk.line);
      setP(spellHp(sid, level, c, t, lines, atk));
      dice.toast(s.name, lines);
    } });
  };
  /** A weapon attack at chosen targets: rolled here (or typed from real dice), then the hit is checked by the target's sheet or the DM's tracker. */
  const attackAt = (a: Derived["attacks"][number]) => setAsking({ title: `Attack with ${a.name}`, hint: `${signed(a.bonus)} to hit · ${a.damage} ${a.type ?? ""}`.trim(), attack: true, confirm: (targets) => {
    const send = (total: number, crit: boolean, amount: number, lines: Line[]) => {
      const ev: HpEvent = { kind: "damage", spell: a.name, parts: [{ amount, ...(a.type ? { type: a.type } : {}) }], attack: { total, crit }, magical: !!a.magical };
      setP(deal(ev, targets, lines, `${amount}${a.type ? ` ${a.type}` : ""} damage if ${total} hits`));
      dice.toast(a.name, lines);
    };
    if (dice.physical) {
      setEntering({ title: `${a.name}: what did you roll?`, fields: [
        { key: "atk", label: "Attack roll: total", hint: `d20 ${signed(a.bonus)}`, kind: "number" },
        { key: "crit", label: "It was a critical hit (dice doubled)", kind: "check" },
        { key: "dmg", label: `Damage${a.type ? ` (${a.type})` : ""}`, hint: `${a.damage}; critical: ${doubleDice(a.damage.split("(")[0]!)}`, kind: "number" },
      ], confirm: (v) => {
        const total = Math.floor(Number(v.atk) || 0), amount = Math.max(0, Math.floor(Number(v.dmg) || 0));
        send(total, !!v.crit, amount, [{ label: "To hit", total, detail: "your roll", crit: v.crit ? "hit" : undefined }, { label: "Damage", total: amount, detail: `your roll${a.type ? ` ${a.type}` : ""}` }]);
      } });
      return;
    }
    const hit = dice.d20("To hit", a.bonus, "attack");
    const crit = hit.nat !== undefined && hit.nat >= d.critMin;
    if (hit.nat === 1) return dice.toast(a.name, [hit.line, info("Missed", "Natural 1: the attack misses")]);
    if (crit) hit.line.crit = "hit";
    const r = rollDamage(a.damage, crit);
    send(hit.line.total!, crit, r.total, [hit.line, { label: crit ? "Damage (critical: dice doubled)" : "Damage", total: r.total, detail: `${r.detail} ${a.type ?? ""}`.trim() }]);
  } });
  const applyCustom = (fx: Omit<ActiveEffect, "uid" | "from">) =>
    setAsking({ title: `Apply ${fx.name}`, hint: summarize(fx), confirm: (t) => { const lines: Line[] = []; const next = applyTo(fx, t, lines); setP(next); dice.toast(fx.name, lines); } });
  const receive = (fx: Omit<ActiveEffect, "uid">) => {
    setP((x) => ({ ...x, effects: [...x.effects, { ...fx, uid: newUid() }], hp: x.hp + fx.effects.reduce((n, e) => n + (e.type === "hp-bonus" && e.per === "flat" ? e.value : 0), 0) }));
    dice.toast(fx.name, [info(`From ${fx.from}`, summarize(fx) || fx.note || "Active")]);
  };
  const openPanel = (k: PanelId) => { if (!tablet) setPhonePanel(k); else if (slots[0] !== k && slots[1] !== k) setSlots([k, slots[1]]); };

  // panels: phone = bottom nav + full-height sheet, tablet = 1 docked panel, desktop = up to 2 pinned panels
  const tablet = useMedia("(min-width: 48rem)");
  const desktop = useMedia("(min-width: 80rem)");
  // Notes are the player's own: hidden from a DM or admin who opens the sheet.
  const panels = PANELS.filter(([k]) => (k !== "spells" || d.casters.length > 0 || d.innateSpells.length > 0) && (k !== "notes" || isOwner) && (k !== "wildshape" || !!wildShapeLimits(d)));
  const [slots, setSlots] = useState<[PanelId, PanelId | ""]>(() => {
    try { const s = JSON.parse(localStorage.getItem("sheet:panels") ?? ""); if (Array.isArray(s)) return s as [PanelId, PanelId | ""]; } catch { /* default */ }
    return ["skills", "backpack"];
  });
  useEffect(() => { localStorage.setItem("sheet:panels", JSON.stringify(slots)); }, [slots]);
  const [phonePanel, setPhonePanel] = useState<PanelId | "more" | null>(null);

  const panelBody = (k: PanelId) => <PanelBody k={panels.some(([x]) => x === k) ? k : "skills"} campaignId={campaignId} d={d} base={base} data={data} content={content} edit={edit} p={p} setP={setP} dice={dice} setPlay={setPlay} cast={startCast} rollAgain={rollAgain} applyCustom={applyCustom} receive={receive} />;
  const picker = (value: string, onChange: (v: string) => void, allowNone: boolean) => (
    <Select aria-label="Panel" className="py-1.5 text-sm font-medium" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone && <option value="">— no second panel —</option>}
      {panels.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
    </Select>
  );

  return (
    <div className="pb-24 md:pb-6">
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <Link to={`/character/${id}`} className="text-subtle hover:underline">Character details, editing and level-up</Link>
        {readOnly ? <Badge tone="amber">Archived: read only</Badge> : <span className="ml-auto">{saveState}</span>}
      </div>

      <div className={`grid items-start gap-4 ${desktop && slots[1] ? "grid-cols-[minmax(0,1fr)_24rem_24rem]" : tablet ? "grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]" : ""}`}>
        <div className="min-w-0 space-y-4">
          <Header name={name} d={d} base={base} data={data} p={p} setP={setP} dice={dice} setPlay={setPlay} openBuffs={() => openPanel("buffs")} xpRule={xpRule} edit={edit} fv={fv} />
          <Rolling physical={physical} setPhysical={setDice} mode={mode} setMode={setMode} />
          {p.form && <FormCard d={d} p={p} setP={setP} dice={dice} />}
          <TurnCard d={d} p={p} setP={setP} dice={dice} />
          <Abilities d={d} base={base} p={p} dice={dice} />
          <Actions d={d} base={base} data={data} p={p} setP={setP} setPlay={setPlay} dice={dice} content={content} edit={edit} aim={readOnly ? undefined : attackAt} />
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
      {asking && <TargetDialog {...asking} self={name} allies={allies} foes={foes} close={() => setAsking(null)} />}
      {entering && <EntryDialog {...entering} close={() => setEntering(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ header: HP, AC, init, speed, prof, inspiration, conditions

type SetP = (fn: (p: Proto) => Proto) => void;
type SetPlay = (fn: (pl: CharacterData["play"]) => CharacterData["play"]) => void;

const Stat = ({ label, children, onClick, title, tone: t = "" }: { label: string; children: ReactNode; onClick?: () => void; title?: string; tone?: string }) => {
  const cls = "rounded-md border border-line bg-surface px-3 py-2 text-center";
  const inner = <><div className="text-xs text-subtle">{label}</div><div className={`text-xl font-semibold tabular-nums ${t}`} title={t ? "Changed by an active effect (see Buffs)" : undefined}>{children}</div></>;
  return onClick ? <button type="button" title={title} onClick={onClick} className={`${cls} hover:border-accent`}>{inner}</button> : <div className={cls}>{inner}</div>;
};

/** Small "+d4" marker next to rolls an active effect adds dice to (Bless, Bane…). */
function DiceMark({ p, kind }: { p: Proto; kind: RollKind }) {
  const fx = p.effects.filter((e) => e.dice && (e.dice.on.includes(kind) || (kind === "initiative" && e.dice.on.includes("check"))));
  if (!fx.length) return null;
  return <span className="ml-1 text-[0.7rem] font-medium text-sky-600 dark:text-sky-400" title={fx.map((e) => e.name).join(", ")}>{fx.map((e) => `${e.dice!.sign > 0 ? "+" : "−"}${e.dice!.die.replace(/^1d/, "d")}`).join(" ")}</span>;
}

function Header({ name, d, base, data, p, setP, dice, setPlay, openBuffs, xpRule, edit, fv }: { name: string; d: Derived; base: Derived; data: CharacterData; p: Proto; setP: SetP; dice: Dice; setPlay: SetPlay; openBuffs: () => void; xpRule: boolean; edit: Edit; fv?: CreatureView }) {
  const [amt, setAmt] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const damage = () => {
    if (!n) return;
    const r = takeDamage(p, n, { d, fv, dice });
    setP(r.apply); dice.toast("Damage", r.lines); setAmt("");
  };
  const heal = () => {
    if (!n) return;
    const r = takeHealing(p, n, { d, fv, dice });
    setP(r.apply); dice.toast("Healing", r.lines); setAmt("");
  };
  const temp = () => {
    if (!n) return;
    setP((x) => ({ ...x, temp: Math.max(x.temp, n) }));
    dice.toast("Temporary hit points", [info("Temporary HP", n > p.temp ? `${n}${p.temp ? ` (replaces ${p.temp})` : ""}` : `Kept your ${p.temp}: they don't stack`)]);
    setAmt("");
  };
  const shownHp = p.form && fv ? p.form.hp : p.hp, shownMax = p.form && fv ? fv.hpMax : d.hp.max;
  const pct = Math.round((shownHp / Math.max(1, shownMax)) * 100);
  const immune = new Set(d.defenses.conditionImmunities.map((c) => c.toLowerCase()));

  return (
    <Card>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">{name}</h1>
        <span className="text-sm text-muted">Level {d.level} · {[d.race?.name, d.classes.map((c) => `${c.name} ${c.level}`).join(" / ")].filter(Boolean).join(" · ")}</span>
        {xpRule && <XpField d={d} data={data} edit={edit} dice={dice} />}
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,18rem)_1fr]">
        {/* hit points */}
        <div className="rounded-md border border-line p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-subtle">{p.form && fv ? `Hit points: ${fv.name} form` : "Hit points"}</span>
            {p.temp > 0 && <span className="text-xs font-medium text-sky-600 dark:text-sky-400">+{p.temp} temporary</span>}
          </div>
          <div className={`text-3xl font-semibold tabular-nums ${p.form && fv ? "text-emerald-700 dark:text-emerald-300" : ""}`}>{shownHp}<span className={`text-lg ${p.form && fv ? "text-subtle" : tone(d.hp.max, base.hp.max) || "text-subtle"}`}> / {shownMax}</span></div>
          {p.form && fv && <p className="text-xs text-subtle">Your own hit points: {p.hp}/{d.hp.max}, waiting underneath</p>}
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
            {fv ? <Stat label="Armor class" tone="text-emerald-700 dark:text-emerald-300" title={`${fv.name} form`}>{fv.ac}</Stat> : <Stat label="Armor class" tone={tone(d.ac.value, base.ac.value)}>{d.ac.value}</Stat>}
            {fv ? (() => { const init = d.initiative - d.abilities.dex.mod + fv.abilities.dex.mod; return <Stat label="Initiative" onClick={() => dice.check("Initiative", init, "initiative")} title={`Roll initiative (${fv.name} Dexterity)`} tone="text-emerald-700 dark:text-emerald-300">{signed(init)}<DiceMark p={p} kind="initiative" /></Stat>; })()
              : <Stat label="Initiative" onClick={() => dice.check("Initiative", d.initiative, "initiative")} title="Roll initiative" tone={tone(d.initiative, base.initiative)}>{signed(d.initiative)}<DiceMark p={p} kind="initiative" /></Stat>}
            {fv ? <Stat label="Speed" tone="text-emerald-700 dark:text-emerald-300" title={`${fv.name} form`}>{fv.speed.walk}<span className="text-sm font-normal text-subtle"> ft.</span></Stat> : <Stat label="Speed" tone={tone(d.speed.walk, base.speed.walk)}>{d.speed.walk}<span className="text-sm font-normal text-subtle"> ft.</span></Stat>}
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
                <button type="button" className="ml-1 text-subtle hover:text-ink" aria-label="End concentration" onClick={() => { setP(dropConc); dice.toast("Concentration", [info("Concentration", `${p.concentration} ends, and the effects it kept up`)]); }}>×</button>
              </span>
            )}
          </div>
          {p.effects.length > 0 && (
            <button type="button" onClick={openBuffs} className="flex flex-wrap items-center gap-1.5 text-left" title="Open the Buffs tab">
              <span className="text-xs text-subtle">Active effects</span>
              {p.effects.map((e) => <span key={e.uid} className="rounded-full border border-sky-500/60 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">{e.name}</span>)}
            </button>
          )}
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

type Edit = { set: (fn: (c: CharacterData) => CharacterData) => void };

/** Experience points (campaigns using XP advancement, PHB p. 15). Adding XP shows when a level-up is due. */
function XpField({ d, data, edit, dice }: { d: Derived; data: CharacterData; edit: Edit; dice: Dice }) {
  const [add, setAdd] = useState("");
  const next = XP_FOR_LEVEL[d.level];
  const gain = () => {
    const n = Math.floor(Number(add) || 0); if (!n) return;
    const xp = Math.max(0, data.xp + n);
    edit.set((c) => ({ ...c, xp }));
    dice.toast("Experience", [info(n > 0 ? `+${n} XP` : `${n} XP`, `${xp}${next ? ` / ${next}` : ""} XP${next && xp >= next ? " · level up available" : ""}`)]);
    setAdd("");
  };
  return (
    <form className="ml-auto flex items-center gap-1.5 text-sm" onSubmit={(e) => { e.preventDefault(); gain(); }}>
      <span className="text-subtle">XP</span>
      <span className="font-medium tabular-nums">{data.xp}{next !== undefined && <span className="text-subtle"> / {next}</span>}</span>
      {next !== undefined && data.xp >= next && <Link to={`../level-up`} relative="path" className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">Level up</Link>}
      <input type="number" inputMode="numeric" aria-label="XP to add" placeholder="+XP" value={add} onChange={(e) => setAdd(e.target.value)}
        className="w-20 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums" />
      <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">Add</Button>
    </form>
  );
}

// ------------------------------------------------------------------ creatures: Wild Shape forms and companions

const ABBR: Record<string, string> = { str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA" };
const speedText = (sp: CreatureView["speed"]) => [`${sp.walk} ft.`, sp.fly && `fly ${sp.fly} ft.${sp.hover ? " (hover)" : ""}`, sp.swim && `swim ${sp.swim} ft.`, sp.climb && `climb ${sp.climb} ft.`, sp.burrow && `burrow ${sp.burrow} ft.`].filter(Boolean).join(", ");

/** A creature's attacks (click to roll) and its other actions and reactions, highlighted so they stand out. */
function CreatureActions({ v, dice, rollKind, p }: { v: CreatureView; dice: Dice; rollKind?: boolean; p?: Proto }) {
  const attack = (a: CreatureView["attacks"][number]) => {
    const hit = dice.d20("To hit", a.toHit, rollKind ? "attack" : undefined);
    const crit = hit.nat === 20;
    dice.toast(`${v.name}: ${a.name}`, [hit.line, dice.damage(crit ? "Damage (critical)" : "Damage", a.damage, crit, a.type)]);
  };
  const actions = v.entries.filter((e) => e.kind === "action"), reactions = v.entries.filter((e) => e.kind === "reaction");
  if (!v.attacks.length && !actions.length && !reactions.length) return null;
  return (
    <section aria-label={`${v.name} actions`} className="rounded-md border-2 border-emerald-600/60 bg-emerald-50/60 p-2 dark:border-emerald-500/50 dark:bg-emerald-950/30">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">{v.name} actions</h3>
      {v.attacks.length > 0 && (
        <ul className="space-y-1">
          {v.attacks.map((a) => (
            <li key={a.name}>
              <button type="button" onClick={() => attack(a)} title={a.text}
                className="flex w-full flex-wrap items-baseline gap-x-3 rounded-md border border-emerald-600/40 bg-surface px-2 py-1.5 text-left hover:border-emerald-600 hover:bg-raised">
                <span className="min-w-0 flex-1 font-medium">{a.name}</span>
                <span className="w-14 tabular-nums">{signed(a.toHit)}{p && <DiceMark p={p} kind="attack" />}</span>
                <span className="w-36 tabular-nums text-muted">{a.damage} {a.type}</span>
                <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Roll</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {actions.length > 0 && <ul className="mt-1.5 space-y-1 text-xs">{actions.map((e) => <li key={e.name}><strong>{e.name}.</strong> {e.text}</li>)}</ul>}
      {reactions.length > 0 && <ul className="mt-1.5 space-y-1 text-xs">{reactions.map((e) => <li key={e.name}><strong>{e.name} (reaction).</strong> {e.text}</li>)}</ul>}
    </section>
  );
}

/** A creature's stat block with clickable rolls; HP tracking when `hp`/`setHp` are given. */
function CreatureBlock({ v, dice, hp, setHp, rollKind }: { v: CreatureView; dice: Dice; hp?: number; setHp?: (n: number) => void; rollKind?: boolean }) {
  const [amt, setAmt] = useState("");
  const n = Math.max(0, Math.floor(Number(amt) || 0));
  const traits = v.entries.filter((e) => e.kind === "trait");
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span><span className="text-xs text-subtle">AC </span><strong className="tabular-nums">{v.ac}</strong>{v.acNote && <span className="text-xs text-subtle"> ({v.acNote})</span>}</span>
        {hp !== undefined && <span><span className="text-xs text-subtle">HP </span><strong className="tabular-nums">{hp}</strong><span className="text-subtle"> / {v.hpMax}</span></span>}
        <span><span className="text-xs text-subtle">Speed </span>{speedText(v.speed)}</span>
      </div>
      {setHp && hp !== undefined && (
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (n) { setHp(Math.max(0, hp - n)); dice.toast(v.name, [info("Damage", `${n} · ${Math.max(0, hp - n)}/${v.hpMax} HP${hp - n <= 0 ? " · drops to 0" : ""}`)]); setAmt(""); } }}>
          <input type="number" min={0} inputMode="numeric" aria-label={`${v.name} damage or healing`} placeholder="0" value={amt} onChange={(e) => setAmt(e.target.value)} className="w-16 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums" />
          <Button type="submit" variant="danger" className="px-2 py-0.5 text-xs">Damage</Button>
          <Button type="button" variant="secondary" className="px-2 py-0.5 text-xs" onClick={() => { if (n) { setHp(Math.min(v.hpMax, hp + n)); dice.toast(v.name, [info("Healed", `${n} · ${Math.min(v.hpMax, hp + n)}/${v.hpMax} HP`)]); setAmt(""); } }}>Heal</Button>
        </form>
      )}
      <CreatureActions v={v} dice={dice} rollKind={rollKind} />
      <div className="grid grid-cols-6 gap-1 text-center">
        {ABILITIES.map((a) => (
          <div key={a} className="rounded border border-line py-1">
            <button type="button" className="block w-full text-xs text-subtle hover:text-accent" title={`${ABILITY_NAMES[a]} check`} onClick={() => dice.check(`${v.name}: ${ABILITY_NAMES[a]} check`, v.abilities[a].mod, rollKind ? "check" : undefined)}>{ABBR[a]}</button>
            <span className="block font-semibold tabular-nums">{v.abilities[a].score}</span>
            <button type="button" className={`block w-full text-xs tabular-nums hover:text-accent ${v.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle"}`} title={`${ABILITY_NAMES[a]} saving throw`} onClick={() => dice.check(`${v.name}: ${ABILITY_NAMES[a]} save`, v.abilities[a].save, rollKind ? "save" : undefined)}>save {signed(v.abilities[a].save)}</button>
          </div>
        ))}
      </div>
      {Object.keys(v.skills).length > 0 && (
        <p className="flex flex-wrap gap-x-3 text-xs">
          <span className="text-subtle">Skills</span>
          {(Object.entries(v.skills) as [string, number][]).map(([k, b]) => <button key={k} type="button" className="hover:text-accent" onClick={() => dice.check(`${v.name}: ${titleCase(k)}`, b, rollKind ? "check" : undefined)}>{titleCase(k)} {signed(b)}</button>)}
        </p>
      )}
      <p className="text-xs text-subtle">{[v.senses, `passive Perception ${v.passive}`, v.languages !== "—" && `languages: ${v.languages}`, ...v.defenses].filter(Boolean).join(" · ")}</p>
      {traits.length > 0 && (
        <Disclosure summary={<span className="text-xs font-medium">Traits ({traits.length})</span>}>
          <ul className="space-y-1.5 text-xs">{traits.map((e) => <li key={e.name}><strong>{e.name}.</strong> {e.text}</li>)}</ul>
        </Disclosure>
      )}
      {v.notes.length > 0 && <ul className="list-disc pl-4 text-xs text-muted">{v.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
    </div>
  );
}

/** Shown in the main column while you are in Wild Shape. */
function FormCard({ d, p, setP, dice }: { d: Derived; p: Proto; setP: SetP; dice: Dice }) {
  const monsters = useMonsters(true);
  const m = monsters.data?.find((x) => x.id === p.form!.monster);
  if (!m) return <Card title="Wild Shape"><Spinner /></Card>;
  const v = creatureView(m, { mode: "wild-shape", d });
  const revert = () => { setP((x) => ({ ...x, form: undefined })); dice.toast("Wild Shape", [info("You revert", `Back to your normal form with ${p.hp}/${d.hp.max} HP`)]); };
  return (
    <Card title={<span>Wild Shape: <span className="text-emerald-700 dark:text-emerald-300">{v.name}</span></span>} actions={<Button variant="secondary" className="py-1" onClick={revert}>Revert (bonus action)</Button>}>
      <CreatureBlock v={v} dice={dice} hp={p.form!.hp} setHp={(hp) => setP((x) => (x.form ? (hp <= 0 ? { ...x, form: undefined } : { ...x, form: { ...x.form, hp } }) : x))} rollKind />
    </Card>
  );
}

/** The Wild Shape form's actions, repeated at the top of the Actions card. */
function FormActions({ d, p, dice }: { d: Derived; p: Proto; dice: Dice }) {
  const monsters = useMonsters(true);
  const m = monsters.data?.find((x) => x.id === p.form!.monster);
  if (!m) return null;
  return <CreatureActions v={creatureView(m, { mode: "wild-shape", d })} dice={dice} rollKind p={p} />;
}

function WildShapePanel({ d, data, p, setP, setPlay, dice }: { d: Derived; data: CharacterData; p: Proto; setP: SetP; setPlay: SetPlay; dice: Dice }) {
  const lim = wildShapeLimits(d)!;
  const monsters = useMonsters(true);
  const [q, setQ] = useState("");
  const res = d.resources.find((r) => r.id === "druid/wild-shape");
  const used = data.play.resourcesUsed["druid/wild-shape"] ?? 0;
  const left = (res?.uses ?? 0) - used;
  const options = monsters.data ? wildShapeOptions(monsters.data, lim) : [];
  const shown = options.filter((m) => !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 120);
  const transform = (id: string) => {
    const m = monsters.data!.find((x) => x.id === id)!;
    const cost = lim.elemental && m.type === "elemental" ? 2 : 1;
    if (left < cost) return;
    const v = creatureView(m, { mode: "wild-shape", d });
    setPlay((pl) => ({ ...pl, resourcesUsed: { ...pl.resourcesUsed, "druid/wild-shape": (pl.resourcesUsed["druid/wild-shape"] ?? 0) + cost } }));
    setP((x) => ({ ...x, form: { monster: id, hp: v.hpMax } }));
    dice.toast("Wild Shape", [info(`You become a ${m.name.toLowerCase()}`, `${v.hpMax} HP, AC ${v.ac} · ${lim.moon ? "bonus action" : "action"} · up to ${lim.hours} hour${lim.hours === 1 ? "" : "s"}`), info("Uses left", `${left - cost}/${res?.uses ?? 0}`)]);
  };
  return (
    <Card title="Wild Shape">
      <p className="text-sm">Beasts you have seen, up to <strong>CR {crText(lim.maxCr)}</strong>{!lim.swim ? ", no flying or swimming speed" : !lim.fly ? ", no flying speed" : ""}{lim.elemental ? "; elementals for two uses" : ""}. Up to {lim.hours} hour{lim.hours === 1 ? "" : "s"}.</p>
      <p className="mt-1 text-sm">Uses left: <strong className="tabular-nums">{left}/{res?.uses ?? 0}</strong> <span className="text-xs text-subtle">(back after a short or long rest)</span></p>
      {p.form && <p className="mt-2 rounded-md bg-emerald-50 px-2 py-1 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">You are in beast form: see the Wild Shape card on the sheet.</p>}
      <input type="search" aria-label="Search beasts" placeholder="Search beasts…" value={q} onChange={(e) => setQ(e.target.value)} className="mt-3 w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />
      {monsters.isLoading ? <Spinner /> : (
        <ul className="mt-2 divide-y divide-line text-sm">
          {shown.map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1"><span className="font-medium">{m.name}</span> <span className="text-xs text-subtle">CR {crText(m.cr)} · {m.size} · AC {m.ac[0]!.value} · HP {m.hp.average} · {speedText(m.speed)}</span></span>
              <Button variant="secondary" className="px-2 py-0.5 text-xs" disabled={left < (lim.elemental && m.type === "elemental" ? 2 : 1)} onClick={() => transform(m.id)}>Transform</Button>
            </li>
          ))}
          {shown.length === 0 && <li className="py-2 text-muted">No beast matches.</li>}
        </ul>
      )}
    </Card>
  );
}

function CompanionsPanel({ d, data, edit, dice }: { d: Derived; data: CharacterData; edit: Edit; dice: Dice }) {
  const monsters = useMonsters(true);
  const list = companionsOf(data);
  const beastMaster = d.classes.some((c) => c.subclass?.id === "ranger/beast-master");
  const [kind, setKind] = useState<CompanionKind>(beastMaster ? "beast" : "familiar");
  const [pick, setPick] = useState("");
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState<"celestial" | "fey" | "fiend">("fey");
  const set = (fn: (l: Companion[]) => Companion[]) => edit.set((c) => ({ ...c, companions: fn(companionsOf(c)) }));
  const options = monsters.data ? companionOptions(monsters.data, kind).filter((m) => kind !== "other" || !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const spirit = kind === "familiar" || kind === "chain" || kind === "steed";
  const add = () => {
    if (!options.some((m) => m.id === pick)) return;
    set((l) => [...l, { uid: newUid(), kind, monster: pick, name: name.trim() || undefined, type: spirit ? type : undefined }]);
    setPick(""); setName("");
  };
  return (
    <Card title={`Companions (${list.length})`}>
      {monsters.isLoading && <Spinner />}
      <ul className="space-y-3">
        {list.map((c) => {
          const m = monsters.data?.find((x) => x.id === c.monster);
          if (!m) return null;
          const v = creatureView(m, { mode: "companion", companion: c, d });
          const hp = Math.min(c.hp ?? v.hpMax, v.hpMax);
          return (
            <li key={c.uid} className="rounded-md border border-line p-2">
              <div className="mb-1 flex flex-wrap items-baseline gap-2">
                <span className="font-semibold">{v.name}</span>
                <span className="text-xs text-subtle">{c.name ? `${m.name} · ` : ""}{COMPANION_KINDS[c.kind]}{c.type ? ` · ${c.type}` : ""}</span>
                <Button variant="ghost" className="ml-auto px-2 py-0.5 text-xs" onClick={() => set((l) => l.filter((x) => x.uid !== c.uid))}>Remove</Button>
              </div>
              <CreatureBlock v={v} dice={dice} hp={hp} setHp={(n) => set((l) => l.map((x) => (x.uid === c.uid ? { ...x, hp: n } : x)))} />
              {hp === 0 && spirit && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">It disappears at 0 hit points. Casting the spell again brings it back.
                  <Button variant="ghost" className="ml-1 px-2 py-0.5 text-xs" onClick={() => set((l) => l.map((x) => (x.uid === c.uid ? { ...x, hp: undefined } : x)))}>Summon again</Button>
                </p>
              )}
            </li>
          );
        })}
        {list.length === 0 && !monsters.isLoading && <li className="text-sm text-muted">No companions yet.</li>}
      </ul>

      <form className="mt-4 space-y-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <p className="text-sm font-medium">Add a companion</p>
        <Select aria-label="Kind of companion" value={kind} onChange={(e) => { setKind(e.target.value as CompanionKind); setPick(""); }}>
          {(Object.entries(COMPANION_KINDS) as [CompanionKind, string][]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        {kind === "other" && <input type="search" aria-label="Search creatures" placeholder="Search creatures…" value={q} onChange={(e) => setQ(e.target.value)} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />}
        <Select aria-label="Creature" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose a creature…</option>
          {options.slice(0, 300).map((m) => <option key={m.id} value={m.id}>{m.name} (CR {crText(m.cr)})</option>)}
        </Select>
        {spirit && (
          <Select aria-label="Creature type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="celestial">Celestial</option><option value="fey">Fey</option><option value="fiend">Fiend</option>
          </Select>
        )}
        <input aria-label="Companion name" placeholder="Name (optional)" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />
        <Button type="submit" disabled={!pick}>Add companion</Button>
      </form>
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
        ) : <Button variant="secondary" className="mt-2" onClick={() => { const r = dice.d20("Death save", 0, "save"); apply(r.nat!, r.line); }}>Roll death save</Button>}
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


/** derive() already applies exhaustion, conditions that stop movement and encumbrance. */
function currentSpeed(d: Derived, p: Proto): { speed: number; why?: string } {
  if (p.hp === 0) return { speed: 0, why: "0 hit points" };
  return { speed: d.speed.walk, why: d.speedReasons.join(", ") || undefined };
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
    else { line = dice.d20("Initiative", d.initiative, "initiative").line; init = line.total; }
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

function Abilities({ d, base, p, dice }: { d: Derived; base: Derived; p: Proto; dice: Dice }) {
  return (
    <Card title="Abilities and saving throws" collapseKey="play-abilities">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {ABILITIES.map((a) => (
          <div key={a} className="overflow-hidden rounded-md border border-line text-center">
            <button type="button" className="w-full px-2 pt-2 pb-1 hover:bg-raised" onClick={() => dice.check(`${ABILITY_NAMES[a]} check`, d.abilities[a].check)} title={`Roll a ${ABILITY_NAMES[a]} check (${signed(d.abilities[a].check)})`}>
              <div className="text-xs font-medium tracking-wide text-subtle uppercase">{a}</div>
              <div className={`text-2xl font-semibold ${tone(d.abilities[a].mod, base.abilities[a].mod)}`}>{signed(d.abilities[a].mod)}</div>
              <div className="text-sm text-muted">{d.abilities[a].score}</div>
            </button>
            <button type="button" className={`w-full border-t border-line py-1 text-xs hover:bg-raised ${tone(d.abilities[a].save, base.abilities[a].save) || (d.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle")}`}
              onClick={() => dice.check(`${ABILITY_NAMES[a]} saving throw`, d.abilities[a].save, "save")}>save {signed(d.abilities[a].save)}<DiceMark p={p} kind="save" /></button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-subtle">Passive Perception <span className={tone(d.passive.perception, base.passive.perception)}>{d.passive.perception}</span> · Investigation {d.passive.investigation} · Insight {d.passive.insight}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ actions, resources, slots, rests

function Actions({ d, base, data, p, setP, setPlay, dice, content, edit, aim }: { d: Derived; base: Derived; data: CharacterData; p: Proto; setP: SetP; setPlay: SetPlay; dice: Dice; content: Content; edit: Edit; aim?: (a: Derived["attacks"][number]) => void }) {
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
  /** Items that regain charges "daily at dawn" (DMG p. 141): rolled, toast lines for each. */
  const dawn = (): Line[] => {
    const r = rechargeAtDawn(content, data.inventory, cryptoRng);
    if (r.regained.length) edit.set((c) => ({ ...c, inventory: c.inventory.map((i) => { const x = r.inventory.find((y) => y.uid === i.uid); return x ? { ...i, chargesUsed: x.chargesUsed } : i; }) }));
    return r.regained.map((g) => info(g.name, `+${g.back} charge${g.back === 1 ? "" : "s"} · ${g.left}/${g.max}`));
  };
  const longRest = () => {
    // PHB p. 186: a character needs at least 1 hit point at the start of a long rest to gain its benefits
    if (p.hp === 0) return dice.toast("Long rest", [info(p.death.fail >= 3 ? "Dead" : "At 0 hit points", p.death.fail >= 3 ? "The dead don't rest" : "You need at least 1 hit point to gain a long rest's benefits")]);
    restore("long");
    const charged = dawn();
    setP((x) => {
      const total = Object.values(d.hp.hitDice).reduce((a, b) => a + b, 0);
      let back = Math.max(1, Math.floor(total / 2));
      const used = { ...x.hitDiceUsed };
      for (const k of Object.keys(used).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))) { const r = Math.min(back, used[k]!); used[k]! -= r; back -= r; }
      return { ...x, hp: d.hp.max, temp: 0, hitDiceUsed: used, death: { ok: 0, fail: 0 }, exhaustion: Math.max(0, x.exhaustion - 1) };
    });
    dice.toast("Long rest", [info("Long rest", `Back to ${d.hp.max} HP; spell slots and uses restored; half your hit dice back${p.exhaustion ? "; exhaustion −1" : ""}`), ...(charged.length ? [info("Dawn", "Items regain their charges (a rest that ends at dawn)"), ...charged] : [])]);
  };
  const attack = (a: Derived["attacks"][number]) => {
    const hit = dice.d20("To hit", a.bonus, "attack");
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
      actions={<div className="flex gap-2"><Button variant="secondary" onClick={() => setResting(true)}>Short rest</Button><Button variant="secondary" onClick={longRest}>Long rest</Button><Button variant="ghost" title="Items that regain charges daily at dawn" onClick={() => { const l = dawn(); dice.toast("Dawn", l.length ? l : [info("Dawn", "No item has charges to regain")]); }}>Dawn</Button></div>}>
      {resting && <ShortRest d={d} p={p} setP={setP} done={() => { restore("short"); setResting(false); dice.toast("Short rest", [info("Short rest", "Short-rest uses and Pact Magic slots restored")]); }} cancel={() => setResting(false)} dice={dice} />}
      <div className="space-y-4 text-sm">
        {p.form && <FormActions d={d} p={p} dice={dice} />}
        <div>
          <h3 className="mb-1 font-medium">{p.form ? "Your own attacks (normal form)" : "Attacks"}{d.extraAttack > 1 && <span className="font-normal text-subtle"> · {d.extraAttack} per Attack action</span>}</h3>
          <ul className="divide-y divide-line">
            {d.attacks.map((a) => (
              <li key={a.uid} className="flex items-center gap-1">
                <button type="button" onClick={() => attack(a)} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 py-1.5 text-left hover:bg-raised">
                  <span className="min-w-0 flex-1 font-medium">{a.name}</span>
                  <span className={`w-14 tabular-nums ${tone(a.bonus, base.attacks.find((x) => x.uid === a.uid)?.bonus ?? a.bonus)}`}>{signed(a.bonus)}<DiceMark p={p} kind="attack" /></span>
                  <span className="w-36 text-muted">{a.damage} {a.type}</span>
                  {a.notes.length > 0 && <span className="basis-full text-xs text-subtle">{a.notes.join(", ")}</span>}
                </button>
                {aim && a.damage !== "–" && <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs" aria-label={`Attack a target with ${a.name}`} title="Pick a target: the hit and damage reach their sheet or the DM's combat tracker" onClick={() => aim(a)}>Target…</Button>}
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

function PanelBody({ k, campaignId, d, base, data, content, edit, p, setP, dice, setPlay, cast, rollAgain, applyCustom, receive }: {
  k: PanelId; campaignId: string; d: Derived; base: Derived; data: CharacterData; content: Content; edit: { set: (fn: (c: CharacterData) => CharacterData) => void }; p: Proto; setP: SetP; dice: Dice; setPlay: SetPlay;
  cast: (sid: string, slot: string, c: Derived["casters"][number]) => void; rollAgain: (sid: string, c: Derived["casters"][number]) => void; applyCustom: (fx: Omit<ActiveEffect, "uid" | "from">) => void; receive: (fx: Omit<ActiveEffect, "uid">) => void;
}) {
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
                <span className={`tabular-nums ${tone(d.skills[s].bonus, base.skills[s].bonus)}`}>{signed(d.skills[s].bonus)}<DiceMark p={p} kind="check" /></span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    );
    case "spells": return <SpellsPanel d={d} base={base} data={data} content={content} p={p} cast={cast} rollAgain={rollAgain} dice={dice} />;
    case "buffs": return <BuffsPanel p={p} setP={setP} content={content} dice={dice} applyCustom={applyCustom} receive={receive} />;
    case "backpack": return (
      <div className="space-y-2">
        <Carrying d={d} />
        <Backpack data={data} content={content} edit={edit} />
      </div>
    );
    case "features": return <FeaturesPanel d={d} />;
    case "maps": return <SharedMaps campaignId={campaignId} />;
    case "wildshape": return <WildShapePanel d={d} data={data} p={p} setP={setP} setPlay={setPlay} dice={dice} />;
    case "companions": return <CompanionsPanel d={d} data={data} edit={edit} dice={dice} />;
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
      void setPlay;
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

/** Carried weight against carrying capacity (PHB p. 176), with the campaign's encumbrance rule. */
function Carrying({ d }: { d: Derived }) {
  const e = d.encumbrance;
  const pct = Math.min(100, Math.round((e.carried / Math.max(1, e.capacity)) * 100));
  const label = { ok: "", encumbered: "Encumbered: −10 ft. speed", "heavily-encumbered": "Heavily encumbered: −20 ft. speed, disadvantage on Str/Dex/Con rolls", "over-capacity": "Over your carrying capacity" }[e.status];
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-sm">
      <div className="flex items-baseline justify-between"><span className="font-medium">Carrying</span><span className="tabular-nums">{e.carried} / {e.capacity} lb.</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-raised-2" aria-hidden="true">
        <div className={`h-full ${e.status === "ok" ? "bg-green-600" : e.status === "encumbered" ? "bg-amber-500" : "bg-accent-solid"}`} style={{ width: `${pct}%` }} />
      </div>
      {label && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{label}{e.rule === "none" && e.status === "over-capacity" ? " (your campaign doesn't track encumbrance)" : ""}</p>}
    </div>
  );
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

function SpellsPanel({ d, base, data, content, p, cast, rollAgain, dice }: { d: Derived; base: Derived; data: CharacterData; content: Content; p: Proto; cast: (sid: string, slot: string, c: Derived["casters"][number]) => void; rollAgain: (sid: string, c: Derived["casters"][number]) => void; dice: Dice }) {
  const free = (lvl: number) => d.slots.map((n, i) => ({ level: i + 1, left: n - (data.play.slotsUsed[i] ?? 0) })).filter((s) => s.level >= lvl && s.left > 0);
  const pactOk = (lvl: number) => !!d.pact && d.pact.level >= lvl && data.play.pactUsed < d.pact.slots;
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
                <span className={tone(c.dc, base.casters.find((x) => x.id === c.id)?.dc ?? c.dc) || "text-muted"}>save DC {c.dc}</span>
                <button type="button" className={`hover:text-ink ${tone(c.attack, base.casters.find((x) => x.id === c.id)?.attack ?? c.attack) || "text-muted"}`} onClick={() => dice.check(`${c.name} spell attack`, c.attack, "attack")}>attack {signed(c.attack)}<DiceMark p={p} kind="attack" /></button>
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
                            {content.spellEffects.has(sid) && <span className="text-[0.7rem] font-medium text-sky-600 dark:text-sky-400" title="Applies its effect automatically">buff</span>}
                            {content.spellDamage.has(sid) && <span className="text-[0.7rem] font-medium text-rose-600 dark:text-rose-400" title="Rolls and applies its dice">{content.spellDamage.get(sid)!.kind === "healing" ? "heal" : "dmg"}</span>}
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
                          {content.spellDamage.has(sid) && (lvl > 0 || content.spellDamage.get(sid)!.when === "later") && (
                            <Button variant="ghost" className="mb-2 ml-1 px-2 py-0.5 text-xs" onClick={() => rollAgain(sid, c)}>Roll {content.spellDamage.get(sid)!.kind === "healing" ? "healing" : "damage"} (no slot)</Button>
                          )}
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

// ------------------------------------------------------------------ buffs

const numIn = "w-16 rounded-md border border-line-strong bg-surface px-2 py-1 text-sm tabular-nums";

function BuffsPanel({ p, setP, content, dice, applyCustom, receive }: { p: Proto; setP: SetP; content: Content; dice: Dice; applyCustom: (fx: Omit<ActiveEffect, "uid" | "from">) => void; receive: (fx: Omit<ActiveEffect, "uid">) => void }) {
  const [form, setForm] = useState<"spell" | "custom" | null>(null);
  const [spell, setSpell] = useState("");
  const [by, setBy] = useState("");
  const [c, setC] = useState({ name: "", ac: 0, attack: 0, save: 0, speed: 0 });
  const buffSpells = [...content.spellEffects.keys()].map((id) => ({ id, name: content.name("spell", id) })).sort((a, b) => a.name.localeCompare(b.name));
  const end = (uid: string) => {
    const e = p.effects.find((x) => x.uid === uid);
    // your own concentration effect ending ends the concentration, and with it the same spell on everyone else
    setP((x) => { const y = { ...x, effects: x.effects.filter((z) => z.uid !== uid) }; return e?.concentration && e.from === "you" ? dropConc(y) : y; });
    if (e) dice.toast(e.name, [info(e.name, "Ended")]);
  };
  const endCast = (uid: string) => {
    const r = p.cast.find((x) => x.uid === uid);
    setP((x) => ({ ...x, cast: x.cast.filter((y) => y.uid !== uid), ...(r?.concentration && x.concentration === r.name ? { concentration: undefined, effects: x.effects.filter((e) => !(e.concentration && e.from === "you")) } : {}) }));
    if (r) dice.toast(r.name, [info(r.name, `Ended on ${r.targets.join(", ")}`)]);
  };
  const custom = (): Omit<ActiveEffect, "uid" | "from"> => ({
    name: c.name.trim() || "Custom effect",
    effects: [
      ...(c.ac ? [{ type: "ac-bonus", value: c.ac } as Effect] : []),
      ...(c.attack ? [{ type: "bonus", target: "attack", value: c.attack } as Effect] : []),
      ...(c.save ? [{ type: "bonus", target: "save", value: c.save } as Effect] : []),
      ...(c.speed ? [{ type: "speed", mode: "walk", value: c.speed, kind: "bonus" } as Effect] : []),
    ],
  });

  return (
    <Card title={`Buffs (${p.effects.length})`}>
      <div className="space-y-4 text-sm">
        <div>
          <h3 className="mb-1 font-medium">On you</h3>
          {p.effects.length === 0 ? <p className="text-muted">No active effects. Cast a buff spell, or add one someone cast on you.</p> : (
            <ul className="space-y-2">
              {p.effects.map((e) => (
                <li key={e.uid} className="rounded-md border border-sky-500/40 p-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sky-700 dark:text-sky-300">{e.name}</span>
                    {e.concentration && <Badge>C</Badge>}
                    <span className="text-xs text-subtle">from {e.from}</span>
                    <Button variant="ghost" className="ml-auto px-2 py-0.5 text-xs" onClick={() => end(e.uid)}>End</Button>
                  </div>
                  {summarize(e) && <p>{summarize(e)}</p>}
                  {e.note && <p className="text-xs text-muted">{e.note}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {p.cast.length > 0 && (
          <div>
            <h3 className="mb-1 font-medium">Cast by you on others</h3>
            <ul className="space-y-2">
              {p.cast.map((r) => (
                <li key={r.uid} className="rounded-md border border-line p-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    {r.concentration && <Badge>C</Badge>}
                    <span className="text-xs text-subtle">on {r.targets.join(", ")}</span>
                    <Button variant="ghost" className="ml-auto px-2 py-0.5 text-xs" onClick={() => endCast(r.uid)}>End</Button>
                  </div>
                  {r.summary && <p className="text-muted">{r.summary}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setForm(form === "spell" ? null : "spell")}>Someone cast a spell on me</Button>
          <Button variant="secondary" onClick={() => setForm(form === "custom" ? null : "custom")}>Custom effect</Button>
        </div>
        {form === "spell" && (
          <form className="space-y-2 rounded-md border border-line p-3" onSubmit={(e) => {
            e.preventDefault();
            const fx = content.spellEffects.get(spell); if (!fx) return;
            receive({ name: content.name("spell", spell), spell, from: by.trim() || "an ally", effects: fx.effects, dice: fx.dice, concentration: fx.concentration, note: fx.note });
            setForm(null); setSpell(""); setBy("");
          }}>
            <Select aria-label="Spell" value={spell} onChange={(e) => setSpell(e.target.value)} className="py-1.5 text-sm">
              <option value="">Choose the spell…</option>
              {buffSpells.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            <input aria-label="Cast by" placeholder="Cast by (e.g. the party cleric)" value={by} onChange={(e) => setBy(e.target.value)} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />
            {spell && <p className="text-xs text-muted">{summarize(content.spellEffects.get(spell)!) || content.spellEffects.get(spell)!.note}</p>}
            <Button type="submit" disabled={!spell}>Add to me</Button>
          </form>
        )}
        {form === "custom" && (
          <form className="space-y-2 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); applyCustom(custom()); setForm(null); setC({ name: "", ac: 0, attack: 0, save: 0, speed: 0 }); }}>
            <input aria-label="Effect name" placeholder="Name (e.g. Bardic Inspiration, Cover)" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-sm" />
            <div className="flex flex-wrap gap-3 text-xs">
              {([["ac", "AC"], ["attack", "Attack rolls"], ["save", "Saving throws"], ["speed", "Speed (ft.)"]] as const).map(([k, label]) => (
                <label key={k} className="flex items-center gap-1.5">{label}<input type="number" className={numIn} value={c[k]} onChange={(e) => setC({ ...c, [k]: Math.trunc(Number(e.target.value) || 0) })} /></label>
              ))}
            </div>
            <Button type="submit" disabled={!c.name.trim()}>Apply…</Button>
          </form>
        )}
      </div>
    </Card>
  );
}

/** "Who is it for?": yourself, party members, an enemy (the DM tracks enemies), or no one in particular. */
function TargetDialog({ title, hint, self, allies, foes, attack, confirm, close }: {
  title: string; hint?: string; self: string; allies: { id: string; name: string }[]; foes: (Foe & { down: boolean; encounterName: string })[];
  /** A weapon attack: no "yourself" or "no one". */
  attack?: boolean; confirm: (t: Target[]) => void; close: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (k: string) => setPicked((x) => (k === "none" ? (x.includes("none") ? [] : ["none"]) : x.includes(k) ? x.filter((y) => y !== k) : [...x.filter((y) => y !== "none"), k]));
  const options: [string, string, string?][] = [
    ...(attack ? [] : [["self", `Yourself (${self})`] as [string, string]]),
    ...allies.map((a) => [`ally:${a.id}`, a.name] as [string, string]),
    ...foes.map((f) => [`foe:${f.encounter}:${f.uid}`, `${f.name}${f.down ? " (down)" : ""}`, foes.some((g) => g.encounter !== f.encounter) ? f.encounterName : "in the DM's combat"] as [string, string, string]),
    ["enemy", foes.length ? "Another enemy (not in the DM's tracker)" : "An enemy", "your DM tracks it"],
    ...(attack ? [] : [["none", "No one in particular (an area, an object…)"] as [string, string]]),
  ];
  const go = () => {
    const t: Target[] = picked.map((k): Target => {
      if (k === "self") return { kind: "self" };
      if (k === "enemy") return { kind: "enemy" };
      if (k === "none") return { kind: "none" };
      if (k.startsWith("foe:")) { const f = foes.find((x) => `foe:${x.encounter}:${x.uid}` === k)!; return { kind: "enemy", foe: { encounter: f.encounter, uid: f.uid, name: f.name } }; }
      return { kind: "ally", id: k.slice(5), name: allies.find((a) => a.id === k.slice(5))?.name ?? "Ally" };
    });
    close(); confirm(t);
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={title} onClick={close}>
      <div className="w-full max-w-sm space-y-3 rounded-lg border border-line bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-sm text-muted">Who is it for? Pick one or more.</p>
          {hint && <p className="mt-1 text-xs text-sky-700 dark:text-sky-300">{hint}</p>}
        </div>
        <ul className="divide-y divide-line rounded-md border border-line">
          {options.map(([k, label, note]) => (
            <li key={k}><label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-raised">
              <input type="checkbox" className="accent-accent-solid" checked={picked.includes(k)} onChange={() => toggle(k)} /> {label}
              {note && <span className="ml-auto text-xs text-subtle">{note}</span>}
            </label></li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button onClick={go} disabled={!picked.length}>Confirm</Button>
        </div>
      </div>
    </div>
  );
}

/** Real dice: the player types the totals they rolled, and the sheet deals them out like a digital roll. */
function EntryDialog({ title, hint, fields, confirm, close }: Entry & { close: () => void }) {
  const [v, setV] = useState<Record<string, string | boolean>>({});
  const missing = fields.some((f) => f.kind === "number" && (v[f.key] === undefined || v[f.key] === ""));
  const go = () => {
    close();
    confirm(Object.fromEntries(fields.map((f) => [f.key, f.kind === "check" ? !!v[f.key] : Number(v[f.key])])));
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={title} onClick={close}>
      <form className="w-full max-w-sm space-y-3 rounded-lg border border-line bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (!missing) go(); }}>
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-sm text-muted">Roll your dice and enter the totals.</p>
          {hint && <p className="mt-1 text-xs text-sky-700 dark:text-sky-300">{hint}</p>}
        </div>
        <div className="space-y-2">
          {fields.map((f, i) => f.kind === "check" ? (
            <label key={f.key} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-accent-solid" checked={!!v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.checked })} /> {f.label}</label>
          ) : (
            <label key={f.key} className="block text-sm">
              <span className="font-medium">{f.label}</span>{f.hint && <span className="ml-1 text-xs text-subtle">{f.hint}</span>}
              <input type="number" inputMode="numeric" autoFocus={i === 0} aria-label={f.label} value={(v[f.key] as string | undefined) ?? ""} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base tabular-nums" />
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={missing}>Apply</Button>
        </div>
      </form>
    </div>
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
