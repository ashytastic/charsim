/**
 * Who runs a shared page when several people have it open (assisted mode: every player may open the combat tracker).
 * One page runs it: it saves, lets the monsters act and applies what the players send. The others follow live. The
 * page open longest runs it (realtime presence), and the next takes over when it closes.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/** True when this page runs `key`, false when another does, null for the moment it takes to find out. */
export function useRunner(key: string, enabled: boolean): { runner: boolean | null; others: number } {
  const [state, setState] = useState<{ runner: boolean | null; others: number }>({ runner: null, others: 0 });
  useEffect(() => {
    if (!enabled) { setState({ runner: true, others: 0 }); return; }
    const me = crypto.randomUUID();
    const since = Date.now();
    const ch = supabase.channel(`run:${key}`, { config: { presence: { key: me } } });
    const decide = () => {
      const all = Object.entries(ch.presenceState<{ since: number }>()).map(([k, metas]) => ({ k, since: Math.min(...metas.map((m) => m.since)) }));
      if (!all.some((p) => p.k === me)) all.push({ k: me, since });
      all.sort((a, b) => a.since - b.since || a.k.localeCompare(b.k));
      setState({ runner: all[0]!.k === me, others: all.length - 1 });
    };
    ch.on("presence", { event: "sync" }, decide)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void ch.track({ since });
        // no realtime: run it here (as before several players could open it)
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setState({ runner: true, others: 0 });
      });
    // presence can take a moment; alone after that, run it
    const t = setTimeout(() => setState((s) => (s.runner === null ? { runner: true, others: 0 } : s)), 2500);
    return () => { clearTimeout(t); void supabase.removeChannel(ch); };
  }, [key, enabled]);
  return state;
}
