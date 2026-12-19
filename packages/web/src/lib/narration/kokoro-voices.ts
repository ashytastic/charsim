/**
 * Kokoro (82M, Apache-2.0): one model, many voices. The model is downloaded on request from Hugging Face
 * (onnx-community/Kokoro-82M-v1.0-ONNX, pinned to a revision) and kept in this browser's Cache Storage; speech is made
 * on this device, so the text never leaves it. Each voice is a small style file (0.5 MB), fetched when first used.
 */
export const KOKORO_REPO = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231";
export const KOKORO_CACHE = "kokoro-v1";
export const tokenizerUrl = `${KOKORO_REPO}/tokenizer.json`;
export const voiceUrl = (id: string) => `${KOKORO_REPO}/voices/${id}.bin`;

export type KokoroModel = { id: "full" | "compact"; name: string; file: string; mb: number; device: "webgpu" | "wasm"; note: string };
export const KOKORO_MODELS: KokoroModel[] = [
  { id: "full", name: "Kokoro", file: "onnx/model.onnx", mb: 326, device: "webgpu", note: "Best quality; fast on devices with WebGPU (recent phones, Chrome, Edge, Safari 26)" },
  { id: "compact", name: "Kokoro compact", file: "onnx/model_quantized.onnx", mb: 92, device: "wasm", note: "Smaller, for devices without WebGPU; slower and a little rougher" },
];
export const modelUrl = (m: KokoroModel) => `${KOKORO_REPO}/${m.file}`;

export type KokoroVoice = { id: string; name: string; accent: "US" | "UK"; gender: "female" | "male"; grade: string; hint?: string };
// grades are the model authors' own; hints are rough
export const KOKORO_VOICES: KokoroVoice[] = [
  { id: "af_heart", name: "Heart", accent: "US", gender: "female", grade: "A", hint: "warm, expressive: a fine narrator" },
  { id: "af_bella", name: "Bella", accent: "US", gender: "female", grade: "A-", hint: "bright, energetic" },
  { id: "af_nicole", name: "Nicole", accent: "US", gender: "female", grade: "B-", hint: "soft, breathy: secrets, spirits" },
  { id: "bf_emma", name: "Emma", accent: "UK", gender: "female", grade: "B-", hint: "clear, composed" },
  { id: "am_fenrir", name: "Fenrir", accent: "US", gender: "male", grade: "C+", hint: "deeper, rougher: warriors, brutes" },
  { id: "am_michael", name: "Michael", accent: "US", gender: "male", grade: "C+", hint: "warm, steady: a male narrator" },
  { id: "am_puck", name: "Puck", accent: "US", gender: "male", grade: "C+", hint: "lively, playful: rogues, tricksters" },
  { id: "af_aoede", name: "Aoede", accent: "US", gender: "female", grade: "C+" },
  { id: "af_kore", name: "Kore", accent: "US", gender: "female", grade: "C+" },
  { id: "af_sarah", name: "Sarah", accent: "US", gender: "female", grade: "C+" },
  { id: "bm_george", name: "George", accent: "UK", gender: "male", grade: "C", hint: "older, measured: nobles, sages" },
  { id: "bm_fable", name: "Fable", accent: "UK", gender: "male", grade: "C", hint: "storyteller" },
  { id: "bf_isabella", name: "Isabella", accent: "UK", gender: "female", grade: "C" },
  { id: "af_alloy", name: "Alloy", accent: "US", gender: "female", grade: "C" },
  { id: "af_nova", name: "Nova", accent: "US", gender: "female", grade: "C" },
  { id: "af_sky", name: "Sky", accent: "US", gender: "female", grade: "C-" },
  { id: "bm_lewis", name: "Lewis", accent: "UK", gender: "male", grade: "D+", hint: "deep" },
  { id: "am_onyx", name: "Onyx", accent: "US", gender: "male", grade: "D", hint: "deep, low" },
  { id: "am_echo", name: "Echo", accent: "US", gender: "male", grade: "D" },
  { id: "am_eric", name: "Eric", accent: "US", gender: "male", grade: "D" },
  { id: "am_liam", name: "Liam", accent: "US", gender: "male", grade: "D" },
  { id: "bm_daniel", name: "Daniel", accent: "UK", gender: "male", grade: "D" },
  { id: "bf_alice", name: "Alice", accent: "UK", gender: "female", grade: "D" },
  { id: "bf_lily", name: "Lily", accent: "UK", gender: "female", grade: "D" },
  { id: "af_jessica", name: "Jessica", accent: "US", gender: "female", grade: "D" },
  { id: "af_river", name: "River", accent: "US", gender: "female", grade: "D" },
  { id: "am_santa", name: "Santa", accent: "US", gender: "male", grade: "D-", hint: "jolly old man" },
  { id: "am_adam", name: "Adam", accent: "US", gender: "male", grade: "F+" },
];
export const kokoroVoiceLabel = (v: KokoroVoice) => `${v.name} (${v.accent} ${v.gender}, ${v.grade})${v.hint ? `: ${v.hint}` : ""}`;
