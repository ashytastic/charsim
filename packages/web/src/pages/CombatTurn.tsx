/**
 * Quick picks for the creature whose turn it is: pick a target, then roll its Multiattack, an attack (one-handed or
 * two-handed and other printed alternatives), a saving-throw ability, or use any other action. Other monsters'
 * legendary actions are offered too, since they come at the end of this turn (MM p. 11). Rolls land in "Monster rolls",
 * aimed at the picked target: a character's sheet resolves it, a monster is resolved here.
 */
import { useState } from "react";
import { Link } from "react-router";
import { hitDamage, multiattackPlan, signed, type Combatant, type DamagePart, type MonsterCasting, type SpellCast } from "@cs/engine";
import type { Monster, StatEntry } from "@cs/schema";
import { Button, Card } from "../components/ui";

export type RollMode = "normal" | "advantage" | "disadvantage";
/** damage: what an entry with no attack and no save deals (a spell's darts that always hit). */
export type RollOpts = { option?: number; target?: string; targets?: string[]; damage?: DamagePart[] };
export type CastFn = (who: Combatant, spell: string, pool?: string) => void;
export type SupportFn = (who: Combatant, c: SpellCast, targets: string[]) => void;
export type MonsterSpells = { casting: MonsterCasting; casts: SpellCast[] };
type RollFn = (who: Combatant, e: StatEntry, mode: RollMode, cost: number | undefined, opts: RollOpts) => void;
type UseFn = (who: Combatant, e: StatEntry, cost?: number) => void;

const ABIL: Record<string, string> = { str: "Str", dex: "Dex", con: "Con", int: "Int", wis: "Wis", cha: "Cha" };
export const damageText = (parts: DamagePart[]) => parts.map((d) => `${d.dice ?? d.average} ${d.type}`).join(" + ");
const isMulti = (e: StatEntry) => /^multiattack/i.test(e.name);

export function TurnPanel({ c, m, others, monsterOf, roll, use, sheet, spells, cast, support }: {
  c: Combatant; m?: Monster; others: Combatant[]; monsterOf: (c: Combatant) => Monster | undefined;
  roll: RollFn; use: UseFn; sheet?: string; spells?: MonsterSpells; cast: CastFn; support: SupportFn;
}) {
  const [target, setTarget] = useState<string | undefined>();
  const [mode, setMode] = useState<RollMode>("normal");
  const [options, setOptions] = useState<Record<string, number>>({});
  const [shown, setShown] = useState<string | null>(null);
  const targets = others.filter((x) => !x.out && x.kind !== "lair" && x.uid !== c.uid);
  const opts = (e: StatEntry): RollOpts => ({ option: options[e.name] ?? 0, target });
  const legendaryOthers = others.filter((x) => x.uid !== c.uid && !x.out && x.legendary && x.legendary.used < x.legendary.max);

  const targetPicker = targets.length > 0 && (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Target">
      <span className="text-subtle">Target</span>
      {targets.map((t) => (
        <button key={t.uid} type="button" aria-pressed={target === t.uid} onClick={() => setTarget(target === t.uid ? undefined : t.uid)}
          className={`rounded-full border px-2 py-0.5 ${target === t.uid ? "border-accent bg-accent text-white" : "border-line hover:border-accent"} ${t.kind === "pc" ? "font-medium" : ""}`}>
          {t.name}{t.ac !== undefined ? <span className="opacity-70"> · AC {t.ac}</span> : null}
        </button>
      ))}
    </div>
  );

  return (
    <Card title={`${c.name}'s turn`} actions={c.kind !== "lair" && c.hp !== undefined ? <span className="text-sm text-muted">HP {c.hp}/{c.maxHp}{c.ac !== undefined ? ` · AC ${c.ac}` : ""}</span> : undefined}>
      <div className="space-y-3">
        {c.kind === "pc" && <p className="text-sm text-muted">Players act from their own sheet; their attacks and spells on monsters arrive here.{sheet && <> <Link to={sheet} className="text-accent hover:underline">Open the sheet</Link></>}</p>}
        {c.kind === "lair" && <p className="text-sm text-muted">Lair actions: pick one in the lair's row of the initiative order.</p>}
        {c.kind === "monster" && !m && <p className="text-sm text-muted">This monster's stat block isn't loaded.</p>}
        {(m || legendaryOthers.length > 0) && targetPicker}
        {m && (<>
          <div className="flex flex-wrap items-center gap-1.5 text-xs" role="radiogroup" aria-label="Roll with">
            <span className="text-subtle">Roll</span>
            {(["normal", "advantage", "disadvantage"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}
                className={`rounded-full border px-2 py-0.5 ${mode === k ? "border-accent bg-accent/15 text-ink" : "border-line text-muted hover:border-accent"}`}>{k}</button>
            ))}
          </div>
          <EntryButtons who={c} m={m} entries={m.actions} mode={mode} options={options} setOption={(n, i) => setOptions({ ...options, [n]: i })}
            opts={opts} roll={roll} use={use} shown={shown} setShown={setShown} />
          {spells && spells.casting.spells.length > 0 && <SpellButtons who={c} spells={spells} mode={mode} target={target} roll={roll} cast={cast} support={support} />}
        </>)}
        {legendaryOthers.length > 0 && (
          <div className="space-y-2 border-t border-line pt-2">
            <p className="text-xs text-subtle">Legendary actions at the end of this turn</p>
            {legendaryOthers.map((x) => {
              const lm = monsterOf(x);
              if (!lm?.legendary) return null;
              return (
                <div key={x.uid}>
                  <p className="text-sm font-medium">{x.name} <span className="text-xs font-normal text-subtle">{x.legendary!.max - x.legendary!.used} of {x.legendary!.max} left</span></p>
                  <EntryButtons who={x} m={lm} entries={lm.legendary.actions} legendary mode={mode} options={options} setOption={(n, i) => setOptions({ ...options, [n]: i })}
                    opts={opts} roll={roll} use={use} shown={shown} setShown={setShown} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * Its spells: what it has left per slot level or daily use, a button per damage spell it can cast now (rolled at the
 * picked target, the slot spent), and a plain "cast" for the rest (the slot spent and logged; the DM plays it out).
 */
export function SpellButtons({ who, spells, mode, target, roll, cast, support }: {
  who: Combatant; spells: MonsterSpells; mode: RollMode; target?: string; roll: RollFn; cast: CastFn; support: SupportFn;
}) {
  const { casting, casts } = spells;
  const left = (key: string) => (casting.pools.find((p) => p.key === key)?.max ?? 0) - (who.castUsed?.[key] ?? 0);
  const rolled = new Set(casts.map((x) => x.spell));
  const detail = (x: SpellCast) => {
    if (x.kind === "heal") return `heals ${damageText(x.damage)}`;
    if (x.kind === "control") return `DC ${x.save!.dc} ${ABIL[x.save!.ability]} or ${x.condition}${x.area ? " · area" : ""}`;
    if (x.kind === "buff" || x.kind === "debuff") return `${x.kind === "buff" ? "+" : "−"}${x.dice!.die}${x.save ? ` · DC ${x.save.dc} ${ABIL[x.save.ability]}` : ""}`;
    const dmg = damageText(x.entry.attack?.damage ?? x.entry.save?.damage ?? x.damage);
    if (x.entry.attack) return `${x.count > 1 ? `${x.count}× ` : ""}${signed(x.entry.attack.toHit)} · ${dmg}`;
    if (x.save) return `DC ${x.save.dc} ${ABIL[x.save.ability]} · ${dmg}${x.save.half ? " (half)" : ""}${x.area ? " · area" : ""}`;
    return `${x.count}× ${dmg}, always hits`;
  };
  return (
    <div className="space-y-1.5 border-t border-line pt-2 text-sm" aria-label={`Spells of ${who.name}`}>
      <p className="text-xs text-subtle">Spells{casting.pools.length ? ": " : ""}{casting.pools.map((p) => `${p.label} ${Math.max(0, left(p.key))}/${p.max}`).join(" · ")}</p>
      <ul className="flex flex-wrap gap-1.5">
        {casts.map((x) => (
          <li key={x.entry.name}>
            <Button variant="secondary" className="px-2 py-0.5 text-xs" aria-label={`Cast ${x.entry.name} (${who.name})`} onClick={() => {
              if (x.kind !== "damage" && !(x.kind === "control" && x.area)) { support(who, x, target ? [target] : [who.uid]); cast(who, x.entry.name, x.pool); return; }
              for (let i = 0; i < (x.area ? 1 : x.count); i++) roll(who, x.entry, mode, undefined, { target, ...(x.auto ? { damage: x.damage } : {}) });
              cast(who, x.entry.name, x.pool);
            }}>
              <span className="font-medium">{x.entry.name}</span> <span className="opacity-75">{detail(x)}</span>
            </Button>
          </li>
        ))}
        {casting.spells.filter((sp) => !sp.spell || !rolled.has(sp.spell)).map((sp) => {
          const pool = sp.pools.find((k) => left(k) > 0);
          const none = sp.pools.length > 0 && !pool;
          return (
            <li key={sp.name}>
              <Button variant="ghost" className="px-2 py-0.5 text-xs" disabled={none} title={none ? "Nothing left to cast it with" : "Spend it and log it; play the spell out yourself"}
                aria-label={`Cast ${sp.name} (${who.name})`} onClick={() => cast(who, sp.name + (pool?.startsWith("slot:") ? ` (level ${pool.slice(5)} slot)` : ""), pool)}>
                {sp.name}{pool?.startsWith("slot:") ? <span className="opacity-60"> · L{pool.slice(5)}</span> : sp.pools.length ? null : <span className="opacity-60"> · at will</span>}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One button per entry: Multiattack (its planned attacks), attacks with their damage options, saves, everything else. */
function EntryButtons({ who, m, entries, legendary, mode, options, setOption, opts, roll, use, shown, setShown }: {
  who: Combatant; m: Monster; entries: StatEntry[]; legendary?: boolean; mode: RollMode;
  options: Record<string, number>; setOption: (name: string, i: number) => void; opts: (e: StatEntry) => RollOpts;
  roll: RollFn; use: UseFn; shown: string | null; setShown: (k: string | null) => void;
}) {
  const left = who.legendary ? who.legendary.max - who.legendary.used : 0;
  return (
    <ul className="space-y-1.5 text-sm" aria-label={`${legendary ? "Legendary actions" : "Actions"} of ${who.name}`}>
      {entries.map((e) => {
        const key = `${who.uid}:${e.name}`;
        const cost = legendary ? e.usage?.cost ?? 1 : undefined;
        const spent = who.spent?.includes(e.name);
        const blocked = spent || (legendary && left < (cost ?? 1));
        const usage = [e.usage?.recharge ? `recharge ${e.usage.recharge}–6` : "", e.usage?.perDay ? `${e.usage.perDay}/day` : "", cost && cost > 1 ? `costs ${cost}` : "", spent ? "spent" : ""].filter(Boolean).join(", ");
        // Multiattack, and legendary actions that make an attack ("The dragon makes a tail attack.")
        const plan = isMulti(e) || (legendary && !e.attack && !e.save) ? multiattackPlan(e.text, m.actions) : undefined;
        const dmg = e.attack ? hitDamage(e) : undefined;
        const opt = Math.min(options[e.name] ?? 0, (dmg?.options.length ?? 1) - 1);
        let action: () => void, label: string, detail = "";
        if (plan) {
          label = e.name;
          detail = plan.map((s) => `${s.count}× ${s.name}`).join(", ");
          action = () => {
            let spend = cost; // a legendary action's cost is spent once
            for (const s of plan) {
              const a = m.actions.find((x) => x.name === s.name);
              for (let i = 0; a && i < s.count; i++) { roll(who, a, mode, spend, opts(a)); spend = undefined; }
            }
          };
        } else if (e.attack) {
          label = e.name;
          detail = `${signed(e.attack.toHit)} · ${damageText(dmg!.options[opt]!.parts)}${dmg!.rider && e.save ? ` · then DC ${e.save.dc} ${ABIL[e.save.ability]}` : ""}`;
          action = () => roll(who, e, mode, cost, opts(e));
        } else if (e.save) {
          label = e.name;
          detail = `DC ${e.save.dc} ${ABIL[e.save.ability]}${e.save.damage?.length ? ` · ${damageText(e.save.damage)}${e.save.half ? " (half)" : ""}` : ""}`;
          action = () => roll(who, e, mode, cost, opts(e));
        } else {
          label = e.name;
          detail = "use";
          action = () => use(who, e, cost);
        }
        return (
          <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button variant={e.attack || e.save || plan ? "secondary" : "ghost"} className="px-2 py-0.5 text-xs" disabled={blocked}
              aria-label={`${label} (${who.name})`} title={blocked ? (spent ? "Spent: rolled for at the start of its turn" : "Not enough legendary actions left") : undefined} onClick={action}>
              <span className="font-medium">{label}</span> <span className="opacity-75">{detail}</span>
            </Button>
            {dmg && dmg.options.length > 1 && (
              <span className="flex gap-1 text-xs" role="radiogroup" aria-label={`${e.name} damage`}>
                {dmg.options.map((o, i) => (
                  <button key={o.label} type="button" role="radio" aria-checked={opt === i} onClick={() => setOption(e.name, i)}
                    className={`rounded-full border px-1.5 ${opt === i ? "border-accent bg-accent/15" : "border-line text-muted"}`}>{o.label}</button>
                ))}
              </span>
            )}
            {usage && <span className="text-xs text-subtle">{usage}</span>}
            <button type="button" className="text-xs text-subtle hover:text-ink" aria-expanded={shown === key} onClick={() => setShown(shown === key ? null : key)}>{shown === key ? "hide" : "text"}</button>
            {(shown === key || (plan === undefined && isMulti(e))) && <p className="basis-full text-xs text-muted">{e.text}</p>}
          </li>
        );
      })}
    </ul>
  );
}
