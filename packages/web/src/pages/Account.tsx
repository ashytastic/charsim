import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth, useProfile } from "../lib/auth";
import { Badge, Button, Card, ErrorText, Field } from "../components/ui";
import { hordeKey, hordeGenerate, hordeUser, instructPrompt, setHordeKey, type HordeResult } from "../lib/horde";
import { AiTag } from "../components/Horde";

/** The AI writer's key (kept on this device only) and a try-out. */
function HordeCard() {
  const [key, setKey] = useState(hordeKey());
  const [saved, setSaved] = useState(hordeKey());
  const [who, setWho] = useState<{ username: string; kudos: number } | null>(null);
  const [sample, setSample] = useState<HordeResult | null>(null);
  const [busy, setBusy] = useState<"check" | "try" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (what: "check" | "try") => {
    setBusy(what); setError(null);
    try {
      if (what === "check") setWho(await hordeUser(saved));
      else { setSample(null); setSample(await hordeGenerate({ label: "Trying the AI writer", maxLength: 80, stop: ["\n\n", "###"], prompt: instructPrompt("You write short, vivid scene descriptions for a fantasy tabletop game.", "In one or two sentences, describe a quiet forest road at dusk where something seems wrong.") })); }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  return (
    <Card title="AI writer key" actions={saved ? <Badge tone="green">Key saved</Badge> : <Badge>Anonymous</Badge>}>
      <p className="text-sm text-muted">Campaigns can let the AI writer (the AI Horde, a free volunteer network) add words to the game. It works without a key, at the back of its queue. A free key from <a className="text-accent hover:underline" href="https://aihorde.net/register" target="_blank" rel="noreferrer">aihorde.net/register</a> gets you a better place. The key stays in this browser only.</p>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); setHordeKey(key); setSaved(key.trim()); setWho(null); }} className="mt-2 flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1"><Field label="AI Horde key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" placeholder="Leave empty to stay anonymous" /></div>
        <Button type="submit" className="py-2" disabled={key.trim() === saved}>Save</Button>
        <Button type="button" variant="secondary" className="py-2" disabled={!saved || !!busy} onClick={() => void go("check")}>{busy === "check" ? "Checking…" : "Check key"}</Button>
        <Button type="button" variant="ghost" className="py-2" disabled={!!busy} onClick={() => void go("try")}>{busy === "try" ? "Writing… (can take a minute)" : "Try the writer"}</Button>
      </form>
      {who && <p className="mt-2 text-sm" role="status">Key of <b>{who.username}</b> · {who.kudos.toLocaleString()} kudos</p>}
      {sample && <p className="mt-2 rounded-md border border-line bg-raised p-2 font-serif text-sm italic">{sample.text || "(no words came back)"}<AiTag model={sample.model} /> <span className="not-italic text-xs text-subtle">{sample.seconds}s</span></p>}
      {error && <ErrorText error={error} />}
    </Card>
  );
}

export default function Account() {
  const { session } = useAuth();
  const profile = useProfile();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  useEffect(() => { if (profile.data) setName(profile.data.display_name); }, [profile.data]);

  const rename = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("profiles").update({ display_name: name.trim() }).eq("id", session!.user.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["profile"] }),
  });
  const changePassword = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => setPassword(""),
  });

  return (
    <>
      <Card title="Profile" actions={profile.data?.is_admin && <Badge tone="red">Admin</Badge>}>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); rename.mutate(); }} className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="Display name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required /></div>
          <Button type="submit" disabled={rename.isPending} className="py-2">Save</Button>
        </form>
        <p className="mt-2 text-sm text-subtle">Signed in as {session?.user.email}</p>
        {rename.isSuccess && <p className="text-sm text-green-800 dark:text-green-400">Saved.</p>}
        <ErrorText error={rename.error} />
      </Card>
      <Card title="Change password">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); changePassword.mutate(); }} className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="new-password" /></div>
          <Button type="submit" disabled={changePassword.isPending} className="py-2">Update</Button>
        </form>
        {changePassword.isSuccess && <p className="mt-2 text-sm text-green-800 dark:text-green-400">Password updated.</p>}
        <ErrorText error={changePassword.error} />
      </Card>
      <HordeCard />
    </>
  );
}
