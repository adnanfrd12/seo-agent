import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { kickWorker } from "@/lib/aiv/kick";

/**
 * The clock check every tracker screen makes (brief "Runs never stuck", Part 4). Older than 3 ticks: this page view starts the tick itself,
 * after the answer, because the timer may be down: it posts to the tick route (its own 300 second limit) and does not run the
 * tick inside the page's request. Older than 5 ticks: the screen says background work has stopped.
 */
export async function clockState(admin: SupabaseClient): Promise<{ stopped: boolean }> {
  const { data: hb } = await admin.from("ort_heartbeat").select("last_tick_at, tick_interval_seconds").eq("id", 1).maybeSingle();
  const age = hb?.last_tick_at ? Date.now() - new Date(hb.last_tick_at).getTime() : null;
  const every = (hb?.tick_interval_seconds ?? 60) * 1000;
  if (age != null && age > 3 * every) kickWorker({ route: "tick" });
  return { stopped: age != null && age > 5 * every };
}
