import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useMyCampaigns, useProfile } from "../lib/auth";
import { Badge, Button, Card, ErrorText, Field, Spinner } from "../components/ui";

export function RedeemCard({ first }: { first: boolean }) {
  const [code, setCode] = useState("");
  const qc = useQueryClient();
  const navigate = useNavigate();
  const redeem = useMutation({
    mutationFn: async (c: string) => {
      const { data, error } = await supabase.rpc("redeem_license", { p_code: c });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: async (campaignId) => {
      setCode("");
      await qc.invalidateQueries();
      navigate(`/campaign/${campaignId}`);
    },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); redeem.mutate(code); };
  return (
    <Card title={first ? "Join your first campaign" : "Join another campaign"}>
      {first && <p className="mb-3 text-sm text-stone-600">Enter the licence code your admin gave you. Codes work once and expire after 14 days.</p>}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <Field label="Licence code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXXX-XXXXX"
            autoComplete="off" spellCheck={false} required className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 font-mono tracking-wider" />
        </div>
        <Button type="submit" disabled={redeem.isPending || !code.trim()} className="py-2">{redeem.isPending ? "Checking…" : "Redeem"}</Button>
      </form>
      <div className="mt-2"><ErrorText error={redeem.error} /></div>
    </Card>
  );
}

export default function Home() {
  const profile = useProfile();
  const mine = useMyCampaigns();
  if (mine.isLoading || profile.isLoading) return <Spinner />;
  const list = mine.data ?? [];
  return (
    <>
      {profile.data?.is_admin && list.length === 0 && (
        <Card title="Welcome, admin">
          <p className="text-sm text-stone-600">Create a campaign and licence codes for your players in the <Link className="text-red-800 underline" to="/admin">Admin</Link> area.</p>
        </Card>
      )}
      {list.length > 0 && (
        <Card title="Your campaigns">
          <ul className="divide-y divide-stone-100">
            {list.map(({ campaign, role }) => (
              <li key={campaign.id}>
                <Link to={`/campaign/${campaign.id}`} className="flex items-center justify-between py-2 hover:text-red-800">
                  <span className="font-medium">{campaign.name}</span>
                  <Badge tone={role === "dm" ? "red" : "stone"}>{role === "dm" ? "DM" : "Player"}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ErrorText error={mine.error} />
      <RedeemCard first={list.length === 0 && !profile.data?.is_admin} />
    </>
  );
}
