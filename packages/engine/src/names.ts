import type { NameList } from "@dnd/schema";
import type { Rng } from "./encounters.ts";

export type RolledName = { name: string; gender: "Male" | "Female" };

const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
const of = (n: NameList, kind: NameList["lists"][number]["kind"]) => n.lists.find((l) => l.kind === kind)?.names ?? [];

/**
 * A name for a race from the PHB "Names" sections. Adults only (elf and dragonborn child names are skipped).
 * Races that borrow (half-elf: elf or human; half-orc and tiefling: also human) pick their own lists or a
 * borrowed race's at random; humans pick one ethnic group. Undefined when the race has no names.
 */
export function rollName(lists: NameList[], raceId: string | undefined, rng: Rng, gender?: "Male" | "Female", subraceId?: string): RolledName | undefined {
  if (!raceId) return undefined;
  // lists for one subrace (githyanki, githzerai) are used only by it
  const own = lists.filter((n) => n.race === raceId && (!n.subrace || n.subrace === subraceId));
  const sources: NameList[][] = [];
  const mine = own.filter((n) => n.lists.length);
  if (mine.length) sources.push(mine);
  for (const r of own.flatMap((n) => n.alsoUse ?? [])) {
    const borrowed = lists.filter((n) => n.race === r && n.lists.length && !n.subrace);
    if (borrowed.length) sources.push(borrowed);
  }
  if (!sources.length) return undefined;
  const n = pick(rng, pick(rng, sources));
  const g = gender ?? (rng() < 0.5 ? "Male" : "Female");
  const virtue = of(n, "virtue");
  // tieflings: Infernal or "virtue" name (PHB p. 43)
  const gendered = of(n, g === "Male" ? "male" : "female");
  const given = virtue.length && rng() < 1 / 3 ? pick(rng, virtue) : pick(rng, gendered.length ? gendered : of(n, "any"));
  const family = of(n, "family");
  const fam = family.length ? pick(rng, family) : undefined;
  const nick = of(n, "nickname");
  // gnomes use up to three names: personal, clan and nickname (PHB p. 36)
  const nickname = !nick.length ? undefined : n.alwaysNickname ? pick(rng, nick) : rng() < 0.5 ? `“${pick(rng, nick)}”` : undefined;
  // orcs: an epithet from their tribe, half the time ("Grutok the Filthy")
  const epithets = of(n, "epithet");
  const epithet = epithets.length && rng() < 0.5 ? pick(rng, epithets).replace(/^The /, "the ") : undefined;
  const parts = !fam ? [given, n.alwaysNickname ? nickname : undefined, epithet] : n.familyFirst ? [fam, given] : [given, nickname, fam];
  return { name: parts.filter(Boolean).join(" "), gender: g };
}
