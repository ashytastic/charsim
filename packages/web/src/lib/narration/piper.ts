/** The page's side of Piper: download voice models into Cache Storage, and ask the worker for speech. */
import { PIPER_CACHE, PIPER_MODELS, configUrl, modelUrl, type PiperModel } from "./piper-voices";
import type { PiperReply, PiperRequest } from "./piper.worker";

export const piperSupported = () => typeof caches !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";

export async function storedModels(): Promise<string[]> {
  if (!piperSupported()) return [];
  const cache = await caches.open(PIPER_CACHE);
  const out: string[] = [];
  for (const m of PIPER_MODELS) if ((await cache.match(modelUrl(m))) && (await cache.match(configUrl(m)))) out.push(m.id);
  return out;
}

/** Fetch a model (with progress, 0–1) and keep it on this device. */
export async function downloadModel(m: PiperModel, progress: (f: number) => void, signal?: AbortSignal): Promise<void> {
  const cache = await caches.open(PIPER_CACHE);
  void navigator.storage?.persist?.();
  const conf = await fetch(configUrl(m), { signal });
  if (!conf.ok) throw new Error(`Couldn't fetch the voice settings (${conf.status})`);
  const res = await fetch(modelUrl(m), { signal });
  if (!res.ok || !res.body) throw new Error(`Couldn't fetch the voice (${res.status})`);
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
  await cache.put(configUrl(m), new Response(await conf.blob(), { headers: { "Content-Type": "application/json" } }));
  await cache.put(modelUrl(m), new Response(new Blob(chunks), { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(got) } }));
}

export async function removeModel(m: PiperModel): Promise<void> {
  const cache = await caches.open(PIPER_CACHE);
  await cache.delete(modelUrl(m));
  await cache.delete(configUrl(m));
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { ok: (r: { pcm: Float32Array; sampleRate: number }) => void; fail: (e: Error) => void }>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./piper.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<PiperReply>) => {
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

/** Speech for one sentence: mono samples at the model's rate. Requests run one after another in the worker. */
export function synthesize(modelId: string, speaker: string, text: string, rate = 1): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const m = PIPER_MODELS.find((x) => x.id === modelId);
  if (!m) return Promise.reject(new Error(`Unknown voice ${modelId}`));
  const id = nextId++;
  const req: PiperRequest = { id, model: m.id, modelUrl: modelUrl(m), configUrl: configUrl(m), cache: PIPER_CACHE, speaker, text, rate };
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    getWorker().postMessage(req);
  });
}
