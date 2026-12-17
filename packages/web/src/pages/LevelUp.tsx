import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { XP_FOR_LEVEL, derive, meetsMulticlass, multiclassText, normalizeCharacter, pruneChoices, type CharacterData } from "@dnd/engine";
import type { Ability } from "@dnd/schema";
import { useAuth, useMyCampaigns, useProfile } from "../lib/auth";
import { useCharacter } from "../lib/characters";
import { useCampaignContent } from "../lib/content";
import { rollDie } from "../lib/dice";
import { supabase } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { Badge, Button, Card, Disclosure, ErrorText, PickList, Prose, Source, Spinner } from "../components/ui";
import { ChoiceList, OptionalFeatures } from "./builder/StepChoices";
import StepSpells from "./builder/StepSpells";
import type { StepProps } from "./builder/types";

export default function LevelUp() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { session } = useAuth();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const row = useCharacter(id);
  const { content, settings, isLoading, error } = useCampaignContent(row.data?.campaign?.settings);
  const original = useMemo(() => normalizeCharacter(row.data?.data), [row.data?.data]);
  const [data, setData] = useState<CharacterData | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const before = useMemo(() => (content ? derive(original, content) : undefined), [original, content]);
  const after = useMemo(() => (content && data ? derive(data, content) : undefined), [data, content]);

  if (row.isLoading || isLoading) return <Spinner />;
  if (row.error || error) return <ErrorText error={row.error ?? error} />;
  if (!row.data || !content || !before) return <Spinner />;
  const ch = row.data;
  const role = mine.data?.find((m) => m.campaign.id === ch.campaign_id)?.role;
  const canEdit = !ch.archived_at && (ch.owner_id === session?.user.id || role === "dm" || !!profile.data?.is_admin);
  if (!canEdit) return <Card><p className="text-sm">You can't level up this character.</p></Card>;
  if (before.level >= 20) return <Card><p className="text-sm">{ch.name} is already level 20.</p></Card>;

  const newLevel = before.level + 1;
  const scores = Object.fromEntries(Object.entries(before.abilities).map(([k, v]) => [k, v.score])) as Record<Ability, number>;
  const current = before.classes.map((c) => c.id);
  const currentOk = current.every((cid) => { const c = content.classes.get(cid); return !c || meetsMulticlass(c, scores); });
  const candidates = [...content.classes.values()].sort((a, b) => a.name.localeCompare(b.name)).map((c) => {
    const has = current.includes(c.id);
    const reason = has ? undefined : !settings.multiclassing ? "multiclassing is off in this campaign" : !currentOk ? "your current class requirements aren't met" : !meetsMulticlass(c, scores) ? `needs ${multiclassText(c)}` : undefined;
    return { id: c.id, name: has ? `${c.name} ${before.classes.find((x) => x.id === c.id)!.level + 1}` : `${c.name} 1 (multiclass)`, hint: reason, disabled: !!reason };
  });
  const chosen = data?.levels[data.levels.length - 1]?.class;
  const cls = chosen ? content.classes.get(chosen) : undefined;
  const classLevel = data && chosen ? data.levels.filter((l) => l.class === chosen).length : 0;
  const hp = data?.levels[data.levels.length - 1]?.hp;
  const avg = cls ? Math.floor(cls.hitDie / 2) + 1 : 0;

  const pick = (cid: string) => setData({ ...original, levels: [...original.levels, { class: cid, hp: settings.hpMethod === "average" ? Math.floor((content.classes.get(cid)?.hitDie ?? 8) / 2) + 1 : undefined }] });
  const props: StepProps | undefined = data && after ? {
    draft: { name: ch.name, data }, content, settings, derived: after, readOnly: false,
    set: (fn) => setData((d) => (d ? fn(d) : d)), setName: () => {},
  } : undefined;
  const newFeatures = after?.features.filter((f) => f.level === newLevel) ?? [];
  const needSubclass = cls && classLevel >= cls.subclassLevel && !data?.subclasses[cls.id];
  const levelIssues = after?.issues.filter((i) => !before.issues.includes(i)) ?? [];

  const confirmLevel = async () => {
    if (!data || !after) return;
    setSaving(true);
    const toSave = pruneChoices(data, after);
    const { error } = await supabase.from("characters").update({ data: toSave as unknown as NonNullable<Json> }).eq("id", id);
    setSaving(false);
    if (error) return setSaveError(error.message);
    // hand the new version to the character page right away (it must not start from the pre-level-up copy)
    qc.setQueryData(["character", id], { ...ch, data: toSave as unknown as NonNullable<Json>, updated_at: new Date().toISOString() });
    qc.invalidateQueries({ queryKey: ["character", id] });
    qc.invalidateQueries({ queryKey: ["characters", ch.campaign_id] });
    navigate(`/character/${id}`);
  };

  return (
    <>
      <div>
        <Link to={`/character/${id}`} className="text-sm text-subtle hover:underline">← {ch.name}</Link>
        <h1 className="text-2xl font-semibold">Level {newLevel}</h1>
        {settings.advancement === "xp" && (
          <p className="text-sm text-muted">XP: {original.xp} / {XP_FOR_LEVEL[newLevel - 1]} needed. {original.xp < XP_FOR_LEVEL[newLevel - 1]! && <Badge tone="amber">Not enough XP yet — check with your DM</Badge>}</p>
        )}
      </div>

      <Card title="Class">
        <PickList options={candidates} selected={chosen ? [chosen] : []} max={1} onChange={([cid]) => cid && pick(cid)} />
        {settings.multiclassing && <p className="mt-2 text-xs text-subtle">Multiclassing needs the listed scores in both your current classes and the new one (PHB p. 163).</p>}
      </Card>

      {cls && data && after && props && (
        <>
          <Card title="Hit points">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {settings.hpMethod !== "roll" && <Button variant={hp === avg ? "primary" : "secondary"} onClick={() => props.set((d) => ({ ...d, levels: d.levels.map((l, i) => (i === d.levels.length - 1 ? { ...l, hp: avg } : l)) }))}>Take {avg}</Button>}
              {settings.hpMethod !== "average" && (hp === undefined || hp === avg)
                ? <Button variant="secondary" onClick={() => props.set((d) => ({ ...d, levels: d.levels.map((l, i) => (i === d.levels.length - 1 ? { ...l, hp: rollDie(cls.hitDie) } : l)) }))}>Roll d{cls.hitDie}</Button>
                : settings.hpMethod !== "average" && <span>Rolled <strong>{hp}</strong></span>}
              <span className="text-muted">Max HP {before.hp.max} → <strong>{after.hp.max}</strong> (includes Constitution)</span>
            </div>
          </Card>

          {needSubclass && (
            <Card title={cls.subclassTitle}>
              <PickList max={1} selected={[]} options={content.subclassesOf(cls.id).map((s) => ({ id: s.id, name: s.name, hint: s.source.book }))}
                onChange={([sid]) => sid && props.set((d) => ({ ...d, subclasses: { ...d.subclasses, [cls.id]: sid } }))}
                renderDetail={(sid) => <Prose text={content.subclasses.get(sid)?.description} />} />
            </Card>
          )}

          {newFeatures.length > 0 && (
            <Card title="New features">
              <div className="space-y-1.5">
                {newFeatures.map((f) => (
                  <Disclosure key={f.key} summary={<span className="text-sm font-medium">{f.name} <span className="text-xs text-subtle">{f.origin}</span></span>}>
                    <Prose text={f.text} /><Source source={f.source} />
                  </Disclosure>
                ))}
              </div>
            </Card>
          )}

          <Card title="Choices"><ChoiceList {...props} level={newLevel} /></Card>
          <OptionalFeatures {...props} />
          {after.casters.length > 0 && <StepSpells {...props} />}

          <Card>
            {levelIssues.length > 0 && <ul className="mb-3 list-disc space-y-0.5 pl-5 text-sm">{levelIssues.map((i) => <li key={i}>{i}</li>)}</ul>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={saving || hp === undefined || !!needSubclass || levelIssues.length > 0} onClick={confirmLevel}>Confirm level {newLevel}</Button>
              <Button variant="ghost" onClick={() => navigate(`/character/${id}`)}>Cancel</Button>
            </div>
            <ErrorText error={saveError} />
          </Card>
        </>
      )}
    </>
  );
}
