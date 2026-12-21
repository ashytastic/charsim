import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { emptyCharacter, normalizeCharacter, normalizeSettings } from "@cs/engine";
import { supabase, must } from "../lib/supabase";
import type { Json } from "../lib/database.types";
import { useAuth, useMyCampaigns, useProfile } from "../lib/auth";
import { Badge, Button, Card, ErrorText, Spinner } from "../components/ui";

const summary = (raw: unknown) => {
  const d = normalizeCharacter(raw);
  const levels: Record<string, number> = {};
  for (const l of d.levels) levels[l.class] = (levels[l.class] ?? 0) + 1;
  const cls = Object.entries(levels).map(([c, n]) => `${c[0]!.toUpperCase()}${c.slice(1)} ${n}`).join(" / ");
  return { text: cls || "No class yet", complete: !!d.complete };
};

/** Campaign home: party and characters. */
export default function Campaign() {
  const { id = "" } = useParams();
  const { session } = useAuth();
  const profile = useProfile();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const mine = useMyCampaigns();
  const membership = mine.data?.find((m) => m.campaign.id === id);
  const members = useQuery({
    queryKey: ["members", id],
    enabled: !!membership,
    queryFn: async () =>
      must(await supabase.from("campaign_members").select("user_id, role, revoked_at, profile:profiles(display_name)").eq("campaign_id", id).is("revoked_at", null)),
  });
  const characters = useQuery({
    queryKey: ["characters", id],
    enabled: !!membership,
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at, data").eq("campaign_id", id).order("name")),
  });
  const create = useMutation({
    mutationFn: async () => {
      const settings = normalizeSettings(membership?.campaign.settings);
      const data = emptyCharacter();
      const method = settings.abilityMethods[0]!;
      data.abilities = { method, base: method === "point-buy" || method === "manual" ? data.abilities.base : { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } };
      return must(await supabase.from("characters").insert({ campaign_id: id, name: "New character", data: data as unknown as NonNullable<Json> }).select("id").single());
    },
    onSuccess: (row) => { qc.invalidateQueries({ queryKey: ["characters", id] }); navigate(`/character/${row.id}/build`); },
  });
  // a player's own character, drafts too (archived ones stay: the fate system keeps them)
  const remove = useMutation({
    mutationFn: async (cid: string) => { const { error } = await supabase.from("characters").delete().eq("id", cid); if (error) throw new Error(error.message); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["characters", id] }),
  });

  if (mine.isLoading) return <Spinner />;
  if (!membership) return <Card><p className="text-sm">You're not a member of this campaign. <Link className="text-accent underline" to="/">Back to your campaigns</Link></p></Card>;
  const isDm = membership.role === "dm";
  const me = session!.user.id;
  const myChars = (characters.data ?? []).filter((c) => c.owner_id === me);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">{membership.campaign.name}</h1>
        <Badge tone={isDm ? "red" : "stone"}>{isDm ? "You are the DM" : "Player"}</Badge>
        <span className="ml-auto flex gap-4 text-sm">
          {normalizeSettings(membership.campaign.settings).assisted && <>
            <Link to={`/campaign/${id}/play`} className="font-semibold text-accent hover:underline">Play</Link>
            {!isDm && !profile.data?.is_admin && <Link to={`/campaign/${id}/fate`} className="text-accent hover:underline">Fate</Link>}
          </>}
          <Link to={`/campaign/${id}/maps`} className="text-accent hover:underline">Maps</Link>
        {(isDm || profile.data?.is_admin) && (
          <>
            <Link to={`/campaign/${id}/encounters`} className="text-accent hover:underline">Encounters</Link>
            <Link to={`/campaign/${id}/cockpit`} className="text-accent hover:underline">Cockpit</Link>
            <Link to={`/campaign/${id}/fate`} className="text-accent hover:underline">Fate</Link>
            <Link to={`/campaign/${id}/homebrew`} className="text-accent hover:underline">Homebrew items</Link>
            <Link to={`/campaign/${id}/settings`} className="text-accent hover:underline">Campaign settings</Link>
          </>
        )}
        </span>
      </div>

      <Card title="Your characters" actions={<span className="flex gap-2"><Button variant="secondary" onClick={() => navigate(`/campaign/${id}/random`)}>Random character</Button><Button onClick={() => create.mutate()} disabled={create.isPending}>New character</Button></span>}>
        {characters.isLoading ? <Spinner /> : myChars.length === 0 ? <p className="text-sm text-muted">You don't have a character here yet.</p> : (
          <ul className="divide-y divide-line">
            {myChars.map((c) => {
              const s = summary(c.data);
              return (
                <li key={c.id} className="flex items-center gap-2">
                  <Link to={s.complete ? `/character/${c.id}` : `/character/${c.id}/build`} className="flex min-w-0 flex-1 items-center gap-2 py-2 hover:text-accent">
                    <span className="font-medium">{c.name}</span>
                    <span className="text-sm text-muted">{s.text}</span>
                    {!s.complete && <Badge tone="amber">Draft</Badge>}
                  </Link>
                  {!c.archived_at && (
                    <Button variant="ghost" className="px-2 py-0.5 text-xs text-subtle hover:text-red-700 dark:hover:text-red-400" aria-label={`Delete ${c.name}`} disabled={remove.isPending}
                      onClick={() => { if (confirm(`Delete ${c.name}${s.complete ? "" : " (draft)"}? This can't be undone.`)) remove.mutate(c.id); }}>Delete</Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <ErrorText error={create.error ?? remove.error ?? characters.error} />
      </Card>

      <Card title="Party">
        {members.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-line">
            {(members.data ?? []).map((m) => {
              const chars = (characters.data ?? []).filter((c) => c.owner_id === m.user_id);
              return (
                <li key={m.user_id} className="py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{m.profile?.display_name || "Unnamed"}{m.user_id === me && " (you)"}</span>
                    {m.role === "dm" && <Badge tone="red">DM</Badge>}
                  </div>
                  {chars.length > 0 && (
                    <ul className="mt-1 ml-4 space-y-0.5 text-sm">
                      {chars.map((c) => (
                        <li key={c.id}>
                          <Link to={`/character/${c.id}${(c.data as { complete?: boolean } | null)?.complete && !c.archived_at ? "/play" : ""}`} className="text-ink-2 hover:text-accent">{c.name}</Link>{" "}
                          <span className="text-xs text-subtle">{summary(c.data).text}</span>{" "}
                          {c.archived_at && <Badge tone="amber">Archived</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {!isDm && <p className="mt-2 text-xs text-subtle">Only the DM sees everyone's characters.</p>}
        <ErrorText error={members.error} />
      </Card>
    </>
  );
}
