import { Badge, Button, Card, Disclosure, PickList, Prose, Source } from "../../components/ui";
import { ABILITY_NAMES } from "@dnd/engine";
import { rollDie } from "../../lib/dice";
import type { StepProps } from "./types";

export default function StepClass({ draft, set, content, settings, readOnly }: StepProps) {
  const ch = draft.data;
  const classes = [...content.classes.values()].sort((a, b) => a.name.localeCompare(b.name));
  const cid = ch.levels[0]?.class;
  const cls = cid ? content.classes.get(cid) : undefined;
  const multi = new Set(ch.levels.map((l) => l.class)).size > 1;
  const level = ch.levels.length;
  const subclasses = cls ? content.subclassesOf(cls.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const sub = cls && ch.subclasses[cls.id] ? content.subclasses.get(ch.subclasses[cls.id]!) : undefined;

  const pickClass = (id: string) => set((d) => {
    const n = Math.max(d.levels.length, settings.startingLevel);
    return { ...d, levels: Array.from({ length: n }, (_, i) => ({ class: id, hp: d.levels[i]?.hp })), subclasses: {}, spells: {}, equipment: { ...d.equipment, applied: false } };
  });
  const avg = cls ? Math.floor(cls.hitDie / 2) + 1 : 0;

  return (
    <>
      <Card title={multi ? "Classes" : "Class"}>
        {multi ? (
          <p className="text-sm text-muted">This character has more than one class. Use <strong>Level up</strong> to add levels.</p>
        ) : (
          <PickList readOnly={readOnly} max={1} selected={cid ? [cid] : []} options={classes.map((c) => ({ id: c.id, name: c.name, hint: `d${c.hitDie} · ${c.primaryAbilities.map((a) => ABILITY_NAMES[a]).join(" or ")}` }))} onChange={([id]) => id && pickClass(id)} />
        )}
      </Card>
      {cls && (
        <Card title={`${cls.name} ${level}`} actions={<Source source={cls.source} />}>
          <Prose text={cls.description} className="mb-3" />
          <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="font-medium text-muted">Hit die</dt><dd>d{cls.hitDie} per {cls.name.toLowerCase()} level</dd>
            <dt className="font-medium text-muted">Saving throws</dt><dd>{cls.savingThrows.map((a) => ABILITY_NAMES[a]).join(", ")}</dd>
          </dl>

          {level >= cls.subclassLevel && (
            <div className="mb-3 space-y-2">
              <h3 className="font-semibold">{cls.subclassTitle}</h3>
              <PickList readOnly={readOnly} max={1} selected={sub ? [sub.id] : []}
                options={subclasses.map((s) => ({ id: s.id, name: s.name, hint: s.source.book }))}
                onChange={([id]) => set((d) => ({ ...d, subclasses: { ...d.subclasses, [cls.id]: id! } }))}
                renderDetail={(id) => <Prose text={content.subclasses.get(id)?.description} />} />
            </div>
          )}

          {level > 1 && !multi && (
            <div className="mb-3 space-y-2">
              <h3 className="font-semibold">Hit points after 1st level</h3>
              <p className="text-xs text-subtle">
                {settings.hpMethod === "average" ? `This campaign uses the fixed value (${avg}) for each level.` : settings.hpMethod === "roll" ? `Roll a d${cls.hitDie} for each level.` : `Take the fixed value (${avg}) or roll a d${cls.hitDie} for each level.`}
              </p>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {ch.levels.slice(1).map((l, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm">
                    <span className="w-14 text-muted">Level {i + 2}</span>
                    {settings.hpMethod === "average" ? <span>{avg}</span> : (
                      <>
                        <span className="w-6 font-medium">{l.hp ?? (settings.hpMethod === "roll" ? "–" : avg)}</span>
                        {!readOnly && l.hp === undefined && <Button variant="secondary" className="px-2 py-0.5" onClick={() => set((d) => ({ ...d, levels: d.levels.map((x, j) => (j === i + 1 ? { ...x, hp: rollDie(cls.hitDie) } : x)) }))}>Roll</Button>}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <h3 className="mb-2 font-semibold">Features</h3>
          <div className="space-y-1.5">
            {[...cls.features, ...(sub?.features ?? [])].filter((f) => (f.level ?? 1) <= level).sort((a, b) => (a.level ?? 1) - (b.level ?? 1)).map((f) => (
              <Disclosure key={f.id} summary={<span className="text-sm font-medium">{f.name} <Badge>level {f.level ?? 1}</Badge></span>}>
                <Prose text={f.text} /><Source source={f.source} />
              </Disclosure>
            ))}
          </div>
          {settings.startingLevel > 1 && <p className="mt-3 text-xs text-subtle">This campaign starts at level {settings.startingLevel}.</p>}
        </Card>
      )}
      {!readOnly && cid && !multi && <SelectHint />}
    </>
  );
}

function SelectHint() {
  return <p className="text-xs text-subtle">Changing class later resets class choices, spells and starting equipment.</p>;
}
