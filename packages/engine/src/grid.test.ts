import { describe, expect, it } from "vitest";
import {
  areaSquares, blankGrid, cover, deploy, footprint, distanceFt, inArea, movement, opportunityAttacks, rangedAttack, setTerrain, squaresCrossed,
  type BattleGrid, type Square, type Token,
} from "./grid.ts";

const T = (uid: string, x: number, y: number, more: Partial<Token> = {}): Token => ({ uid, x, y, size: "medium", side: "pc", ...more });
/** A grid drawn as text rows. */
const G = (rows: string[], diagonals: BattleGrid["diagonals"] = "5"): BattleGrid => ({ cols: rows[0]!.length, rows: rows.length, terrain: rows.join(""), diagonals });
const sorted = (s: Square[]) => s.map(([x, y]) => `${x},${y}`).sort();

describe("distance", () => {
  it("counts squares between the nearest squares of each space", () => {
    expect(distanceFt(T("a", 0, 0), T("b", 3, 4))).toBe(20);
    expect(distanceFt(T("a", 0, 0), T("b", 3, 4), "5-10")).toBe(25);
    expect(distanceFt(T("a", 0, 0, { size: "large" }), T("b", 3, 0))).toBe(10);
    expect(distanceFt(T("a", 0, 0), T("b", 1, 1))).toBe(5);
  });
});

describe("movement", () => {
  it("diagonals cost 5 ft, or alternate 5 and 10 ft with the DMG variant", () => {
    const g = blankGrid(11, 11);
    const m = T("m", 5, 5);
    expect(movement(g, [m], m, { budget: 30 }).cost(10, 10)).toBe(25);
    const alt = { ...g, diagonals: "5-10" as const };
    expect(movement(alt, [m], m, { budget: 30 }).cost(10, 10)).toBeUndefined();
    expect(movement(alt, [m], m, { budget: 30 }).cost(9, 9)).toBe(30);
    expect(movement(alt, [m], m, { budget: 30 }).cost(8, 9)).toBe(25); // 3 diagonals (5+10+5) and one straight
  });
  it("difficult terrain and crawling each add a foot per foot", () => {
    const g = G([".d...", ".d...", ".d..."]);
    const m = T("m", 0, 1);
    expect(movement(g, [m], m, { budget: 30 }).cost(2, 1)).toBe(15);
    expect(movement(g, [m], m, { budget: 30, crawl: true }).cost(2, 1)).toBe(25); // 10 + 15
    expect(movement(g, [m], m, { budget: 30, mode: "fly" }).cost(2, 1)).toBe(10);
  });
  it("deep water costs double without a swimming speed", () => {
    const g = G([".ww."]);
    const m = T("m", 0, 0);
    expect(movement(g, [m], m, { budget: 30 }).cost(3, 0)).toBe(25);
    const fish = T("m", 0, 0, { speeds: { walk: 10, swim: 40 } });
    expect(movement(g, [fish], fish, { budget: 30 }).cost(3, 0)).toBe(15);
  });
  it("moves through allies (difficult) but not hostile creatures, unless two sizes apart", () => {
    const g = G(["######", "......", "######"]);
    const m = T("m", 0, 1);
    const ally = T("a", 2, 1);
    const mv = movement(g, [m, ally], m, { budget: 30 });
    expect(mv.cost(3, 1)).toBe(20);
    expect(mv.cost(2, 1)).toBeUndefined(); // can't end in its space
    expect(movement(g, [m, T("h", 2, 1, { side: "monster" })], m, { budget: 30 }).cost(3, 1)).toBeUndefined();
    expect(movement(g, [m, T("h", 2, 1, { side: "monster", size: "tiny" })], m, { budget: 30 }).cost(3, 1)).toBe(20);
  });
  it("doesn't cut the corner of a wall", () => {
    const g = G([".#.", "...", "..."]);
    const m = T("m", 0, 0);
    expect(movement(g, [m], m, { budget: 30 }).cost(1, 1)).toBe(10);
    expect(movement(g, [m], m, { budget: 30 }).path(1, 1)).toEqual([[0, 0], [0, 1], [1, 1]]);
  });
  it("big creatures need room for their whole space", () => {
    const g = G(["#.#....", "#.#....", "#......", "#......"]);
    const ogre = T("o", 3, 2, { size: "large" });
    const mv = movement(g, [ogre], ogre, { budget: 40 });
    expect(mv.cost(5, 0)).toBe(10);
    expect(mv.cost(1, 0)).toBeUndefined(); // 1-square corridor
    expect(mv.cost(1, 2)).toBe(10);
  });
  it("only flyers cross pits and obstacles", () => {
    const g = G([".pp.", ".oo."]);
    const m = T("m", 0, 0);
    expect(movement(g, [m], m, { budget: 30 }).cost(3, 0)).toBeUndefined();
    expect(movement(g, [m], m, { budget: 30, mode: "fly" }).cost(3, 0)).toBe(15);
  });
});

describe("opportunity attacks", () => {
  const g = blankGrid(10, 10);
  it("happen when the mover leaves a hostile creature's reach", () => {
    const m = T("m", 2, 2), orc = T("orc", 3, 3, { side: "monster" });
    expect(opportunityAttacks(g, [m, orc], m, [[2, 2], [1, 1], [0, 0]])).toEqual([{ uid: "orc", step: 0 }]);
    expect(opportunityAttacks(g, [m, orc], m, [[2, 2], [2, 3], [2, 4]])).toEqual([]);
    expect(opportunityAttacks(g, [m, { ...orc, incapacitated: true }], m, [[2, 2], [1, 1]])).toEqual([]);
    const giant = T("g", 5, 5, { side: "monster" });
    expect(opportunityAttacks(g, [T("m", 4, 4), giant], T("m", 4, 4), [[4, 4], [3, 3], [2, 2]], () => 10)).toEqual([{ uid: "g", step: 1 }]);
  });
});

describe("ranged attacks", () => {
  const g = blankGrid(40, 5);
  it("long range and a hostile within 5 feet give disadvantage", () => {
    const archer = T("a", 0, 0), wolf = T("w", 10, 0, { side: "monster" });
    expect(rangedAttack(g, [archer, wolf], archer, wolf, { normal: 80, long: 320 })).toEqual({ possible: true, disadvantage: [], distance: 50 });
    expect(rangedAttack(g, [archer, wolf], archer, wolf, { normal: 30, long: 120 }).disadvantage).toEqual(["long range"]);
    expect(rangedAttack(g, [archer, wolf], archer, wolf, { normal: 30, long: 40 }).possible).toBe(false);
    const goblin = T("g", 1, 1, { side: "monster" });
    expect(rangedAttack(g, [archer, wolf, goblin], archer, wolf, { normal: 300 }).disadvantage).toEqual(["g within 5 ft"]);
  });
});

describe("cover", () => {
  it("traces lines from the attacker's best corner to a target square's corners", () => {
    const open = blankGrid(8, 3);
    expect(cover(open, [], T("a", 0, 0), T("t", 4, 0))).toBe("none");
    expect(cover(setTerrain(open, [[2, 0]], "#"), [], T("a", 0, 0), T("t", 4, 0))).toBe("half");
    expect(cover(setTerrain(open, [[2, 0], [2, 1], [2, 2]], "#"), [], T("a", 0, 1), T("t", 4, 1))).toBe("total");
    // a creature in between gives half cover
    expect(cover(open, [T("x", 2, 1)], T("a", 0, 1), T("t", 4, 1))).toBe("half");
  });
  it("an arrow slit gives three-quarters cover", () => {
    // the attacker stands right behind a wall with a slit; the target is far beyond it
    const g = G(["....#....", "....#....", ".........", "....#....", "....#...."]);
    expect(cover(g, [], T("t", 0, 2), T("a", 8, 0))).toBe("three-quarters");
  });
  it("crossing a square means passing through its inside", () => {
    expect(sorted(squaresCrossed(0, 0, 2, 2))).toEqual(["0,0", "1,1"]);
    expect(squaresCrossed(0, 1, 3, 1)).toEqual([]);
    expect(sorted(squaresCrossed(1, 0, 4, 1))).toEqual(["1,0", "2,0", "3,0"]);
  });
});

describe("areas of effect", () => {
  const g = blankGrid(12, 12);
  it("a 10-foot sphere covers the squares at least half inside it", () => {
    const s = areaSquares(g, { shape: "sphere", x: 5, y: 5, radius: 10 });
    expect(s).toHaveLength(12);
    expect(sorted(s)).not.toContain("3,3");
  });
  it("a 15-foot cone widens as it goes", () => {
    expect(sorted(areaSquares(g, { shape: "cone", x: 0, y: 5, length: 15, angle: 0 }))).toEqual(["1,4", "1,5", "2,4", "2,5"]);
  });
  it("a line from the middle of a square's edge covers one row", () => {
    expect(sorted(areaSquares(g, { shape: "line", x: 1, y: 5.5, length: 30, angle: 0 }))).toEqual(["1,5", "2,5", "3,5", "4,5", "5,5", "6,5"]);
  });
  it("walls keep an effect out", () => {
    const walled = setTerrain(g, [[6, 3], [6, 4], [6, 5], [6, 6], [6, 7]], "#");
    const s = sorted(areaSquares(walled, { shape: "sphere", x: 5, y: 5, radius: 15 }));
    expect(s).toContain("5,5");
    expect(s.some((k) => Number(k.split(",")[0]) >= 6)).toBe(false);
  });
  it("finds the creatures caught in it, by any square of their space", () => {
    const tokens = [T("a", 4, 4), T("b", 9, 9), T("c", 6, 2, { size: "large" })];
    expect(inArea(g, tokens, { shape: "cube", x: 4, y: 3, size: 15 }).map((t) => t.uid)).toEqual(["a", "c"]);
  });
});

describe("deploy", () => {
  const rng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const spaces = (sq: Square[], sizes: Token["size"][]) => sq.flatMap(([x, y], i) => { const n = footprint(sizes[i]!); const out: string[] = []; for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) out.push(`${x + k},${y + j}`); return out; });
  it("puts the party and the foes on free ground, apart, without overlaps", () => {
    const g = setTerrain(blankGrid(30, 30), [[10, 10], [11, 10], [12, 10]], "#");
    const party: Token["size"][] = ["medium", "medium", "small", "medium"], foes: Token["size"][] = ["large", "medium", "medium"];
    for (let s = 1; s < 20; s++) {
      const d = deploy(g, party, foes, { rng: rng(s), taken: [[0, 0]] })!;
      expect(d).not.toBeNull();
      const all = [...spaces(d.party, party), ...spaces(d.foes, foes)];
      expect(new Set(all).size).toBe(all.length);
      expect(all).not.toContain("0,0");
      for (const k of all) { const [x, y] = k.split(",").map(Number) as [number, number]; expect(g.terrain[y * 30 + x]).toBe("."); }
      const near = Math.min(...d.party.flatMap(([px, py]) => d.foes.map(([fx, fy], i) => distanceFt({ x: px, y: py, size: "medium" }, { x: fx, y: fy, size: foes[i]! }))));
      expect(near).toBeGreaterThanOrEqual(15);
    }
  });
  it("keeps both sides where they can reach each other on foot", () => {
    // a wall splits the map; the right part is 3 squares wide, too narrow for the gap, so both go left
    const g = G(Array.from({ length: 20 }, () => ".".repeat(16) + "#" + "...")) ;
    for (let s = 1; s < 10; s++) {
      const d = deploy(g, ["medium", "medium"], ["medium"], { rng: rng(s) })!;
      const xs = [...d.party, ...d.foes].map(([x]) => x);
      expect(xs.every((x) => x < 16) || xs.every((x) => x > 16)).toBe(true);
    }
  });
  it("puts each side's back line (archers, casters) 10–15 ft behind its front line", () => {
    const g = blankGrid(40, 40);
    const m = (x: number, y: number) => ({ x, y, size: "medium" as const });
    for (let s = 1; s < 30; s++) {
      const d = deploy(g, ["medium", "medium", { size: "medium", back: true }], ["medium", { size: "medium", back: true }, { size: "medium", back: true }], { rng: rng(s) })!;
      const toFoes = (sq: Square) => Math.min(...d.foes.map(([x, y]) => distanceFt(m(...sq), m(x, y))));
      const toParty = (sq: Square) => Math.min(...d.party.map(([x, y]) => distanceFt(m(...sq), m(x, y))));
      const frontGap = Math.min(toFoes(d.party[0]!), toFoes(d.party[1]!));
      expect(toFoes(d.party[2]!)).toBeGreaterThanOrEqual(frontGap + 5); // further from the enemy than the front line
      expect(Math.min(distanceFt(m(...d.party[2]!), m(...d.party[0]!)), distanceFt(m(...d.party[2]!), m(...d.party[1]!)))).toBeLessThanOrEqual(25); // but close behind it
      for (const b of [d.foes[1]!, d.foes[2]!]) expect(toParty(b)).toBeGreaterThanOrEqual(toParty(d.foes[0]!) + 5);
    }
  });
  it("keeps everyone together when the whole side fights from the back", () => {
    const d = deploy(blankGrid(30, 30), [{ size: "medium", back: true }, { size: "medium", back: true }], ["medium"], { rng: rng(4) })!;
    expect(distanceFt({ x: d.party[0]![0], y: d.party[0]![1], size: "medium" }, { x: d.party[1]![0], y: d.party[1]![1], size: "medium" })).toBeLessThanOrEqual(10);
  });
  it("returns null when nothing fits", () => {
    expect(deploy(G(["..", ".."]), ["huge"], ["medium"], { rng: rng(3) })).toBeNull();
  });
});
