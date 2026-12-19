/** The page's side of Kokoro: download the model into Cache Storage, pick how to run it, and ask the worker for speech. */
import { KOKORO_CACHE, KOKORO_MODELS, KOKORO_VOICES, modelUrl, tokenizerUrl, voiceUrl, type KokoroModel } from "./kokoro-voices";
import type { KokoroReply, KokoroRequest } from "./kokoro.worker";

export const kokoroSupported = () => typeof caches !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";

/** Run on the CPU even with WebGPU (when a game or another app has the GPU busy). Saved on this device. */
export function cpuOnly(): boolean { try { return localStorage.getItem("narration:cpu") === "1"; } catch { return false; } }
export function setCpuOnly(on: boolean) {
  try { if (on) localStorage.setItem("narration:cpu", "1"); else localStorage.removeItem("narration:cpu"); } catch { /* not saved */ }
  gpu = null;
}

/** Whether this device can run the model on its GPU (WebGPU with an adapter). */
let gpu: Promise<boolean> | null = null;
export function hasWebGpu(): Promise<boolean> {
  gpu ??= (async () => {
    if (cpuOnly()) return false;
    try { const g = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu; return !!(g && (await g.requestAdapter())); } catch { return false; }
  })();
  return gpu;
}

let piperGone = false;
export async function storedModels(): Promise<KokoroModel["id"][]> {
  if (!kokoroSupported()) return [];
  const cache = await caches.open(KOKORO_CACHE);
  const out: KokoroModel["id"][] = [];
  for (const m of KOKORO_MODELS) if (await cache.match(modelUrl(m))) out.push(m.id);
  // Piper voices (an earlier try) aren't used any more: free their space
  if (!piperGone) { piperGone = true; void caches.delete("piper-voices-v1"); }
  return out;
}

/** The model to use, and where to run it: the full model on WebGPU if both are there, else whatever is downloaded. */
export async function chooseModel(stored: KokoroModel["id"][]): Promise<{ model: KokoroModel; device: "webgpu" | "wasm" } | null> {
  const webgpu = await hasWebGpu();
  const full = KOKORO_MODELS[0], compact = KOKORO_MODELS[1];
  if (stored.includes("full") && webgpu) return { model: full, device: "webgpu" };
  if (stored.includes("compact")) return { model: compact, device: "wasm" };
  if (stored.includes("full")) return { model: full, device: "wasm" };
  return null;
}

/** Fetch the model and tokenizer (with progress, 0–1) and keep them on this device. */
export async function downloadModel(m: KokoroModel, progress: (f: number) => void): Promise<void> {
  const cache = await caches.open(KOKORO_CACHE);
  void navigator.storage?.persist?.();
  if (!(await cache.match(tokenizerUrl))) {
    const tok = await fetch(tokenizerUrl);
    if (!tok.ok) throw new Error(`Couldn't fetch the tokenizer (${tok.status})`);
    await cache.put(tokenizerUrl, tok);
  }
  const res = await fetch(modelUrl(m));
  if (!res.ok || !res.body) throw new Error(`Couldn't fetch the model (${res.status})`);
  const total = Number(res.headers.get("Content-Length")) || m.mb * 1e6;
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    progress(Math.min(1, got / total));
  }
  await cache.put(modelUrl(m), new Response(new Blob(chunks), { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(got) } }));
}

export async function removeModel(m: KokoroModel): Promise<void> {
  await (await caches.open(KOKORO_CACHE)).delete(modelUrl(m));
}

// ---- speech jobs: one at a time in the worker, the ones being played first, every result kept for a while ----

type Audio = { pcm: Float32Array; sampleRate: number };
type Job = { key: string; voice: string; text: string; rate: number; urgent: boolean; seq: number; ok: (a: Audio) => void; fail: (e: Error) => void };

let worker: Worker | null = null;
let busy: { job: Job; t0: number } | null = null;
let queue: Job[] = [];
let seq = 0;
const made = new Map<string, Promise<Audio>>(); // oldest first
const sizes = new Map<string, number>();
let cachedSamples = 0;
const MAX_SAMPLES = 24000 * 60 * 8; // about 8 minutes of speech (~46 MB)

const jobKey = (voice: string, text: string, rate: number) => `${voice}|${rate}|${text}`;

function forget(key: string) {
  made.delete(key);
  cachedSamples -= sizes.get(key) ?? 0;
  sizes.delete(key);
}

function keep(key: string, a: Audio) {
  sizes.set(key, a.pcm.length);
  cachedSamples += a.pcm.length;
  for (const k of made.keys()) {
    if (cachedSamples <= MAX_SAMPLES) break;
    if (k !== key && sizes.has(k)) forget(k);
  }
}

// how fast this device makes speech: seconds of audio per second of work, over the last few lines
const runs: { audio: number; work: number }[] = [];
const speedListeners = new Set<() => void>();
let speed: number | null = null;
export const subscribeSpeed = (f: () => void) => { speedListeners.add(f); return () => { speedListeners.delete(f); }; };
export const getSpeed = () => speed;
function measure(audio: number, work: number) {
  runs.push({ audio, work });
  if (runs.length > 8) runs.shift();
  // the first line also loads the model: leave it out once there are others
  const use = runs.length > 1 ? runs.slice(1) : runs;
  speed = use.reduce((s, r) => s + r.audio, 0) / Math.max(0.001, use.reduce((s, r) => s + r.work, 0));
  for (const f of speedListeners) f();
}

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<KokoroReply>) => {
      const b = busy;
      busy = null;
      if (b && b.job.seq === ev.data.id) {
        if (ev.data.error || !ev.data.pcm) b.job.fail(new Error(ev.data.error ?? "No audio"));
        else {
          const a = { pcm: ev.data.pcm, sampleRate: ev.data.sampleRate! };
          if (b.job.text !== "Ready.") measure(a.pcm.length / a.sampleRate, (performance.now() - b.t0) / 1000);
          b.job.ok(a);
        }
      }
      pump();
    };
    worker.onerror = (ev) => {
      const err = new Error(ev.message || "The voice engine failed to start");
      if (busy) busy.job.fail(err);
      for (const j of queue) j.fail(err);
      busy = null;
      queue = [];
      worker = null;
    };
  }
  return worker;
}

async function pump() {
  if (busy || !queue.length) return;
  queue.sort((a, b) => (a.urgent === b.urgent ? a.seq - b.seq : a.urgent ? -1 : 1));
  const job = queue.shift()!;
  busy = { job, t0: performance.now() };
  try {
    const v = KOKORO_VOICES.find((x) => x.id === job.voice);
    if (!v) throw new Error(`Unknown voice ${job.voice}`);
    const pick = await chooseModel(await storedModels());
    if (!pick) throw new Error("Download Kokoro under Narration first.");
    const req: KokoroRequest = { id: job.seq, modelUrl: modelUrl(pick.model), device: pick.device, tokenizerUrl, voiceUrl: voiceUrl(v.id), cache: KOKORO_CACHE,
      british: v.accent === "UK", text: job.text, rate: job.rate };
    getWorker().postMessage(req);
  } catch (e) {
    busy = null;
    job.fail(e instanceof Error ? e : new Error(String(e)));
    void pump();
  }
}

/**
 * Speech for one sentence in a Kokoro voice: mono samples at 24 kHz. Made one at a time; `urgent` lines (being
 * played) go before lines being prepared, otherwise first asked, first made. The same line again comes from memory.
 */
export function synthesize(voice: string, text: string, rate = 1, urgent = true): Promise<Audio> {
  const key = jobKey(voice, text, rate);
  const have = made.get(key);
  if (have) {
    const q = queue.find((j) => j.key === key);
    if (q && urgent && !q.urgent) { q.urgent = true; q.seq = ++seq; }
    return have;
  }
  const pr = new Promise<Audio>((ok, fail) => {
    queue.push({ key, voice, text, rate, urgent, seq: ++seq, ok: (a) => { keep(key, a); ok(a); }, fail: (e) => { forget(key); fail(e); } });
  });
  pr.catch(() => {});
  made.set(key, pr);
  void pump();
  return pr;
}

/** Make these lines in the background (after anything being played), so they're ready when asked for. */
export function prepare(lines: { voice: string; text: string }[], rate = 1) {
  for (const l of lines) void synthesize(l.voice, l.text, rate, false);
}

/** Lines asked for by a narration that has stopped: no longer urgent (they stay queued, as preparation). */
export function settle() { for (const j of queue) j.urgent = false; }

/** Drop the lines waiting to be prepared (the scene changed); ones being played stay. */
export function dropPrepared() {
  const drop = queue.filter((j) => !j.urgent);
  queue = queue.filter((j) => j.urgent);
  for (const j of drop) j.fail(new Error("Not needed any more"));
}

/** Load the model and voice ahead of time (a short throwaway sentence), so the first real line starts quickly. */
const warmed = new Set<string>();
export function warmUp(voice: string) {
  if (warmed.has(voice)) return;
  warmed.add(voice);
  synthesize(voice, "Ready.", 1, false).catch(() => warmed.delete(voice));
}
