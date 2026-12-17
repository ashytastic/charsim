import type { Spell } from "@dnd/schema";
import { Prose, Source } from "./ui";

const ord = (n: number) => ["", "1st", "2nd", "3rd"][n] ?? `${n}th`;

export function spellLine(s: Spell) {
  return s.level === 0 ? `${s.school} cantrip` : `${ord(s.level)}-level ${s.school}${s.ritual ? " (ritual)" : ""}`;
}

export function SpellCard({ spell: s }: { spell: Spell }) {
  const time = `${s.castingTime.amount} ${s.castingTime.unit.replace("-", " ")}${s.castingTime.amount > 1 ? "s" : ""}${s.castingTime.condition ? `, ${s.castingTime.condition}` : ""}`;
  const range = s.range.kind === "ranged" ? `${s.range.distance} ${s.range.unit}` : s.range.kind + (s.range.area ? ` (${s.range.area})` : "");
  const comps = [s.components.v && "V", s.components.s && "S", s.components.m && `M (${s.components.m.text})`].filter(Boolean).join(", ");
  const d = s.duration;
  const dur = d.note ?? (d.kind === "timed" ? `${d.concentration ? "Concentration, up to " : d.upTo ? "Up to " : ""}${d.amount} ${d.unit}${(d.amount ?? 1) > 1 ? "s" : ""}` : d.kind.replace(/-/g, " "));
  return (
    <div className="space-y-2 text-sm">
      <p className="text-subtle italic">{spellLine(s)} · <Source source={s.source} /></p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="font-medium text-muted">Casting time</dt><dd>{time}</dd>
        <dt className="font-medium text-muted">Range</dt><dd className="capitalize">{range}</dd>
        <dt className="font-medium text-muted">Components</dt><dd>{comps}</dd>
        <dt className="font-medium text-muted">Duration</dt><dd className="capitalize">{dur}</dd>
      </dl>
      <Prose text={s.text} />
      {s.higherLevels && <Prose text={`At Higher Levels. ${s.higherLevels}`} />}
    </div>
  );
}
