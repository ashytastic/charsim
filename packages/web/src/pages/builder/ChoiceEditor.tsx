import { useState } from "react";
import { ABILITIES, ABILITY_NAMES, type ChoiceSlot, type Content } from "@dnd/engine";
import { Badge, PickList, Prose, Select, Source } from "../../components/ui";
import { SpellCard } from "../../components/SpellCard";

/** Renders one choice slot reported by derive(). */
export function ChoiceEditor({ slot, content, readOnly, onChange }: { slot: ChoiceSlot; content: Content; readOnly: boolean; onChange: (v: string[]) => void }) {
  const done = slot.kind === "asi" ? slot.selected.length === 2 || slot.selected[0]?.startsWith("feat:") : slot.selected.length >= slot.count;
  return (
    <div className="space-y-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{slot.title}</h3>
        <span className="text-xs text-subtle">{slot.origin}</span>
        {done ? <Badge tone="green">Done</Badge> : <Badge tone="amber">{slot.kind === "asi" ? "To choose" : `Choose ${slot.count - slot.selected.length}`}</Badge>}
      </div>
      {slot.kind === "asi" ? <AsiEditor slot={slot} content={content} readOnly={readOnly} onChange={onChange} />
        : slot.kind === "custom-origin" ? <CustomOrigin slot={slot} readOnly={readOnly} onChange={onChange} />
        : (
          <PickList
            options={slot.options} selected={slot.selected} max={slot.count} readOnly={readOnly} onChange={onChange}
            search={slot.kind === "spell" || slot.kind === "feat" || slot.options.length > 12}
            renderDetail={detailFor(slot, content)}
          />
        )}
    </div>
  );
}

function detailFor(slot: ChoiceSlot, content: Content) {
  if (slot.kind === "spell") return (id: string) => { const s = content.spells.get(id); return s ? <SpellCard spell={s} /> : null; };
  if (slot.kind === "feat") return (id: string) => { const f = content.feats.get(id); return f ? <><Prose text={(f.prerequisite ? `Prerequisite: ${f.prerequisite}\n` : "") + f.text} /><Source source={f.source} /></> : null; };
  if (slot.kind === "option") return (id: string) => { const o = content.optionalFeatures.get(id); return o ? <><Prose text={(o.prerequisite ? `Prerequisite: ${o.prerequisite}\n` : "") + o.text} /><Source source={o.source} /></> : null; };
  if (slot.kind === "choice") return (id: string) => <Prose text={slot.options.find((o) => o.id === id)?.hint} />;
  return undefined;
}

function AsiEditor({ slot, content, readOnly, onChange }: { slot: ChoiceSlot; content: Content; readOnly: boolean; onChange: (v: string[]) => void }) {
  const featPicked = slot.selected[0]?.startsWith("feat:");
  const [mode, setMode] = useState<"asi" | "feat">(featPicked ? "feat" : "asi");
  const abil = slot.options.filter((o) => !o.id.startsWith("feat:"));
  const feats = slot.options.filter((o) => o.id.startsWith("feat:")).map((o) => ({ ...o, id: o.id.slice(5) }));
  return (
    <div className="space-y-2">
      {slot.allowFeat && (
        <div className="flex gap-4 text-sm">
          {(["asi", "feat"] as const).map((m) => (
            <label key={m} className="flex items-center gap-1.5">
              <input type="radio" className="accent-accent-solid" disabled={readOnly} checked={mode === m} onChange={() => { setMode(m); onChange([]); }} />
              {m === "asi" ? "Increase ability scores" : "Take a feat"}
            </label>
          ))}
        </div>
      )}
      {mode === "asi" ? (
        <div className="grid max-w-md grid-cols-2 gap-2">
          {[0, 1].map((i) => (
            <Select key={i} label={i === 0 ? "+1 to" : "and +1 to"} disabled={readOnly} value={featPicked ? "" : slot.selected[i] ?? ""}
              onChange={(e) => { const next = [...(featPicked ? [] : slot.selected)]; next[i] = e.target.value; onChange(next.filter(Boolean)); }}>
              <option value="">Choose…</option>
              {abil.map((a) => <option key={a.id} value={a.id} disabled={a.disabled}>{a.name}</option>)}
            </Select>
          ))}
          <p className="col-span-2 text-xs text-subtle">Pick the same ability twice for +2. Scores can't go above 20.</p>
        </div>
      ) : (
        <PickList options={feats} selected={featPicked ? [slot.selected[0]!.slice(5)] : []} max={1} readOnly={readOnly} search
          onChange={([id]) => onChange(id ? [`feat:${id}`] : [])}
          renderDetail={(id) => { const f = content.feats.get(id); return f ? <><Prose text={(f.prerequisite ? `Prerequisite: ${f.prerequisite}\n` : "") + f.text} /><Source source={f.source} /></> : null; }} />
      )}
    </div>
  );
}

function CustomOrigin({ slot, readOnly, onChange }: { slot: ChoiceSlot; readOnly: boolean; onChange: (v: string[]) => void }) {
  const amounts = slot.title.match(/\+\d+/g) ?? [];
  return (
    <div className="grid max-w-md grid-cols-2 gap-2">
      {amounts.map((amt, i) => (
        <Select key={i} label={`${amt} to`} disabled={readOnly} value={slot.selected[i] ?? ""}
          onChange={(e) => { const next = [...slot.selected]; next[i] = e.target.value; onChange(next); }}>
          <option value="">Choose…</option>
          {ABILITIES.map((a) => <option key={a} value={a} disabled={slot.selected.includes(a) && slot.selected[i] !== a}>{ABILITY_NAMES[a]}</option>)}
        </Select>
      ))}
    </div>
  );
}
