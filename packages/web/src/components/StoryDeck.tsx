/**
 * The story's choice cards (assisted mode, Play page): at each point of choice the AI DM deals what the party can do
 * next, dealt in like the approach cards. A card with a roll shows the skill, the DC and the odds; what came of the
 * last roll (asking, looking) heads the next hand, for every page.
 */
import { signed, titleCase, type ApproachPc, type FlowProgress, type StoryOption } from "@cs/engine";
import { Button } from "./ui";
import { DeckCard, odds } from "./ApproachDeck";

const KIND_LABEL: Record<StoryOption["kind"], string> = {
  go: "Move on", "quest-take": "Accept", "quest-ask": "Ask", "quest-decline": "Decline", look: "Explore", chapter: "Story", level: "Story",
};
const chance = (bonus: number, dc: number) => Math.max(0.05, Math.min(0.95, (21 - (dc - bonus)) / 20));

export function StoryDeck({ title, prompt, options, pcs, told, busy, take, close }: {
  title: string; prompt: string; options: StoryOption[]; pcs: ApproachPc[];
  told?: FlowProgress["told"]; busy: boolean;
  take: (o: StoryOption) => void; close: () => void;
}) {
  const best = (o: StoryOption) => (o.check && pcs.length ? pcs.reduce((a, b) => (b.skills[o.check!.skill] > a.skills[o.check!.skill] ? b : a)) : undefined);
  return (
    <div className="veil-in fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label="What do you do">
      <div className="w-full max-w-4xl space-y-4">
        <div className="deal-in flex items-start gap-3 text-white">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/70">{title}</p>
            <p className="font-serif text-xl leading-snug">{prompt}</p>
          </div>
          <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs text-white/80 hover:text-white" onClick={close}>Later</Button>
        </div>
        {told && (
          <div className="deal-in w-fit max-w-2xl rounded-lg bg-black/35 px-3 py-2 text-sm text-white/90" role="status" aria-label="What came of it">
            <span className="text-xs font-semibold uppercase tracking-wider text-white/60">{told.title}{told.roll ? ` · ${told.roll.ok ? "Success" : "Failure"}` : ""}</span>
            <p className="mt-0.5">{told.text}</p>
            {told.roll && <p className="mt-0.5 text-xs tabular-nums text-white/60">{told.roll.name}: d20 {told.roll.d20} → <b className="text-white/90">{told.roll.total}</b>{told.roll.dc !== undefined ? ` / ${told.roll.dc}` : ""}</p>}
          </div>
        )}
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Story choices">
          {options.map((o, i) => {
            const who = best(o), od = o.check && who ? odds(chance(who.skills[o.check.skill], o.check.dc)) : undefined;
            return (
              <li key={o.id} className="flex">
                <DeckCard i={i + 1} label={`Choice: ${o.title}`} onClick={() => take(o)} disabled={busy} highlight={i === 0}>
                  <span className="text-xs font-semibold uppercase tracking-wider text-accent">{o.check ? `${titleCase(o.check.skill)} · DC ${o.check.dc}` : KIND_LABEL[o.kind]}</span>
                  <span className="font-serif text-2xl leading-tight">{o.title}</span>
                  <span className="text-sm text-muted">{o.blurb}</span>
                  {od && who && o.check && (
                    <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                      <span className={`rounded-full px-2 py-0.5 font-medium ${od.tone}`}>{od.text}</span>
                      <span className="text-subtle">{who.name} {signed(who.skills[o.check.skill])}</span>
                    </span>
                  )}
                </DeckCard>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
