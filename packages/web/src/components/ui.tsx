import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import type React from "react";

export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const styles = {
    primary: "bg-accent-solid text-white hover:bg-accent-solid-hover disabled:bg-raised-2 disabled:text-faint",
    secondary: "border border-line-strong bg-surface hover:bg-raised disabled:text-faint",
    danger: "border border-accent-line bg-surface text-accent hover:bg-accent-soft disabled:text-faint",
    ghost: "text-muted hover:bg-raised",
  }[variant];
  return <button className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`} {...props} />;
}

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const id = useId();
  // the hint describes the field (aria-describedby) instead of becoming part of its name
  return (
    <div className="block space-y-1">
      <label htmlFor={props.id ?? id} className="block text-sm font-medium text-ink-2">{label}</label>
      <input id={props.id ?? id} aria-describedby={hint ? `${id}-hint` : undefined} className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" {...props} />
      {hint && <span id={`${id}-hint`} className="block text-xs text-subtle">{hint}</span>}
    </div>
  );
}

/**
 * A section box. With `collapseKey` the title becomes a button that folds the card; the state is remembered per device.
 */
export function Card({ title, actions, children, collapseKey, defaultOpen = true }: { title?: ReactNode; actions?: ReactNode; children?: ReactNode; collapseKey?: string; defaultOpen?: boolean }) {
  const storageKey = collapseKey ? `card:${collapseKey}` : undefined;
  const [open, setOpen] = useState(() => {
    if (!storageKey) return true;
    try { const v = localStorage.getItem(storageKey); return v === null ? defaultOpen : v === "1"; } catch { return defaultOpen; }
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { if (storageKey) localStorage.setItem(storageKey, next ? "1" : "0"); } catch { /* not persisted */ }
  };
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-sm">
      {(title || actions) && (
        <div className={`flex items-center justify-between gap-2 ${open && children ? "mb-3" : ""}`}>
          {title && (collapseKey ? (
            <button type="button" onClick={toggle} aria-expanded={open} className="-m-1 flex min-w-0 flex-1 items-center gap-2 rounded p-1 text-left hover:bg-raised">
              <span className={`text-subtle transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">›</span>
              <h2 className="text-lg font-semibold">{title}</h2>
            </button>
          ) : <h2 className="text-lg font-semibold">{title}</h2>)}
          {open && actions}
        </div>
      )}
      {open && children}
    </section>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="text-sm text-accent" role="alert">{error instanceof Error ? error.message : String(error)}</p>;
}

export function Badge({ children, tone = "stone" }: { children: ReactNode; tone?: "stone" | "red" | "green" | "amber" | "sky" }) {
  const tones = { stone: "bg-raised text-ink-2", red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300", green: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300", amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300", sky: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" };
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export const Spinner = () => <p className="text-sm text-subtle">Loading…</p>;

export function Select({ label, children, className = "", ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  const el = (
    <select className={`w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 ${className}`} {...props}>
      {children}
    </select>
  );
  return label ? <label className="block space-y-1"><span className="text-sm font-medium text-ink-2">{label}</span>{el}</label> : el;
}

export function TextArea({ label, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      <textarea className="min-h-20 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" {...props} />
    </label>
  );
}

/** Rules text from the books: kept as written, paragraphs preserved. */
export function Prose({ text, className = "" }: { text?: string; className?: string }) {
  if (!text) return null;
  return <div className={`space-y-2 text-sm leading-relaxed whitespace-pre-line text-ink-2 ${className}`}>{text}</div>;
}

export function Source({ source }: { source?: { book: string; page: number } }) {
  return source ? <span className="text-xs text-subtle">{source.book} p. {source.page}</span> : null;
}

/** Expandable details row: summary always visible, rules text on demand. */
export function Disclosure({ summary, children, defaultOpen = false }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-md border border-line bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 select-none [&::-webkit-details-marker]:hidden">
        <span className="text-subtle transition-transform group-open:rotate-90">›</span>
        <span className="min-w-0 flex-1">{summary}</span>
      </summary>
      <div className="border-t border-line px-3 py-2">{children}</div>
    </details>
  );
}

export type PickOption = { id: string; name: string; hint?: string; disabled?: boolean };

/**
 * Pick up to `max` options. Long lists get a search box. `max` = 1 behaves like a radio list.
 * `repeat` allows picking the same option twice (Ability Score Improvement +2).
 */
export function PickList({ options, selected, max, onChange, readOnly, search, renderDetail }: {
  options: PickOption[]; selected: string[]; max: number; onChange: (next: string[]) => void; readOnly?: boolean; search?: boolean;
  renderDetail?: (id: string) => ReactNode;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const showSearch = search ?? options.length > 12;
  const shown = q ? options.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()) || o.hint?.toLowerCase().includes(q.toLowerCase())) : options;
  const toggle = (id: string) => {
    if (readOnly) return;
    if (selected.includes(id)) onChange(selected.filter((s) => s !== id));
    else if (max === 1) onChange([id]);
    else if (selected.length < max) onChange([...selected, id]);
  };
  return (
    <div className="space-y-2">
      {showSearch && <input className="w-full rounded-md border border-line-strong bg-surface px-3 py-1.5 text-sm outline-none focus:border-accent" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />}
      <ul className={`divide-y divide-line rounded-md border border-line ${showSearch ? "max-h-80 overflow-y-auto" : ""}`}>
        {shown.map((o) => {
          const on = selected.includes(o.id);
          const blocked = !on && (o.disabled || (max > 1 && selected.length >= max));
          return (
            <li key={o.id} className={on ? "bg-accent-soft" : ""}>
              <div className="flex items-start gap-2 px-3 py-1.5">
                <input type={max === 1 ? "radio" : "checkbox"} className="mt-1 accent-accent-solid" checked={on} disabled={readOnly || (blocked && !on)} onChange={() => toggle(o.id)} aria-label={o.name} />
                <button type="button" className={`min-w-0 flex-1 text-left text-sm ${blocked ? "text-faint" : ""}`} onClick={() => (renderDetail ? setOpen(open === o.id ? null : o.id) : toggle(o.id))}>
                  <span className="font-medium">{o.name}</span>
                  {o.hint && <span className="ml-2 text-xs text-subtle">{o.hint}</span>}
                </button>
              </div>
              {renderDetail && open === o.id && <div className="px-9 pb-2">{renderDetail(o.id)}</div>}
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-3 py-2 text-sm text-subtle">Nothing matches.</li>}
      </ul>
    </div>
  );
}
