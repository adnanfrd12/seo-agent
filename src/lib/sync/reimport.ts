import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

const CHUNK = 90;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Reads a client's whole history again from Google, newest 90 days first, then older 90-day parts one after another
 * until Google's limit (Search Console 16 months) or until Google has nothing older. Only upserts: stored days are
 * replaced by the same days read again. Free: Google's APIs don't charge for these reads.
 */
export async function queueReimport(admin: SupabaseClient, clientId: string, provider: "gsc" | "ga4", userId: string): Promise<{ ok: boolean; message: string }> {
  const { data: res } = await admin.from("integration_resources").select("id, connection_id, display_name").eq("client_id", clientId).eq("provider", provider).eq("is_selected", true);
  if (!res?.length) return { ok: false, message: provider === "gsc" ? "Search Console isn't connected for this client." : "Google Analytics isn't connected for this client." };
  const end = new Date(Date.now() - 864e5), start = new Date(end.getTime() - (CHUNK - 1) * 864e5);
  let queued = 0, busy = 0;
  for (const r of res) {
    const { error } = await admin.from("analytics_sync_jobs").insert({ client_id: clientId, connection_id: r.connection_id, resource_id: r.id, provider, job_type: "backfill", range_start: iso(start), range_end: iso(end), requested_by: userId });
    if (error) busy++; else queued++;
  }
  if (!queued) return { ok: false, message: "An import is already running. Try again when it finishes." };
  const name = provider === "gsc" ? "Search Console" : "Google Analytics";
  return { ok: true, message: `Re-importing all ${name} history${busy ? ` (${busy} already running)` : ""}. It runs in the background, 90 days at a time, and takes a few minutes.` };
}
