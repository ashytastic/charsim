/**
 * Text → Kokoro input ids: normalise the text, phonemize it with espeak-ng (downloaded separately, see espeak.ts) while keeping
 * punctuation (it shapes the intonation), then map each phoneme character to its id. Follows kokoro-js (Apache-2.0).
 */
import { loadPhonemizer } from "./espeak";

const PUNCT = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCT_RE = new RegExp(`(\\s*[${PUNCT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}]+\\s*)+`, "g");

function normalize(t: string): string {
  return t
    .replace(/[‘’]/g, "'")
    .replace(/«/g, "“").replace(/»/g, "”").replace(/[“”]/g, '"')
    .replace(/\(/g, "«").replace(/\)/g, "»")
    .replace(/[^\S \n]/g, " ")
    .replace(/  +/, " ")
    .replace(/\bD[Rr]\.(?= [A-Z])/g, "Doctor")
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, "Mister")
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, "Miss")
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, "Mrs")
    .replace(/\betc\.(?! [A-Z])/gi, "etc")
    .replace(/(?<=\d),(?=\d)/g, "")
    .replace(/(?<=\d)-(?=\d)/g, " to ")
    .replace(/\bgp\b/g, "gold pieces").replace(/\bsp\b/g, "silver pieces").replace(/\bcp\b/g, "copper pieces")
    .trim();
}

export async function phonemes(text: string, british: boolean): Promise<string> {
  const t = normalize(text);
  const parts: { punct: boolean; text: string }[] = [];
  let at = 0;
  for (const m of t.matchAll(PUNCT_RE)) {
    if (at < m.index!) parts.push({ punct: false, text: t.slice(at, m.index) });
    if (m[0].length) parts.push({ punct: true, text: m[0] });
    at = m.index! + m[0].length;
  }
  if (at < t.length) parts.push({ punct: false, text: t.slice(at) });
  const lang = british ? "en" : "en-us";
  const { phonemize } = await loadPhonemizer();
  const out = (await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await phonemize(p.text, lang)).join(" "))))).join("");
  let ph = out
    .replace(/ʲ/g, "j").replace(/r/g, "ɹ").replace(/x/g, "k").replace(/ɬ/g, "l")
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, " ")
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, "z");
  if (!british) ph = ph.replace(/(?<=nˈaɪn)ti(?!ː)/g, "di");
  return ph.trim();
}

/** Ids for the model: $ + one id per known phoneme character + $ (at most 510 in between). */
export function tokenize(ph: string, vocab: Record<string, number>): number[] {
  const ids: number[] = [];
  for (const ch of ph) { const id = vocab[ch]; if (id !== undefined) ids.push(id); }
  return [0, ...ids.slice(0, 510), 0];
}
