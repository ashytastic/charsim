import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { Button, Card, ErrorText, Field } from "../components/ui";
import { ThemeToggle } from "../lib/theme";

type Mode = "sign-in" | "sign-up" | "reset";

export default function Login() {
  const { session } = useAuth();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (session) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).href;
    const res =
      mode === "sign-in" ? await supabase.auth.signInWithPassword({ email, password })
      : mode === "sign-up" ? await supabase.auth.signUp({ email, password, options: { data: { display_name: name.trim() }, emailRedirectTo: redirectTo } })
      : await supabase.auth.resetPasswordForEmail(email, { redirectTo: new URL(import.meta.env.BASE_URL + "account", window.location.origin).href });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    if (mode === "sign-up" && !("session" in res.data && res.data.session)) setNotice("Check your email for a confirmation link, then sign in.");
    if (mode === "reset") setNotice("If that address has an account, a reset link is on its way.");
  }

  const title = { "sign-in": "Sign in", "sign-up": "Create an account", reset: "Reset password" }[mode];
  return (
    <div className="mx-auto mt-16 max-w-sm px-4">
      <ThemeToggle className="fixed top-3 right-3" />
      <h1 className="mb-6 text-center text-2xl font-bold">DnD Character Simulator</h1>
      <Card title={title}>
        <form onSubmit={submit} className="space-y-3">
          {mode === "sign-up" && <Field label="Display name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoComplete="nickname" />}
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          {mode !== "reset" && (
            <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8}
              autoComplete={mode === "sign-up" ? "new-password" : "current-password"} hint={mode === "sign-up" ? "At least 8 characters." : undefined} />
          )}
          <ErrorText error={error} />
          {notice && <p className="text-sm text-green-800 dark:text-green-400">{notice}</p>}
          <Button type="submit" disabled={busy} className="w-full py-2">{busy ? "Please wait…" : title}</Button>
        </form>
        <div className="mt-4 flex justify-between text-sm">
          {mode === "sign-in" ? (
            <>
              <button className="text-accent hover:underline" onClick={() => setMode("sign-up")}>Create an account</button>
              <button className="text-muted hover:underline" onClick={() => setMode("reset")}>Forgot password?</button>
            </>
          ) : (
            <button className="text-accent hover:underline" onClick={() => setMode("sign-in")}>Back to sign in</button>
          )}
        </div>
      </Card>
      <p className="mt-4 text-center text-xs text-subtle">You'll need a licence code from your admin to join a campaign.</p>
    </div>
  );
}
