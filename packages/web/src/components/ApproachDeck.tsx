/**
 * The approach deck (Play page): big cards dealt onto the table one after another. First the warning (a Perception
 * roll), then how the party meets the danger, then what came of the roll. The state lives in the story progress, so
 * every player's page shows the same cards; any player may play them.
 */
import type { ReactNode } from "react";
import { signed, titleCase, type Approach, type ApproachOutcome, type ApproachPc, type ApproachRoll, type ApproachState } from "@cs/engine";
import { Button } from "./ui";
import { AiTag } from "./Horde";

const odds = (c?: number) => (c === undefined ? undefined : c >= 0.7 ? { text: "Good odds", tone: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10" } : c >= 0.4 ? { text: "Even odds", tone: "text-amber-700 dark:text-amber-300 bg-amber-500/10" } : { text: "Long shot", tone: "text-rose-700 dark:text-rose-300 bg-rose-500/10" });

/** One card: dealt in with a delay by its place in the hand. */
function Card({ i, label, onClick, disabled, highlight, children }: { i: number; label: string; onClick?: () => void; disabled?: boolean; highlight?: boolean; children: ReactNode }) {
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

export function ApproachDeck({ title, st, options, pcs, busy, noticeRoll, pick, choose, again, close }: {
  title: string; st: ApproachState; options: Approach[]; pcs: ApproachPc[]; busy: boolean;
  noticeRoll: () => void; pick: (a: Approach) => void;
  /** Act on the result: an outcome to play out (start the fight, slip past, move on). */
  choose: (o: ApproachOutcome) => void;
  /** After looking closer: back to the choices. */
  again: () => void;
  close: () => void;
}) {
  const roller = (a: Approach) => (a.skill ? (a.group ? "Everyone rolls" : pcs.reduce((x, y) => (y.skills[a.skill!] > x.skills[a.skill!] ? y : x), pcs[0]!).name) : undefined);
  const bonus = (a: Approach) => (a.skill && !a.group ? Math.max(...pcs.map((p) => p.skills[a.skill!])) : undefined);
  return (
    <div className="veil-in fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto bg-black/45 p-4 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true" aria-label="Approach">
      <div className="w-full max-w-4xl space-y-4">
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
            <Card i={1} label="Roll Perception" onClick={noticeRoll} disabled={busy} highlight>
              <span className="text-xs font-semibold uppercase tracking-wider text-accent">Perception</span>
              <span className="font-serif text-2xl">Keep your eyes open</span>
              <span className="text-sm text-muted">Everyone rolls Perception. Anyone sharp enough notices what's waiting.</span>
              <span className="mt-auto text-xs text-subtle">{pcs.map((p) => `${p.name} ${signed(p.skills.perception)}`).join(" · ")}</span>
            </Card>
          </div>
        )}

        {st.stage === "ambush" && (
          <div className="grid gap-3 sm:max-w-sm">
            <Card i={1} label="Ambush" onClick={() => choose("ambushed")} disabled={busy} highlight>
              <span className="text-xs font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">Nobody noticed</span>
              <span className="font-serif text-2xl">Ambush!</span>
              {st.notice && <Rolls rolls={st.notice.rolls} />}
              <span className="mt-auto text-sm font-medium text-accent">To the fight →</span>
            </Card>
          </div>
        )}

        {st.stage === "choose" && (
          <>
            {st.notice && <div className="deal-in w-fit min-w-56 rounded-lg bg-black/30 px-3 py-1.5 text-white/90 [&_*]:!text-white/90"><Rolls rolls={st.notice.rolls} dc={st.notice.dc} /></div>}
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Approaches">
              {options.map((a, i) => {
                const o = odds(a.chance);
                return (
                  <li key={a.id} className="flex">
                    <Card i={i + 1} label={`Approach: ${a.title}`} onClick={() => pick(a)} disabled={busy} highlight={i === 0 && a.id !== "fight"}>
                      <span className="text-xs font-semibold uppercase tracking-wider text-accent">{a.skill ? titleCase(a.skill) : "Combat"}{a.group ? " · group" : ""}</span>
                      <span className="font-serif text-2xl">{a.title}</span>
                      <span className="text-sm text-muted">{a.blurb}</span>
                      <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                        {o && <span className={`rounded-full px-2 py-0.5 font-medium ${o.tone}`}>{o.text}</span>}
                        {roller(a) && <span className="text-subtle">{roller(a)}{bonus(a) !== undefined ? ` ${signed(bonus(a)!)}` : ""}</span>}
                      </span>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </>
        )}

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
            <div className="grid gap-3 sm:grid-cols-3">
              <Card i={0} label="Result">{head}</Card>
              <Card i={1} label="Slip past" onClick={() => choose("slip-past")} disabled={busy}>
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">Avoid the fight</span>
                <span className="font-serif text-2xl">Slip past</span>
                <span className="text-sm text-muted">Leave them be and carry on unseen.</span>
              </Card>
              <Card i={2} label="Strike first" onClick={() => choose("strike-first")} disabled={busy} highlight>
                <span className="text-xs font-semibold uppercase tracking-wider text-accent">Surprise</span>
                <span className="font-serif text-2xl">Strike first</span>
                <span className="text-sm text-muted">Attack from behind: they lose their first turn.</span>
              </Card>
            </div>
          );
          const o = r.outcomes[0]!;
          const next = o === "reveal" || o === "nothing" ? { label: "Choose your approach →", act: again } : o === "flee" ? { label: "Move on →", act: () => choose("flee") } : { label: "To the fight →", act: () => choose(o) };
          return (
            <div className="grid gap-3 sm:max-w-md">
              <Card i={0} label="Result" onClick={next.act} disabled={busy} highlight>
                {head}
                <span className="mt-auto pt-1 text-sm font-medium text-accent">{next.label}</span>
              </Card>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
