/**
 * Battle grid rules: positions, movement, reach and range, cover and areas of effect on 5-foot squares.
 * Book rules: PHB pp. 181-182 (movement, difficult terrain, crawling, swimming), p. 191 (moving around other creatures,
 * creature size and space), p. 195 (opportunity attacks, ranged attacks in close combat), p. 196 (cover), p. 204
 * (areas of effect); DMG pp. 250-252 (grid play: diagonals, cover from corners, areas of effect on a grid).
 * Our rulings where the books are silent are marked "Ruling:".
 *
 * Coordinates are squares: x to the right, y down, (0, 0) the top-left square. A creature's position is the top-left
 * square of its space. Points between squares (corners, origins of areas) use the same units: the corner shared by
 * squares (0, 0) and (1, 1) is (1, 1).
 */

export const SQUARE_FT = 5;
/** PHB p. 192 / DMG p. 252: every diagonal costs 5 feet, or the DMG variant: the 1st 5 ft, the 2nd 10 ft, and so on. */
export type Diagonals = "5" | "5-10";
/**
 * One character per square, row by row:
 * "." open, "d" difficult terrain, "#" wall (blocks movement and sight), "o" obstacle (blocks walking, gives cover,
 * doesn't block sight: boulders, wagons, low walls), "w" deep water (swimming), "p" pit or chasm (only flying crosses).
 */
export type TerrainCode = "." | "d" | "#" | "o" | "w" | "p";
export const TERRAIN_CODES: TerrainCode[] = [".", "d", "#", "o", "w", "p"];
export type BattleGrid = { cols: number; rows: number; terrain: string; diagonals?: Diagonals };

export type CreatureSize = "tiny" | "small" | "medium" | "large" | "huge" | "gargantuan";
export type Speeds = { walk: number; fly?: number; swim?: number; climb?: number; burrow?: number; hover?: boolean };
export type Token = {
  uid: string; x: number; y: number; size: CreatureSize;
  /** Creatures on the same side are allies, others hostile ("pc", "monster", or any faction name). */
  side: string;
  speeds?: Speeds;
  /** Incapacitated creatures can't take reactions (no opportunity attacks) and don't hinder ranged attacks next to them. */
  incapacitated?: boolean;
};
export type Square = [number, number];
const key = (x: number, y: number) => `${x},${y}`;

export const blankGrid = (cols: number, rows: number, diagonals: Diagonals = "5"): BattleGrid => ({ cols, rows, terrain: ".".repeat(cols * rows), diagonals });
/** Outside the map counts as wall. */
export const terrainAt = (g: BattleGrid, x: number, y: number): TerrainCode =>
  x < 0 || y < 0 || x >= g.cols || y >= g.rows ? "#" : ((g.terrain[y * g.cols + x] ?? ".") as TerrainCode);
export function setTerrain(g: BattleGrid, squares: Square[], code: TerrainCode): BattleGrid {
  const t = g.terrain.split("");
  for (const [x, y] of squares) if (x >= 0 && y >= 0 && x < g.cols && y < g.rows) t[y * g.cols + x] = code;
  return { ...g, terrain: t.join("") };
}

// ---------------------------------------------------------------- size and space (PHB p. 191)

const SIZE_RANK: Record<CreatureSize, number> = { tiny: 0, small: 1, medium: 2, large: 3, huge: 4, gargantuan: 5 };
/**
 * Squares per side of a creature's space: Large 2×2, Huge 3×3, Gargantuan 4×4.
 * Ruling: a Tiny creature takes one square (its 2½ ft space doesn't fit the grid; several Tiny creatures may share
 * one in the book, which we don't model).
 */
export const footprint = (size: CreatureSize) => Math.max(1, SIZE_RANK[size] - 1);
export function squaresOf(t: Pick<Token, "size">, x: number, y: number): Square[] {
  const n = footprint(t.size), out: Square[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.push([x + i, y + j]);
  return out;
}
export const tokenSquares = (t: Token) => squaresOf(t, t.x, t.y);
const hostile = (a: Token, b: Token) => a.side !== b.side;
/** PHB p. 191: you can move through a hostile creature's space only if it is at least two sizes larger or smaller. */
export const canPassHostile = (mover: Token, other: Token) => Math.abs(SIZE_RANK[mover.size] - SIZE_RANK[other.size]) >= 2;

// ---------------------------------------------------------------- distance

/** Feet from one space to another: squares counted from the nearest square of each (DMG p. 251), diagonals per rule. */
export function distanceFt(a: Pick<Token, "x" | "y" | "size">, b: Pick<Token, "x" | "y" | "size">, diagonals: Diagonals = "5"): number {
  const fa = footprint(a.size), fb = footprint(b.size);
  const dx = Math.max(0, a.x - (b.x + fb - 1), b.x - (a.x + fa - 1));
  const dy = Math.max(0, a.y - (b.y + fb - 1), b.y - (a.y + fa - 1));
  return squaresFt(dx, dy, diagonals);
}
export const squaresFt = (dx: number, dy: number, diagonals: Diagonals = "5") => {
  const hi = Math.max(Math.abs(dx), Math.abs(dy)), lo = Math.min(Math.abs(dx), Math.abs(dy));
  return SQUARE_FT * (diagonals === "5" ? hi : hi + Math.floor(lo / 2));
};
export const withinReach = (a: Token, b: Token, reachFt: number, diagonals: Diagonals = "5") => distanceFt(a, b, diagonals) <= reachFt;

/**
 * A ranged attack (PHB p. 195): beyond long range it can't be made; past normal range, or with a hostile creature
 * within 5 feet of the attacker that can see it and isn't incapacitated, it has disadvantage.
 */
export function rangedAttack(grid: BattleGrid, tokens: Token[], attacker: Token, target: Token, range: { normal: number; long?: number }):
  { possible: boolean; disadvantage: string[]; distance: number } {
  const d = grid.diagonals ?? "5";
  const distance = distanceFt(attacker, target, d);
  const long = range.long ?? range.normal;
  if (distance > long) return { possible: false, disadvantage: [], distance };
  const why: string[] = [];
  if (distance > range.normal) why.push("long range");
  const close = tokens.find((t) => t.uid !== attacker.uid && hostile(attacker, t) && !t.incapacitated && distanceFt(attacker, t, d) <= SQUARE_FT);
  if (close) why.push(`${close.uid} within 5 ft`);
  return { possible: true, disadvantage: why, distance };
}

// ---------------------------------------------------------------- movement

export type MoveMode = "walk" | "fly";
export type MoveOptions = {
  /** Feet the mover may still spend (its speed, doubled by Dash, minus what it used). */
  budget: number;
  /** "walk" also swims (deep water costs double without a swimming speed); "fly" crosses pits, water, obstacles. */
  mode?: MoveMode;
  /** Prone and crawling: every foot costs 1 extra (PHB p. 182). */
  crawl?: boolean;
};
export type Movement = {
  /** Squares the mover can end on (its top-left square), with the feet it costs to get there. */
  ends: Map<string, number>;
  cost: (x: number, y: number) => number | undefined;
  /** Squares stepped through from the start to (x, y), both included; undefined when it can't end there. */
  path: (x: number, y: number) => Square[] | undefined;
};

/** Binary min-heap keyed by number. */
class Heap<T> {
  private a: [number, T][] = [];
  get size() { return this.a.length; }
  push(k: number, v: T) {
    const a = this.a;
    a.push([k, v]);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p]![0] <= a[i]![0]) break;
      [a[p], a[i]] = [a[i]!, a[p]!]; i = p;
    }
  }
  pop(): [number, T] | undefined {
    const a = this.a, top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l]![0] < a[m]![0]) m = l;
        if (r < a.length && a[r]![0] < a[m]![0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!]; i = m;
      }
    }
    return top;
  }
}

const DIRS: Square[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * Every square a creature can move to with the feet it has left (Dijkstra over squares).
 * - Difficult terrain, deep water without a swimming speed, and crawling each add 1 extra foot per foot (they stack:
 *   PHB p. 182 "2 extra feet in difficult terrain"); a Large or bigger creature pays when any square of its space does.
 * - Allies can be moved through (their space is difficult terrain, PHB p. 191); hostile creatures block unless two
 *   sizes apart; no one can end in another creature's space.
 * - Walls, obstacles and pits stop walkers; flyers cross obstacles, pits and water but not walls, and ignore ground
 *   difficult terrain. Climbing and burrowing aren't modelled.
 * - Ruling: no diagonal step past the corner of a wall (both squares beside the step must be free of walls).
 * - With the 5-10 diagonal rule the count of diagonals so far is part of the search state.
 */
export function movement(grid: BattleGrid, tokens: Token[], mover: Token, opts: MoveOptions): Movement {
  const mode = opts.mode ?? "walk";
  const fly = mode === "fly";
  const alt = (grid.diagonals ?? "5") === "5-10";
  const others = tokens.filter((t) => t.uid !== mover.uid);
  const occ = new Map<string, Token>();
  for (const t of others) for (const [x, y] of tokenSquares(t)) occ.set(key(x, y), t);
  const swims = !!mover.speeds?.swim;
  const n = footprint(mover.size);

  /** Extra feet per foot to enter a space at (x, y), or undefined if the mover can't be there at all. */
  const extra = (x: number, y: number): { extra: number; occupied: boolean } | undefined => {
    let difficult = false, water = false, occupied = false;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const t = terrainAt(grid, x + i, y + j);
      if (t === "#") return undefined;
      if (!fly && (t === "o" || t === "p")) return undefined;
      if (!fly && t === "d") difficult = true;
      if (!fly && t === "w" && !swims) water = true;
      const who = occ.get(key(x + i, y + j));
      if (who) {
        if (hostile(mover, who) && !canPassHostile(mover, who)) return undefined;
        occupied = true; difficult = true;
      }
    }
    return { extra: (difficult ? 1 : 0) + (water ? 1 : 0) + (opts.crawl ? 1 : 0), occupied };
  };
  const wallBeside = (x: number, y: number) => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (terrainAt(grid, x + i, y + j) === "#") return true;
    return false;
  };

  // state: x, y, parity of diagonals taken (only with the 5-10 rule)
  const sk = (x: number, y: number, p: number) => `${x},${y},${p}`;
  const best = new Map<string, number>();
  const prev = new Map<string, string>();
  const heap = new Heap<[number, number, number]>();
  const start = sk(mover.x, mover.y, 0);
  best.set(start, 0);
  heap.push(0, [mover.x, mover.y, 0]);
  while (heap.size) {
    const [c, [x, y, p]] = heap.pop()!;
    const here = sk(x, y, p);
    if (c > (best.get(here) ?? Infinity)) continue;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      const e = extra(nx, ny);
      if (!e) continue;
      const diag = dx !== 0 && dy !== 0;
      if (diag && (wallBeside(x + dx, y) || wallBeside(x, y + dy))) continue;
      const step = diag && alt && p === 1 ? 10 : SQUARE_FT;
      const nc = c + step * (1 + e.extra);
      if (nc > opts.budget) continue;
      const np = diag && alt ? 1 - p : p;
      const nk = sk(nx, ny, np);
      if (nc >= (best.get(nk) ?? Infinity)) continue;
      best.set(nk, nc);
      prev.set(nk, here);
      heap.push(nc, [nx, ny, np]);
    }
  }

  const ends = new Map<string, number>();
  const endState = new Map<string, string>();
  for (const [s, c] of best) {
    const [x, y] = s.split(",").map(Number) as [number, number];
    if (extra(x, y)?.occupied && !(x === mover.x && y === mover.y)) continue;
    const k = key(x, y);
    if (c < (ends.get(k) ?? Infinity)) { ends.set(k, c); endState.set(k, s); }
  }
  return {
    ends,
    cost: (x, y) => ends.get(key(x, y)),
    path: (x, y) => {
      let s = endState.get(key(x, y));
      if (!s) return undefined;
      const out: Square[] = [];
      while (s) {
        const [sx, sy] = s.split(",").map(Number) as [number, number];
        out.push([sx, sy]);
        s = prev.get(s);
      }
      return out.reverse();
    },
  };
}

/**
 * Opportunity attacks a path provokes (PHB p. 195): each hostile creature that isn't incapacitated gets one when the
 * mover leaves its reach. `reach` gives each creature's reach in feet (default 5). Disengage: pass no path.
 */
export function opportunityAttacks(grid: BattleGrid, tokens: Token[], mover: Token, path: Square[], reach: (t: Token) => number = () => SQUARE_FT):
  { uid: string; step: number }[] {
  const d = grid.diagonals ?? "5";
  const out: { uid: string; step: number }[] = [];
  for (const h of tokens) {
    if (h.uid === mover.uid || !hostile(mover, h) || h.incapacitated) continue;
    const r = reach(h);
    for (let i = 0; i + 1 < path.length; i++) {
      const [ax, ay] = path[i]!, [bx, by] = path[i + 1]!;
      if (distanceFt({ ...mover, x: ax, y: ay }, h, d) <= r && distanceFt({ ...mover, x: bx, y: by }, h, d) > r) { out.push({ uid: h.uid, step: i }); break; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- line of sight and cover (DMG p. 251)

const EPS = 1e-9;
/** Squares whose inside a segment passes through (touching an edge or a corner doesn't count). */
export function squaresCrossed(x0: number, y0: number, x1: number, y1: number): Square[] {
  const out: Square[] = [];
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const rowsBetween = (c: number, lo: number, hi: number) => {
    if (hi - lo < EPS) { if (Math.abs(lo - Math.round(lo)) > EPS) out.push([c, Math.floor(lo)]); return; }
    for (let r = Math.floor(lo); r < hi; r++) if (r + 1 > lo + EPS && r < hi - EPS) out.push([c, r]);
  };
  if (maxX - minX < EPS) {
    if (Math.abs(x0 - Math.round(x0)) > EPS) rowsBetween(Math.floor(x0), Math.min(y0, y1), Math.max(y0, y1));
    return out;
  }
  for (let c = Math.floor(minX); c < maxX; c++) {
    const xa = Math.max(c, minX), xb = Math.min(c + 1, maxX);
    if (xb - xa < EPS) continue;
    const ya = y0 + ((xa - x0) * (y1 - y0)) / (x1 - x0), yb = y0 + ((xb - x0) * (y1 - y0)) / (x1 - x0);
    rowsBetween(c, Math.min(ya, yb), Math.max(ya, yb));
  }
  return out;
}

/**
 * Pairs of squares a segment slides between without entering either: along a grid line, or through a corner point
 * between two diagonal squares. Ruling: the segment is blocked there only when both squares block (a wall's seam or
 * two walls meeting at a corner leave no gap to see through).
 */
export function seams(x0: number, y0: number, x1: number, y1: number): [Square, Square][] {
  const out: [Square, Square][] = [];
  const isInt = (n: number) => Math.abs(n - Math.round(n)) < EPS;
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  if (maxY - minY < EPS) {
    if (!isInt(y0)) return out;
    const Y = Math.round(y0);
    for (let c = Math.floor(minX); c < maxX; c++) if (Math.min(c + 1, maxX) - Math.max(c, minX) > EPS) out.push([[c, Y - 1], [c, Y]]);
    return out;
  }
  if (maxX - minX < EPS) {
    if (!isInt(x0)) return out;
    const X = Math.round(x0);
    for (let r = Math.floor(minY); r < maxY; r++) if (Math.min(r + 1, maxY) - Math.max(r, minY) > EPS) out.push([[X - 1, r], [X, r]]);
    return out;
  }
  const rising = (x1 - x0) * (y1 - y0) > 0; // down-right or up-left on screen
  for (let X = Math.floor(minX) + 1; X < maxX - EPS; X++) {
    if (X <= minX + EPS) continue;
    const y = y0 + ((X - x0) * (y1 - y0)) / (x1 - x0);
    if (!isInt(y)) continue;
    const Y = Math.round(y);
    out.push(rising ? [[X, Y - 1], [X - 1, Y]] : [[X - 1, Y - 1], [X, Y]]);
  }
  return out;
}

/** What stops a straight line: "wall" if a wall does, "other" if only obstacles or creatures (`creature(x, y)`), else null. */
export function lineBlock(grid: BattleGrid, x0: number, y0: number, x1: number, y1: number, creature: (x: number, y: number) => boolean = () => false): "wall" | "other" | null {
  const kind = (x: number, y: number) => {
    const t = terrainAt(grid, x, y);
    return t === "#" ? "wall" : t === "o" || creature(x, y) ? "other" : null;
  };
  let wall = false, other = false;
  for (const [x, y] of squaresCrossed(x0, y0, x1, y1)) {
    const k = kind(x, y);
    if (k === "wall") wall = true; else if (k) other = true;
  }
  for (const [a, b] of seams(x0, y0, x1, y1)) {
    const ka = kind(...a), kb = kind(...b);
    if (!ka || !kb) continue;
    if (ka === "wall" && kb === "wall") wall = true; else other = true;
  }
  return wall ? "wall" : other ? "other" : null;
}

export type Cover = "none" | "half" | "three-quarters" | "total";
/**
 * Cover on a grid (DMG p. 251): from the corner of the attacker's space that sees best, trace lines to the four
 * corners of the target square that is best seen; 1-2 blocked lines = half cover, 3-4 = three-quarters. Walls,
 * obstacles and other creatures block lines.
 * Ruling: total cover when every line from every corner to every target square is blocked by walls; lines blocked
 * only partly by walls but all four blocked count as three-quarters ("the attack can still reach the target").
 * The attacker's corners are the corners of every square of its space.
 */
export function cover(grid: BattleGrid, tokens: Token[], attacker: Pick<Token, "uid" | "x" | "y" | "size">, target: Token): Cover {
  const occ = new Set<string>();
  for (const t of tokens) if (t.uid !== attacker.uid && t.uid !== target.uid) for (const [x, y] of tokenSquares(t)) occ.add(key(x, y));
  const fa = footprint(attacker.size);
  const corners: Square[] = [];
  for (let j = 0; j <= fa; j++) for (let i = 0; i <= fa; i++) corners.push([attacker.x + i, attacker.y + j]);
  let fewest = 5, anyGap = false;
  for (const [cx, cy] of corners) {
    for (const [tx, ty] of tokenSquares(target)) {
      let blocked = 0;
      for (const [px, py] of [[tx, ty], [tx + 1, ty], [tx, ty + 1], [tx + 1, ty + 1]] as Square[]) {
        const b = lineBlock(grid, cx, cy, px, py, (sx, sy) => occ.has(key(sx, sy)));
        if (b) blocked++;
        if (b !== "wall") anyGap = true;
      }
      fewest = Math.min(fewest, blocked);
    }
  }
  if (!anyGap) return "total";
  return fewest === 0 ? "none" : fewest <= 2 ? "half" : "three-quarters";
}
/** AC and Dexterity saving throw bonus from cover (PHB p. 196). */
export const COVER_BONUS: Record<Cover, number> = { none: 0, half: 2, "three-quarters": 5, total: 0 };

/** True when a straight line between two points doesn't pass through a wall. */
export const clearLine = (grid: BattleGrid, x0: number, y0: number, x1: number, y1: number) => lineBlock(grid, x0, y0, x1, y1) !== "wall";

// ---------------------------------------------------------------- areas of effect (PHB p. 204, DMG p. 251)

/**
 * An area of effect in feet. Origins are grid points (square units). Direction is an angle in degrees, 0 = right
 * (+x), 90 = down (+y). A cube is given by its top-left corner (the DMG lets its origin lie anywhere on a face).
 */
export type Area =
  | { shape: "sphere"; x: number; y: number; radius: number }
  | { shape: "cone"; x: number; y: number; length: number; angle: number }
  | { shape: "line"; x: number; y: number; length: number; width?: number; angle: number }
  | { shape: "cube"; x: number; y: number; size: number };

function inside(a: Area, px: number, py: number): boolean {
  const ft = (n: number) => n / SQUARE_FT;
  if (a.shape === "cube") return px >= a.x && px <= a.x + ft(a.size) && py >= a.y && py <= a.y + ft(a.size);
  const vx = px - a.x, vy = py - a.y;
  if (a.shape === "sphere") return Math.hypot(vx, vy) <= ft(a.radius);
  const r = (a.angle * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
  const along = vx * dx + vy * dy, across = Math.abs(-vx * dy + vy * dx);
  if (a.shape === "cone") return along >= 0 && along <= ft(a.length) && across <= along / 2; // width = distance from origin
  return along >= 0 && along <= ft(a.length) && across <= ft(a.width ?? SQUARE_FT) / 2;
}
function bounds(a: Area): [number, number, number, number] {
  const ft = (n: number) => n / SQUARE_FT;
  if (a.shape === "cube") return [a.x, a.y, a.x + ft(a.size), a.y + ft(a.size)];
  const r = ft(a.shape === "sphere" ? a.radius : a.length + (a.shape === "line" ? (a.width ?? SQUARE_FT) : 0));
  return [a.x - r, a.y - r, a.x + r, a.y + r];
}

/**
 * Squares an area covers: those at least half inside the shape (DMG p. 251 for circles; we use it for every shape),
 * measured on an 8×8 sample per square, and reachable from the origin by a line that no wall blocks (PHB p. 204: an
 * effect spreads in straight lines from its point of origin; total cover keeps a square out).
 */
export function areaSquares(grid: BattleGrid, a: Area): Square[] {
  const [x0, y0, x1, y1] = bounds(a);
  const out: Square[] = [];
  const S = 8;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(grid.rows, Math.ceil(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(grid.cols, Math.ceil(x1)); x++) {
      let hits = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) if (inside(a, x + (i + 0.5) / S, y + (j + 0.5) / S)) hits++;
      if (hits * 2 < S * S || terrainAt(grid, x, y) === "#") continue;
      // origin to the square's centre; a cube's "origin" is its centre
      const [ox, oy] = a.shape === "cube" ? [a.x + a.size / SQUARE_FT / 2, a.y + a.size / SQUARE_FT / 2] : [a.x, a.y];
      if (clearLine(grid, ox, oy, x + 0.5, y + 0.5)) out.push([x, y]);
    }
  }
  return out;
}
/** Creatures with any square of their space in the area. */
export function inArea(grid: BattleGrid, tokens: Token[], a: Area): Token[] {
  const set = new Set(areaSquares(grid, a).map(([x, y]) => key(x, y)));
  return tokens.filter((t) => tokenSquares(t).some(([x, y]) => set.has(key(x, y))));
}


// ---------------------------------------------------------------- setting up a fight

const standable = (g: BattleGrid, x: number, y: number) => { const t = terrainAt(g, x, y); return t === "." || t === "d"; };
/** Squares reachable on foot from a square (walls, obstacles, water and pits block; creatures are ignored). */
function walkRegion(g: BattleGrid, x0: number, y0: number): Set<string> {
  const seen = new Set<string>([key(x0, y0)]), todo: Square[] = [[x0, y0]];
  while (todo.length) {
    const [x, y] = todo.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy, k = key(nx, ny);
      if (!seen.has(k) && standable(g, nx, ny)) { seen.add(k); todo.push([nx, ny]); }
    }
  }
  return seen;
}
/** One side's spaces around a centre: largest first, each in the nearest free spot that fits (ring by ring). */
function cluster(g: BattleGrid, cx: number, cy: number, sizes: CreatureSize[], taken: Set<string>, region: Set<string>, radius: number): Square[] | null {
  const order = sizes.map((s, i) => [s, i] as const).sort((a, b) => footprint(b[0]) - footprint(a[0]));
  const out: Square[] = new Array(sizes.length);
  const used = new Set(taken);
  for (const [size, i] of order) {
    let spot: Square | null = null;
    for (let r = 0; r <= radius && !spot; r++) {
      for (let y = cy - r; y <= cy + r && !spot; y++) for (let x = cx - r; x <= cx + r && !spot; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        const sq = squaresOf({ size }, x, y);
        if (sq.every(([a, b]) => standable(g, a, b) && region.has(key(a, b)) && !used.has(key(a, b)))) spot = [x, y];
      }
    }
    if (!spot) return null;
    for (const [a, b] of squaresOf({ size }, spot[0], spot[1])) used.add(key(a, b));
    out[i] = spot;
  }
  return out;
}

export type Deployment = { party: Square[]; foes: Square[] };
/** Someone to place: a size, and whether they fight from the back (archers, casters). */
export type DeployUnit = CreatureSize | { size: CreatureSize; back?: boolean };
const sizeOfUnit = (u: DeployUnit) => (typeof u === "string" ? u : u.size);
const isBack = (u: DeployUnit) => typeof u !== "string" && !!u.back;
/**
 * Where a fight starts on a battle map (our heuristic, the DM moves tokens as they like): the party grouped on one
 * side, the foes grouped about `gapFt` away across the map, both on open or difficult ground that connects on foot,
 * clear of the squares already `taken`. Each side's back line (archers, casters) stands 10–15 ft behind its front line,
 * away from the other side, when there's room (else with the front). Tries random directions; a smaller gap if the map
 * is too cramped. Returns null when there's no room. Positions are top-left squares, in the order given.
 */
export function deploy(grid: BattleGrid, party: DeployUnit[], foes: DeployUnit[], opts: { gapFt?: number; rng?: () => number; taken?: Square[] } = {}): Deployment | null {
  const rng = opts.rng ?? Math.random;
  const taken = new Set((opts.taken ?? []).map(([x, y]) => key(x, y)));
  const want = Math.max(2, Math.round((opts.gapFt ?? 40) / SQUARE_FT));
  const radius = Math.max(3, Math.ceil(Math.sqrt(Math.max(party.length, foes.length)) * 2) + 2);
  const regions = new Map<string, Set<string>>();
  const regionOf = (x: number, y: number) => {
    for (const r of regions.values()) if (r.has(key(x, y))) return r;
    const r = walkRegion(grid, x, y);
    regions.set(key(x, y), r);
    return r;
  };
  // one side: the front line around (cx, cy), the back line `depth` squares further from the enemy (along −(ux, uy))
  const side = (units: DeployUnit[], cx: number, cy: number, ux: number, uy: number, depth: number, used: Set<string>, region: Set<string>): Square[] | null => {
    const all = units.map((u, i) => [u, i] as const);
    const front = all.filter(([u]) => !isBack(u)), back = all.filter(([u]) => isBack(u));
    const out: Square[] = new Array(units.length);
    const put = (list: (readonly [DeployUnit, number])[], x: number, y: number, r: number) => {
      const got = cluster(grid, x, y, list.map(([u]) => sizeOfUnit(u)), used, region, r);
      if (!got) return false;
      got.forEach((sq, j) => { out[list[j]![1]] = sq; squaresOf({ size: sizeOfUnit(list[j]![0]) }, sq[0], sq[1]).forEach(([a, b]) => used.add(key(a, b))); });
      return true;
    };
    if (!front.length || !back.length) return put(all, cx, cy, radius) ? out : null;
    if (!put(front, cx, cy, radius)) return null;
    const bx = Math.round(cx - ux * depth), by = Math.round(cy - uy * depth);
    // the back line close behind its own front: a tight radius, so it doesn't spill forward
    if (standable(grid, bx, by) && region.has(key(bx, by)) && put(back, bx, by, Math.max(2, Math.ceil(Math.sqrt(back.length)) + 1))) return out;
    return put(back, cx, cy, radius) ? out : null;
  };
  for (const scale of [1, 0.6, 0.3]) {
    const gap = Math.max(2, Math.round(want * scale));
    for (let attempt = 0; attempt < 80; attempt++) {
      const a = rng() * Math.PI * 2;
      const mx = grid.cols / 2 + (rng() - 0.5) * grid.cols / 2, my = grid.rows / 2 + (rng() - 0.5) * grid.rows / 2;
      const px = Math.round(mx - Math.cos(a) * gap / 2), py = Math.round(my - Math.sin(a) * gap / 2);
      const fx = Math.round(mx + Math.cos(a) * gap / 2), fy = Math.round(my + Math.sin(a) * gap / 2);
      if (!standable(grid, px, py) || !standable(grid, fx, fy)) continue;
      const region = regionOf(px, py);
      if (!region.has(key(fx, fy))) continue;
      const depth = rng() < 0.5 ? 2 : 3; // 10 or 15 feet
      const used = new Set(taken);
      const ps = side(party, px, py, Math.cos(a), Math.sin(a), depth, used, region);
      if (!ps) continue;
      const fs = side(foes, fx, fy, -Math.cos(a), -Math.sin(a), depth, used, region);
      if (fs) return { party: ps, foes: fs };
    }
  }
  return null;
}
