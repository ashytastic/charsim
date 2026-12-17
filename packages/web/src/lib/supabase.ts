import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
if (!url || !key) throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (packages/web/.env.local)");

export const supabase = createClient<Database>(url, key);

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
export type CampaignRole = Database["public"]["Enums"]["campaign_role"];

/** Throws the Supabase error (with its message) so TanStack Query surfaces it. */
export function must<R extends { data: unknown; error: { message: string } | null }>(res: R): NonNullable<R["data"]> {
  if (res.error) throw new Error(res.error.message);
  if (res.data == null) throw new Error("Not found");
  return res.data as NonNullable<R["data"]>;
}

/** Licence codes are stored as 10 characters; shown as XXXXX-XXXXX. */
export const formatCode = (c: string) => `${c.slice(0, 5)}-${c.slice(5)}`;
