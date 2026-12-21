/**
 * The AI writer: the AI Horde (aihorde.net), a free, volunteer-run network of language models, called straight from
 * the page. Slow (seconds to minutes in its queue), so nothing ever waits on it: callers show the engine's answer at
 * once and take the writer's words when (if) they arrive. Prompts carry game state only: no book text, no personal
 * data. A personal key (free, from aihorde.net/register) only buys a better place in the queue; it stays on this
 * device (localStorage), never in our database. Without one the anonymous key is used.
 */
import { useSyncExternalStore } from "react";

const API = "https://aihorde.net/api/v2";
const ANON = "0000000000";
/** The Horde asks clients to say what they are ("name:version:contact"); a generic name, no contact. */
const AGENT = "tabletop-web-client:1.0:none";
const KEY_STORE = "horde-key";

export const hordeKey = () => { try { return localStorage.getItem(KEY_STORE) ?? ""; } catch { return ""; } };
export const setHordeKey = (k: string) => { try { if (k.trim()) localStorage.setItem(KEY_STORE, k.trim()); else localStorage.removeItem(KEY_STORE); } catch { /* private mode */ } };
const headers = (key = hordeKey()) => ({ "Content-Type": "application/json", apikey: key || ANON, "Client-Agent": AGENT });

// ---------------------------------------------------------------- jobs on show (the "AI is writing" chip)

export type HordeJob = { id: string; label: string; started: number; queue?: number; wait?: number; state: "queued" | "writing" };
let jobs: HordeJob[] = [];
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const putJob = (j: HordeJob) => { jobs = [...jobs.filter((x) => x.id !== j.id), j]; emit(); };
const dropJob = (id: string) => { jobs = jobs.filter((x) => x.id !== id); emit(); };
export function useHordeJobs(): HordeJob[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => jobs);
}

// ---------------------------------------------------------------- generating

export type HordeRequest = {
  prompt: string;
  /** What the chip says while it waits ("Narration", "A new approach"). */
  label: string;
  /** Tokens to write (default 160). */
  maxLength?: number;
  /** Stop writing at any of these. */
  stop?: string[];
  temperature?: number;
  /** Give up after this long (default 3 minutes): the job is cancelled at the Horde too. */
  timeoutMs?: number;
  signal?: AbortSignal;
};
export type HordeResult = { text: string; model?: string; worker?: string; seconds: number };
export class HordeError extends Error {}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new HordeError("cancelled")); }, { once: true });
});

// ---------------------------------------------------------------- which models

/** The model's size in billions of parameters, from its name ("…-31B-it", "Qwen3.5-35B-A3B"); 0 when the name doesn't say. */
export function modelSize(name: string): number {
  if (/coder/i.test(name)) return 0; // code models write poor prose
  return Math.max(0, ...[...name.matchAll(/(?<![A-Za-z])(\d+(?:\.\d+)?)B(?![a-z])/g)].map((m) => Number(m[1])));
}
let models: { at: number; names: string[] } | undefined;
/**
 * The live models worth asking: 7B and up (tiny ones ignore instructions and invent things). Asked of the Horde at
 * most every 10 minutes; empty (= any model) when none are up or the list can't be had.
 */
export async function goodModels(): Promise<string[]> {
  if (models && Date.now() - models.at < 600_000) return models.names;
  try {
    const res = await fetch(`${API}/status/models?type=text`, { headers: { "Client-Agent": AGENT } });
    const list = (await res.json()) as { name: string; count: number }[];
    const names = [...new Set(list.filter((m) => m.count > 0 && modelSize(m.name) >= 7).map((m) => m.name))];
    models = { at: Date.now(), names };
  } catch { models = { at: Date.now(), names: [] }; }
  return models.names;
}
/** At most `n` sentences, one paragraph (small talk after the answer, or a model running on, is cut). */
export function sentences(text: string, n: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const parts = flat.match(/[^.!?]+[.!?]+["'”’)]*/g);
  return parts ? parts.slice(0, n).join("").trim() : flat;
}

/** One generation. Rejects with HordeError on a timeout, a refusal, or no worker able to take it. */
export async function hordeGenerate(r: HordeRequest): Promise<HordeResult> {
  const started = Date.now();
  const pool = await goodModels();
  const submit = await fetch(`${API}/generate/text/async`, {
    method: "POST", headers: headers(), signal: r.signal,
    body: JSON.stringify({
      prompt: r.prompt,
      params: {
        n: 1, max_length: r.maxLength ?? 160, max_context_length: 2048, temperature: r.temperature ?? 0.8, rep_pen: 1.1, top_p: 0.92,
        frmttriminc: true, ...(r.stop?.length ? { stop_sequence: r.stop } : {}),
      },
      // a volunteer's slower machine is fine: we never wait on the answer
      slow_workers: true,
      ...(pool.length ? { models: pool } : {}),
    }),
  }).catch((e) => { throw new HordeError(e instanceof Error ? e.message : String(e)); });
  const sub = (await submit.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!submit.ok || !sub.id) throw new HordeError(sub.message ?? `The AI Horde refused the request (${submit.status})`);
  const id = sub.id;
  putJob({ id, label: r.label, started, state: "queued" });
  const cancel = () => { void fetch(`${API}/generate/text/status/${id}`, { method: "DELETE", headers: headers() }).catch(() => {}); };
  try {
    const deadline = started + (r.timeoutMs ?? 180_000);
    for (let wait = 2500; ; wait = Math.min(6000, wait + 500)) {
      await sleep(wait, r.signal);
      if (Date.now() > deadline) { cancel(); throw new HordeError("The AI Horde took too long"); }
      const res = await fetch(`${API}/generate/text/status/${id}`, { headers: headers(), signal: r.signal }).catch(() => undefined);
      if (!res) continue; // a network blip: try again
      if (res.status === 404) throw new HordeError("The AI Horde lost the request");
      if (!res.ok) continue; // rate limited or busy: try again later
      const st = (await res.json()) as { done?: boolean; faulted?: boolean; is_possible?: boolean; queue_position?: number; wait_time?: number; processing?: number; generations?: { text: string; model?: string; worker_name?: string }[] };
      if (st.faulted) throw new HordeError("The AI Horde couldn't write this");
      if (st.is_possible === false) { cancel(); throw new HordeError("No AI Horde worker can take this right now"); }
      if (st.done && st.generations?.length) {
        const g = st.generations[0]!;
        let text = g.text;
        for (const s of r.stop ?? []) { const at = text.indexOf(s); if (at >= 0) text = text.slice(0, at); }
        return { text: text.trim(), ...(g.model ? { model: g.model } : {}), ...(g.worker_name ? { worker: g.worker_name } : {}), seconds: Math.round((Date.now() - started) / 1000) };
      }
      putJob({ id, label: r.label, started, state: st.processing ? "writing" : "queued", ...(st.queue_position !== undefined ? { queue: st.queue_position } : {}), ...(st.wait_time !== undefined ? { wait: st.wait_time } : {}) });
    }
  } catch (e) {
    if (r.signal?.aborted) cancel();
    throw e instanceof HordeError ? e : new HordeError(e instanceof Error ? e.message : String(e));
  } finally {
    dropJob(id);
  }
}

/** The same, but never throws: null when the writer couldn't answer (the engine's words stand). */
export async function hordeTry(r: HordeRequest): Promise<HordeResult | null> {
  try { return await hordeGenerate(r); } catch { return null; }
}

/** Who a key belongs to, and its kudos (the Horde's queue currency). */
export async function hordeUser(key: string): Promise<{ username: string; kudos: number }> {
  const res = await fetch(`${API}/find_user`, { headers: headers(key || ANON) });
  const u = (await res.json().catch(() => ({}))) as { username?: string; kudos?: number; message?: string };
  if (!res.ok || !u.username) throw new HordeError(u.message ?? "That key wasn't recognised");
  return { username: u.username, kudos: Math.round(u.kudos ?? 0) };
}

/**
 * A plain instruction prompt that most of the Horde's models follow. `system` sets the role; `task` is the request.
 * Rules shared by every prompt: our own words, short, no game mechanics invented.
 */
export function instructPrompt(system: string, task: string): string {
  return `### Instruction:\n${system}\n\n${task}\n\n### Response:\n`;
}
