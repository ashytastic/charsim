/// <reference lib="webworker" />
/**
 * Piper text-to-speech in a worker: espeak-ng (piper-phonemize, WASM) turns text into phoneme ids, and ONNX Runtime
 * (WASM) runs the voice model. Both runtimes are served with the app; the model files come from Cache Storage, where
 * the page put them when the DM downloaded the voice.
 */
import * as ort from "onnxruntime-web/wasm";
import ortWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import ortMjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import createPiperPhonemize from "@diffusionstudio/piper-wasm/build/piper_phonemize.js";
import phonemizeWasm from "@diffusionstudio/piper-wasm/build/piper_phonemize.wasm?url";
import phonemizeData from "@diffusionstudio/piper-wasm/build/piper_phonemize.data?url";

type Config = { audio: { sample_rate: number }; espeak: { voice: string }; inference: { noise_scale: number; length_scale: number; noise_w: number };
  speaker_id_map?: Record<string, number>; num_speakers?: number };
export type PiperRequest = { id: number; model: string; modelUrl: string; configUrl: string; cache: string; speaker: string; text: string; rate: number };
export type PiperReply = { id: number; pcm?: Float32Array; sampleRate?: number; error?: string };

ort.env.wasm.wasmPaths = { wasm: new URL(ortWasm, self.location.href).href, mjs: new URL(ortMjs, self.location.href).href };
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const sessions = new Map<string, Promise<{ session: ort.InferenceSession; config: Config }>>();

async function fromCache(cache: string, url: string): Promise<Response> {
  const hit = await (await caches.open(cache)).match(url);
  if (!hit) throw new Error("This voice isn't downloaded yet.");
  return hit;
}

function load(r: PiperRequest) {
  let s = sessions.get(r.model);
  if (!s) {
    s = (async () => {
      const config = (await (await fromCache(r.cache, r.configUrl)).json()) as Config;
      const bytes = new Uint8Array(await (await fromCache(r.cache, r.modelUrl)).arrayBuffer());
      const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
      return { session, config };
    })();
    s.catch(() => sessions.delete(r.model));
    // keep two voices in memory at most
    if (sessions.size >= 2) sessions.delete(sessions.keys().next().value!);
    sessions.set(r.model, s);
  }
  return s;
}

/** Phoneme ids for a text, in the model's espeak voice (a fresh module each time: its main() runs once). */
async function phonemeIds(text: string, voice: string): Promise<number[]> {
  let out = "";
  const mod = await createPiperPhonemize({
    print: (line: string) => { out += line; },
    printErr: () => {},
    locateFile: (f: string) => (f.endsWith(".wasm") ? phonemizeWasm : f.endsWith(".data") ? phonemizeData : f),
  });
  mod.callMain(["-l", voice, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]);
  const ids = (JSON.parse(out) as { phoneme_ids: number[] }).phoneme_ids;
  if (!ids?.length) throw new Error("No phonemes for that text");
  return ids;
}

// one request at a time: the sessions aren't shared between runs
let chain: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<PiperRequest>) => { chain = chain.then(() => handle(ev.data)); };

async function handle(r: PiperRequest) {
  try {
    const { session, config } = await load(r);
    const ids = await phonemeIds(r.text, config.espeak.voice);
    const inf = config.inference;
    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new ort.Tensor("float32", Float32Array.from([inf.noise_scale, inf.length_scale / (r.rate || 1), inf.noise_w]), [3]),
    };
    if ((config.num_speakers ?? 1) > 1) {
      const sid = config.speaker_id_map?.[r.speaker] ?? (Number(r.speaker) || 0);
      feeds.sid = new ort.Tensor("int64", BigInt64Array.from([BigInt(sid)]), [1]);
    }
    const res = await session.run(feeds);
    const pcm = new Float32Array(res.output.data as Float32Array);
    (self as unknown as Worker).postMessage({ id: r.id, pcm, sampleRate: config.audio.sample_rate } satisfies PiperReply, [pcm.buffer]);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: r.id, error: e instanceof Error ? e.message : String(e) } satisfies PiperReply);
  }
}
