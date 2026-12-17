import { SPELL_LEVEL_NAMES, spellOptions, type Caster } from "@dnd/engine";
import { Badge, Card, PickList } from "../../components/ui";
import { SpellCard } from "../../components/SpellCard";
import type { StepProps } from "./types";

export default function StepSpells(p: StepProps) {
  const { derived, content } = p;
  if (!derived.casters.length && !derived.innateSpells.length) {
    return <Card title="Spells"><p className="text-sm text-muted">This character doesn't cast spells (yet).</p></Card>;
  }
  return (
    <>
      {derived.casters.map((c) => <CasterSpells key={c.id} caster={c} {...p} />)}
      {derived.innateSpells.length > 0 && (
        <Card title="Other spells">
          <ul className="space-y-1 text-sm">
            {derived.innateSpells.map((s, i) => (
              <li key={i}><span className="font-medium">{content.name("spell", s.spell)}</span> <span className="text-xs text-subtle">{s.origin} · {s.usage.replace(/-/g, " ")}{s.recharge ? `, ${s.recharge.replace(/-/g, " ")}` : ""}</span></li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function CasterSpells({ caster: c, draft, set, content, readOnly }: StepProps & { caster: Caster }) {
  const chosen = draft.data.spells[c.id] ?? { known: [], prepared: [] };
  const all = spellOptions(c, content);
  const cantrips = all.filter((s) => s.level === 0);
  const leveled = all.filter((s) => s.level > 0);
  const knownCantrips = chosen.known.filter((id) => content.spells.get(id)?.level === 0);
  const knownLeveled = chosen.known.filter((id) => (content.spells.get(id)?.level ?? 0) > 0);
  const save = (known: string[], prepared = chosen.prepared) =>
    set((d) => ({ ...d, spells: { ...d.spells, [c.id]: { known, prepared: prepared.filter((id) => c.preparation === "prepared" || known.includes(id)) } } }));
  const opt = (s: (typeof all)[number]) => ({ id: s.id, name: s.name, hint: `${s.level ? SPELL_LEVEL_NAMES[s.level] : "cantrip"} · ${s.school}${s.ritual ? " · ritual" : ""}${s.duration.concentration ? " · C" : ""}` });
  const detail = (id: string) => { const s = content.spells.get(id); return s ? <SpellCard spell={s} /> : null; };
  const leveledMax = c.preparation === "known" ? c.known ?? 0 : c.preparation === "spellbook" ? Math.max(c.spellbookMin ?? 0, knownLeveled.length) + 50 : 0;

  return (
    <Card title={`${c.name} spells`} actions={<span className="text-sm text-muted">Save DC {c.dc} · attack +{c.attack}</span>}>
      <div className="space-y-4">
        {c.cantrips > 0 && (
          <section className="space-y-2">
            <h3 className="font-semibold">Cantrips <Badge tone={knownCantrips.length === c.cantrips ? "green" : "amber"}>{knownCantrips.length} / {c.cantrips}</Badge></h3>
            <PickList options={cantrips.map(opt)} selected={knownCantrips} max={c.cantrips} readOnly={readOnly} search renderDetail={detail}
              onChange={(v) => save([...v, ...knownLeveled])} />
          </section>
        )}
        {c.preparation !== "prepared" && (
          <section className="space-y-2">
            <h3 className="font-semibold">
              {c.preparation === "spellbook" ? "Spellbook" : "Spells known"}{" "}
              <Badge tone={(c.preparation === "known" ? knownLeveled.length === c.known : knownLeveled.length >= (c.spellbookMin ?? 0)) ? "green" : "amber"}>
                {knownLeveled.length} / {c.preparation === "known" ? c.known : `${c.spellbookMin} at least`}
              </Badge>
            </h3>
            <p className="text-xs text-subtle">Up to {SPELL_LEVEL_NAMES[c.maxSpellLevel]?.toLowerCase()} spells.{c.preparation === "spellbook" ? " Spells you copy later from scrolls or books can be added beyond this number." : ""}</p>
            <PickList options={leveled.map(opt)} selected={knownLeveled} max={leveledMax} readOnly={readOnly} search renderDetail={detail}
              onChange={(v) => save([...knownCantrips, ...v])} />
          </section>
        )}
        {c.prepared !== undefined && (
          <section className="space-y-2">
            <h3 className="font-semibold">Prepared spells <Badge tone={chosen.prepared.length <= c.prepared ? "green" : "red"}>{chosen.prepared.length} / {c.prepared}</Badge></h3>
            <p className="text-xs text-subtle">You can change these after each long rest.{c.preparation === "spellbook" ? " Prepare from your spellbook." : ""}</p>
            <PickList options={(c.preparation === "spellbook" ? leveled.filter((s) => knownLeveled.includes(s.id)) : leveled).map(opt)} selected={chosen.prepared} max={c.prepared}
              readOnly={readOnly} search renderDetail={detail} onChange={(v) => save(chosen.known, v)} />
          </section>
        )}
      </div>
    </Card>
  );
}
