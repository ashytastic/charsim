import { Badge, Card, Disclosure, PickList, Prose, Source } from "../../components/ui";
import type { StepProps } from "./types";

export default function StepRace({ draft, set, content, settings, readOnly }: StepProps) {
  const ch = draft.data;
  const races = [...content.races.values()].sort((a, b) => a.name.localeCompare(b.name));
  const race = ch.race.id ? content.races.get(ch.race.id) : undefined;
  const subraces = race ? content.subracesOf(race.id) : [];
  const subrace = ch.race.subrace ? content.subraces.get(ch.race.subrace) : undefined;
  const replaced = new Set(subrace?.replacesTraits ?? []);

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
              <span><strong>Customizing Your Origin</strong> (TCE p. 7): move this race's ability score increases to abilities of your choice. You'll assign them on the Abilities step.</span>
            </label>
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
