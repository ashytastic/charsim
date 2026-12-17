import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, must } from "../lib/supabase";
import { useProfile } from "../lib/auth";
import { Badge, Button, Card, ErrorText, Field, Spinner } from "../components/ui";

export function useAdminGuard() {
  const profile = useProfile();
  if (profile.isLoading) return { node: <Spinner /> };
  if (!profile.data?.is_admin) return { node: <Navigate to="/" replace /> };
  return { node: null };
}

export default function Admin() {
  const guard = useAdminGuard();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const campaigns = useQuery({
    queryKey: ["admin-campaigns"],
    queryFn: async () =>
      must(await supabase.from("campaigns").select("*, campaign_members(count), license_codes(count)").order("created_at", { ascending: false })),
  });
  const create = useMutation({
    mutationFn: async () => must(await supabase.from("campaigns").insert({ name: name.trim() }).select().single()),
    onSuccess: () => { setName(""); qc.invalidateQueries({ queryKey: ["admin-campaigns"] }); },
  });
  if (guard.node) return guard.node;

  return (
    <>
      <Card title="New campaign">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }} className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required /></div>
          <Button type="submit" disabled={create.isPending} className="py-2">Create</Button>
        </form>
        <ErrorText error={create.error} />
      </Card>
      <Card title="Campaigns">
        {campaigns.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-stone-100">
            {(campaigns.data ?? []).map((c) => (
              <li key={c.id}>
                <Link to={`/admin/campaign/${c.id}`} className="flex items-center justify-between gap-2 py-2 hover:text-red-800">
                  <span className="font-medium">{c.name} {c.archived_at && <Badge>Archived</Badge>}</span>
                  <span className="text-sm text-stone-500">
                    {c.campaign_members[0]?.count ?? 0} members · {c.license_codes[0]?.count ?? 0} codes
                  </span>
                </Link>
              </li>
            ))}
            {campaigns.data?.length === 0 && <li className="py-2 text-sm text-stone-500">No campaigns yet.</li>}
          </ul>
        )}
        <ErrorText error={campaigns.error} />
      </Card>
    </>
  );
}
