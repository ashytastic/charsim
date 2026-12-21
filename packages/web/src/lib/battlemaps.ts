import type { GridSpec } from "../components/BattleGrid";
import BATTLEMAPS from "./battlemaps.json";

/** The user's free-use battlemaps (data/scripts/build/battlemaps.py): image in the private bucket, grid + starting terrain. */
export const BATTLE_MAPS = BATTLEMAPS as { id: string; name: string; width: number; height: number; grid: GridSpec }[];

const MOODS: [string, RegExp][] = [
  ["glacier", /glacier|ice ?(field|shelf|cave)|iceberg|frozen lake/i],
  ["snow", /snow|frost|winter|icewind|tundra|ten[- ]towns|blizzard|cold/i],
  ["desert", /desert|sand|dune|oasis|waste|badlands/i],
  ["ship", /ship|boat|deck|harbou?r|dock|wharf|pier|sea|river|barge/i],
  ["mountain", /mountain|peak|cliff|pass|ridge|crag|cave|cavern|mine|hill/i],
  ["forest", /forest|wood|jungle|grove|thicket|swamp|marsh|trail|glade/i],
  ["camp", /camp|village|hamlet|farm|homestead|ruin|wagon|caravan/i],
  ["city", /city|town|street|alley|market|tavern|inn|manor|keep|castle|temple|hall|tower|house|mansion|sewer/i],
];
/** The stock battle map that fits a fight's place best (its scene, area and name), open plains when nothing says. */
export function stockMapFor(hint: string): (typeof BATTLE_MAPS)[number] {
  const id = MOODS.find(([, re]) => re.test(hint))?.[0] ?? "plains";
  return BATTLE_MAPS.find((b) => b.id === id) ?? BATTLE_MAPS[0]!;
}
