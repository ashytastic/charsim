import { Badge, Card, Disclosure, Prose, Source } from "../../components/ui";
import { ChoiceEditor } from "./ChoiceEditor";
import type { StepProps } from "./types";

/** Every open choice from race, background, class, feats (except racial ability picks, shown on Abilities). */
export function ChoiceList({ draft, set, content, derived, readOnly, level }: StepProps & { level?: number }) {
  const slots = derived.choices.filter((c) => !(c.kind === "custom-origin" || c.kind === "origin-swap" || (c.kind === "ability" && c.level === 1 && !c.origin.startsWith("Feat"))))
    .filter((c) => level === undefined || c.level === level);
  if (!slots.length) return <p className="text-sm text-muted">Nothing to choose here.</p>;
  return (
    <div className="space-y-3">
      {slots.map((c) => <ChoiceEditor key={c.key} slot={c} content={content} readOnly={readOnly} onChange={(v) => set((d) => ({ ...d, choices: { ...d.choices, [c.key]: v } }))} />)}
      <p className="text-xs text-subtle">Options you already have from somewhere else are greyed out.</p>
      {draft.data.levels.length === 0 && null}
    </div>
  );
}

/** Tasha's optional class features the campaign allows, for classes the character has. */
export function OptionalFeatures({ draft, set, content, derived, readOnly }: StepProps) {
  if (!content.settings.optionalClassFeatures) return null;
  const rows = derived.classes.flatMap((c) => content.optionalClassFeatures(c.id).filter((f) => (f.level ?? 1) <= c.level).map((f) => ({ f, cls: c })));
  if (!rows.length) return null;
  const taken = new Set(draft.data.optionalFeatures);
  return (
    <Card title="Optional class features (Tasha's)">
      <div className="space-y-1.5">
        {rows.map(({ f, cls }) => {
          const replaces = f.replaces ? content.classes.get(cls.id)?.features.find((x) => x.id === f.replaces)?.name : undefined;
          return (
            <Disclosure key={f.id} summary={
              <span className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-accent-solid" disabled={readOnly} checked={taken.has(f.id)} onClick={(e) => e.stopPropagation()}
                  onChange={(e) => set((d) => ({ ...d, optionalFeatures: e.target.checked ? [...d.optionalFeatures, f.id] : d.optionalFeatures.filter((x) => x !== f.id) }))} />
                <span className="font-medium">{f.name}</span><Badge>{cls.name} {f.level ?? 1}</Badge>
                {replaces && <span className="text-xs text-subtle">replaces {replaces}</span>}
              </span>
            }>
              <Prose text={f.text} /><Source source={f.source} />
            </Disclosure>
          );
        })}
      </div>
    </Card>
  );
}

export default function StepChoices(p: StepProps) {
  return (
    <>
      <Card title="Features & choices"><ChoiceList {...p} /></Card>
      <OptionalFeatures {...p} />
    </>
  );
}
