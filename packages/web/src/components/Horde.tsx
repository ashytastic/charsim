/** The AI writer's quiet pieces of UI: the "writing" chip while jobs wait, and the tag on its words. */
import { useEffect, useState } from "react";
import { useHordeJobs } from "../lib/horde";

/** A small pill in the corner while the AI Horde works: what it's writing, its place in the queue, the time so far. */
export function HordeChip() {
  const jobs = useHordeJobs();
  const [, tick] = useState(0);
  useEffect(() => { if (!jobs.length) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [jobs.length]);
  if (!jobs.length) return null;
  const j = jobs[0]!;
  const secs = Math.round((Date.now() - j.started) / 1000);
  return (
    <div role="status" aria-label="AI writer" className="deal-in fixed bottom-4 right-4 z-[80] flex items-center gap-2 rounded-full border border-line bg-surface/95 px-3 py-1.5 text-xs text-muted shadow-lg backdrop-blur">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
      </span>
      <span className="font-medium text-ink-2">{j.label}</span>
      <span>{j.state === "writing" ? "writing…" : j.queue ? `in queue, #${j.queue}` : "waiting…"}</span>
      <span className="tabular-nums text-subtle">{secs}s{j.wait && j.state === "queued" ? ` / ~${j.wait}s` : ""}</span>
      {jobs.length > 1 && <span className="rounded-full bg-raised px-1.5 text-subtle">+{jobs.length - 1}</span>}
    </div>
  );
}

/** Marks words the AI writer wrote (agreed: subtle, always there). */
export function AiTag({ model }: { model?: string }) {
  return <span title={model ? `Written by an AI model (${model}) on the AI Horde` : "Written by an AI model on the AI Horde"} className="ml-1 inline-flex items-center rounded border border-line px-1 align-middle text-[10px] font-medium uppercase tracking-wide text-subtle">AI-written</span>;
}
