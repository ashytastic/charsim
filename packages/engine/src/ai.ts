/**
 * The AI DM's monster turns (milestone step 3): a proposal for one monster's turn on the battle grid, for the DM to
 * approve. No language model: every square the monster can reach is scored with every option it has (its attacks,
 * Multiattack, area saves such as breath weapons), by expected damage (hit chance against AC + cover, advantage and
 * disadvantage from conditions and range, save chances), opportunity attacks its path provokes, and its role (archers
 * and casters keep their distance, brutes close in). Then leniency: monsters don't finish downed characters, spread
 * damage instead of dropping a character, hold back their big abilities when the party struggles, and flee or
 * surrender when the fight is lost. The weights here are first guesses (our rulings, not book rules); the DM's
 * accept/override is what will tune them later.
 */
import type { Ability, Monster, StatEntry } from "@dnd/schema";
import { areaSquares, cover, COVER_BONUS, distanceFt, footprint, movement, opportunityAttacks, SQUARE_FT, type Area, type BattleGrid, type Square, type Token } from "./grid.ts";
import { hitDamage, multiattackPlan } from "./monster-turn.ts";

export type Leniency = "off" | "gentle" | "kind";
export type RollMode = "normal" | "advantage" | "disadvantage";
/** A creature on the grid with what the AI needs to know about it. */
export type Unit = Token & {
  name: string; pc: boolean; hp: number; maxHp: number; ac: number;
  conditions?: string[];
  /** Melee reach in feet (its opportunity attacks), default 5. */
  reach?: number;
  saves?: Partial<Record<Ability, number>>;
  /** Rough damage of one of its attacks, for opportunity-attack risk; default 6. */
  threat?: number;
};
export type PlannedAttack = { entry: string; target: string; mode: RollMode; option: number; expected: number; melee: boolean };
export type AreaShape = Area | { shape: "aura"; radius: number };
export type PlannedArea = { entry: string; shape: AreaShape; targets: string[]; allies: string[]; expected: number };
export type TurnPlan = {
  kind: "attack" | "area" | "dash" | "flee" | "hold";
  move?: { to: Square; path: Square[]; cost: number; oas: string[]; dash?: boolean; disengage?: boolean };
  attacks: PlannedAttack[];
  area?: PlannedArea;
  score: number;
  summary: string;
  why: string[];
  alternatives: { summary: string; score: number }[];
};
export type TurnInput = {
  grid: BattleGrid; units: Unit[]; me: string; monster: Monster;
  /** Recharge abilities it has spent; feet it already moved this turn. */
  spent?: string[]; moved?: number; leniency?: Leniency;
};

/** How much more an attack of its own style is worth to it (brute: melee, archer: ranged). Our weight. */
const ROLE_BONUS = 1.2;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const pct = (p: number) => `${Math.round(p * 100)}%`;
const mod = (score: number) => Math.floor((score - 10) / 2);

/** d20 + toHit ≥ AC; a natural 1 misses and a natural 20 hits (PHB p. 194); advantage/disadvantage roll twice. */
export function hitChance(toHit: number, ac: number, mode: RollMode = "normal"): number {
  const p = clamp((21 - (ac - toHit)) / 20, 0.05, 0.95);
  return mode === "advantage" ? 1 - (1 - p) ** 2 : mode === "disadvantage" ? p * p : p;
}
/** d20 + bonus ≥ DC succeeds (no automatic success or failure on saves). */
export const saveChance = (dc: number, bonus: number) => clamp((21 - dc + bonus) / 20, 0, 1);

const ADV_AGAINST = ["blinded", "paralyzed", "petrified", "restrained", "stunned", "unconscious"];
const DIS_ATTACKER = ["blinded", "frightened", "poisoned", "prone", "restrained"];
/** PHB appendix A: conditions on either side, prone by distance, invisibility; plus extra reasons for disadvantage. */
export function attackMode(attacker: Pick<Unit, "conditions">, target: Pick<Unit, "conditions">, distFt: number, disadvantage = false): RollMode {
  const tc = target.conditions ?? [], ac = attacker.conditions ?? [];
  let adv = tc.some((c) => ADV_AGAINST.includes(c)) || ac.includes("invisible");
  let dis = disadvantage || ac.some((c) => DIS_ATTACKER.includes(c)) || tc.includes("invisible");
  if (tc.includes("prone")) { if (distFt <= SQUARE_FT) adv = true; else dis = true; }
  return adv && !dis ? "advantage" : dis && !adv ? "disadvantage" : "normal";
}

// ---------------------------------------------------------------- what the monster can do

type Weapon = { entry: StatEntry; melee: boolean; toHit: number; avg: number; option: number; reach: number; normal: number; long: number };
const sum = (parts: { average: number }[]) => parts.reduce((t, p) => t + p.average, 0);

/** Attack entries as melee and ranged uses, each with the damage alternative that suits it. */
export function weaponsOf(actions: StatEntry[]): Weapon[] {
  const out: Weapon[] = [];
  for (const e of actions) {
    const a = e.attack;
    if (!a) continue;
    const opts = hitDamage(e).options;
    const pick = (want: RegExp | null) => {
      const labelled = want ? opts.findIndex((o) => want.test(o.label)) : -1;
      if (labelled >= 0) return labelled;
      let best = 0;
      opts.forEach((o, i) => { if (!/^at range$|^in melee$/.test(o.label) && sum(o.parts) > sum(opts[best]!.parts)) best = i; });
      return best;
    };
    if (a.kind.includes("melee")) {
      const option = pick(/in melee/);
      out.push({ entry: e, melee: true, toHit: a.toHit, avg: sum(opts[option]!.parts), option, reach: a.reach ?? 5, normal: 0, long: 0 });
    }
    if (a.kind.includes("ranged")) {
      const option = pick(/at range/);
      const normal = a.range?.normal ?? 30;
      out.push({ entry: e, melee: false, toHit: a.toHit, avg: sum(opts[option]!.parts), option, reach: 0, normal, long: a.range?.long ?? normal });
    }
  }
  return out;
}

export type AreaSpec =
  | { shape: "cone"; length: number } | { shape: "line"; length: number; width: number } | { shape: "cube"; size: number }
  | { shape: "aura"; radius: number; choice: boolean } | { shape: "sphere"; radius: number; range: number };
/** The area a save entry's text describes: "60-foot cone", "90-foot line that is 5 feet wide", "each creature within 10 feet of it". */
export function areaOf(text: string): AreaSpec | undefined {
  let m: RegExpExecArray | null;
  if ((m = /(\d+)-foot line that is (\d+) feet wide/i.exec(text))) return { shape: "line", length: +m[1]!, width: +m[2]! };
  if ((m = /(\d+)-foot cone/i.exec(text))) return { shape: "cone", length: +m[1]! };
  if ((m = /(\d+)-foot cube/i.exec(text))) return { shape: "cube", size: +m[1]! };
  if ((m = /(\d+)-foot-radius sphere centered on a point[^.]*?within (\d+) feet/i.exec(text))) return { shape: "sphere", radius: +m[1]!, range: +m[2]! };
  if ((m = /each creature (of [^.]*?choice )?(?:that is )?within (\d+) feet of/i.exec(text))) return { shape: "aura", radius: +m[2]!, choice: !!m[1] };
  return undefined;
}

// ---------------------------------------------------------------- planning

type Option = { score: number; summary: string; why: string[]; attacks: PlannedAttack[]; area?: PlannedArea; kind: TurnPlan["kind"] };
type Spot = { sq: Square; cost: number; path: Square[]; oas: string[]; risk: number };

export function planTurn(input: TurnInput): TurnPlan {
  const { grid, units, monster } = input;
  const leniency = input.leniency ?? "gentle";
  const me = units.find((u) => u.uid === input.me);
  if (!me) throw new Error("planTurn: the monster isn't on the grid");
  const d = grid.diagonals ?? "5";
  const hostiles = units.filter((u) => u.side !== me.side && u.uid !== me.uid);
  const allies = units.filter((u) => u.side === me.side && u.uid !== me.uid);
  const up = (u: Unit) => u.hp > 0;
  const pcs = units.filter((u) => u.pc);
  const struggling = pcs.length > 0 && (pcs.some((u) => !up(u)) || pcs.reduce((t, u) => t + u.hp / Math.max(1, u.maxHp), 0) / pcs.length < 0.4);
  const int = monster.abilities.int;
  const why: string[] = [];

  // ---- flee or surrender when the fight is lost
  const mindless = ["construct", "ooze", "plant", "undead"].includes(monster.type) || int <= 2;
  const alliesUp = allies.filter(up).length, hostilesUp = hostiles.filter(up).length;
  const lost = me.hp <= me.maxHp / 4 && hostilesUp > 0 &&
    (leniency === "kind" || (leniency === "gentle" ? alliesUp < hostilesUp : alliesUp === 0 && hostilesUp >= 2));
  const fly = (me.speeds?.fly ?? 0) > (me.speeds?.walk ?? 0);
  const speed = (fly ? me.speeds?.fly : me.speeds?.walk) ?? 30;
  const moved = input.moved ?? 0;
  const tokens: Token[] = units;
  const reachOf = (t: Token) => units.find((u) => u.uid === t.uid)?.reach ?? 5;
  const threatOf = (uid: string) => units.find((u) => u.uid === uid)?.threat ?? 6;
  const spotsFor = (budget: number, withOas: boolean): Spot[] => {
    const mv = movement(grid, tokens, me, { budget, mode: fly ? "fly" : "walk", crawl: me.conditions?.includes("prone") });
    return [...mv.ends].map(([k, cost]) => {
      const sq = k.split(",").map(Number) as Square;
      const path = mv.path(sq[0], sq[1])!;
      const oas = withOas ? opportunityAttacks(grid, tokens, me, path, reachOf).map((o) => o.uid).filter((u) => up(units.find((x) => x.uid === u)!)) : [];
      return { sq, cost, path, oas, risk: oas.reduce((t, u) => t + threatOf(u) * 0.6, 0) };
    });
  };
  const nearestHostile = (x: number, y: number) => Math.min(...hostiles.filter(up).map((h) => distanceFt({ ...me, x, y }, h, d)));
  const name = (uid: string) => units.find((u) => u.uid === uid)?.name ?? "?";

  if (lost && !mindless) {
    const engaged = hostiles.some((h) => up(h) && !h.incapacitated && distanceFt(me, h, d) <= (h.reach ?? 5));
    const spots = spotsFor(engaged ? speed - moved : speed * 2 - moved, false);
    const best = spots.reduce((a, b) => (nearestHostile(...b.sq) > nearestHostile(...a.sq) || (nearestHostile(...b.sq) === nearestHostile(...a.sq) && b.cost < a.cost) ? b : a));
    const surrender = int >= 6 && monster.type === "humanoid";
    return {
      kind: "flee", attacks: [], score: 0, alternatives: [],
      move: { to: best.sq, path: best.path, cost: best.cost, oas: [], dash: !engaged, disengage: engaged },
      summary: `Flees: ${engaged ? "Disengage" : "Dash"}, ${best.cost} ft away${surrender ? " (or surrenders)" : ""}`,
      why: [`${me.hp}/${me.maxHp} HP, ${alliesUp} ${alliesUp === 1 ? "ally" : "allies"} standing against ${hostilesUp}: the fight is lost for it (leniency ${leniency}).`,
        ...(surrender ? ["An intelligent humanoid might throw down its weapons and beg for mercy instead."] : [])],
    };
  }

  // ---- what an attack on a target is worth, with leniency
  const dealt = new Map<string, number>();
  const valueOf = (t: Unit, expected: number, notes?: string[]) => {
    if (t.side === me.side) return -expected;
    const before = dealt.get(t.uid) ?? 0;
    if (!up(t)) {
      if (leniency !== "off") { notes?.push(`${t.name} is down: left alone (leniency ${leniency}).`); return 0; }
      return expected * 0.3;
    }
    let v = Math.min(expected, Math.max(1, t.hp - before));
    if (t.pc && before + expected >= t.hp) {
      if (leniency === "off") v += 3;
      else { v *= leniency === "gentle" ? 0.6 : 0.3; notes?.push(`${t.name} would likely drop: damage is spread (leniency ${leniency}).`); }
    } else if (t.pc && leniency === "kind" && t.hp <= t.maxHp / 4) v *= 0.6;
    return v;
  };
  const big = (e: StatEntry) => !!(e.usage?.recharge || e.usage?.perDay);
  const holdBack = (e: StatEntry) => (big(e) && struggling ? (leniency === "kind" ? 0 : leniency === "gentle" ? 0.6 : 1) : 1);

  // ---- attacks from a square: Multiattack (each attack picks its own target) or the best single attack
  const weapons = weaponsOf(monster.actions);
  const multi = monster.actions.find((e) => /^multiattack/i.test(e.name));
  const plan = multi ? multiattackPlan(multi.text, monster.actions) : undefined;
  const ranged = weapons.filter((w) => !w.melee), melee = weapons.filter((w) => w.melee);
  const bestOf = (ws: Weapon[]) => Math.max(0, ...ws.map((w) => w.avg * hitChance(w.toHit, 14)));
  const archer = ranged.length > 0 && bestOf(ranged) >= bestOf(melee);
  if (archer) why.push(`${monster.name} fights best at range: it keeps its distance.`);

  const attacksFrom = (sq: Square, withCover: boolean): Option => {
    const at: Unit = { ...me, x: sq[0], y: sq[1] };
    const pressed = hostiles.some((h) => up(h) && !h.incapacitated && distanceFt(at, h, d) <= SQUARE_FT);
    let notes: string[] = [];
    const one = (entryName: string): PlannedAttack | undefined => {
      let best: { a: PlannedAttack; v: number } | undefined;
      for (const w of weapons.filter((x) => x.entry.name === entryName)) {
        for (const t of units) {
          if (t.uid === me.uid || t.side === me.side) continue;
          const dist = distanceFt(at, t, d);
          if (w.melee ? dist > w.reach : dist > w.long) continue;
          let ac = t.ac;
          if (withCover && !w.melee) {
            const c = cover(grid, tokens, at, t);
            if (c === "total") continue;
            ac += COVER_BONUS[c];
          }
          const mode = attackMode(at, t, dist, !w.melee && (dist > w.normal || pressed));
          const expected = w.avg * hitChance(w.toHit, ac, mode);
          // role: brutes would rather swing than throw, archers rather shoot than stab
          const v = valueOf(t, expected) * (w.melee === !archer ? ROLE_BONUS : 1);
          if (!best || v > best.v) best = { a: { entry: w.entry.name, target: t.uid, mode, option: w.option, expected, melee: w.melee }, v };
        }
      }
      if (!best || best.v <= 0) return undefined;
      dealt.set(best.a.target, (dealt.get(best.a.target) ?? 0) + best.a.expected);
      return best.a;
    };
    let attacks: PlannedAttack[] = [];
    let score = 0;
    const tryRoutine = (steps: { name: string; count: number }[]) => {
      dealt.clear();
      const list: PlannedAttack[] = [];
      for (const s of steps) for (let i = 0; i < s.count; i++) { const a = one(s.name); if (a) list.push(a); }
      // value the routine as a whole, in order (the second hit on a target counts against its remaining hit points)
      dealt.clear();
      const ns: string[] = [];
      let v = 0;
      for (const a of list) { v += valueOf(units.find((u) => u.uid === a.target)!, a.expected, ns) * (a.melee === !archer ? ROLE_BONUS : 1); dealt.set(a.target, (dealt.get(a.target) ?? 0) + a.expected); }
      if (v > score) { score = v; attacks = list; notes = ns; }
    };
    if (plan) tryRoutine(plan);
    for (const w of weapons) tryRoutine([{ name: w.entry.name, count: 1 }]);
    for (const t of units) {
      // a downed character next to where it starts or ends its move: say why it doesn't attack them
      if (t.pc && !up(t) && leniency !== "off" && melee.some((w) => distanceFt(at, t, d) <= w.reach || distanceFt(me, t, d) <= w.reach)) notes.push(`${t.name} is down: left alone (leniency ${leniency}).`);
    }
    const summary = attacks.length ? attacks.map((a) => `${a.entry} → ${name(a.target)}${a.mode !== "normal" ? ` (${a.mode})` : ""}`).join(", ") : "";
    return { score, summary: plan && attacks.length > 1 ? `Multiattack: ${summary}` : summary, why: [...new Set(notes)], attacks, kind: "attack" };
  };

  // ---- area saves (breath weapons, auras) from a square
  const areaEntries = monster.actions.filter((e) => e.save && !e.attack && !input.spent?.includes(e.name) && areaOf(e.text));
  const areaFrom = (sq: Square): Option | undefined => {
    const at: Unit = { ...me, x: sq[0], y: sq[1] };
    const n = footprint(me.size), cx = sq[0] + n / 2, cy = sq[1] + n / 2;
    let best: Option | undefined;
    for (const e of areaEntries) {
      const spec = areaOf(e.text)!, save = e.save!;
      const dmg = sum(save.damage ?? []);
      const shapes: AreaShape[] = [];
      if (spec.shape === "aura") shapes.push({ shape: "aura", radius: spec.radius });
      else if (spec.shape === "sphere") {
        for (const t of hostiles.filter(up)) {
          const tn = footprint(t.size);
          if (distanceFt(at, t, d) <= spec.range) shapes.push({ shape: "sphere", x: Math.round(t.x + tn / 2), y: Math.round(t.y + tn / 2), radius: spec.radius });
        }
      } else {
        const angles = new Set<number>([0, 45, 90, 135, 180, 225, 270, 315]);
        for (const t of hostiles.filter(up)) {
          const tn = footprint(t.size);
          angles.add(Math.round((Math.atan2(t.y + tn / 2 - cy, t.x + tn / 2 - cx) * 180) / Math.PI));
        }
        for (const ang of angles) {
          const r = (ang * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r);
          const k = n / 2 / Math.max(Math.abs(dx), Math.abs(dy)); // from the centre to the edge of its space
          const ox = cx + dx * k, oy = cy + dy * k;
          if (spec.shape === "cone") shapes.push({ shape: "cone", x: ox, y: oy, length: spec.length, angle: ang });
          else if (spec.shape === "line") shapes.push({ shape: "line", x: ox, y: oy, length: spec.length, width: spec.width, angle: ang });
          else shapes.push({ shape: "cube", x: Math.round(ox + (dx > 0.3 ? 0 : dx < -0.3 ? -spec.size / SQUARE_FT : -spec.size / SQUARE_FT / 2)), y: Math.round(oy + (dy > 0.3 ? 0 : dy < -0.3 ? -spec.size / SQUARE_FT : -spec.size / SQUARE_FT / 2)), size: spec.size });
        }
      }
      for (const shape of shapes) {
        let hit: Unit[];
        if (shape.shape === "aura") hit = units.filter((u) => u.uid !== me.uid && distanceFt(at, u, d) <= shape.radius && !(spec.shape === "aura" && spec.choice && u.side === me.side));
        else {
          const set = new Set(areaSquares(grid, shape).map(([x, y]) => `${x},${y}`));
          hit = units.filter((u) => u.uid !== me.uid && Array.from({ length: footprint(u.size) ** 2 }, (_, i) => [u.x + (i % footprint(u.size)), u.y + Math.floor(i / footprint(u.size))]).some(([x, y]) => set.has(`${x},${y}`)));
        }
        if (!hit.length) continue;
        dealt.clear();
        let v = 0;
        const notes: string[] = [];
        for (const u of hit) {
          const bonus = u.saves?.[save.ability] ?? 2;
          const ok = saveChance(save.dc, bonus);
          const expected = dmg ? dmg * ((1 - ok) + (save.half ? ok * 0.5 : 0)) : 4 * (1 - ok);
          if (u.side === me.side) v -= expected * (int <= 3 ? 0.3 : 1);
          else if (!up(u) && u.pc && leniency !== "off") { v -= expected; notes.push(`${u.name} is down and would be caught in it.`); }
          else v += valueOf(u, expected, notes);
        }
        const hold = holdBack(e);
        if (hold < 1) notes.push(hold === 0 ? `Holds back ${e.name}: the party is struggling (leniency ${leniency}).` : `${e.name} counts for less while the party struggles (leniency ${leniency}).`);
        v *= hold;
        const foes = hit.filter((u) => u.side !== me.side), friends = hit.filter((u) => u.side === me.side);
        if (!best || v > best.score) {
          best = {
            score: v, kind: "area", attacks: [], why: [...new Set(notes)],
            summary: `${e.name} (DC ${save.dc} ${save.ability.toUpperCase()}) on ${foes.map((u) => u.name).join(", ") || "no enemy"}${friends.length ? `, also catching ${friends.map((u) => u.name).join(", ")}` : ""}`,
            area: { entry: e.name, shape, targets: foes.map((u) => u.uid), allies: friends.map((u) => u.uid), expected: v },
          };
        }
      }
    }
    return best;
  };

  // ---- score every square; ranged cover and areas only on the most promising ones (they cost more to check)
  const spots = spotsFor(speed - moved, true);
  const threatened = (sq: Square) => hostiles.filter((h) => up(h) && !h.incapacitated && distanceFt({ ...me, x: sq[0], y: sq[1] }, h, d) <= (h.reach ?? 5)).length;
  const place = (s: Spot) => -s.risk - s.cost * 0.02 - (archer ? 2 * threatened(s.sq) : 0) - (int <= 4 ? s.cost * 0.05 : 0);
  const rough = spots.map((s) => ({ s, o: attacksFrom(s.sq, false) })).sort((a, b) => b.o.score + place(b.s) - (a.o.score + place(a.s)));
  const here = spots.find((s) => s.cost === 0) ?? spots[0]!;
  const near = [...spots].sort((a, b) => nearestHostile(...a.sq) - nearestHostile(...b.sq)).slice(0, 8);
  const shortlist = [...new Set([here, ...rough.slice(0, 25).map((r) => r.s), ...near])];
  const options: { s: Spot; o: Option }[] = [];
  for (const s of shortlist) {
    const o = ranged.length ? attacksFrom(s.sq, true) : rough.find((r) => r.s === s)?.o ?? attacksFrom(s.sq, false);
    if (o.attacks.length) options.push({ s, o });
  }
  for (const s of [here, ...rough.slice(0, 10).map((r) => r.s), ...near].filter((v, i, a) => a.indexOf(v) === i)) {
    const o = areaEntries.length ? areaFrom(s.sq) : undefined;
    if (o && o.score > 0) options.push({ s, o });
  }
  const total = (x: { s: Spot; o: Option }) => x.o.score + place(x.s);
  options.sort((a, b) => total(b) - total(a));

  const moveOf = (s: Spot, dash = false) => (s.cost ? { move: { to: s.sq, path: s.path, cost: s.cost, oas: s.oas.map(name), ...(dash ? { dash: true } : {}) } } : {});
  const describe = (x: { s: Spot; o: Option }) => `${x.s.cost ? `Move ${x.s.cost} ft, ` : ""}${x.o.summary}`;
  const alternatives: TurnPlan["alternatives"] = [];
  for (const x of options.slice(1)) {
    const summary = describe(x);
    if (!alternatives.some((a) => a.summary === summary) && alternatives.length < 3) alternatives.push({ summary, score: Math.round(total(x) * 10) / 10 });
  }

  const best = options[0];
  if (best && total(best) > 0) {
    const lines = [...why];
    for (const a of best.o.attacks) {
      const t = units.find((u) => u.uid === a.target)!, w = weapons.find((x) => x.entry.name === a.entry && x.melee === a.melee);
      lines.push(`${a.entry} → ${t.name} (AC ${t.ac}${a.mode !== "normal" ? `, ${a.mode}` : ""}): ${w ? pct(hitChance(w.toHit, t.ac, a.mode)) : "?"} to hit, about ${Math.round(a.expected * 10) / 10} damage expected.`);
    }
    if (best.o.area) lines.push(`Expected value of the area: ${Math.round(best.o.area.expected)} damage on enemies, minus allies caught.`);
    lines.push(...best.o.why);
    if (best.s.oas.length) lines.push(`Moving there provokes an opportunity attack from ${best.s.oas.map(name).join(", ")}.`);
    return { kind: best.o.kind, attacks: best.o.attacks, ...(best.o.area ? { area: best.o.area } : {}), ...moveOf(best.s), score: Math.round(total(best) * 10) / 10, summary: describe(best), why: lines, alternatives };
  }

  // ---- nothing to attack this turn: Dash toward the nearest enemy it may attack
  const targets = hostiles.filter((h) => up(h) || leniency === "off");
  if (!targets.length) return { kind: "hold", attacks: [], score: 0, summary: "Holds its position: no enemy to fight", why: [...why, "No enemy left standing that it would attack."], alternatives };
  const want = archer ? Math.max(...ranged.map((w) => w.normal)) : Math.max(5, ...melee.map((w) => w.reach));
  const dashSpots = spotsFor(speed * 2 - moved, true);
  const gap = (s: Spot) => Math.max(0, Math.min(...targets.map((t) => distanceFt({ ...me, x: s.sq[0], y: s.sq[1] }, t, d))) - want);
  const go = dashSpots.reduce((a, b) => (gap(b) - b.risk < gap(a) - a.risk || (gap(b) === gap(a) && b.cost < a.cost) ? b : a));
  return {
    kind: "dash", attacks: [], score: 0, ...moveOf(go, true),
    summary: go.cost ? `Dash ${go.cost} ft toward ${targets.reduce((a, b) => (distanceFt({ ...me, x: go.sq[0], y: go.sq[1] }, b, d) < distanceFt({ ...me, x: go.sq[0], y: go.sq[1] }, a, d) ? b : a)).name}` : "Holds its position: no way closer",
    why: [...why, "No enemy is in reach or range from anywhere it can move this turn, so it Dashes.", ...(go.oas.length ? [`The path provokes an opportunity attack from ${go.oas.map(name).join(", ")}.`] : [])],
    alternatives,
  };
}

/** A monster's saves: printed ones, else its ability modifier. */
export const monsterSaves = (m: Monster): Partial<Record<Ability, number>> =>
  Object.fromEntries((["str", "dex", "con", "int", "wis", "cha"] as Ability[]).map((a) => [a, m.saves[a] ?? mod(m.abilities[a])]));
