import { Link, NavLink, Navigate, Outlet } from "react-router";
import { supabase } from "../lib/supabase";
import { useAuth, useProfile } from "../lib/auth";
import { Button, Spinner } from "./ui";

/** Signed-in shell. Unauthenticated visitors are sent to /login. */
export default function Layout() {
  const { session, loading } = useAuth();
  const profile = useProfile();
  if (loading) return <div className="p-6"><Spinner /></div>;
  if (!session) return <Navigate to="/login" replace />;
  const link = ({ isActive }: { isActive: boolean }) => `rounded px-2 py-1 text-sm ${isActive ? "bg-stone-200 font-medium" : "text-stone-600 hover:bg-stone-100"}`;
  return (
    <div className="min-h-dvh">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-4 py-2">
          <Link to="/" className="mr-2 font-bold text-red-900">DnD Character Simulator</Link>
          <nav className="flex gap-1">
            <NavLink to="/" end className={link}>Campaigns</NavLink>
            {profile.data?.is_admin && <NavLink to="/admin" className={link}>Admin</NavLink>}
            <NavLink to="/account" className={link}>{profile.data?.display_name || "Account"}</NavLink>
          </nav>
          <Button variant="ghost" className="ml-auto" onClick={() => supabase.auth.signOut()}>Sign out</Button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
