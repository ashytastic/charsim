/**
 * Who runs a shared page when several people have it open (assisted mode: every player may open the combat tracker).
 * One page runs it: it saves, lets the monsters act and applies what the players send. The others follow live. The
 * page open longest runs it (realtime presence), and the next takes over when it closes. A page left in the background
 * (its timers slowed by the browser, so the monsters would stall) gives way to one in front after a few seconds.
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
    let away = false;
    const decide = () => {
      const all = Object.entries(ch.presenceState<{ since: number; away?: boolean }>()).map(([k, metas]) => ({ k, since: Math.min(...metas.map((m) => m.since)), away: metas.every((m) => !!m.away) }));
      if (!all.some((p) => p.k === me)) all.push({ k: me, since, away });
      all.sort((a, b) => Number(a.away) - Number(b.away) || a.since - b.since || a.k.localeCompare(b.k));
      setState({ runner: all[0]!.k === me, others: all.length - 1 });
    };
    ch.on("presence", { event: "sync" }, decide)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void ch.track({ since, away });
        // no realtime: run it here (as before several players could open it)
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setState({ runner: true, others: 0 });
      });
    // presence can take a moment; alone after that, run it
    const t = setTimeout(() => setState((s) => (s.runner === null ? { runner: true, others: 0 } : s)), 2500);
    // in the background for a while: say so (back in front: at once)
    let hide: ReturnType<typeof setTimeout> | undefined;
    const seen = () => {
      clearTimeout(hide);
      const mark = (a: boolean) => { if (a === away) return; away = a; void ch.track({ since, away }); };
      if (document.visibilityState === "hidden") hide = setTimeout(() => mark(true), 8000);
      else mark(false);
    };
    document.addEventListener("visibilitychange", seen);
    return () => { clearTimeout(t); clearTimeout(hide); document.removeEventListener("visibilitychange", seen); void supabase.removeChannel(ch); };
  }, [key, enabled]);
  return state;
}
