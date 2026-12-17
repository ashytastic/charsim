import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const styles = {
    primary: "bg-red-800 text-white hover:bg-red-900 disabled:bg-stone-400",
    secondary: "border border-stone-300 bg-white hover:bg-stone-100 disabled:text-stone-400",
    danger: "border border-red-300 bg-white text-red-800 hover:bg-red-50 disabled:text-stone-400",
    ghost: "text-stone-600 hover:bg-stone-200/60",
  }[variant];
  return <button className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`} {...props} />;
}

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-stone-700">{label}</span>
      <input className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-base outline-none focus:border-red-800 focus:ring-2 focus:ring-red-800/20" {...props} />
      {hint && <span className="block text-xs text-stone-500">{hint}</span>}
    </label>
  );
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-stone-200 bg-white p-4 shadow-sm">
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
  return <p className="text-sm text-red-700" role="alert">{error instanceof Error ? error.message : String(error)}</p>;
}

export function Badge({ children, tone = "stone" }: { children: ReactNode; tone?: "stone" | "red" | "green" | "amber" }) {
  const tones = { stone: "bg-stone-100 text-stone-700", red: "bg-red-100 text-red-800", green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-800" };
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export const Spinner = () => <p className="text-sm text-stone-500">Loading…</p>;
