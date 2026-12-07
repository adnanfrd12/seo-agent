import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { blocked, integrations, SYNC, SYNC_KEYS, syncLine, waitingLine, type SyncKey } from "@/lib/nova/domains/content-ops/syncs";
import { preparePaid, prepCtx } from "./paid-options";

/** One row in the "Sync all platforms" menu: what a sync reads, whether it can run now, and what it costs. */
export type SyncOption = {
  key: string; group: "platform" | "tool"; label: string; page: string | null; detail: string; available: boolean; reason: string | null;
  /** API fees for one run: 0 = free, null = not known until it runs; upTo = the estimate is a ceiling */
  costUsd: number | null; upTo: boolean; timing: string; waiting: boolean;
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

/** A tool's "why not" without Nova's chat hints (tool names, "set force", ...). */
export function plainReason(e: string): string {
  const first = e.split(/(?<=\.)\s+(?=Read it with|Check it with|Ask me|Set |set |Switch |It refreshes|They refresh|Until then)/)[0];
  return first.replace(/\s*\(get_[a-z_]+[^)]*\)/g, "").replace(/\.$/, "");
}

type ClientLite = { id: string; name: string; timezone: string | null; role: string };

/** The client's platforms (free imports through each provider's own API), loaded with the page. */
export async function syncOptions(admin: SupabaseClient, client: ClientLite): Promise<SyncOption[]> {
  const d = await integrations(admin, client.id);
  return SYNC_KEYS.map((key): SyncOption => {
    const why = blocked(d, key);
    return {
      key, group: "platform", label: SYNC[key].label, page: null, detail: why ? "" : detailOf(SYNC[key].label, syncLine(d, key)), available: !why, reason: why,
      costUsd: 0, upTo: false, timing: TIMING[key], waiting: !why && !!waitingLine(d, [key], client.timezone ?? "UTC"),
    };
  });
}

/** The dashboard's tool refreshes (mostly paid) with what each would do and cost now. Slower: streamed to the menu. */
export async function toolSyncOptions(admin: SupabaseClient, client: ClientLite): Promise<SyncOption[]> {
  const paid = await preparePaid(prepCtx(admin, client));
  return paid.map((p): SyncOption => ({
    key: p.def.key, group: "tool", label: p.def.label, page: p.def.page,
    detail: p.preview ? p.preview.title.replace(/\s*\((?:≈[^)]*|free)\)\s*$/i, "") : "",
    available: !p.error, reason: p.error ? plainReason(p.error) : null,
    costUsd: p.usd, upTo: p.upTo, timing: p.def.timing, waiting: false,
  }));
}
