import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { derive, type CharacterData, type Derived } from "@dnd/engine";
import { useAuth, useMyCampaigns, useProfile } from "../../lib/auth";
import { useCharacter, useCharacterDraft, type SaveState } from "../../lib/characters";
import { useCampaignContent } from "../../lib/content";
import { Badge, Button, Card, ErrorText, Spinner } from "../../components/ui";
import { Summary } from "../../components/Summary";
import StepRace from "./StepRace";
import StepClass from "./StepClass";
import StepAbilities from "./StepAbilities";
import StepBackground from "./StepBackground";
import StepChoices from "./StepChoices";
import StepSpells from "./StepSpells";
import StepEquipment from "./StepEquipment";
import StepDetails from "./StepDetails";
import type { StepProps } from "./types";

type StepId = "race" | "class" | "abilities" | "background" | "features" | "spells" | "equipment" | "details" | "review";

const STEPS: { id: StepId; name: string; done: (d: Derived, ch: CharacterData, name: string) => boolean }[] = [
  { id: "race", name: "Race", done: (d) => !d.issues.some((i) => /Choose a race|subrace/.test(i)) },
  { id: "class", name: "Class", done: (d) => d.classes.length > 0 && !d.issues.some((i) => /^Choose a .* for /.test(i)) },
  { id: "abilities", name: "Abilities", done: (d) => !d.issues.some((i) => /^(Point buy|Standard array)|ability score method/.test(i)) && !d.choices.some((c) => (c.kind === "custom-origin" || (c.kind === "ability" && c.level === 1)) && c.selected.length < c.count) },
  { id: "background", name: "Background", done: (d) => !!d.background },
  { id: "features", name: "Features", done: (d) => d.choices.every((c) => (c.kind === "asi" ? c.selected.length === 2 || c.selected[0]?.startsWith("feat:") : c.selected.length >= Math.min(c.count, c.options.filter((o) => !o.disabled).length || c.count))) },
  { id: "spells", name: "Spells", done: (d) => !d.issues.some((i) => /cantrip|spells? known|more spell|spellbook|prepared spells/.test(i)) },
  { id: "equipment", name: "Equipment", done: (_d, ch) => !!ch.equipment.applied },
  { id: "details", name: "Details", done: (_d, _ch, name) => !!name.trim() && name.trim() !== "New character" },
  { id: "review", name: "Review", done: (d, ch) => d.issues.length === 0 && !!ch.equipment.applied && !!ch.complete },
];

export function SaveIndicator({ state, error }: { state: SaveState; error: string | null }) {
  if (state === "error") return <Badge tone="red">Not saved: {error}</Badge>;
  if (state === "saving" || state === "dirty") return <span className="text-xs text-subtle">Saving…</span>;
  return <span className="text-xs text-subtle">All changes saved</span>;
}

export default function Builder() {
  const { id = "" } = useParams();
  const { session } = useAuth();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const navigate = useNavigate();
  const row = useCharacter(id);
  const role = mine.data?.find((m) => m.campaign.id === row.data?.campaign_id)?.role;
  const canEdit = !!row.data && !row.data.archived_at && (row.data.owner_id === session?.user.id || role === "dm" || !!profile.data?.is_admin);
  const { draft, update, state, error, flush } = useCharacterDraft(row.data, !canEdit);
  const { content, settings, isLoading, error: contentError } = useCampaignContent(row.data?.campaign);
  // ?step=review opens a step directly (the random generator sends a finished draft there)
  const [step, setStep] = useState<StepId>(() => (STEPS.find((s) => s.id === new URLSearchParams(location.search).get("step"))?.id ?? "race") as StepId);

  const derived = useMemo(() => (draft && content ? derive(draft.data, content) : undefined), [draft, content]);

  if (row.isLoading || isLoading || profile.isLoading) return <Spinner />;
  if (row.error) return <ErrorText error={row.error} />;
  if (contentError) return <ErrorText error={contentError} />;
  if (!draft || !content || !derived || !row.data) return <Spinner />;

  const props: StepProps = {
    draft, content, settings, derived, readOnly: !canEdit,
    set: (fn) => update((d) => ({ ...d, data: fn(d.data) })),
    setName: (name) => update((d) => ({ ...d, name })),
  };
  const idx = STEPS.findIndex((s) => s.id === step);
  const hasSpells = derived.casters.length > 0 || derived.innateSpells.length > 0;
  const steps = STEPS.filter((s) => s.id !== "spells" || hasSpells);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/campaign/${row.data.campaign_id}`} className="text-sm text-subtle hover:underline">← {row.data.campaign?.name ?? "Campaign"}</Link>
        <h1 className="w-full text-2xl font-semibold">{draft.name || "Unnamed"}</h1>
        <span className="text-sm text-muted">
          {[derived.race?.name, derived.classes.map((c) => `${c.name} ${c.level}`).join(" / "), derived.background?.name].filter(Boolean).join(" · ") || "New character"}
        </span>
        <span className="ml-auto">{canEdit ? <SaveIndicator state={state} error={error} /> : <Badge tone="amber">{row.data.archived_at ? "Archived (read-only)" : "Read-only"}</Badge>}</span>
      </div>

      <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1" aria-label="Builder steps">
        {steps.map((s, i) => {
          const done = s.done(derived, draft.data, draft.name);
          return (
            <button key={s.id} type="button" onClick={() => setStep(s.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${step === s.id ? "bg-raised-2 font-medium" : "text-muted hover:bg-raised"}`}>
              <span className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs leading-none ${done ? "bg-green-600 text-white dark:bg-green-700" : "border border-muted"}`}>{done ? "✓" : i + 1}</span>
              {s.name}
            </button>
          );
        })}
      </nav>

      {step === "race" && <StepRace {...props} />}
      {step === "class" && <StepClass {...props} />}
      {step === "abilities" && <StepAbilities {...props} />}
      {step === "background" && <StepBackground {...props} />}
      {step === "features" && <StepChoices {...props} />}
      {step === "spells" && <StepSpells {...props} />}
      {step === "equipment" && <StepEquipment {...props} />}
      {step === "details" && <StepDetails {...props} />}
      {step === "review" && (
        <>
          <Card title={derived.issues.length ? "Still to do" : "Ready"}>
            {derived.issues.length ? (
              <ul className="list-disc space-y-0.5 pl-5 text-sm">{derived.issues.map((i) => <li key={i}>{i}</li>)}</ul>
            ) : <p className="text-sm">Everything checks out.</p>}
            {!draft.data.equipment.applied && <p className="mt-2 text-sm text-muted">Starting equipment hasn't been added to the inventory yet.</p>}
            {canEdit && (
              <div className="mt-3 flex gap-2">
                <Button disabled={derived.issues.length > 0} onClick={async () => { props.set((d) => ({ ...d, complete: true })); await flush(); navigate(`/character/${id}`); }}>
                  {draft.data.complete ? "Save and view" : "Finish character"}
                </Button>
                {derived.issues.length > 0 && <Button variant="secondary" onClick={async () => { await flush(); navigate(`/character/${id}`); }}>Save as draft</Button>}
              </div>
            )}
          </Card>
          <Summary d={derived} content={content} data={draft.data} />
        </>
      )}

      <div className="flex justify-between">
        <Button variant="secondary" disabled={idx <= 0} onClick={() => setStep(steps[Math.max(0, steps.findIndex((s) => s.id === step) - 1)]!.id)}>Back</Button>
        {step !== "review" && <Button onClick={() => setStep(steps[Math.min(steps.length - 1, steps.findIndex((s) => s.id === step) + 1)]!.id)}>Next</Button>}
      </div>
    </>
  );
}
