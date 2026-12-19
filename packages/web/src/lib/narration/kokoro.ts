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

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { ok: (r: { pcm: Float32Array; sampleRate: number }) => void; fail: (e: Error) => void }>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<KokoroReply>) => {
      const w = waiting.get(ev.data.id);
      if (!w) return;
      waiting.delete(ev.data.id);
      if (ev.data.error || !ev.data.pcm) w.fail(new Error(ev.data.error ?? "No audio"));
      else w.ok({ pcm: ev.data.pcm, sampleRate: ev.data.sampleRate! });
    };
    worker.onerror = (ev) => {
      for (const w of waiting.values()) w.fail(new Error(ev.message || "The voice engine failed to start"));
      waiting.clear();
      worker = null;
    };
  }
  return worker;
}

/** Speech for one sentence in a Kokoro voice: mono samples at 24 kHz. Requests run one after another. */
export async function synthesize(voice: string, text: string, rate = 1): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const v = KOKORO_VOICES.find((x) => x.id === voice);
  if (!v) throw new Error(`Unknown voice ${voice}`);
  const pick = await chooseModel(await storedModels());
  if (!pick) throw new Error("Download Kokoro under Narration first.");
  const id = nextId++;
  const req: KokoroRequest = { id, modelUrl: modelUrl(pick.model), device: pick.device, tokenizerUrl, voiceUrl: voiceUrl(v.id), cache: KOKORO_CACHE,
    british: v.accent === "UK", text, rate };
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    getWorker().postMessage(req);
  });
}

/** Load the model and voice ahead of time (a short throwaway sentence), so the first real line starts quickly. */
const warmed = new Set<string>();
export function warmUp(voice: string) {
  if (warmed.has(voice)) return;
  warmed.add(voice);
  synthesize(voice, "Ready.").catch(() => warmed.delete(voice));
}
