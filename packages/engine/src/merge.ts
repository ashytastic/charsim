/**
 * Three-way merge for character saves: `base` is what this client loaded, `local` its edited copy, `server` what
 * someone else saved meanwhile (a DM's override, rewards). Changes on both sides survive; when the same value was
 * changed on both, this client's edit wins. Arrays of objects with a `uid` (inventory, companions…) merge per entry.
 */
type J = unknown;
const isObj = (v: J): v is Record<string, J> => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: J, b: J) => JSON.stringify(a) === JSON.stringify(b);
const byUid = (v: J): v is { uid: string }[] => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.uid === "string");

export function merge3<T>(base: T, local: T, server: T): T {
  return m(base, local, server) as T;
}

function m(base: J, local: J, server: J): J {
  if (same(local, base)) return server;
  if (same(server, base) || same(server, local)) return local;
  if (isObj(base) && isObj(local) && isObj(server)) {
    const out: Record<string, J> = {};
    for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(server)])) {
      const v = m(base[k], local[k], server[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (byUid(base) && byUid(local) && byUid(server)) {
    const b = new Map(base.map((x) => [x.uid, x])), s = new Map(server.map((x) => [x.uid, x]));
    const out: J[] = [];
    for (const x of local) {
      const inBase = b.get(x.uid), inServer = s.get(x.uid);
      if (inBase && !inServer) { if (!same(x, inBase)) out.push(x); continue; } // removed elsewhere: keep only if edited here
      out.push(inBase && inServer ? m(inBase, x, inServer) : x);
    }
    for (const x of server) if (!b.has(x.uid) && !local.some((y) => y.uid === x.uid)) out.push(x); // added elsewhere
    return out;
  }
  return local;
}
