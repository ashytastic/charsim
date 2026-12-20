import type { GridSpec } from "../components/BattleGrid";
import BATTLEMAPS from "./battlemaps.json";

/** The user's free-use battlemaps (data/scripts/build/battlemaps.py): image in the private bucket, grid + starting terrain. */
export const BATTLE_MAPS = BATTLEMAPS as { id: string; name: string; width: number; height: number; grid: GridSpec }[];
