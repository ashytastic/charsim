import { Badge, Card, Disclosure, PickList, Prose, Select, Source } from "../../components/ui";
import type { StepProps } from "./types";

export default function StepRace({ draft, set, content, settings, derived, readOnly }: StepProps) {
  const ch = draft.data;
  const races = [...content.races.values()].sort((a, b) => a.name.localeCompare(b.name));
  const race = ch.race.id ? content.races.get(ch.race.id) : undefined;
  const subraces = race ? content.subracesOf(race.id) : [];
  const subrace = ch.race.subrace ? content.subraces.get(ch.race.subrace) : undefined;
  const replaced = new Set(subrace?.replacesTraits ?? []);
  const swaps = derived.choices.filter((c) => c.kind === "origin-swap");

  return (
    <>
      <Card title="Race">
        <PickList
          readOnly={readOnly} max={1} selected={ch.race.id ? [ch.race.id] : []}
          options={races.map((r) => ({ id: r.id, name: r.name, hint: `${r.source.book}` }))}
          onChange={([id]) => set((d) => ({ ...d, race: { id, customOrigin: d.race.customOrigin } }))}
        />
      </Card>
      {race && (
        <Card title={race.name} actions={<Source source={race.source} />}>
          <Prose text={race.description} className="mb-3" />
          {(subraces.length > 0) && (
            <div className="mb-3 space-y-2">
              <h3 className="font-semibold">{race.subraceRequired ? "Subrace (required)" : "Variant (optional)"}</h3>
              <PickList
                readOnly={readOnly} max={1} selected={ch.race.subrace ? [ch.race.subrace] : race.subraceRequired ? [] : ["__none"]}
                options={[...(race.subraceRequired ? [] : [{ id: "__none", name: `Standard ${race.name.toLowerCase()}` }]), ...subraces.map((s) => ({ id: s.id, name: s.name, hint: s.source.book }))]}
                onChange={([id]) => set((d) => ({ ...d, race: { ...d.race, subrace: id === "__none" ? undefined : id } }))}
              />
              {subrace?.description && <Prose text={subrace.description} />}
            </div>
          )}
          {settings.customOrigin && (
            <label className="mb-3 flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 accent-accent-solid" disabled={readOnly} checked={!!ch.race.customOrigin} onChange={(e) => set((d) => ({ ...d, race: { ...d.race, customOrigin: e.target.checked } }))} />
              <span><strong>Customizing Your Origin</strong> (TCE p. 7): move this race's ability score increases to abilities of your choice (on the Abilities step), and swap its languages and proficiencies below.</span>
            </label>
          )}
          {swaps.length > 0 && (
            <div className="mb-3 space-y-1.5" aria-label="Swap racial proficiencies">
              <h3 className="font-semibold">Languages and proficiencies</h3>
              <p className="text-xs text-subtle">Skill for a skill; armor or a weapon for a weapon or a tool; a tool for a tool or a simple weapon; a language for another (TCE p. 8).</p>
              {swaps.map((c) => (
                <div key={c.key} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-40 shrink-0 text-muted">{c.title}</span>
                  <Select className="max-w-xs py-1 text-sm" aria-label={`Replace ${c.title}`} disabled={readOnly} value={c.selected[0] ?? c.swapOf}
                    onChange={(e) => { const v = e.target.value; set((d) => ({ ...d, choices: { ...d.choices, [c.key]: v === c.swapOf ? [] : [v] } })); }}>
                    {c.options.map((o) => <option key={o.id} value={o.id} disabled={o.disabled}>{o.name}{o.hint ? ` (${o.hint})` : ""}</option>)}
                  </Select>
                </div>
              ))}
            </div>
          )}
          <h3 className="mb-2 font-semibold">Traits</h3>
          <div className="space-y-1.5">
            {[...race.traits.filter((t) => !replaced.has(t.id)), ...(subrace?.traits ?? [])].map((t) => (
              <Disclosure key={t.id} summary={<span className="text-sm font-medium">{t.name} {t.level && t.level > 1 && <Badge>level {t.level}</Badge>}</span>}>
                <Prose text={t.text} />
                <Source source={t.source} />
              </Disclosure>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}
