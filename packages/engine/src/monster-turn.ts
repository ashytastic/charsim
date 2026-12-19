import type { StatEntry } from "@dnd/schema";
import type { DamagePart } from "./combat.ts";

/**
 * What a monster's attack deals on a hit. The stored damage list holds every damage roll of the Hit: line in order, so
 * "7 (1d8 + 3) slashing damage, or 8 (1d10 + 3) slashing damage if used with two hands" has two parts that are
 * alternatives, and "…, and the target must make a DC 11 Constitution saving throw, taking 10 (3d6) poison damage"
 * has a second part that only lands on a failed save. The text says which: parts joined by "or" are options, parts
 * after a saving throw are the rider (the entry's `save` rolls them), the rest ("plus", "and") add up.
 */
export type DamageOption = { label: string; parts: DamagePart[] };
export type HitDamage = { options: DamageOption[]; rider: boolean };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "1d8+3" → a pattern for "1d8 + 3" / "1d8+3" / "1d8 − 3". */
const dicePattern = (dice: string) => dice.split(/([+-])/).map((t) => (t === "+" ? "\\s*\\+\\s*" : t === "-" ? "\\s*[-−–]\\s*" : esc(t.trim()))).join("");

/** Short label from the clause after a damage roll: "if used with two hands to make a melee attack" → "two hands". */
function clauseLabel(clause: string): string {
  const c = clause.replace(/^[\s,]+/, "").split(/[,.;]/)[0]!.trim().replace(/\s+to make a (melee|ranged) attack$/, "");
  if (/^(if|when) used with two hands/i.test(c)) return "two hands";
  return c.length > 48 ? `${c.slice(0, 46)}…` : c;
}

export function hitDamage(e: Pick<StatEntry, "text" | "attack">): HitDamage {
  const parts = e.attack?.damage ?? [];
  const whole: HitDamage = { options: [{ label: "", parts }], rider: false };
  if (parts.length < 2) return whole;
  const hit = e.text.indexOf("Hit:");
  const text = hit >= 0 ? e.text.slice(hit + 4) : e.text;
  // Find each part in order: "7 (1d8 + 3) slashing damage" or "1 piercing damage".
  const spans: { start: number; end: number }[] = [];
  let at = 0;
  for (const p of parts) {
    const re = new RegExp(`\\b${p.average}\\s*${p.dice ? `\\(\\s*${dicePattern(p.dice)}\\s*\\)\\s*` : ""}${esc(p.type)}\\s+damage`, "i");
    const m = re.exec(text.slice(at));
    if (!m) return whole; // can't place it: keep everything, as printed
    spans.push({ start: at + m.index, end: at + m.index + m[0].length });
    at = at + m.index + m[0].length;
  }
  const options: (DamageOption & { last: number })[] = [{ label: "", parts: [parts[0]!], last: 0 }];
  const tail = (i: number) => text.slice(spans[i]!.end, i + 1 < spans.length ? spans[i + 1]!.start : undefined);
  let rider = false;
  for (let i = 1; i < parts.length; i++) {
    const join = tail(i - 1);
    if (/saving throw|must succeed|must make/i.test(join)) { rider = true; break; }
    const cur = options[options.length - 1]!;
    if (/(^|[\s,])or\s/i.test(join) && !/,\s*plus\s*$/i.test(join)) {
      if (!cur.label) cur.label = clauseLabel(join.split(/(^|[\s,])or\s/i)[0]!);
      options.push({ label: "", parts: [parts[i]!], last: i });
    } else if (options.length > 1 && /,\s*plus\s*$/i.test(join)) {
      for (const o of options) o.parts = [...o.parts, parts[i]!]; // "…, or 8 (1d10 + 3) if used with two hands, plus 3 (1d6) fire"
    } else {
      cur.parts = [...cur.parts, parts[i]!];
      cur.last = i;
    }
  }
  if (options.length > 1) {
    options.forEach((o, k) => { if (k && !o.label) o.label = clauseLabel(tail(o.last).split(/,\s*plus\s*$/i)[0]!); });
    if (!options[0]!.label) options[0]!.label = options.some((o) => o.label === "two hands") ? "one hand" : "normal";
    options.forEach((o, i) => { if (!o.label) o.label = `option ${i + 1}`; });
  } else options[0]!.label = "";
  return { options: options.map(({ last: _, ...o }) => o), rider };
}

/** One step of a Multiattack: roll this attack entry `count` times. */
export type MultiattackStep = { name: string; count: number };
const COUNTS: Record<string, number> = { one: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

/**
 * The attacks a Multiattack makes, read from its text: "makes two longsword attacks", "three attacks: one with its bite
 * and two with its claws", "attacks twice, once with his bite and once with his spear". Sentences starting with "If"
 * or offering a choice ("two fist attacks or two maul attacks") aren't planned: undefined, and the DM reads the text.
 */
export function multiattackPlan(text: string, attacks: Pick<StatEntry, "name" | "attack">[]): MultiattackStep[] | undefined {
  const names = attacks.filter((a) => a.attack).map((a) => ({ name: a.name, stem: a.name.toLowerCase().replace(/\s*\(.*\)$/, "").replace(/s$/, "") }));
  if (!names.length) return undefined;
  const sentences = text.split(/(?<=\.)\s+/).filter((s) => !/^if\b/i.test(s.trim()) && !/\bcan also\b/i.test(s));
  const body = sentences.join(" ").replace(/\bThe [a-z\- ]+ (can )?uses? its [A-Z][\w']*(?: [A-Z][\w']*)*(\.\s*It then|\s+and)?/g, "");
  if (/\sor\s/i.test(body)) return undefined;
  const steps: MultiattackStep[] = [];
  for (const seg of body.split(/[:;,]|\band\b/)) {
    const words = seg.toLowerCase();
    const hit = names.filter((n) => new RegExp(`\\b${esc(n.stem)}(e?s)?\\b`).test(words)).sort((a, b) => b.stem.length - a.stem.length)[0];
    if (!hit) continue;
    const cw = words.match(/\b(one|once|two|twice|three|thrice|four|five|six|seven|eight|\d+)\b/);
    const count = cw ? COUNTS[cw[1]!] ?? Number(cw[1]) : 1;
    const prev = steps.find((s) => s.name === hit.name);
    if (prev) prev.count += count; else steps.push({ name: hit.name, count });
  }
  if (steps.length) return steps;
  // "makes two melee attacks" with only one melee attack to make.
  const kind = body.match(/\b(one|two|three|four|five|six)\s+(melee|ranged)?\s*attacks?\b/i);
  if (!kind) return undefined;
  const fits = attacks.filter((a) => a.attack && (!kind[2] || a.attack.kind.includes(kind[2].toLowerCase())));
  return fits.length === 1 ? [{ name: fits[0]!.name, count: COUNTS[kind[1]!.toLowerCase()]! }] : undefined;
}
