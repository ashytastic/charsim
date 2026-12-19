/**
 * The Piper voice models offered for narration: five English models with different characters (one of them has
 * four speakers). The models come from Hugging Face (rhasspy/piper-voices), downloaded on request and kept in this
 * browser's Cache Storage; speech is made on this device, so the text never leaves it.
 */
export type PiperSpeaker = { id: string; name: string; vibe: string };
export type PiperModel = {
  id: string;
  name: string;
  path: string; // under the voices repo
  mb: number;
  license: string;
  speakers: PiperSpeaker[]; // a single-speaker model has one, id "0"
};

export const PIPER_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main";
export const PIPER_CACHE = "piper-voices-v1";

export const PIPER_MODELS: PiperModel[] = [
  { id: "en_US-norman-medium", name: "Norman", path: "en/en_US/norman/medium", mb: 64, license: "Public domain (LibriVox)",
    speakers: [{ id: "0", name: "Norman", vibe: "US male audiobook reader: a steady narrator" }] },
  { id: "en_GB-northern_english_male-medium", name: "Northern", path: "en/en_GB/northern_english_male/medium", mb: 63, license: "CC BY-SA 4.0",
    speakers: [{ id: "0", name: "Northern", vibe: "Gruff northern English male: dwarves, soldiers, innkeepers" }] },
  { id: "en_GB-alba-medium", name: "Alba", path: "en/en_GB/alba/medium", mb: 63, license: "CC BY 4.0",
    speakers: [{ id: "0", name: "Alba", vibe: "Scottish female: brisk and warm" }] },
  { id: "en_GB-cori-medium", name: "Cori", path: "en/en_GB/cori/medium", mb: 63, license: "CC BY 4.0 (Hi-Fi TTS, LibriVox)",
    speakers: [{ id: "0", name: "Cori", vibe: "British female audiobook reader: a clear narrator" }] },
  { id: "en_GB-semaine-medium", name: "Semaine", path: "en/en_GB/semaine/medium", mb: 77, license: "CC BY-NC-SA 4.0 (non-commercial)",
    speakers: [
      { id: "prudence", name: "Prudence", vibe: "Even-tempered, sensible" },
      { id: "spike", name: "Spike", vibe: "Aggressive, sneering: villains, bullies" },
      { id: "obadiah", name: "Obadiah", vibe: "Gloomy, slow: the old, the dead, the doomed" },
      { id: "poppy", name: "Poppy", vibe: "Cheerful, bubbly" },
    ] },
];

export const modelUrl = (m: PiperModel) => `${PIPER_BASE}/${m.path}/${m.id}.onnx`;
export const configUrl = (m: PiperModel) => `${PIPER_BASE}/${m.path}/${m.id}.onnx.json`;
