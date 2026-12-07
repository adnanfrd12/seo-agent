"use server";

import { after } from "next/server";
import { getSession } from "@/lib/analytics/client-context";
import { PAID_KEYS, preparePaid, prepCtx } from "@/lib/integrations/paid-options";
import { plainReason } from "@/lib/integrations/sync-options";
import { blocked, integrations, runSync, SYNC, SYNC_KEYS, type SyncKey } from "@/lib/nova/domains/content-ops/syncs";
import { writeToolByName } from "@/lib/nova/tools";
import { revalidatePath } from "@/lib/revalidate";
import { createAdminClient } from "@/lib/supabase/admin";
import { processQueue } from "@/lib/sync/worker";

export type SyncAllResult = { key: string; label: string; ok: boolean; message: string };

const PATHS: Record<SyncKey, string> = {
  ga4: "/analytics", ga4_reports: "/analytics", search_console: "/search-console", search_console_reports: "/search-console",
  business_profile: "/business-profile", bing: "/bing", clarity: "/clarity",
};

/**
 * Syncs the chosen platforms and tools now. Platform imports are queued for the sync worker and report refreshes
 * run right away (free). Tool refreshes (mostly paid) are checked again first, exactly as their page buttons do,
 * then run through the page's own server action, so the DataForSEO daily limit and freshness checks still apply.
 */
export async function syncAllAction(keys: string[]): Promise<{ ok: true; results: SyncAllResult[] } | { ok: false; error: string }> {
  const { client, user } = await getSession();
  if (!client) return { ok: false, error: "No client selected." };
  if (!["owner", "admin"].includes(client.role)) return { ok: false, error: "Only owners and admins can sync." };
  const unique = [...new Set(keys)];
  const wanted = unique.filter((k): k is SyncKey => (SYNC_KEYS as string[]).includes(k));
  const tools = unique.filter((k) => PAID_KEYS.includes(k));
  if (!wanted.length && !tools.length) return { ok: false, error: "Pick at least one platform or tool to sync." };
  const admin = createAdminClient();
  const d = await integrations(admin, client.id);
  const skipped = wanted.filter((k) => blocked(d, k));
  const run = wanted.filter((k) => !blocked(d, k));

  const started = Date.now();
  // imports first (quick to queue), then the report refreshes and tool runs, which call the providers now
  const queued = await Promise.all(run.filter((k) => !SYNC[k].reports).map((k) => runSync(client.id, k)));
  if (queued.some((p) => p.ok)) after(() => processQueue({ budgetMs: Math.max(20_000, 270_000 - (Date.now() - started)) }).then(() => undefined, () => undefined));

  const runTools = async (): Promise<{ result: SyncAllResult; paths: string[] }[]> => {
    if (!tools.length) return [];
    const prepared = await preparePaid(prepCtx(admin, { id: client.id, name: client.name, timezone: client.timezone ?? null, role: client.role }), tools);
    const x = { admin, client: { id: client.id, name: client.name, timezone: client.timezone ?? "UTC", role: client.role }, userId: user?.id ?? "" };
    return Promise.all(prepared.map(async (p) => {
      const base = { key: p.def.key, label: p.def.label };
      if (p.error || !p.preview) return { result: { ...base, ok: false, message: `Skipped: ${plainReason(p.error ?? "it can't run now")}.` }, paths: [] };
      const tool = writeToolByName(p.def.tool);
      if (!tool) return { result: { ...base, ok: false, message: "This tool isn't available." }, paths: [] };
      try {
        const r = await tool.execute(x, tool.schema.parse(p.preview.input ?? p.def.input));
        return { result: { ...base, ok: r.ok, message: r.message }, paths: r.ok ? [...p.def.paths, ...(r.paths ?? [])] : [] };
      } catch (e) {
        return { result: { ...base, ok: false, message: e instanceof Error && e.message ? e.message.slice(0, 300) : "It didn't work." }, paths: [] };
      }
    }));
  };
  const [reports, toolRuns] = await Promise.all([Promise.all(run.filter((k) => SYNC[k].reports).map((k) => runSync(client.id, k))), runTools()]);

  const results: SyncAllResult[] = [
    ...[...queued, ...reports].map((p) => ({ key: p.key, label: SYNC[p.key].label, ok: p.ok, message: p.message })),
    ...skipped.map((k) => ({ key: k, label: SYNC[k].label, ok: false, message: `Skipped: ${blocked(d, k)}.` })),
    ...toolRuns.map((t) => t.result),
  ];
  for (const path of new Set(["/integrations", "/overview", ...run.map((k) => PATHS[k]), ...toolRuns.flatMap((t) => t.paths)])) revalidatePath(path);
  return { ok: true, results };
}
