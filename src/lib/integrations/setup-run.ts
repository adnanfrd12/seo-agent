import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Integrations → First-time setup: a background run of chosen syncs (free platform imports and paid tool refreshes)
 * and the client's own repeat schedule.
 *
 * Progress is kept in dfs_cache (endpoint "setup_run"): one "head" row for the run and one row per item, so items
 * finishing at the same time never overwrite each other. The schedule is kept in clients.settings.setup_schedule.
 * Nothing here needs a migration.
 */

export const RUN_ENDPOINT = "setup_run";
/** a run whose items are still open after this long was cut off by the server's time limit */
export const RUN_STALE_MS = 6 * 60_000;

export type ItemStatus = "queued" | "running" | "done" | "failed" | "stopped";
export interface RunItem { key: string; label: string; status: ItemStatus; message: string | null; at: string }
export interface RunHead { id: string; startedAt: string; finishedAt: string | null; by: string; trigger: "manual" | "schedule"; total: number }
export interface RunState { head: RunHead; items: RunItem[]; active: boolean }

export type ScheduleMode = "manual" | "weekly" | "monthly";
export interface Schedule { mode: ScheduleMode; keys: string[]; lastRun: string | null }
export const SCHEDULE_DAYS: Record<Exclude<ScheduleMode, "manual">, number> = { weekly: 7, monthly: 30 };

const row = (clientId: string, hash: string, data: unknown) => ({
  client_id: clientId, endpoint: RUN_ENDPOINT, params_hash: hash, params: {}, data, row_count: 1, cost: 0, fetched_at: new Date().toISOString(),
});

export async function writeHead(admin: SupabaseClient, clientId: string, head: RunHead) {
  await admin.from("dfs_cache").upsert(row(clientId, "head", head), { onConflict: "client_id,endpoint,params_hash" });
}
export async function writeItem(admin: SupabaseClient, clientId: string, item: RunItem) {
  await admin.from("dfs_cache").upsert(row(clientId, `item:${item.key}`, item), { onConflict: "client_id,endpoint,params_hash" });
}
/** A new run replaces the last one's rows. */
export async function clearRun(admin: SupabaseClient, clientId: string) {
  await admin.from("dfs_cache").delete().eq("client_id", clientId).eq("endpoint", RUN_ENDPOINT);
}

export async function readRun(admin: SupabaseClient, clientId: string): Promise<RunState | null> {
  const { data } = await admin.from("dfs_cache").select("params_hash, data").eq("client_id", clientId).eq("endpoint", RUN_ENDPOINT);
  const head = (data ?? []).find((r) => r.params_hash === "head")?.data as RunHead | undefined;
  if (!head) return null;
  const stale = Date.now() - Date.parse(head.startedAt) > RUN_STALE_MS;
  const items = (data ?? []).filter((r) => String(r.params_hash).startsWith("item:")).map((r) => r.data as RunItem)
    .map((i) => (stale && (i.status === "queued" || i.status === "running") ? { ...i, status: "stopped" as const, message: "Stopped by the server's time limit before it finished. Run it again." } : i));
  const active = !head.finishedAt && !stale && items.some((i) => i.status === "queued" || i.status === "running");
  return { head, items, active };
}

export async function readSchedule(admin: SupabaseClient, clientId: string): Promise<Schedule> {
  const { data } = await admin.from("clients").select("settings").eq("id", clientId).maybeSingle();
  const s = ((data?.settings ?? {}) as { setup_schedule?: Partial<Schedule> }).setup_schedule;
  return { mode: s?.mode === "weekly" || s?.mode === "monthly" ? s.mode : "manual", keys: Array.isArray(s?.keys) ? s.keys.filter((k) => typeof k === "string") : [], lastRun: typeof s?.lastRun === "string" ? s.lastRun : null };
}

export async function writeSchedule(admin: SupabaseClient, clientId: string, patch: Partial<Schedule>) {
  const { data } = await admin.from("clients").select("settings").eq("id", clientId).maybeSingle();
  const settings = (data?.settings ?? {}) as Record<string, unknown>;
  const cur = await readSchedule(admin, clientId);
  const { error } = await admin.from("clients").update({ settings: { ...settings, setup_schedule: { ...cur, ...patch } } }).eq("id", clientId);
  if (error) throw new Error("Couldn't save the schedule.");
}

/** When the schedule next runs (null: manual). */
export function nextRun(s: Schedule): string | null {
  if (s.mode === "manual") return null;
  if (!s.lastRun) return new Date().toISOString();
  return new Date(Date.parse(s.lastRun) + SCHEDULE_DAYS[s.mode] * 86_400_000).toISOString();
}
