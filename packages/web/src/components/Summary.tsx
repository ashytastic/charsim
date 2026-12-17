import { ABILITIES, ABILITY_NAMES, SKILLS, SKILL_ABILITY, profName, signed, titleCase, type Content, type Derived } from "@dnd/engine";
import { Card, Disclosure, Prose, Source } from "./ui";

const Stat = ({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) => (
  <div className="rounded-md border border-line bg-surface px-3 py-2 text-center">
    <div className="text-xs text-subtle">{label}</div>
    <div className="text-xl font-semibold">{value}</div>
    {sub && <div className="text-xs text-subtle">{sub}</div>}
  </div>
);

/** Read-only overview of a derived character (builder review and character page, until the living sheet arrives). */
export function Summary({ d, content, spells }: { d: Derived; content: Content; spells: Record<string, { known: string[]; prepared: string[] }> }) {
  const list = (cat: string, ids: string[]) => ids.map((id) => profName(cat, id, content)).sort().join(", ") || "–";
  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <Stat label="Armor class" value={d.ac.value} />
        <Stat label="Hit points" value={d.hp.max} sub={Object.entries(d.hp.hitDice).map(([k, v]) => `${v}${k}`).join(" + ")} />
        <Stat label="Initiative" value={signed(d.initiative)} />
        <Stat label="Speed" value={`${d.speed.walk} ft.`} sub={Object.entries(d.speed).filter(([k]) => k !== "walk").map(([k, v]) => `${k} ${v}`).join(", ")} />
        <Stat label="Proficiency" value={signed(d.prof)} />
        <Stat label="Passive Perception" value={d.passive.perception} />
      </div>
      <p className="text-xs text-subtle">AC: {d.ac.formula}</p>

      <Card title="Abilities and saving throws">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {ABILITIES.map((a) => (
            <div key={a} className="rounded-md border border-line px-2 py-2 text-center">
              <div className="text-xs font-medium tracking-wide text-subtle uppercase">{a}</div>
              <div className="text-2xl font-semibold">{signed(d.abilities[a].mod)}</div>
              <div className="text-sm text-muted">{d.abilities[a].score}</div>
              <div className={`mt-1 text-xs ${d.abilities[a].saveProf ? "font-semibold text-accent" : "text-subtle"}`}>save {signed(d.abilities[a].save)}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Skills">
          <ul className="grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-2">
            {SKILLS.map((s) => {
              const k = d.skills[s];
              return (
                <li key={s} className="flex justify-between gap-2 py-0.5">
                  <span className={k.prof >= 1 ? "font-medium" : "text-muted"}>{k.prof === 2 ? "◆ " : k.prof === 1 ? "● " : k.prof === 0.5 ? "◐ " : "○ "}{titleCase(s)} <span className="text-xs text-subtle">{SKILL_ABILITY[s]}</span></span>
                  <span>{signed(k.bonus)}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-subtle">● proficient · ◆ expertise · ◐ half proficiency</p>
        </Card>
        <Card title="Proficiencies & languages">
          <dl className="space-y-1.5 text-sm">
            <div><dt className="inline font-medium">Armor: </dt><dd className="inline">{list("armor", d.proficiencies.armor)}</dd></div>
            <div><dt className="inline font-medium">Weapons: </dt><dd className="inline">{list("weapon", d.proficiencies.weapons)}</dd></div>
            <div><dt className="inline font-medium">Tools: </dt><dd className="inline">{list("tool", d.proficiencies.tools)}</dd></div>
            <div><dt className="inline font-medium">Languages: </dt><dd className="inline">{list("language", d.proficiencies.languages)}</dd></div>
            {Object.keys(d.senses).length > 0 && <div><dt className="inline font-medium">Senses: </dt><dd className="inline">{Object.entries(d.senses).map(([k, v]) => `${k} ${v} ft.`).join(", ")}</dd></div>}
            {d.defenses.resistances.length > 0 && <div><dt className="inline font-medium">Resistances: </dt><dd className="inline">{d.defenses.resistances.join(", ")}</dd></div>}
            {d.defenses.immunities.length > 0 && <div><dt className="inline font-medium">Immunities: </dt><dd className="inline">{d.defenses.immunities.join(", ")}</dd></div>}
            {d.defenses.conditionImmunities.length > 0 && <div><dt className="inline font-medium">Condition immunities: </dt><dd className="inline">{d.defenses.conditionImmunities.join(", ")}</dd></div>}
            {d.advantages.length > 0 && <div><dt className="inline font-medium">Advantages: </dt><dd className="inline">{d.advantages.join("; ")}</dd></div>}
          </dl>
        </Card>
      </div>

      <Card title="Attacks">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-subtle"><th className="py-1 font-medium">Name</th><th className="font-medium">To hit</th><th className="font-medium">Damage</th><th className="font-medium">Notes</th></tr></thead>
          <tbody className="divide-y divide-line">
            {d.attacks.map((a) => <tr key={a.uid}><td className="py-1.5 font-medium">{a.name}</td><td>{signed(a.bonus)}</td><td>{a.damage} {a.type}</td><td className="text-xs text-muted">{a.notes.join(", ")}</td></tr>)}
          </tbody>
        </table>
        {d.extraAttack > 1 && <p className="mt-2 text-xs text-subtle">Attack {d.extraAttack} times when you take the Attack action.</p>}
        {d.conditional.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-muted">{d.conditional.map((c, i) => <li key={i}>{c.text} — {c.origin}</li>)}</ul>
        )}
      </Card>

      {(d.resources.length > 0) && (
        <Card title="Limited uses">
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {d.resources.map((r) => <li key={r.id + r.origin}><span className="font-medium">{r.name}</span>: {r.uses}{r.die ? ` (${r.die})` : ""} <span className="text-xs text-subtle">per {r.recharge.replace(/-/g, " ")}</span></li>)}
          </ul>
        </Card>
      )}

      {(d.casters.length > 0 || d.innateSpells.length > 0) && (
        <Card title="Spellcasting">
          {d.slots.length > 0 && <p className="mb-2 text-sm">Slots: {d.slots.map((n, i) => `${n} × level ${i + 1}`).join(", ")}</p>}
          {d.pact && <p className="mb-2 text-sm">Pact Magic: {d.pact.slots} × level {d.pact.level} (short rest)</p>}
          {d.casters.map((c) => {
            const s = spells[c.id] ?? { known: [], prepared: [] };
            const names = (ids: string[]) => ids.map((id) => content.name("spell", id)).sort().join(", ") || "–";
            return (
              <div key={c.id} className="mb-2 text-sm">
                <p className="font-medium">{c.name}: {ABILITY_NAMES[c.ability]}, save DC {c.dc}, attack {signed(c.attack)}</p>
                <p className="text-muted">{c.preparation === "spellbook" ? "Spellbook" : c.preparation === "known" ? "Known" : "Cantrips"}: {names(s.known)}</p>
                {c.prepared !== undefined && <p className="text-muted">Prepared: {names(s.prepared)}</p>}
              </div>
            );
          })}
          {d.innateSpells.length > 0 && <p className="text-sm text-muted">Also: {d.innateSpells.map((s) => `${content.name("spell", s.spell)} (${s.origin})`).join(", ")}</p>}
        </Card>
      )}

      <Card title="Features & traits">
        <div className="space-y-1.5">
          {d.features.map((f) => (
            <Disclosure key={f.key} summary={<span className="text-sm"><span className="font-medium">{f.name}</span> <span className="text-xs text-subtle">{f.origin}</span></span>}>
              <Prose text={f.text} /><Source source={f.source} />
            </Disclosure>
          ))}
        </div>
      </Card>
    </>
  );
}
