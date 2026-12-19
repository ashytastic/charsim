/**
 * Narration (read-aloud text spoken by the browser): split boxes of text into lines a voice speaks, one sentence at a
 * time, with quoted speech given to a character. Who speaks a quote: the cast member named nearest to it in the same
 * box, else whoever spoke last, else an unnamed character (the default character voice). Pure: voices are the web's.
 */

export type SpeechLine = {
  /** Which box (paragraph) the line is in, and where in that box's text it starts and ends. */
  box: number;
  start: number;
  end: number;
  text: string;
  /** undefined: the narrator; "": a character the cast doesn't name; else a cast name. */
  speaker?: string;
};

const QUOTE = /"([^"]+)"|“([^”]+)”/g;
const SMALL = new Set(["the", "of", "and", "a", "an", "von", "van", "de", "la", "le"]);

/** The words a cast name is known by in text: "Gundren Rockseeker" → Gundren, Rockseeker. */
export function nameWords(name: string): string[] {
  return name.split(/[\s,]+/).map((w) => w.replace(/[^\p{L}'-]/gu, "")).filter((w) => w.length > 2 && !SMALL.has(w.toLowerCase()));
}

/** Where each cast member is named in a text: [index, name]. */
function mentions(text: string, cast: string[]): [number, string][] {
  const out: [number, string][] = [];
  for (const name of cast)
    for (const w of nameWords(name))
      for (const m of text.matchAll(new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"))) out.push([m.index!, name]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Split a stretch of text into sentences, keeping their offsets. */
export function sentences(text: string, offset = 0): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  const re = /[^.!?…]+(?:[.!?…]+["”’)]*|$)/g;
  for (const m of text.matchAll(re)) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const t = raw.trim();
    if (!/[\p{L}\p{N}]/u.test(t)) {
      // a lone stop or quote mark: glue it to the sentence before
      if (out.length && t) { const last = out[out.length - 1]; last.end = offset + m.index! + raw.trimEnd().length; last.text = text.slice(last.start - offset, last.end - offset); }
      continue;
    }
    out.push({ start: offset + m.index! + lead, end: offset + m.index! + lead + t.length, text: t });
  }
  return out;
}

/** Who says a quote that names its speaker: "Brannoc Ironfist," he says / "I am Brannoc." */
function selfNamed(inner: string, cast: string[]): string | undefined {
  const t = inner.replace(/[^\p{L}\s'-]/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:i am|i'm|my name is|the name's|name's)\s+/i, "");
  return cast.find((name) => name.toLowerCase() === t.toLowerCase() || (t.split(" ").length === 1 && nameWords(name).some((w) => w.toLowerCase() === t.toLowerCase())));
}

/**
 * Lines to speak, in order, for boxes of read-aloud text. `last` is who spoke before these boxes (if anyone).
 * A quote's speaker: the cast member named nearest it in the box's narration; else one who names themself in it;
 * else whoever speaks elsewhere in the same box (a paragraph has one speaker); else whoever spoke last; else "".
 */
export function speechLines(boxes: string[], cast: string[] = [], last?: string): SpeechLine[] {
  const out: SpeechLine[] = [];
  let lastSpeaker = last;
  boxes.forEach((text, box) => {
    const quotes = [...text.matchAll(QUOTE)].map((m) => ({ at: m.index!, end: m.index! + m[0].length, inner: m[1] ?? m[2], who: undefined as string | undefined }));
    const inQuote = (i: number) => quotes.some((q) => i >= q.at && i < q.end);
    const named = mentions(text, cast).filter(([i]) => !inQuote(i));
    for (const q of quotes) {
      let best = Infinity;
      for (const [i, name] of named) {
        const d = i < q.at ? q.at - i : i - q.end;
        if (d < best) { best = d; q.who = name; }
      }
      q.who ??= selfNamed(q.inner, cast);
    }
    const inBox = quotes.find((q) => q.who)?.who;
    let at = 0;
    for (const q of quotes) {
      for (const s of sentences(text.slice(at, q.at), at)) out.push({ box, ...s });
      const speaker = q.who ?? inBox ?? lastSpeaker ?? "";
      if (speaker) lastSpeaker = speaker;
      for (const s of sentences(q.inner, q.at + 1)) out.push({ box, ...s, speaker });
      at = q.end;
    }
    for (const s of sentences(text.slice(at), at)) out.push({ box, ...s });
  });
  return out;
}
