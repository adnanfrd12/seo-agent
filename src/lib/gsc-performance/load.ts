import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PerfData, PerfDim, PerfFilters, PerfPeriod } from "./types";

/** One read of the Performance section (migration 20261214000047); null when the function isn't there yet. */
export async function loadPerformance(db: SupabaseClient, clientId: string, period: PerfPeriod, dim: PerfDim, f: PerfFilters): Promise<PerfData | null> {
  const { data, error } = await db.rpc("get_gsc_performance", {
    p_client_id: clientId, p_start: period.start, p_end: period.end,
    p_prev_start: period.prevStart, p_prev_end: period.prevEnd, p_dim: dim,
    p_query: f.query, p_page: f.page, p_country: f.country, p_device: f.device,
  });
  if (error || !data) return null;
  return data as PerfData;
}
