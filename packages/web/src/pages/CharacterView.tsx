import { useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { derive } from "@dnd/engine";
import { useAuth, useMyCampaigns, useProfile } from "../lib/auth";
import { useCharacter, useCharacterDraft } from "../lib/characters";
import { SaveIndicator } from "./builder/Builder";
import { useCampaignContent } from "../lib/content";
import { supabase } from "../lib/supabase";
import { Badge, Button, Card, ErrorText, Spinner } from "../components/ui";
import { Summary } from "../components/Summary";

export default function CharacterView() {
  const { id = "" } = useParams();
  const { session } = useAuth();
  const profile = useProfile();
  const mine = useMyCampaigns();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const row = useCharacter(id);
  const { content, isLoading, error } = useCampaignContent(row.data?.campaign?.settings);
  const role = mine.data?.find((m) => m.campaign.id === row.data?.campaign_id)?.role;
  const canEdit = !!row.data && !row.data.archived_at && (row.data.owner_id === session?.user.id || role === "dm" || !!profile.data?.is_admin);
  const { draft, update, state, error: saveError } = useCharacterDraft(row.data, !canEdit);
  const data = draft?.data;
  const derived = useMemo(() => (content && data ? derive(data, content) : undefined), [data, content]);

  if (row.isLoading || isLoading) return <Spinner />;
  if (row.error || error) return <ErrorText error={row.error ?? error} />;
  if (!row.data || !content || !derived || !data) return <Spinner />;
  const ch = row.data;
  const isOwner = ch.owner_id === session?.user.id;
  const canDelete = !ch.archived_at && (isOwner || !!profile.data?.is_admin);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/campaign/${ch.campaign_id}`} className="text-sm text-subtle hover:underline">← {ch.campaign?.name ?? "Campaign"}</Link>
        <div className="flex w-full flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{ch.name}</h1>
          {!data.complete && <Badge tone="amber">Draft</Badge>}
          {ch.archived_at && <Badge tone="amber">Archived</Badge>}
          {canEdit && <span className="ml-auto"><SaveIndicator state={state} error={saveError} /></span>}
        </div>
        <span className="text-sm text-muted">
          Level {derived.level} · {[derived.race?.name, derived.classes.map((c) => `${c.name}${c.subclass ? ` (${c.subclass.name})` : ""} ${c.level}`).join(" / "), derived.background?.name].filter(Boolean).join(" · ")}
        </span>
        {canEdit && (
          <div className="ml-auto flex gap-2">
            {data.complete && <Button variant="secondary" onClick={() => navigate(`/character/${id}/play`)}>Living sheet (prototype)</Button>}
            <Button variant="secondary" onClick={() => navigate(`/character/${id}/build`)}>Edit</Button>
            {data.complete && derived.level < 20 && <Button onClick={() => navigate(`/character/${id}/level-up`)}>Level up</Button>}
          </div>
        )}
      </div>
      {derived.issues.length > 0 && (
        <Card title="Unfinished">
          <ul className="list-disc space-y-0.5 pl-5 text-sm">{derived.issues.map((i) => <li key={i}>{i}</li>)}</ul>
        </Card>
      )}
      <Summary d={derived} content={content} data={data} edit={canEdit ? { set: (fn) => update((x) => ({ ...x, data: fn(x.data) })) } : undefined} />
      {canDelete && (
        <div className="flex justify-end">
          <Button variant="danger" onClick={async () => {
            if (!confirm(`Delete ${ch.name}? This can't be undone.`)) return;
            const { error } = await supabase.from("characters").delete().eq("id", id);
            if (error) return alert(error.message);
            qc.invalidateQueries({ queryKey: ["characters", ch.campaign_id] });
            navigate(`/campaign/${ch.campaign_id}`);
          }}>Delete character</Button>
        </div>
      )}
    </>
  );
}
