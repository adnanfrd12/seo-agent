import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tick } from "@/lib/aiv/jobs";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The clock check every tracker screen makes (brief "Runs never stuck", Part 4). Older than 3 ticks: this page view starts the tick itself,
 * after the answer, because the timer may be down. Older than 5 ticks: the screen says background work has stopped.
 */
export async function clockState(admin: SupabaseClient): Promise<{ stopped: boolean }> {
  const { data: hb } = await admin.from("ort_heartbeat").select("last_tick_at, tick_interval_seconds").eq("id", 1).maybeSingle();
  const age = hb?.last_tick_at ? Date.now() - new Date(hb.last_tick_at).getTime() : null;
  const every = (hb?.tick_interval_seconds ?? 60) * 1000;
  if (age != null && age > 3 * every) after(async () => { await tick(createAdminClient(), 250_000).catch((e) => console.error("page-tick", e instanceof Error ? e.message : e)); });
  return { stopped: age != null && age > 5 * every };
}
