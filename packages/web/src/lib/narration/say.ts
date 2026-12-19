/** Pronunciations the DM sets: a word and how to say it (e.g. Phandalin → fan-DAH-lin). Used for every voice. */
export function respell(text: string, say: Record<string, string>): string {
  let t = text;
  for (const [word, as] of Object.entries(say)) {
    if (!word.trim() || !as.trim()) continue;
    t = t.replace(new RegExp(`\\b${word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), as.trim().replace(/-/g, " "));
  }
  return t;
}

