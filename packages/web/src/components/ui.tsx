import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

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
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      <input className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" {...props} />
      {hint && <span className="block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4 shadow-sm">
      {(title || actions) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="text-sm text-accent" role="alert">{error instanceof Error ? error.message : String(error)}</p>;
}

export function Badge({ children, tone = "stone" }: { children: ReactNode; tone?: "stone" | "red" | "green" | "amber" }) {
  const tones = { stone: "bg-raised text-ink-2", red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300", green: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300", amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" };
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export const Spinner = () => <p className="text-sm text-subtle">Loading…</p>;
