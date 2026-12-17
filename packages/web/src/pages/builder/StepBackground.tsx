import type { CharacterDetails } from "@dnd/engine";
import { Button, Card, PickList, Prose, Source, TextArea } from "../../components/ui";
import { rollDie } from "../../lib/dice";
import type { StepProps } from "./types";

type Table = { roll: number; text: string }[];

export default function StepBackground({ draft, set, content, readOnly }: StepProps) {
  const ch = draft.data;
  const bgs = [...content.backgrounds.values()].sort((a, b) => a.name.localeCompare(b.name));
  const bg = ch.background ? content.backgrounds.get(ch.background) : undefined;
  const setDetail = (k: keyof CharacterDetails, v: string) => set((d) => ({ ...d, details: { ...d.details, [k]: v } }));

  const characteristic = ({ k, label, table, count = 1 }: { k: keyof CharacterDetails; label: string; table: Table; count?: number }) => (
    <div key={k} className="space-y-1">
      <div className="flex items-end justify-between gap-2">
        <span className="text-sm font-medium text-ink-2">{label}</span>
        {!readOnly && <Button variant="ghost" className="py-0.5 text-xs" onClick={() => {
          const picks = new Set<string>();
          while (picks.size < Math.min(count, table.length)) picks.add(table[rollDie(table.length) - 1]!.text);
          setDetail(k, [...picks].join("\n\n"));
        }}>Roll</Button>}
      </div>
      <TextArea label="" value={ch.details[k] ?? ""} disabled={readOnly} onChange={(e) => setDetail(k, e.target.value)} placeholder="Write your own, or pick below" />
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-subtle">Suggestions ({table.length})</summary>
        <ul className="mt-1 space-y-1">
          {table.map((t) => (
            <li key={t.roll}>
              <button type="button" disabled={readOnly} className="text-left text-ink-2 hover:text-accent" onClick={() => setDetail(k, count > 1 && ch.details[k] ? `${ch.details[k]}\n\n${t.text}` : t.text)}>
                <span className="mr-1 text-subtle">{t.roll}.</span>{t.text}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );

  return (
    <>
      <Card title="Background">
        <PickList readOnly={readOnly} max={1} selected={bg ? [bg.id] : []}
          options={bgs.map((b) => ({ id: b.id, name: b.name, hint: b.variantOf ? `variant of ${content.backgrounds.get(b.variantOf)?.name ?? b.variantOf}` : b.source.book }))}
          onChange={([id]) => set((d) => ({ ...d, background: id, equipment: { ...d.equipment, applied: false } }))} />
      </Card>
      {bg && (
        <>
          <Card title={bg.name} actions={<Source source={bg.source} />}>
            <Prose text={bg.description} />
            <h3 className="mt-3 font-semibold">Feature: {bg.feature.name}</h3>
            <Prose text={bg.feature.text} />
            {bg.tables.map((t) => (
              <div key={t.name} className="mt-3">
                <h3 className="font-semibold">{t.name}</h3>
                <ol className="mt-1 text-sm text-ink-2">{t.entries.map((e) => <li key={e.roll}><span className="mr-1 text-subtle">{e.roll}.</span>{e.text}</li>)}</ol>
              </div>
            ))}
            <p className="mt-3 text-xs text-subtle">Proficiency and language picks from this background are on the Features step.</p>
          </Card>
          <Card title="Personality">
            <div className="grid gap-4 md:grid-cols-2">
              {characteristic({ k: "personalityTraits", label: "Personality traits (two)", table: bg.characteristics.personalityTraits, count: 2 })}
              {characteristic({ k: "ideals", label: "Ideal", table: bg.characteristics.ideals.map((i) => ({ roll: i.roll, text: `${i.text} (${i.alignment})` })) })}
              {characteristic({ k: "bonds", label: "Bond", table: bg.characteristics.bonds })}
              {characteristic({ k: "flaws", label: "Flaw", table: bg.characteristics.flaws })}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
