import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { blocked, integrations, SYNC, SYNC_KEYS, syncLine, waitingLine, type SyncKey } from "@/lib/nova/domains/content-ops/syncs";

/** One platform in the "Sync all platforms" menu: what a sync reads, whether it can run now, and what it costs. */
export type SyncOption = {
  key: SyncKey; label: string; detail: string; available: boolean; reason: string | null;
  /** what one sync costs in API fees (every source reads the provider's own API) */
  cost: string; costUsd: number; timing: string; waiting: boolean;
};

const TIMING: Record<SyncKey, string> = {
  ga4: "Queued, a few minutes", ga4_reports: "About 1-2 minutes", search_console: "Queued, a few minutes",
  search_console_reports: "About 1-2 minutes", business_profile: "Queued, a few minutes", bing: "Queued, a few minutes", clarity: "Queued, a few minutes",
};

/** "Search Console for site: import the last 14 days." → "For site · Import the last 14 days." */
function detailOf(label: string, line: string): string {
  const rest = line.startsWith(label) ? line.slice(label.length) : line;
  const m = rest.match(/^ for ([\s\S]*?): ([^:]*)$/) ?? rest.match(/^: ([\s\S]*)$/);
  if (!m) return rest.trim();
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  return m.length === 3 ? `For ${m[1]} · ${cap(m[2])}` : cap(m[1]);
}

/** The client's platforms that a sync can read, with what each sync reads and costs (loaded with the page). */
export async function syncOptions(admin: SupabaseClient, clientId: string, timezone: string | null): Promise<SyncOption[]> {
  const d = await integrations(admin, clientId);
  return SYNC_KEYS.map((key): SyncOption => {
    const why = blocked(d, key);
    return {
      key, label: SYNC[key].label, detail: why ? "" : detailOf(SYNC[key].label, syncLine(d, key)), available: !why, reason: why,
      cost: "Free", costUsd: 0, timing: TIMING[key], waiting: !why && !!waitingLine(d, [key], timezone ?? "UTC"),
    };
  });
}
