/** Fair die roll using the browser's crypto RNG. */
export function rollDie(sides: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / sides) * sides;
  do crypto.getRandomValues(buf); while (buf[0]! >= limit);
  return (buf[0]! % sides) + 1;
}
/** A uniform number in [0, 1) from the crypto RNG, for engine functions that take an rng. */
export const cryptoRng = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 0x100000000;
export const rollDice = (n: number, sides: number) => Array.from({ length: n }, () => rollDie(sides));
/** "5d4" → sum */
export function rollExpr(expr: string): number {
  const m = /^(\d+)d(\d+)$/.exec(expr);
  return m ? rollDice(Number(m[1]), Number(m[2])).reduce((a, b) => a + b, 0) : 0;
}
/** 4d6, drop the lowest (PHB p. 13). Returns the four dice, highest first. */
export const roll4d6 = () => rollDice(4, 6).sort((a, b) => b - a);
