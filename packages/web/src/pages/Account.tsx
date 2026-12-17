import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { useAuth, useProfile } from "../lib/auth";
import { Badge, Button, Card, ErrorText, Field } from "../components/ui";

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
    </>
  );
}
