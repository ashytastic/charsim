/**
 * The approach deck (Play page): big cards dealt onto the table one after another. First the warning (a Perception
 * roll), then how the party meets the danger, then what came of the roll. The state lives in the story progress, so
 * every player's page shows the same cards; any player may play them.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { OUTCOME_LABEL, SKILLS, signed, titleCase, type Approach, type ApproachOutcome, type ApproachPc, type ApproachRoll, type ApproachState } from "@cs/engine";
import type { Skill } from "@cs/schema";
import { Button } from "./ui";
import { AiTag } from "./Horde";

export const odds = (c?: number) => (c === undefined ? undefined : c >= 0.7 ? { text: "Good odds", tone: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10" } : c >= 0.4 ? { text: "Even odds", tone: "text-amber-700 dark:text-amber-300 bg-amber-500/10" } : { text: "Long shot", tone: "text-rose-700 dark:text-rose-300 bg-rose-500/10" });

/** One card: dealt in with a delay by its place in the hand. */
/** The cards dealt over the page, or (inline) inside the story column / tab of the live sheet. */
export function DeckFrame({ inline, label, children }: { inline?: boolean; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (inline) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [inline]);
  return inline ? (
    <div ref={ref} className="veil-in deck-inline rounded-xl bg-neutral-900/95 p-3 shadow-xl ring-1 ring-black/40" role="dialog" aria-label={label}>
      <div className="space-y-3">{children}</div>
    </div>
  ) : (
    <div className="veil-in fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label={label}>
      <div className="w-full max-w-4xl space-y-4">{children}</div>
    </div>
  );
}

export function DeckCard({ i, label, onClick, disabled, highlight, children }: { i: number; label: string; onClick?: () => void; disabled?: boolean; highlight?: boolean; children: ReactNode }) {
  const body = <div className="flex h-full flex-col gap-2 text-left">{children}</div>;
  const cls = `deal-in group relative flex min-h-44 w-full flex-col rounded-xl border bg-surface p-4 shadow-lg transition duration-200 ${highlight ? "border-accent-line" : "border-line"}`;
  return onClick ? (
    <button type="button" style={{ animationDelay: `${i * 90}ms` }} aria-label={label} disabled={disabled} onClick={onClick}
      className={`${cls} hover:-translate-y-1 hover:border-accent hover:shadow-xl focus-visible:-translate-y-1 focus-visible:border-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60`}>{body}</button>
  ) : <div style={{ animationDelay: `${i * 90}ms` }} className={cls} aria-label={label}>{body}</div>;
}

function Rolls({ rolls, dc }: { rolls: ApproachRoll[]; dc?: number }) {
  return (
    <ul className="space-y-0.5 text-xs tabular-nums text-muted">
      {rolls.map((r) => <li key={r.pc} className="flex gap-2"><span className="min-w-0 flex-1 truncate">{r.name}</span><span>d20 {r.d20} → <b className={r.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>{r.total}</b>{dc !== undefined ? <span className="text-subtle"> / {dc}</span> : null}</span></li>)}
    </ul>
  );
}

export function ApproachDeck({ title, st, options, pcs, busy, noticeRoll, pick, choose, again, close, propose, custom, setSkill, writer, inline }: {
  title: string; st: ApproachState; options: Approach[]; pcs: ApproachPc[]; busy: boolean;
  /** Inside the live sheet's story column. */
  inline?: boolean;
  noticeRoll: () => void; pick: (a: Approach) => void;
  /** "Something else…": the party's own idea. */
  propose: (idea: string) => void;
  /** The idea as a card (stage "custom"). */
  custom?: Approach;
  setSkill: (s: Skill) => void;
  /** The AI writer is on (the idea goes to it too). */
  writer: boolean;
  /** Act on the result: an outcome to play out (start the fight, slip past, move on). */
  choose: (o: ApproachOutcome) => void;
  /** After looking closer: back to the choices. */
  again: () => void;
  close: () => void;
}) {
  const [idea, setIdea] = useState<string | null>(null);
  const roller = (a: Approach) => (a.skill ? (a.group ? "Everyone rolls" : pcs.reduce((x, y) => (y.skills[a.skill!] > x.skills[a.skill!] ? y : x), pcs[0]!).name) : undefined);
  const bonus = (a: Approach) => (a.skill && !a.group ? Math.max(...pcs.map((p) => p.skills[a.skill!])) : undefined);
  return (
    <DeckFrame inline={inline} label="Approach">
        <div className="deal-in flex items-start gap-3 text-white">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/70">{title}</p>
            {st.warning && <p className="font-serif text-xl leading-snug">{st.warning}</p>}
            {st.stage === "notice" && <p className="font-serif text-xl leading-snug">Something about this place feels wrong.</p>}
            {st.known && <p className="mt-1 text-sm text-white/85">{st.known}</p>}
          </div>
          <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs text-white/80 hover:text-white" onClick={close}>Later</Button>
        </div>

        {st.stage === "notice" && (
          <div className="grid gap-3 sm:max-w-sm">
            <DeckCard i={1} label="Roll Perception" onClick={noticeRoll} disabled={busy} highlight>
              <span className="text-xs font-semibold uppercase tracking-wider text-accent">Perception</span>
              <span className="font-serif text-2xl">Keep your eyes open</span>
              <span className="text-sm text-muted">Everyone rolls Perception. Anyone sharp enough notices what's waiting.</span>
              <span className="mt-auto text-xs text-subtle">{pcs.map((p) => `${p.name} ${signed(p.skills.perception)}`).join(" · ")}</span>
            </DeckCard>
          </div>
        )}

        {st.stage === "ambush" && (
          <div className="grid gap-3 sm:max-w-sm">
            <DeckCard i={1} label="Ambush" onClick={() => choose("ambushed")} disabled={busy} highlight>
              <span className="text-xs font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">Nobody noticed</span>
              <span className="font-serif text-2xl">Ambush!</span>
              {st.notice && <Rolls rolls={st.notice.rolls} />}
              <span className="mt-auto text-sm font-medium text-accent">To the fight →</span>
            </DeckCard>
          </div>
        )}

        {st.stage === "choose" && (
          <>
            {st.notice && <div className="deal-in w-fit min-w-56 rounded-lg bg-black/30 px-3 py-1.5 text-white/90 [&_*]:!text-white/90"><Rolls rolls={st.notice.rolls} dc={st.notice.dc} /></div>}
            <ul className={inline ? "grid gap-2" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-4"} aria-label="Approaches">
              {options.map((a, i) => {
                const o = odds(a.chance);
                return (
                  <li key={a.id} className="flex">
                    <DeckCard i={i + 1} label={`Approach: ${a.title}`} onClick={() => pick(a)} disabled={busy} highlight={i === 0 && a.id !== "fight"}>
                      <span className="text-xs font-semibold uppercase tracking-wider text-accent">{a.skill ? titleCase(a.skill) : "Combat"}{a.group ? " · group" : ""}{a.custom ? " · your idea" : ""}</span>
                      <span className="font-serif text-2xl">{a.title}</span>
                      <span className="text-sm text-muted">{a.blurb}</span>
                      <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                        {o && <span className={`rounded-full px-2 py-0.5 font-medium ${o.tone}`}>{o.text}</span>}
                        {roller(a) && <span className="text-subtle">{roller(a)}{bonus(a) !== undefined ? ` ${signed(bonus(a)!)}` : ""}</span>}
                      </span>
                    </DeckCard>
                  </li>
                );
              })}
              <li className="flex">
                {idea === null ? (
                  <DeckCard i={options.length + 1} label="Something else" onClick={() => setIdea("")} disabled={busy}>
                    <span className="text-xs font-semibold uppercase tracking-wider text-subtle">Your idea</span>
                    <span className="font-serif text-2xl">Something else…</span>
                    <span className="text-sm text-muted">Say what you try. It becomes a roll, with what happens on a success and a failure.</span>
                  </DeckCard>
                ) : (
                  <DeckCard i={0} label="Your idea" highlight>
                    <form className="flex h-full flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (idea.trim()) { propose(idea.trim()); setIdea(null); } }}>
                      <span className="text-xs font-semibold uppercase tracking-wider text-accent">Your idea</span>
                      <textarea autoFocus aria-label="What do you try?" value={idea} maxLength={200} rows={3} onChange={(e) => setIdea(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } if (e.key === "Escape") setIdea(null); }}
                        placeholder="We roll the cart down the hill at them…" className="w-full resize-none rounded-md border border-line-strong bg-canvas px-2 py-1.5 text-sm outline-none focus:border-accent" />
                      <span className="text-xs text-subtle">{writer ? "Your words go to the AI writer too." : "The app reads it by its words."}</span>
                      <span className="mt-auto flex gap-2">
                        <Button type="submit" className="px-3 py-1 text-sm" disabled={busy || !idea.trim()}>Propose</Button>
                        <Button type="button" variant="ghost" className="px-2 py-1 text-sm" onClick={() => setIdea(null)}>Cancel</Button>
                      </span>
                    </form>
                  </DeckCard>
                )}
              </li>
            </ul>
          </>
        )}

        {st.stage === "custom" && st.custom && custom && (() => {
          const c = st.custom.proposal, o = odds(custom.chance);
          return (
            <div className="grid gap-3 sm:max-w-xl">
              <DeckCard i={0} label="Your plan" highlight>
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">{st.custom.by}’s idea</span>
                <span className="text-sm italic text-muted">“{st.custom.idea}”</span>
                <span className="font-serif text-2xl">{c.title}{c.by === "writer" && <AiTag model={c.model} />}</span>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <select aria-label="Skill to roll" value={c.skill} disabled={busy} onChange={(e) => setSkill(e.target.value as Skill)} className="rounded-md border border-line-strong bg-canvas px-2 py-1 text-sm">
                    {SKILLS.map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}
                  </select>
                  <span className="text-muted">DC {custom.dc}{c.group ? " · group" : ""}</span>
                  {o && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${o.tone}`}>{o.text}</span>}
                  <span className="text-xs text-subtle">{roller(custom)}{bonus(custom) !== undefined ? ` ${signed(bonus(custom)!)}` : ""}</span>
                </span>
                <ul className="space-y-0.5 text-sm" aria-label="What can happen">
                  <li><b className="text-emerald-700 dark:text-emerald-300">Success:</b> {OUTCOME_LABEL[c.success]}</li>
                  <li><b className="text-rose-700 dark:text-rose-300">Failure:</b> {OUTCOME_LABEL[c.failure]}</li>
                </ul>
                {st.custom.pending && <span className="text-xs text-subtle" role="status">The AI writer is weighing it. You can roll now, or wait for its take.</span>}
                <span className="mt-auto flex gap-2 pt-1">
                  <Button className="px-3 py-1 text-sm" disabled={busy} onClick={() => pick(custom)} aria-label="Roll it">Roll it</Button>
                  <Button variant="ghost" className="px-2 py-1 text-sm" disabled={busy} onClick={again}>Back to the cards</Button>
                </span>
              </DeckCard>
            </div>
          );
        })()}

        {st.stage === "result" && st.result && (() => {
          const r = st.result;
          const head = (
            <>
              <span className={`text-xs font-semibold uppercase tracking-wider ${r.success ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>{r.title}{r.skill ? ` · ${titleCase(r.skill)}` : ""} · {r.success ? "Success" : "Failure"}</span>
              <span className="font-serif text-xl leading-snug">{r.text}</span>
              {r.ai && <span className="deal-in text-sm italic text-muted">{r.ai.text}<AiTag model={r.ai.model} /></span>}
              {r.rolls.length > 0 && <Rolls rolls={r.rolls} dc={r.dc} />}
            </>
          );
          if (r.outcomes.length > 1) return (
            <div className={inline ? "grid gap-2" : "grid gap-3 sm:grid-cols-3"}>
              <DeckCard i={0} label="Result">{head}</DeckCard>
              <DeckCard i={1} label="Slip past" onClick={() => choose("slip-past")} disabled={busy}>
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">Avoid the fight</span>
                <span className="font-serif text-2xl">Slip past</span>
                <span className="text-sm text-muted">Leave them be and carry on unseen.</span>
              </DeckCard>
              <DeckCard i={2} label="Strike first" onClick={() => choose("strike-first")} disabled={busy} highlight>
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">Surprise</span>
                <span className="font-serif text-2xl">Strike first</span>
                <span className="text-sm text-muted">Attack from behind: they lose their first turn.</span>
              </DeckCard>
            </div>
          );
          const o = r.outcomes[0]!;
          const next = o === "reveal" || o === "nothing" ? { label: "Choose your approach →", act: again } : o === "flee" ? { label: "Move on →", act: () => choose("flee") } : { label: "To the fight →", act: () => choose(o) };
          return (
            <div className="grid gap-3 sm:max-w-md">
              <DeckCard i={0} label="Result" onClick={next.act} disabled={busy} highlight>
                {head}
                <span className="mt-auto pt-1 text-sm font-medium text-accent">{next.label}</span>
              </DeckCard>
            </div>
          );
        })()}
    </DeckFrame>
  );
}
