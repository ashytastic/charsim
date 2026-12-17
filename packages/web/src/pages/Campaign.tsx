import { Link, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase, must } from "../lib/supabase";
import { useAuth, useMyCampaigns } from "../lib/auth";
import { Badge, Card, ErrorText, Spinner } from "../components/ui";

/** Campaign home: party list. Character building arrives in Milestone 3. */
export default function Campaign() {
  const { id = "" } = useParams();
  const { session } = useAuth();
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
    queryFn: async () => must(await supabase.from("characters").select("id, owner_id, name, archived_at, updated_at").eq("campaign_id", id).order("name")),
  });

  if (mine.isLoading) return <Spinner />;
  if (!membership) return <Card><p className="text-sm">You're not a member of this campaign. <Link className="text-red-800 underline" to="/">Back to your campaigns</Link></p></Card>;
  const isDm = membership.role === "dm";
  const me = session!.user.id;

  return (
    <>
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-bold">{membership.campaign.name}</h1>
        <Badge tone={isDm ? "red" : "stone"}>{isDm ? "You are the DM" : "Player"}</Badge>
      </div>
      <Card title="Party">
        {members.isLoading ? <Spinner /> : (
          <ul className="divide-y divide-stone-100">
            {(members.data ?? []).map((m) => {
              const chars = (characters.data ?? []).filter((c) => c.owner_id === m.user_id);
              return (
                <li key={m.user_id} className="py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{m.profile?.display_name || "Unnamed"}{m.user_id === me && " (you)"}</span>
                    {m.role === "dm" && <Badge tone="red">DM</Badge>}
                  </div>
                  {chars.length > 0 && (
                    <ul className="mt-1 ml-4 text-sm text-stone-600">
                      {chars.map((c) => <li key={c.id}>{c.name || "Unnamed character"} {c.archived_at && <Badge tone="amber">Archived</Badge>}</li>)}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <ErrorText error={members.error ?? characters.error} />
      </Card>
      <Card title="Characters">
        <p className="text-sm text-stone-600">The character builder is coming next. {isDm ? "As DM you'll see and manage every character in the party here." : "Your characters for this campaign will appear here."}</p>
      </Card>
    </>
  );
}
