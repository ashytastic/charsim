/// <reference lib="webworker" />
/**
 * Kokoro text-to-speech in a worker: espeak-ng phonemes → ids → the Kokoro model in ONNX Runtime (WebGPU when the
 * device has it, else WASM). ONNX Runtime is served with the app; the model, tokenizer and voices come from Cache
 * Storage (the page downloads the model; a voice is fetched into the cache the first time it's used).
 */
import * as ort from "onnxruntime-web/webgpu";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url";
import { phonemes, tokenize } from "./kokoro-text";
import { patchKokoro } from "./kokoro-patch";

export type KokoroRequest = { id: number; modelUrl: string; device: "webgpu" | "wasm"; tokenizerUrl: string; voiceUrl: string; cache: string; british: boolean; text: string; rate: number };
export type KokoroReply = { id: number; pcm?: Float32Array; sampleRate?: number; device?: string; error?: string };

ort.env.wasm.wasmPaths = { wasm: new URL(ortWasm, self.location.href).href, mjs: new URL(ortMjs, self.location.href).href };
ort.env.logLevel = "error";
// laptops and desktops with two GPUs: ask for the strong one
ort.env.webgpu.powerPreference = "high-performance";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

async function cached(cache: string, url: string, fetchIfMissing: boolean): Promise<Response> {
  const c = await caches.open(cache);
  const hit = await c.match(url);
  if (hit) return hit;
  if (!fetchIfMissing) throw new Error("The Kokoro model isn't downloaded yet.");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't fetch ${url.split("/").pop()} (${res.status})`);
  await c.put(url, res.clone());
  return res;
}

let session: { url: string; device: string; s: Promise<ort.InferenceSession> } | null = null;
let vocab: Promise<Record<string, number>> | null = null;
const voices = new Map<string, Promise<Float32Array>>();

function getSession(r: KokoroRequest) {
  if (!session || session.url !== r.modelUrl || session.device !== r.device) {
    const s = (async () => {
      let bytes = new Uint8Array(await (await cached(r.cache, r.modelUrl, false)).arrayBuffer());
      // one layer comes out wrong on some GPUs: run it as equivalent ops there (the stored model stays as it is)
      if (r.device === "webgpu") bytes = patchKokoro(bytes);
      return ort.InferenceSession.create(bytes, { executionProviders: [r.device], logSeverityLevel: 3 });
    })();
    session = { url: r.modelUrl, device: r.device, s };
    s.catch(() => { session = null; });
  }
  return session.s;
}

function getVocab(r: KokoroRequest) {
  vocab ??= (async () => ((await (await cached(r.cache, r.tokenizerUrl, true)).json()) as { model: { vocab: Record<string, number> } }).model.vocab)();
  vocab.catch(() => { vocab = null; });
  return vocab;
}

function getVoice(r: KokoroRequest) {
  let v = voices.get(r.voiceUrl);
  if (!v) {
    v = (async () => new Float32Array(await (await cached(r.cache, r.voiceUrl, true)).arrayBuffer()))();
    v.catch(() => voices.delete(r.voiceUrl));
    voices.set(r.voiceUrl, v);
  }
  return v;
}

async function handle(r: KokoroRequest) {
  try {
    const [s, vb, style] = await Promise.all([getSession(r), getVocab(r), getVoice(r)]);
    const ids = tokenize(await phonemes(r.text, r.british), vb);
    const n = Math.min(Math.max(ids.length - 2, 0), 509);
    const feeds = {
      input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new ort.Tensor("float32", style.slice(n * 256, n * 256 + 256), [1, 256]),
      speed: new ort.Tensor("float32", Float32Array.from([r.rate || 1]), [1]),
    };
    const out = await s.run(feeds);
    const pcm = new Float32Array((out.waveform ?? Object.values(out)[0]).data as Float32Array);
    (self as unknown as Worker).postMessage({ id: r.id, pcm, sampleRate: 24000, device: r.device } satisfies KokoroReply, [pcm.buffer]);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: r.id, error: e instanceof Error ? e.message : String(e) } satisfies KokoroReply);
  }
}

// one request at a time: a session isn't shared between runs
let chain: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<KokoroRequest>) => { chain = chain.then(() => handle(ev.data)); };
