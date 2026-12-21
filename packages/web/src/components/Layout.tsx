import { Link, NavLink, Navigate, Outlet, useMatch } from "react-router";
import { supabase } from "../lib/supabase";
import { useAuth, useProfile } from "../lib/auth";
import { Button, Spinner } from "./ui";
import { ThemeToggle } from "../lib/theme";
import { HordeChip } from "./Horde";

/** Signed-in shell. Unauthenticated visitors are sent to /login. */
export default function Layout() {
  const { session, loading } = useAuth();
  const profile = useProfile();
  const wide = !!useMatch("/character/:id/play");
  if (loading) return <div className="p-6"><Spinner /></div>;
  if (!session) return <Navigate to="/login" replace />;
  const link = ({ isActive }: { isActive: boolean }) => `rounded px-2 py-1 text-sm ${isActive ? "bg-raised-2 font-medium" : "text-muted hover:bg-raised"}`;
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-4 py-2">
          <Link to="/" className="mr-2 font-bold text-accent">Campaignion</Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={link}>Campaigns</NavLink>
            {profile.data?.is_admin && <NavLink to="/admin" className={link}>Admin</NavLink>}
            <NavLink to="/account" className={link}>{profile.data?.display_name || "Account"}</NavLink>
          </nav>
          <ThemeToggle className="ml-auto" />
          <Button variant="ghost" onClick={() => supabase.auth.signOut()}>Sign out</Button>
        </div>
      </header>
      <main className={`mx-auto space-y-4 px-4 py-6 ${wide ? "max-w-[96rem]" : "max-w-4xl"}`}>
        <Outlet />
      </main>
      <HordeChip />
    </div>
  );
}
