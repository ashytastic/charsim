/**
 * The fate system (AI DM milestone step 4): a lenient DM's hand on the dice, kept honest by a budget. When a character
 * dies (a third failed death save, or instant death) or the party is about to fall, the tracker offers interventions
 * — the character clings on, gets back up, or is taken by death for now and returns at a fitting moment; a wiped party
 * is captured instead of killed, rescued, or the enemy falters. Each costs fate points from the campaign's budget. A
 * revived character waits in a queue until a story beat the DM fires: a long rest, reaching a holy place, finishing a
 * quest. Narration comes from short templates (original text, written for this app) the DM can rewrite per campaign.
 * Nothing here is a book rule: it is the DM's discretion, made visible.
 */
import type { Rng } from "./encounters.ts";

export type InterventionId = "stabilize" | "back-up" | "revival" | "captured" | "rescue" | "retreat";
export type Beat = "long-rest" | "holy-place" | "quest-done";
export type TemplateKey = InterventionId | `revived-${Beat}`;

export type Intervention = { id: InterventionId; name: string; cost: number; on: FateTrigger["kind"]; what: string };
export const INTERVENTIONS: Intervention[] = [
  { id: "stabilize", name: "Clings to life", cost: 1, on: "death", what: "Not dead after all: stable at 0 hit points, unconscious until healed or 1d4 hours pass." },
  { id: "back-up", name: "Gets back up", cost: 2, on: "death", what: "Back on their feet with 1 hit point, death saves cleared." },
  { id: "revival", name: "Returns later", cost: 1, on: "death", what: "Dead for now; joins the revival queue and returns at a story beat you fire." },
  { id: "captured", name: "Captured, not killed", cost: 2, on: "wipe", what: "Every fallen character stabilizes; the party wakes up as prisoners. End the fight." },
  { id: "rescue", name: "Rescue arrives", cost: 2, on: "wipe", what: "Help comes: add an ally or a distraction to the fight." },
  { id: "retreat", name: "The enemy falters", cost: 1, on: "wipe", what: "The enemy breaks off, takes prisoners or loot, or flees. End or change the fight." },
];
export const BEATS: { id: Beat; name: string }[] = [
  { id: "long-rest", name: "After a long rest" },
  { id: "holy-place", name: "At a temple or holy place" },
  { id: "quest-done", name: "When a quest or chapter is done" },
];

export type RevivalEntry = { id: string; character: string; name: string; since: string; beats: Beat[]; note?: string };
export type FateRecord = { at: string; kind: TemplateKey; names: string[]; cost: number; text: string };
/** campaign_fate.data */
export type FateData = {
  budget: number;
  queue: RevivalEntry[];
  history: FateRecord[];
  /** The DM's own tellings, replacing the defaults for that key. */
  templates?: Partial<Record<TemplateKey, string[]>>;
  /** Triggers the DM let stand ("death:<character>", "wipe:<encounter>"), so they aren't offered again. */
  dismissed?: string[];
};
export const defaultBudget = (leniency: "off" | "gentle" | "kind") => (leniency === "kind" ? 5 : leniency === "gentle" ? 3 : 1);
export function normalizeFate(raw: unknown, leniency: "off" | "gentle" | "kind" = "gentle"): FateData {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<FateData>;
  return {
    budget: typeof r.budget === "number" && r.budget >= 0 ? Math.floor(r.budget) : defaultBudget(leniency),
    queue: Array.isArray(r.queue) ? r.queue : [],
    history: Array.isArray(r.history) ? r.history.slice(-100) : [],
    ...(r.templates && typeof r.templates === "object" ? { templates: r.templates } : {}),
    dismissed: Array.isArray(r.dismissed) ? r.dismissed : [],
  };
}

// ---------------------------------------------------------------- triggers

export type FatePc = { id: string; name: string; hp: number; maxHp: number; deathFail: number; deathOk: number };
export type FateFoe = { name: string; hp: number; out?: boolean; threat: number };
export type FateTrigger =
  | { kind: "death"; key: string; character: string; name: string }
  | { kind: "wipe"; key: string; down: string[]; standing: string[]; foe: string; why: string };

/**
 * What needs fate's attention in a fight: each dead character, and a party wipe coming — every character down, or at
 * least half of them down while the enemies still standing deal about as much in a round as the standing characters
 * have hit points left (our heuristic). Dismissed keys are skipped; a death key is dropped once that character lives.
 */
export function fateTriggers(pcs: FatePc[], foes: FateFoe[], encounter: string, dismissed: string[] = []): { triggers: FateTrigger[]; dismissed: string[] } {
  const dead = pcs.filter((p) => p.deathFail >= 3);
  // a death key goes once that character is seen alive (characters not in this fight keep theirs)
  const keep = dismissed.filter((k) => !k.startsWith("death:") || !pcs.some((p) => k === `death:${p.id}` && p.deathFail < 3));
  const triggers: FateTrigger[] = [];
  for (const p of dead) if (!keep.includes(`death:${p.id}`)) triggers.push({ kind: "death", key: `death:${p.id}`, character: p.id, name: p.name });
  const down = pcs.filter((p) => p.hp <= 0), standing = pcs.filter((p) => p.hp > 0);
  const foesUp = foes.filter((f) => !f.out && f.hp > 0);
  const pressure = foesUp.reduce((t, f) => t + f.threat, 0);
  const left = standing.reduce((t, p) => t + p.hp, 0);
  const key = `wipe:${encounter}`;
  if (pcs.length && foesUp.length && !keep.includes(key) && (standing.length === 0 || (down.length * 2 >= pcs.length && pressure >= left))) {
    const foe = foesUp.reduce((a, b) => (b.threat > a.threat ? b : a)).name;
    triggers.push({
      kind: "wipe", key, down: down.map((p) => p.name), standing: standing.map((p) => p.name), foe,
      why: standing.length === 0 ? "Every character is down." : `${down.length} of ${pcs.length} characters are down; the enemy deals about ${pressure} damage a round against ${left} hit points left standing.`,
    });
  }
  return { triggers, dismissed: keep };
}

// ---------------------------------------------------------------- narration

/** Default tellings: original text for this app. {name} one character, {names} several, {foe} the strongest enemy. */
export const FATE_TEMPLATES: Record<TemplateKey, string[]> = {
  stabilize: [
    "The blow should have ended it. But {name}'s heart, stubborn as ever, keeps a slow and quiet beat. Not yet, says something far away. Not today.",
    "For a long moment there is nothing — then a shallow breath fogs the air above {name}'s lips. Whatever thread holds {name} to this world has frayed, but it has not snapped.",
    "Darkness gathers around {name} and then, inexplicably, hesitates, as if it has been told to wait its turn.",
  ],
  "back-up": [
    "Light that no one cast spills over {name}. Wounds close just enough; breath returns in a ragged gasp. {name} rises, shaking, but standing.",
    "{name} hears a voice — a mentor long gone, a god half-remembered, perhaps only their own will — and it says one word: up. And {name} gets up.",
    "The world snaps back into focus. {name} is on one knee, blood on their lips, alive against every expectation, and {foe} has noticed.",
  ],
  revival: [
    "{name} goes still, and the battle moves on without them. But the story is not finished with {name}. Not yet.",
    "The light leaves {name}'s eyes. Somewhere beyond the veil a door closes — though not, it seems, all the way.",
    "{name} falls. The companions who remain will carry the body, and the strange certainty that this is not the end.",
  ],
  captured: [
    "The last of {names} hits the ground. When consciousness returns it comes with the bite of rope, the smell of damp stone, and the voice of {foe} discussing what to do with the prisoners.",
    "{foe} could have finished it. Instead: chains. {names} wake in the dark, battered and disarmed — but alive, and that is something to work with.",
    "Defeat is total — and yet {names} breathe. Someone, it seems, wants them alive. The question is why.",
  ],
  rescue: [
    "A horn sounds from somewhere close. Shapes move at the edge of sight, and {foe} turns to face a threat it never expected.",
    "Just as the end seems certain, the fight changes: an arrow from nowhere, a shout, a stranger who has chosen this moment — and this side — to intervene.",
    "Help arrives the way it does in the old stories: late, loud, and very welcome.",
  ],
  retreat: [
    "{foe} hesitates. Whatever it came for, it decides it has enough — and with a last look at {names}, it withdraws.",
    "A shift in the wind, a call from somewhere unseen: {foe} breaks off the fight, gathering what it can before it vanishes.",
    "The enemy's nerve fails all at once. {foe} falls back, and the silence that follows is almost worse than the battle.",
  ],
  "revived-long-rest": [
    "In the deepest hour of the night, while the others sleep, {name} draws a long breath. By morning, {name} is sitting up by the dying fire as though waking from a hard dream.",
    "The companions keep watch over {name}'s body through the night. At dawn, the body is warm again.",
  ],
  "revived-holy-place": [
    "The moment {name}'s body is laid before the altar, the candles flare. Something old and patient has been waiting for this. {name} opens their eyes.",
    "In the quiet of the shrine, a hand that is not quite there rests on {name}'s brow. When it lifts, {name} is breathing.",
  ],
  "revived-quest-done": [
    "With the task finally done, a debt seems to be repaid. {name} stirs, coughs, and asks what they missed.",
    "Whatever powers watched this quest are satisfied. Their reward is not gold: it is {name}, alive again, standing among their friends.",
  ],
};

export function narrate(key: TemplateKey, vars: { name?: string; names?: string[]; foe?: string }, rng: Rng = Math.random, templates?: FateData["templates"], skip?: string): string {
  const own = templates?.[key]?.filter((t) => t.trim());
  const list = own?.length ? own : FATE_TEMPLATES[key];
  const pool = list.length > 1 && skip ? list.filter((t) => t !== skip) : list;
  const t = pool[Math.floor(rng() * pool.length)] ?? "";
  const names = vars.names?.length ? (vars.names.length === 1 ? vars.names[0]! : `${vars.names.slice(0, -1).join(", ")} and ${vars.names[vars.names.length - 1]}`) : vars.name ?? "the party";
  return t.replace(/\{name\}/g, vars.name ?? names).replace(/\{names\}/g, names).replace(/\{foe\}/g, vars.foe ?? "the enemy");
}
/** The template a filled telling came from, so "another telling" can avoid it. */
export function templateOf(key: TemplateKey, text: string, templates?: FateData["templates"]): string | undefined {
  const own = templates?.[key]?.filter((t) => t.trim());
  const list = own?.length ? own : FATE_TEMPLATES[key];
  return list.find((t) => new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{(name|names|foe)\\\}/g, ".+?")}$`).test(text));
}

// ---------------------------------------------------------------- bookkeeping

const now = () => new Date().toISOString();
let seq = 0;
const uid = () => `f${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Spend fate on an intervention: budget down, a history line, a queue entry for "revival". */
export function spendFate(data: FateData, id: InterventionId, t: FateTrigger, text: string): FateData {
  const iv = INTERVENTIONS.find((x) => x.id === id)!;
  if (data.budget < iv.cost) throw new Error(`Not enough fate left for ${iv.name} (${iv.cost} needed, ${data.budget} left)`);
  const names = t.kind === "death" ? [t.name] : t.down;
  return {
    ...data,
    budget: data.budget - iv.cost,
    history: [...data.history, { at: now(), kind: id, names, cost: iv.cost, text }].slice(-100),
    queue: id === "revival" && t.kind === "death" ? [...data.queue, { id: uid(), character: t.character, name: t.name, since: now(), beats: BEATS.map((b) => b.id) }] : data.queue,
    dismissed: [...(data.dismissed ?? []), t.key],
  };
}
/** The DM lets a trigger stand: it isn't offered again (a death until that character lives again). */
export const letItStand = (data: FateData, t: FateTrigger): FateData => ({ ...data, dismissed: [...(data.dismissed ?? []), t.key] });
/** A queued character returns at a beat: out of the queue, into the history. */
export function fireRevival(data: FateData, entryId: string, beat: Beat, text: string): FateData {
  const e = data.queue.find((q) => q.id === entryId);
  if (!e) return data;
  return { ...data, queue: data.queue.filter((q) => q.id !== entryId), history: [...data.history, { at: now(), kind: `revived-${beat}` as TemplateKey, names: [e.name], cost: 0, text }].slice(-100) };
}
