"use server";

import { after } from "next/server";
import { getSession } from "@/lib/analytics/client-context";
import { blocked, integrations, runSync, SYNC, SYNC_KEYS, type SyncKey } from "@/lib/nova/domains/content-ops/syncs";
import { revalidatePath } from "@/lib/revalidate";
import { createAdminClient } from "@/lib/supabase/admin";
import { processQueue } from "@/lib/sync/worker";

export type SyncAllResult = { key: SyncKey; label: string; ok: boolean; message: string };

const PATHS: Record<SyncKey, string> = {
  ga4: "/analytics", ga4_reports: "/analytics", search_console: "/search-console", search_console_reports: "/search-console",
  business_profile: "/business-profile", bing: "/bing", clarity: "/clarity",
};

async function admin() {
  const { client } = await getSession();
  if (!client) throw new Error("No client");
  return { client, allowed: ["owner", "admin"].includes(client.role) };
}

/** Syncs the chosen platforms now: imports are queued for the sync worker, report refreshes run right away. */
export async function syncAllAction(keys: string[]): Promise<{ ok: true; results: SyncAllResult[] } | { ok: false; error: string }> {
  const { client, allowed } = await admin();
  if (!allowed) return { ok: false, error: "Only owners and admins can sync." };
  const wanted = [...new Set(keys)].filter((k): k is SyncKey => (SYNC_KEYS as string[]).includes(k));
  if (!wanted.length) return { ok: false, error: "Pick at least one platform to sync." };
  const d = await integrations(createAdminClient(), client.id);
  const skipped = wanted.filter((k) => blocked(d, k));
  const run = wanted.filter((k) => !blocked(d, k));

  const started = Date.now();
  // imports first (quick to queue), then the report refreshes, which read the provider's reports now
  const queued = await Promise.all(run.filter((k) => !SYNC[k].reports).map((k) => runSync(client.id, k)));
  if (queued.some((p) => p.ok)) after(() => processQueue({ budgetMs: Math.max(20_000, 270_000 - (Date.now() - started)) }).then(() => undefined, () => undefined));
  const reports = await Promise.all(run.filter((k) => SYNC[k].reports).map((k) => runSync(client.id, k)));

  const results: SyncAllResult[] = [
    ...[...queued, ...reports].map((p) => ({ key: p.key, label: SYNC[p.key].label, ok: p.ok, message: p.message })),
    ...skipped.map((k) => ({ key: k, label: SYNC[k].label, ok: false, message: `Skipped: ${blocked(d, k)}.` })),
  ];
  for (const path of new Set(["/integrations", "/overview", ...run.map((k) => PATHS[k])])) revalidatePath(path);
  return { ok: true, results };
}
