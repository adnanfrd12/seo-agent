import "server-only";
import { pagedRows } from "@/lib/db/paged";
import type { AivContext } from "./context";
import { when } from "./context";
import { runsPerMonth, scheduleOf, scheduleText, type Schedule } from "./schedule";

export interface TrackerRow {
  id: string; name: string; prompts: number; engines: string[]; runnable: string[]; days: number | null; status: "active" | "paused";
  last: string | null; next: string | null; nextIso: string | null; costPerRun: number; costPerMonth: number | null; running: { snapshotId: string; done: number; total: number } | null;
  schedule: Schedule; scheduleText: string;
}
export interface TrackerDetail {
  id: string | null; name: string; names: string[]; prompts: string[]; country: string; location: string; language: string; engines: string[]; days: number | null; status: "active" | "paused";
  schedule: Schedule;
}
export interface PromptList { id: string; name: string; items: { id: string; text: string; ai: number | null; google: number | null }[] }

/** The schedule columns of a tracker row (migration 72); schedule.ts reads them. */
export const SCHED_COLS = "rerun_every_days, schedule_kind, schedule_weekday, schedule_day_of_month, run_hour, schedule_tz, last_scheduled_at";

const runnable = (ctx: AivContext, engines: string[]) => engines.filter((k) => ctx.engines.find((e) => e.key === k && e.connected && !e.off));
export const costOf = (ctx: AivContext, prompts: number, engines: string[]) => runnable(ctx, engines).reduce((s, k) => s + prompts * (ctx.engines.find((e) => e.key === k)?.price ?? 0), 0);

/** The trackers of the current brand with prompt counts, dollar costs and any run in progress. */
export async function loadTrackers(ctx: AivContext): Promise<TrackerRow[]> {
  const { admin, client, brand } = ctx;
  const [{ data: ts }, { data: ps }, { data: open }] = await Promise.all([
    admin.from("aiv_trackers").select(`id, name, engines, next_run_at, last_run_at, status, created_at, ${SCHED_COLS}`).eq("brand_id", brand.id).is("deleted_at", null).order("created_at"),
    pagedRows<{ tracker_id: string }>((from, to) => admin.from("aiv_prompts").select("id, tracker_id").eq("brand_id", brand.id).eq("status", "active").is("deleted_at", null).order("id").range(from, to) as unknown as PromiseLike<{ data: { tracker_id: string }[] | null; error: unknown }>, 200_000),
    admin.from("aiv_snapshots").select("id, tracker_id, total, answers, failed").eq("brand_id", brand.id).is("finished_at", null).order("started_at", { ascending: false }),
  ]);
  const count = new Map<string, number>();
  for (const p of ps ?? []) count.set(p.tracker_id, (count.get(p.tracker_id) ?? 0) + 1);
  return (ts ?? []).map((t, i) => {
    const engines = (t.engines as string[]) ?? [];
    const n = count.get(t.id) ?? 0;
    const per = costOf(ctx, n, engines);
    const run = (open ?? []).find((s) => s.tracker_id === t.id);
    const schedule = scheduleOf(t, client.timezone || "UTC");
    const perMonth = runsPerMonth(schedule);
    return {
      id: t.id, name: t.name?.trim() || `Tracker ${i + 1}`, prompts: n, engines, runnable: runnable(ctx, engines), days: schedule.kind === "days" ? t.rerun_every_days : null, status: t.status,
      last: when(t.last_run_at, client.timezone), next: when(t.next_run_at, schedule.tz), nextIso: t.next_run_at,
      costPerRun: per, costPerMonth: perMonth == null ? null : per * perMonth,
      running: run ? { snapshotId: run.id, done: (run.answers ?? 0) + (run.failed ?? 0), total: run.total ?? 0 } : null,
      schedule, scheduleText: scheduleText(schedule),
    };
  });
}

/** One tracker for the edit form (null for a new one, filled from the brand). */
export async function loadTracker(ctx: AivContext, id: string | null): Promise<TrackerDetail | null> {
  const { admin, brand } = ctx;
  if (!id) {
    return {
      id: null, name: "", names: brand.brand_variants.length ? brand.brand_variants : [brand.brand_name], prompts: [], country: brand.country || "US", location: "", language: brand.language || "en",
      engines: ctx.engines.filter((e) => e.connected && !e.off).map((e) => e.key), days: 7, status: "active",
      schedule: { kind: "days", everyDays: 7, weekday: 1, dayOfMonth: 1, hour: 9, tz: ctx.client.timezone || "UTC" },
    };
  }
  const { data: t } = await admin.from("aiv_trackers").select(`id, name, brand_variants, country, location, language, engines, status, ${SCHED_COLS}`).eq("id", id).eq("brand_id", brand.id).is("deleted_at", null).maybeSingle();
  if (!t) return null;
  const { data: ps } = await admin.from("aiv_prompts").select("text").eq("tracker_id", id).eq("status", "active").is("deleted_at", null).order("added_at").limit(5000);
  const names = (t.brand_variants as string[])?.length ? (t.brand_variants as string[]) : brand.brand_variants;
  return {
    id: t.id, name: t.name ?? "", names, prompts: (ps ?? []).map((p) => p.text), country: t.country, location: t.location ?? "", language: t.language,
    engines: (t.engines as string[]) ?? [], days: t.rerun_every_days, status: t.status, schedule: scheduleOf(t, ctx.client.timezone || "UTC"),
  };
}

/** Saved prompt lists of the client, with both volumes per prompt. */
export async function loadLists(ctx: AivContext): Promise<PromptList[]> {
  const { admin, client } = ctx;
  const { data: ls } = await admin.from("aiv_prompt_lists").select("id, name").eq("client_id", client.id).is("deleted_at", null).order("created_at");
  if (!ls?.length) return [];
  const { data: items } = await admin.from("aiv_prompt_list_items").select("id, list_id, text, ai_volume, search_volume").in("list_id", ls.map((l) => l.id)).order("created_at").limit(10000);
  return ls.map((l) => ({ id: l.id, name: l.name, items: (items ?? []).filter((x) => x.list_id === l.id).map((x) => ({ id: x.id, text: x.text, ai: x.ai_volume, google: x.search_volume })) }));
}

export interface LatestRun { label: "Complete" | "Partial" | "Failed"; share: number; visibility: number | null }

/** The newest finished run of each tracker: how it went (Complete, Partial or Failed with the share collected) and its visibility score (answers that named the brand). Only the Reports list reads this. */
export async function loadLatestRuns(ctx: AivContext, trackerIds: string[]): Promise<Map<string, LatestRun>> {
  const out = new Map<string, LatestRun>();
  if (!trackerIds.length) return out;
  const { data: snaps } = await ctx.admin.from("aiv_snapshots").select("id, tracker_id, total, answers, failed").eq("brand_id", ctx.brand.id).not("finished_at", "is", null).order("started_at", { ascending: false }).limit(60);
  const newest = new Map<string, { id: string; total: number; answers: number; failed: number }>();
  for (const x of snaps ?? []) if (trackerIds.includes(x.tracker_id) && !newest.has(x.tracker_id)) newest.set(x.tracker_id, x);
  await Promise.all([...newest].map(async ([t, sn]) => {
    const [{ count: all }, { count: named }] = await Promise.all([
      // answered rows only, the same rows the report counts ("not shown" Google answers and stored errors are left out)
      ctx.admin.from("aiv_runs").select("id", { count: "exact", head: true }).eq("snapshot_id", sn.id).eq("outcome", "answered").is("error", null),
      ctx.admin.from("aiv_runs").select("id", { count: "exact", head: true }).eq("snapshot_id", sn.id).eq("outcome", "answered").is("error", null).eq("detected", true),
    ]);
    const share = sn.total ? Math.round((sn.answers / sn.total) * 100) : 0;
    out.set(t, { label: !sn.failed ? "Complete" : sn.answers >= sn.total / 2 ? "Partial" : "Failed", share, visibility: all ? Math.round(((named ?? 0) / all) * 1000) / 10 : null });
  }));
  return out;
}
