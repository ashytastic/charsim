import { ABILITIES, ABILITY_NAMES, POINT_BUY_BUDGET, POINT_BUY_COST, STANDARD_ARRAY, signed, type AbilityMethod } from "@dnd/engine";
import type { Ability } from "@dnd/schema";
import { Button, Card, Select } from "../../components/ui";
import { roll4d6 } from "../../lib/dice";
import { ChoiceEditor } from "./ChoiceEditor";
import type { StepProps } from "./types";

const METHOD_NAMES: Record<AbilityMethod, string> = { "point-buy": "Point buy", "standard-array": "Standard array", rolled: "Roll 4d6 (drop lowest)", manual: "Enter scores" };

export default function StepAbilities({ draft, set, content, settings, derived, readOnly }: StepProps) {
  const ab = draft.data.abilities;
  const setBase = (a: Ability, v: number) => set((d) => ({ ...d, abilities: { ...d.abilities, base: { ...d.abilities.base, [a]: v } } }));
  const setMethod = (m: AbilityMethod) => set((d) => ({
    ...d, abilities: { method: m, rolls: d.abilities.rolls, base: m === "point-buy" ? { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 } : m === "manual" ? d.abilities.base : { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } },
  }));
  const pool: number[] = ab.method === "standard-array" ? [...STANDARD_ARRAY] : ab.method === "rolled" ? (ab.rolls ?? []).map((r) => r[0]! + r[1]! + r[2]!) : [];
  const abilityChoices = derived.choices.filter((c) => c.kind === "custom-origin" || (c.kind === "ability" && c.level === 1));

  // for array/rolled: each pool value can be assigned once
  const poolSelect = (a: Ability) => {
    const used = ABILITIES.filter((x) => x !== a).map((x) => ab.base[x]);
    const remaining = [...pool];
    for (const u of used) { const i = remaining.indexOf(u); if (i >= 0) remaining.splice(i, 1); }
    const values = [...new Set(remaining)].sort((x, y) => y - x);
    return (
      <Select disabled={readOnly} value={ab.base[a] || ""} onChange={(e) => setBase(a, Number(e.target.value) || 0)} className="py-1">
        <option value="">–</option>
        {values.map((v) => <option key={v} value={v}>{v}</option>)}
      </Select>
    );
  };

  return (
    <>
      <Card title="Ability scores">
        <div className="mb-4 flex flex-wrap gap-2">
          {settings.abilityMethods.map((m) => (
            <Button key={m} variant={ab.method === m ? "primary" : "secondary"} disabled={readOnly} onClick={() => ab.method !== m && setMethod(m)}>{METHOD_NAMES[m]}</Button>
          ))}
        </div>
        {ab.method === "point-buy" && (
          <p className="mb-2 text-sm">Points spent: <strong>{derived.pointBuySpent}</strong> / {POINT_BUY_BUDGET}. Scores range from 8 to 15 before racial increases.</p>
        )}
        {ab.method === "rolled" && (
          <div className="mb-3 space-y-1 text-sm">
            {ab.rolls?.length ? (
              <p>Your rolls: {ab.rolls.map((r, i) => <span key={i} className="mr-3 inline-block"><strong>{r[0]! + r[1]! + r[2]!}</strong> <span className="text-xs text-subtle">({r.join(", ")})</span></span>)}</p>
            ) : (
              <Button disabled={readOnly} onClick={() => set((d) => ({ ...d, abilities: { ...d.abilities, rolls: Array.from({ length: 6 }, roll4d6) } }))}>Roll six scores</Button>
            )}
            <p className="text-xs text-subtle">Rolls are saved with the character; ask your DM if you want to reroll.</p>
          </div>
        )}
        <table className="w-full max-w-xl text-sm">
          <thead><tr className="text-left text-xs text-subtle"><th className="py-1 font-medium">Ability</th><th className="font-medium">Base</th><th className="font-medium">Bonus</th><th className="font-medium">Score</th><th className="font-medium">Modifier</th></tr></thead>
          <tbody className="divide-y divide-line">
            {ABILITIES.map((a) => {
              const d = derived.abilities[a];
              return (
                <tr key={a}>
                  <td className="py-1.5 font-medium">{ABILITY_NAMES[a]}</td>
                  <td className="w-28 pr-3">
                    {ab.method === "point-buy" ? (
                      <div className="flex items-center gap-1">
                        <Button variant="secondary" className="px-2 py-0.5" disabled={readOnly || ab.base[a] <= 8} onClick={() => setBase(a, ab.base[a] - 1)} aria-label={`Lower ${ABILITY_NAMES[a]}`}>−</Button>
                        <span className="w-6 text-center">{ab.base[a]}</span>
                        <Button variant="secondary" className="px-2 py-0.5" disabled={readOnly || ab.base[a] >= 15 || derived.pointBuySpent + (POINT_BUY_COST[ab.base[a] + 1]! - POINT_BUY_COST[ab.base[a]]!) > POINT_BUY_BUDGET} onClick={() => setBase(a, ab.base[a] + 1)} aria-label={`Raise ${ABILITY_NAMES[a]}`}>+</Button>
                      </div>
                    ) : ab.method === "manual" ? (
                      <input type="number" min={1} max={20} disabled={readOnly} value={ab.base[a]} onChange={(e) => setBase(a, Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className="w-16 rounded-md border border-line-strong bg-surface px-2 py-1" />
                    ) : poolSelect(a)}
                  </td>
                  <td className="text-muted">{d.bonus ? signed(d.bonus) : ""}</td>
                  <td className="font-semibold">{d.score || "–"}</td>
                  <td>{d.score ? signed(d.mod) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-subtle">Bonus includes racial increases and any choices below. Ability Score Improvements are chosen under Features.</p>
      </Card>
      {abilityChoices.length > 0 && (
        <Card title="Racial ability choices">
          <div className="space-y-3">
            {abilityChoices.map((c) => <ChoiceEditor key={c.key} slot={c} content={content} readOnly={readOnly} onChange={(v) => set((d) => ({ ...d, choices: { ...d.choices, [c.key]: v } }))} />)}
          </div>
        </Card>
      )}
    </>
  );
}
