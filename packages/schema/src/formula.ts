/**
 * Tiny, safe expression language for rules data.
 *
 *   expr    := term (("+" | "-") term)*
 *   term    := factor (("*" | "/") factor)*
 *   factor  := number | ident | call | "(" expr ")" | "-" factor
 *   call    := ("min" | "max" | "floor" | "ceil") "(" expr ("," expr)* ")"
 *   ident   := "level" | "classLevel" | "prof"
 *            | "mod." ability | "score." ability
 *            | "col." slug          (a column of the owning class table)
 *
 * "/" is real division; wrap in floor() for the book's "rounded down".
 */

export type FormulaScope = {
  level: number;
  classLevel: number;
  prof: number;
  mod: Record<string, number>;
  score: Record<string, number>;
  col: Record<string, number>;
};

type Node =
  | { k: "num"; v: number }
  | { k: "id"; name: string }
  | { k: "neg"; e: Node }
  | { k: "bin"; op: "+" | "-" | "*" | "/"; l: Node; r: Node }
  | { k: "call"; fn: "min" | "max" | "floor" | "ceil"; args: Node[] };

const IDENT = /^(level|classLevel|prof|(mod|score)\.(str|dex|con|int|wis|cha)|col\.[a-z0-9-]+)/;
const FNS = new Set(["min", "max", "floor", "ceil"]);

export function parseFormula(src: string): Node {
  let i = 0;
  const ws = () => { while (src[i] === " ") i++; };
  const fail = (msg: string): never => { throw new Error(`${msg} at ${i} in "${src}"`); };
  const eat = (c: string) => { ws(); if (src[i] === c) { i++; return true; } return false; };

  function expr(): Node {
    let l = term();
    for (;;) {
      ws();
      const op = src[i];
      if (op === "+" || op === "-") { i++; l = { k: "bin", op, l, r: term() }; } else return l;
    }
  }
  function term(): Node {
    let l = factor();
    for (;;) {
      ws();
      const op = src[i];
      if (op === "*" || op === "/") { i++; l = { k: "bin", op, l, r: factor() }; } else return l;
    }
  }
  function factor(): Node {
    ws();
    if (eat("-")) return { k: "neg", e: factor() };
    if (eat("(")) { const e = expr(); if (!eat(")")) fail("expected )"); return e; }
    const rest = src.slice(i);
    const num = /^\d+(\.\d+)?/.exec(rest);
    if (num) { i += num[0].length; return { k: "num", v: Number(num[0]) }; }
    const fn = /^(min|max|floor|ceil)\s*\(/.exec(rest);
    if (fn && FNS.has(fn[1]!)) {
      i += fn[0].length;
      const args = [expr()];
      while (eat(",")) args.push(expr());
      if (!eat(")")) fail("expected )");
      return { k: "call", fn: fn[1] as "min", args };
    }
    const id = IDENT.exec(rest);
    if (id) { i += id[0].length; return { k: "id", name: id[0] }; }
    return fail("unexpected token");
  }

  const tree = expr();
  ws();
  if (i !== src.length) fail("trailing input");
  return tree;
}

export function isValidFormula(src: string): boolean {
  try { parseFormula(src); return true; } catch { return false; }
}

export function evaluateFormula(src: string, scope: FormulaScope): number {
  const run = (n: Node): number => {
    switch (n.k) {
      case "num": return n.v;
      case "neg": return -run(n.e);
      case "bin": {
        const a = run(n.l), b = run(n.r);
        return n.op === "+" ? a + b : n.op === "-" ? a - b : n.op === "*" ? a * b : a / b;
      }
      case "call": {
        const v = n.args.map(run);
        if (n.fn === "min") return Math.min(...v);
        if (n.fn === "max") return Math.max(...v);
        if (n.fn === "floor") return Math.floor(v[0]!);
        return Math.ceil(v[0]!);
      }
      case "id": {
        if (n.name === "level") return scope.level;
        if (n.name === "classLevel") return scope.classLevel;
        if (n.name === "prof") return scope.prof;
        const [ns, key] = n.name.split(".") as [keyof FormulaScope, string];
        const table = scope[ns] as Record<string, number>;
        const val = table[key];
        if (val === undefined) throw new Error(`unknown ${n.name}`);
        return val;
      }
    }
  };
  return run(parseFormula(src));
}
