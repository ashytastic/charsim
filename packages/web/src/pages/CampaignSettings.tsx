import { useState } from "react";
import { Link, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { describeTactics, normalizeSettings, type AbilityMethod, type CampaignSettings as Settings } from "@cs/engine";
import type { Book } from "@cs/schema";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { BOOK_NAMES, useAdventures, useAvailableBooks } from "../lib/content";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Badge, Button, Card, ErrorText, Field, Select, Spinner } from "../components/ui";

const METHODS: [AbilityMethod, string][] = [["point-buy", "Point buy"], ["standard-array", "Standard array"], ["rolled", "Rolled (4d6 drop lowest)"], ["manual", "Free entry"]];

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1 accent-accent-solid" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-subtle">{hint}</span>}</span>
    </label>
  );
}

/** A monster id as a name: "bugbear-chief" → "Bugbear chief". */
const kindName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ");

export default function CampaignSettings() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const adventures = useAdventures();
  const books = useAvailableBooks().filter((b) => !["DMG", "MM"].includes(b.toUpperCase()));
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()) });
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campaign.isLoading || profile.isLoading || mine.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const canEdit = !!profile.data?.is_admin || mine.data?.find((m) => m.campaign.id === id)?.role === "dm";
  if (!canEdit) return <Card><p className="text-sm">Only the DM or admin can change campaign settings.</p></Card>;
  const cur = s ?? normalizeSettings(campaign.data.settings);
  const set = (patch: Partial<Settings>) => { setS({ ...cur, ...patch }); setSaved(false); };
  const allBooks = cur.books.length === 0;

  const save = async () => {
    setError(null);
    const { error } = await supabase.from("campaigns").update({ settings: cur as unknown as NonNullable<Json> }).eq("id", id);
    if (error) return setError(error.message);
    setSaved(true);
    qc.invalidateQueries({ queryKey: ["campaign", id] });
    qc.invalidateQueries({ queryKey: ["my-campaigns"] });
  };

  return (
    <>
      <div>
        <Link to={`/campaign/${id}`} className="text-sm text-subtle hover:underline">← {campaign.data.name}</Link>
        <h1 className="text-2xl font-semibold">Campaign settings</h1>
        <p className="text-sm text-muted">These rules apply to every character in the campaign. Existing characters keep their choices; the builder flags anything that no longer fits.</p>
      </div>

      <Card title="Sourcebooks">
        <Toggle label="All books" checked={allBooks} onChange={(v) => set({ books: v ? [] : (books as Book[]) })} />
        {!allBooks && (
          <div className="mt-2 grid gap-1 sm:grid-cols-2">
            {books.map((b) => (
              <Toggle key={b} label={BOOK_NAMES[b] ?? b} hint={b === "PHB" ? "always on" : undefined} checked={b === "PHB" || cur.books.includes(b as Book)}
                onChange={(v) => b !== "PHB" && set({ books: v ? [...cur.books, b as Book] : cur.books.filter((x) => x !== b) })} />
            ))}
          </div>
        )}
      </Card>

      <Card title="Adventure">
        <Select label="Published adventure being played" value={cur.adventure ?? ""} onChange={(ev) => set({ adventure: ev.target.value || undefined })}>
          <option value="">None (homebrew or your own)</option>
          {(adventures.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}{a.levels ? ` (${a.levels.replace(/^Characters /, "")})` : ""}</option>)}
        </Select>
        <p className="mt-1 text-xs text-muted">Its keyed encounters and random tables appear in the encounter generator, and its maps on the Maps page.</p>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={cur.assisted} disabled={!cur.adventure} onChange={(ev) => set({ assisted: ev.target.checked })} />
          <span>
            <span className="font-medium">Assisted mode: play with the AI DM</span>
            <span className="block text-xs text-muted">Every player gets the Play page: it tells the adventure's story and offers what you can do next. Fights go on a battle map by themselves and monsters take their turns by themselves. Each player makes their own character in this campaign; hits land on it whether its sheet is open or not.{!cur.adventure ? " Pick an adventure first." : ""}</span>
          </span>
        </label>
      </Card>

      <Card title="AI writer">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={cur.horde} onChange={(ev) => set({ horde: ev.target.checked })} />
          <span>
            <span className="font-medium">Let the AI writer help</span>
            <span className="block text-xs text-muted">Uses the AI Horde, a free network of language models run by volunteers. It's slow, so the game never waits for it: the app answers first, and the writer's words show up later, marked “AI-written”. It only ever sees the state of the game (who's here, what happened), never your account or the adventure's text. Each player can add a free AI Horde key on their Account page for a faster place in its queue.</span>
          </span>
        </label>
      </Card>

      <Card title="Battle grid and monster AI">
        <Select label="Moving diagonally" value={cur.diagonals} onChange={(ev) => set({ diagonals: ev.target.value === "5-10" ? "5-10" : "5" })}>
          <option value="5">Every square 5 feet (Player's Handbook)</option>
          <option value="5-10">Alternate 5 and 10 feet (Dungeon Master's Guide variant)</option>
        </Select>
        <p className="mt-1 text-xs text-muted">Used for walking distance, reach and range on battle maps.</p>
        <div className="mt-3">
          <Select label="Monster AI leniency" value={cur.leniency} onChange={(ev) => set({ leniency: ev.target.value as typeof cur.leniency })}>
            <option value="off">Off: monsters play to win</option>
            <option value="gentle">Gentle: leave downed characters alone, spread damage instead of dropping someone, flee when beaten</option>
            <option value="kind">Kind: also hold back breath weapons and other big abilities while the party struggles</option>
          </Select>
          <p className="mt-1 text-xs text-muted">How the combat tracker's monster suggestions treat the party.</p>
          <label className="mt-2 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={cur.autoMonsters || cur.assisted} disabled={cur.assisted} onChange={(ev) => set({ autoMonsters: ev.target.checked })} />
            <span>
              <span className="font-medium">Monsters act by themselves</span>
              <span className="block text-xs text-muted">On a battle map, a monster's suggested turn is done at once: it moves, rolls, its rolls go to their targets, and the turn passes. Off, you approve every suggestion.{cur.assisted ? " Always on in Assisted mode." : ""}</span>
            </span>
          </label>
        </div>
        <div className="mt-3" aria-label="What the monster AI learned">
          <p className="text-sm font-medium">What the monster AI learned from you</p>
          {describeTactics(cur.tactics ?? {}).length || Object.keys(cur.tacticsBy ?? {}).length ? (
            <>
              {describeTactics(cur.tactics ?? {}).length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-sm text-muted">{describeTactics(cur.tactics ?? {}).map((t) => <li key={t}>Monsters {t}</li>)}</ul>
              )}
              {Object.entries(cur.tacticsBy ?? {}).filter(([, t]) => describeTactics(t).length).map(([id, t]) => (
                <div key={id} className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm text-muted" aria-label={`Learned for ${kindName(id)}`}>
                  <span className="font-medium text-ink">{kindName(id)}:</span>
                  <span>{describeTactics(t).join("; ")}</span>
                  <button type="button" className="text-xs text-subtle hover:underline" onClick={() => { const by = { ...cur.tacticsBy }; delete by[id]; set({ tacticsBy: by }); }}>forget</button>
                </div>
              ))}
              <Button variant="ghost" className="mt-1 px-2 py-0.5 text-xs" onClick={() => set({ tactics: {}, tacticsBy: {} })}>Forget everything it learned</Button>
            </>
          ) : <p className="mt-1 text-xs text-muted">Nothing yet. When you pick another option than a monster's suggestion, or dismiss one and say why, it leans a little more toward what you wanted next time: monsters of that kind most, all monsters a little.</p>}
        </div>
      </Card>

      <Card title="Character creation">
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-sm font-medium">Ability score methods</p>
            <div className="grid gap-1 sm:grid-cols-2">
              {METHODS.map(([m, label]) => (
                <Toggle key={m} label={label} checked={cur.abilityMethods.includes(m)}
                  onChange={(v) => set({ abilityMethods: v ? [...cur.abilityMethods, m] : cur.abilityMethods.filter((x) => x !== m).length ? cur.abilityMethods.filter((x) => x !== m) : cur.abilityMethods })} />
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Starting level" type="number" min={1} max={20} value={cur.startingLevel} onChange={(e) => set({ startingLevel: Math.min(20, Math.max(1, Number(e.target.value) || 1)) })} />
            <Select label="Starting equipment" value={cur.startingEquipment} onChange={(e) => set({ startingEquipment: e.target.value as Settings["startingEquipment"] })}>
              <option value="either">Player chooses</option><option value="packages">Class equipment</option><option value="gold">Starting gold</option>
            </Select>
            <Select label="Hit points per level" value={cur.hpMethod} onChange={(e) => set({ hpMethod: e.target.value as Settings["hpMethod"] })}>
              <option value="either">Player chooses</option><option value="average">Fixed (average)</option><option value="roll">Roll</option>
            </Select>
          </div>
        </div>
      </Card>

      <Card title="Optional rules">
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle label="Feats" hint="PHB p. 165: a feat instead of an Ability Score Improvement" checked={cur.feats} onChange={(v) => set({ feats: v })} />
          <Toggle label="Multiclassing" hint="PHB p. 163" checked={cur.multiclassing} onChange={(v) => set({ multiclassing: v })} />
          <Toggle label="Variant human" hint="PHB p. 31" checked={cur.variantHuman} onChange={(v) => set({ variantHuman: v })} />
          <Toggle label="Customizing your origin" hint="TCE p. 7" checked={cur.customOrigin} onChange={(v) => set({ customOrigin: v })} />
          <Toggle label="Optional class features" hint="TCE, including expanded spell lists" checked={cur.optionalClassFeatures} onChange={(v) => set({ optionalClassFeatures: v })} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Select label="Encumbrance" value={cur.encumbrance} onChange={(e) => set({ encumbrance: e.target.value as Settings["encumbrance"] })}>
            <option value="none">Off</option><option value="standard">Carrying capacity (PHB p. 176)</option><option value="variant">Variant encumbrance (PHB p. 176)</option>
          </Select>
          <Select label="Advancement" value={cur.advancement} onChange={(e) => set({ advancement: e.target.value as Settings["advancement"] })}>
            <option value="milestone">Milestone</option><option value="xp">Experience points</option>
          </Select>
        </div>
      </Card>

      <div className="flex items-center gap-2">
        <Button onClick={save}>Save settings</Button>
        {saved && <Badge tone="green">Saved</Badge>}
        <ErrorText error={error} />
      </div>
    </>
  );
}
