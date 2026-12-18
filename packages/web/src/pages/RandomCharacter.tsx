import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { bookAllowed, derive, generateCharacter, rollName, type AbilityMethod, type Generated, type LifeFact } from "@dnd/engine";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { useMyCampaigns } from "../lib/auth";
import { useCampaignContent, useTables } from "../lib/content";
import { Summary } from "../components/Summary";
import { Button, Card, ErrorText, Field, Select, Spinner } from "../components/ui";

function LifeItem({ fact }: { fact: LifeFact }) {
  return (
    <li>
      <span className="text-subtle">{fact.label}:</span> {fact.text}
      {fact.more && <ul className="list-[circle] pl-5">{fact.more.map((m, i) => <LifeItem key={i} fact={m} />)}</ul>}
    </li>
  );
}

/** Uniform [0, 1) from the browser's crypto RNG. */
const cryptoRng = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 0x100000000;

const METHOD_NAMES: Record<AbilityMethod, string> = { "point-buy": "Point buy", "standard-array": "Standard array", rolled: "Roll 4d6 (drop lowest)", manual: "Enter scores" };
const ANY = "";

/** Milestone 8: roll a complete character the campaign allows, preview it, then save it as a draft to finish in the builder. */
export default function RandomCharacter() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mine = useMyCampaigns();
  const membership = mine.data?.find((m) => m.campaign.id === id);
  const { content, settings, isLoading, error } = useCampaignContent(membership?.campaign);
  const xge = bookAllowed(settings, "XGE");
  const tables = useTables(xge);

  const [level, setLevel] = useState<number | undefined>();
  const [race, setRace] = useState(ANY);
  const [cls, setCls] = useState(ANY);
  const [background, setBackground] = useState(ANY);
  const [method, setMethod] = useState<AbilityMethod | "">("");
  const [life, setLife] = useState(true);
  const [allowEvil, setAllowEvil] = useState(false);
  const [name, setName] = useState("");
  const [result, setResult] = useState<Generated>();
  const [rollError, setRollError] = useState<unknown>();

  const lvl = level ?? settings.startingLevel;
  const sorted = <T extends { id: string; name: string }>(m: Map<string, T>) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  const derived = useMemo(() => (result && content ? derive(result.data, content) : undefined), [result, content]);

  const roll = () => {
    if (!content) return;
    try {
      setRollError(undefined);
      const g = generateCharacter(content, cryptoRng, {
        level: lvl, race: race || undefined, class: cls || undefined, background: background || undefined,
        method: method || undefined, allowEvil, lifeTables: xge && life ? tables.data : undefined,
      });
      setResult(g);
      setName(g.name ?? "");
    } catch (e) {
      setRollError(e);
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      const fallback = `${derived?.race?.name ?? ""} ${derived?.classes[0]?.name ?? ""}`.trim();
      return must(await supabase.from("characters").insert({ campaign_id: id, name: name.trim() || fallback || "Random character", data: result!.data as unknown as NonNullable<Json> }).select("id").single());
    },
    onSuccess: (row) => { qc.invalidateQueries({ queryKey: ["characters", id] }); navigate(`/character/${row.id}/build?step=review`); },
  });

  if (mine.isLoading || isLoading) return <Spinner />;
  if (!membership) return <Card><p className="text-sm">You're not a member of this campaign. <Link className="text-accent underline" to="/">Back to your campaigns</Link></p></Card>;
  if (!content) return <ErrorText error={error} />;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">Random character</h1>
        <Link to={`/campaign/${id}`} className="ml-auto text-sm text-accent hover:underline">Back to {membership.campaign.name}</Link>
      </div>

      <Card title="What to roll">
        <p className="mb-3 text-sm text-muted">Leave a field on “Any” to roll it. Everything follows this campaign's settings: allowed books, ability score methods, feats and starting equipment.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Select label="Level" value={lvl} onChange={(e) => setLevel(Number(e.target.value))}>
            {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}{n === settings.startingLevel ? " (campaign start)" : ""}</option>)}
          </Select>
          <Select label="Race" value={race} onChange={(e) => setRace(e.target.value)}>
            <option value={ANY}>Any</option>
            {sorted(content.races).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
          <Select label="Class" value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value={ANY}>Any</option>
            {sorted(content.classes).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label="Background" value={background} onChange={(e) => setBackground(e.target.value)}>
            <option value={ANY}>Any</option>
            {sorted(content.backgrounds).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select label="Ability scores" value={method} onChange={(e) => setMethod(e.target.value as AbilityMethod | "")}>
            <option value="">Any allowed method</option>
            {settings.abilityMethods.filter((m) => m !== "manual").map((m) => <option key={m} value={m}>{METHOD_NAMES[m]}</option>)}
          </Select>
        </div>
        <div className="mt-3 space-y-1 text-sm">
          {xge && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-accent-solid" checked={life} onChange={(e) => setLife(e.target.checked)} />
              Roll a life story (Xanathar's “This Is Your Life” tables) into the backstory
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-accent-solid" checked={allowEvil} onChange={(e) => setAllowEvil(e.target.checked)} />
            Allow evil ideals and alignments
          </label>
        </div>
        <div className="mt-4 flex gap-2">
          <Button onClick={roll} disabled={xge && life && tables.isLoading}>{result ? "Roll again" : "Roll a character"}</Button>
        </div>
        <ErrorText error={rollError ?? tables.error} />
      </Card>

      {result && derived && (
        <>
          <Card title="Rolled">
            <ul className="list-disc space-y-0.5 pl-5 text-sm">{result.log.map((l) => <li key={l}>{l}</li>)}</ul>
            {derived.issues.length > 0 && <p className="mt-2 text-sm text-red-600">Still to do: {derived.issues.join(" ")}</p>}
            <div className="mt-4 flex flex-wrap items-end gap-2">
              <div className="w-64"><Field label="Name" value={name} maxLength={80} placeholder={`${derived.race?.name ?? ""} ${derived.classes[0]?.name ?? ""}`.trim()} onChange={(e) => setName(e.target.value)} /></div>
              {content.names.some((n) => n.race === result.data.race.id) && (
                <Button variant="secondary" onClick={() => {
                  const g = result.data.details.gender === "Female" ? "Female" : result.data.details.gender === "Male" ? "Male" : undefined;
                  setName(rollName(content.names, result.data.race.id, cryptoRng, g, result.data.race.subrace)?.name ?? name);
                }}>New name</Button>
              )}
              <Button onClick={() => save.mutate()} disabled={save.isPending}>Keep this character</Button>
              <Button variant="secondary" onClick={roll}>Roll again</Button>
            </div>
            <p className="mt-2 text-xs text-subtle">It's saved as a draft and opens in the builder, where you can change anything before you finish it.</p>
            <ErrorText error={save.error} />
          </Card>
          <Card title="Personality">
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
              {([["Alignment", "alignment"], ["Traits", "personalityTraits"], ["Ideal", "ideals"], ["Bond", "bonds"], ["Flaw", "flaws"]] as const).map(([label, k]) => (
                <div key={k} className="contents"><dt className="text-subtle">{label}</dt><dd className="whitespace-pre-line">{result.data.details[k]}</dd></div>
              ))}
            </dl>
          </Card>
          <Summary d={derived} content={content} data={result.data} />
          {result.life && (
            <Card title="Life story" collapseKey="random-life">
              <div className="space-y-3 text-sm">
                {result.life.sections.map((sec) => (
                  <section key={sec.title}>
                    <h3 className="mb-1 font-semibold">{sec.title}</h3>
                    <ul className="list-disc space-y-0.5 pl-5">{sec.facts.map((f, i) => <LifeItem key={i} fact={f} />)}</ul>
                  </section>
                ))}
                <p className="text-xs text-subtle">Rolled on the “This Is Your Life” tables (Xanathar's Guide to Everything, pp. 61–73). It's saved in the backstory, where you can edit it.</p>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}
