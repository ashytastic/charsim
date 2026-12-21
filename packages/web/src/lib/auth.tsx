import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, must, type Tables, type CampaignRole } from "./supabase";

type AuthState = { session: Session | null; loading: boolean };
const AuthContext = createContext<AuthState>({ session: null, loading: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ session: null, loading: true });
  const qc = useQueryClient();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, loading: false }));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setState({ session, loading: false });
      qc.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export function useProfile() {
  const { session } = useAuth();
  const uid = session?.user.id;
  return useQuery({
    queryKey: ["profile", uid],
    enabled: !!uid,
    queryFn: async (): Promise<Tables<"profiles">> =>
      must(await supabase.from("profiles").select("*").eq("id", uid!).single()),
  });
}

export type Membership = { role: CampaignRole; campaign: Tables<"campaigns"> };

/** The caller's active memberships in live campaigns (RLS only returns campaigns they can see). */
export function useMyCampaigns() {
  const { session } = useAuth();
  const uid = session?.user.id;
  return useQuery({
    queryKey: ["my-campaigns", uid],
    enabled: !!uid,
    queryFn: async (): Promise<Membership[]> => {
      const rows = must(
        await supabase.from("campaign_members").select("role, campaign:campaigns(*)").eq("user_id", uid!).is("revoked_at", null),
      );
      return rows
        .filter((r): r is typeof r & { campaign: Tables<"campaigns"> } => !!r.campaign && !r.campaign.archived_at)
        .map((r) => ({ role: r.role, campaign: r.campaign }));
    },
  });
}

/**
 * Runs the campaign's table (story, fights, fate): an admin, its DM, or in assisted mode (the AI DM) any of its players.
 * Undefined while loading.
 */
export function useRunsTable(campaignId: string): boolean | undefined {
  const profile = useProfile();
  const mine = useMyCampaigns();
  if (profile.isLoading || mine.isLoading) return undefined;
  if (profile.data?.is_admin) return true;
  const m = mine.data?.find((x) => x.campaign.id === campaignId);
  if (!m) return false;
  const st = (m.campaign.settings ?? {}) as { assisted?: unknown; solo?: unknown };
  return m.role === "dm" || st.assisted === true || st.solo === true;
}
