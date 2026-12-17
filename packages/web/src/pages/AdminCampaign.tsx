import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, must, formatCode, type CampaignRole } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useAdminGuard } from "./Admin";
import { Badge, Button, Card, ErrorText, Field, Spinner } from "../components/ui";

const when = (t: string) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function AdminCampaign() {
  const guard = useAdminGuard();
  const { id = "" } = useParams();
  const { session } = useAuth();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries();

  const campaign = useQuery({
    queryKey: ["campaign", id],
    queryFn: async () => must(await supabase.from("campaigns").select("*").eq("id", id).single()),
  });
  const members = useQuery({
    queryKey: ["members", id],
    queryFn: async () =>
      must(await supabase.from("campaign_members").select("*, profile:profiles(display_name)").eq("campaign_id", id).order("joined_at")),
  });
  const characters = useQuery({
    queryKey: ["characters", id],
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at").eq("campaign_id", id)),
  });
  const codes = useQuery({
    queryKey: ["codes", id],
    queryFn: async () =>
      must(await supabase.from("license_codes").select("*, redeemer:profiles(display_name)").eq("campaign_id", id).order("created_at", { ascending: false })),
  });

  const act = useMutation({
    mutationFn: async (fn: () => PromiseLike<{ error: { message: string } | null }>) => {
      const { error } = await fn();
      if (error) throw new Error(error.message);
    },
    onSuccess: refresh,
  });
  const setRole = (userId: string, role: CampaignRole) =>
    act.mutate(() => supabase.from("campaign_members").update({ role }).eq("campaign_id", id).eq("user_id", userId));
  const setRevoked = (userId: string, revoked: boolean) =>
    act.mutate(() => supabase.from("campaign_members").update({ revoked_at: revoked ? new Date().toISOString() : null }).eq("campaign_id", id).eq("user_id", userId));

  const [note, setNote] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (guard.node) return guard.node;
  if (campaign.isLoading) return <Spinner />;
  if (!campaign.data) return <ErrorText error={campaign.error ?? "Campaign not found"} />;
  const c = campaign.data;
  const me = session!.user.id;
  const iAmMember = members.data?.some((m) => m.user_id === me && !m.revoked_at);
  const charCount = (uid: string) => (characters.data ?? []).filter((x) => x.owner_id === uid).length;

  const codeStatus = (k: { redeemed_at: string | null; revoked_at: string | null; expires_at: string; redeemer: { display_name: string } | null }) =>
    k.redeemed_at ? <Badge tone="green">Used by {k.redeemer?.display_name || "someone"}</Badge>
    : k.revoked_at ? <Badge>Revoked</Badge>
    : new Date(k.expires_at) < new Date() ? <Badge tone="amber">Expired</Badge>
    : <Badge tone="red">Unused · expires {when(k.expires_at)}</Badge>;

  return (
    <>
      <p className="text-sm"><Link to="/admin" className="text-stone-500 hover:underline">← All campaigns</Link></p>
      <Card
        title={newName === null ? <>{c.name} {c.archived_at && <Badge>Archived</Badge>}</> : undefined}
        actions={newName === null && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setNewName(c.name)}>Rename</Button>
            <Button variant="secondary" onClick={() => act.mutate(() => supabase.from("campaigns").update({ archived_at: c.archived_at ? null : new Date().toISOString() }).eq("id", id))}>
              {c.archived_at ? "Unarchive" : "Archive"}
            </Button>
            {!iAmMember && <Button onClick={() => act.mutate(() => supabase.from("campaign_members").upsert({ campaign_id: id, user_id: me, role: "dm", revoked_at: null }))}>Join as DM</Button>}
          </div>
        )}
      >
        {newName !== null && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); act.mutate(() => supabase.from("campaigns").update({ name: newName.trim() }).eq("id", id)); setNewName(null); }}>
            <div className="min-w-48 flex-1"><Field label="Campaign name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={100} required /></div>
            <Button type="submit" className="py-2">Save</Button>
            <Button type="button" variant="ghost" className="py-2" onClick={() => setNewName(null)}>Cancel</Button>
          </form>
        )}
        {c.archived_at && <p className="text-sm text-stone-600">Archived campaigns are hidden from their members, and members lose access unless they belong to another campaign.</p>}
        <ErrorText error={act.error} />
      </Card>

      <Card title="Members">
        {members.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-stone-100">
            {(members.data ?? []).map((m) => (
              <li key={m.user_id} className="flex flex-wrap items-center gap-2 py-2">
                <span className={`font-medium ${m.revoked_at ? "text-stone-400 line-through" : ""}`}>{m.profile?.display_name || "Unnamed"}</span>
                <Badge tone={m.role === "dm" ? "red" : "stone"}>{m.role === "dm" ? "DM" : "Player"}</Badge>
                {m.revoked_at && <Badge tone="amber">Revoked {when(m.revoked_at)}</Badge>}
                <span className="text-xs text-stone-500">{charCount(m.user_id)} character(s)</span>
                <span className="ml-auto flex gap-2">
                  {!m.revoked_at && (m.role === "dm"
                    ? <Button variant="secondary" onClick={() => setRole(m.user_id, "player")}>Make player</Button>
                    : <Button variant="secondary" onClick={() => setRole(m.user_id, "dm")}>Make DM</Button>)}
                  {m.revoked_at
                    ? <Button variant="secondary" onClick={() => setRevoked(m.user_id, false)}>Restore</Button>
                    : <Button variant="danger" onClick={() => { if (confirm(`Revoke ${m.profile?.display_name || "this member"}? Their characters in this campaign will be archived (restorable).`)) setRevoked(m.user_id, true); }}>Revoke</Button>}
                </span>
              </li>
            ))}
            {members.data?.length === 0 && <li className="py-2 text-sm text-stone-500">No members yet. Generate a licence code below and send it to a player.</li>}
          </ul>
        )}
        <ErrorText error={members.error} />
      </Card>

      <Card title="Licence codes">
        <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          act.mutate(() => supabase.from("license_codes").insert({ campaign_id: id, note: note.trim() || null }));
          setNote("");
        }}>
          <div className="min-w-48 flex-1"><Field label="Note (optional)" placeholder="Who is this code for?" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></div>
          <Button type="submit" disabled={!!c.archived_at} className="py-2">Generate code</Button>
        </form>
        <p className="mb-2 text-xs text-stone-500">Each code works once and expires after 14 days.</p>
        {codes.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-stone-100">
            {(codes.data ?? []).map((k) => {
              const open = !k.redeemed_at && !k.revoked_at && new Date(k.expires_at) >= new Date();
              return (
                <li key={k.code} className="flex flex-wrap items-center gap-2 py-2">
                  <code className={`font-mono tracking-wider ${open ? "" : "text-stone-400"}`}>{formatCode(k.code)}</code>
                  {codeStatus(k)}
                  {k.note && <span className="text-sm text-stone-600">{k.note}</span>}
                  {open && (
                    <span className="ml-auto flex gap-2">
                      <Button variant="secondary" onClick={() => { navigator.clipboard.writeText(formatCode(k.code)); setCopied(k.code); }}>{copied === k.code ? "Copied" : "Copy"}</Button>
                      <Button variant="danger" onClick={() => act.mutate(() => supabase.from("license_codes").update({ revoked_at: new Date().toISOString() }).eq("code", k.code))}>Revoke</Button>
                    </span>
                  )}
                </li>
              );
            })}
            {codes.data?.length === 0 && <li className="py-2 text-sm text-stone-500">No codes yet.</li>}
          </ul>
        )}
        <ErrorText error={codes.error} />
      </Card>
    </>
  );
}
