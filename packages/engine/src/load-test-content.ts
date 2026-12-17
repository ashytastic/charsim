// Test-only: reads the private content JSON from ../data when it exists (never committed to this repo).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Content, ContentRow } from "./content.ts";
import type { CharacterData } from "./character.ts";
import { derive } from "./derive.ts";

export const CONTENT_DIR = join(import.meta.dirname, "../../../../data/content");
export const hasContent = existsSync(CONTENT_DIR);

export function loadRows(): ContentRow[] {
  const rows: ContentRow[] = [];
  for (const book of readdirSync(CONTENT_DIR)) {
    for (const f of readdirSync(join(CONTENT_DIR, book))) {
      const collection = f.replace(/\.json$/, "");
      for (const data of JSON.parse(readFileSync(join(CONTENT_DIR, book, f), "utf8")) as { id: string }[]) {
        rows.push({ book: book.toUpperCase(), collection, id: data.id, data });
      }
    }
  }
  return rows;
}

/** Fill every open choice with the first allowed options. */
export function autoPick(ch: CharacterData, content: Content) {
  for (let i = 0; i < 8; i++) {
    let changed = false;
    for (const c of derive(ch, content).choices) {
      if (c.selected.length) continue;
      const opts = c.options.filter((o) => !o.disabled).map((o) => o.id).filter((o) => !o.startsWith("feat:"));
      if (!opts.length) continue;
      ch.choices[c.key] = c.kind === "asi" ? [opts[0]!, opts[1]!] : opts.slice(0, c.count);
      changed = true;
    }
    if (!changed) break;
  }
}
