import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSession } from "@/lib/analytics/client-context";
import { budgetOf, type Budget } from "@/lib/aiv/pricing";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { pagedIn, pagedRows } from "@/lib/db/paged";
import { estimate, loadRates, trackerPairs, type Pair } from "./runs";
import { nextRunAt, SCHEDULE_LABEL, type ScheduleFields } from "./schedule";

export class OrtSetupError extends Error {}
/** The rankings of a tracker could not be read (a query failed or timed out): shown on screen, never as "first check pending". */
export class OrtLoadError extends Error {}
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Everything an Organic Rank Tracker screen needs: who, which client, the admin client, DataForSEO connection and the budget. */
export const ortContext = cache(async () => {
  const { user, client } = await getSession();
  if (!client) return null;
  const admin = createAdminClient();
  const probe = await admin.from("ort_trackers").select("id", { head: true, count: "exact" }).limit(1);
  if (probe.error) throw new OrtSetupError("Organic Rank Tracker storage isn't set up yet: apply migrations 20261217000053 and 20261217000054 in Supabase.");
  const [budget, dfs] = await Promise.all([budgetOf(admin, client.id).catch((): Budget => ({ spent: 0, budget: null, left: null })), dfsConfigured(client.id)]);
  return { user, client, admin, budget, dfs, canEdit: client.role === "owner" || client.role === "admin" };
});
export type OrtContext = NonNullable<Awaited<ReturnType<typeof ortContext>>>;

export const pairLabel = (p: Pair) => `${p.engine === "bing" ? "Bing" : "Google"} ${p.device === "mobile" ? "mobile" : "desktop"}`;

export interface TrackerRow {
  id: string; name: string; domain: string; status: "active" | "paused"; keywords: number; selfTracked: number; pairs: Pair[];
  scheduleLabel: string; nextRun: string | null; lastRun: string | null; costPerRun: number; costPerMonth: number | null;
  running: { runId: string; done: number; total: number } | null; sources: { self: boolean; gsc: boolean; bing: boolean };
  placeName: string | null; competitors: boolean; up: number; down: number; top3: number; top10: number;
}

const fmt = (iso: string | null, tz: string) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : null;

export async function loadTrackerRows(ctx: OrtContext): Promise<TrackerRow[]> {
  const { data: ts } = await ctx.admin.from("ort_trackers").select("*").eq("client_id", ctx.client.id).is("deleted_at", null).order("created_at");
  if (!ts?.length) return [];
  const ids = ts.map((t) => t.id);
  const [{ data: kws }, { data: runs }] = await Promise.all([
    pagedRows<Row>((a, b) => ctx.admin.from("ort_keywords").select("id, tracker_id, self_tracked, paused_at").in("tracker_id", ids).is("removed_at", null).order("id").range(a, b), 200_000),
    ctx.admin.from("ort_runs").select("id, tracker_id, status, checks_total, checks_done, checks_failed").in("tracker_id", ids).in("status", ["queued", "running"]).neq("trigger", "recheck"),
  ]);
  const rates = await loadRates(ctx.admin);
  const out: TrackerRow[] = [];
  for (const t of ts) {
    const mine = (kws ?? []).filter((k) => k.tracker_id === t.id);
    const self = mine.filter((k) => k.self_tracked && !k.paused_at).length;
    const pairs = trackerPairs(t);
    const { estimateRun } = await import("./prices");
    const est = estimateRun(rates, { depth: t.depth, priority: t.priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, lines: pairs.map((p) => ({ ...p, keywords: self })) });
    const run = (runs ?? []).find((r) => r.tracker_id === t.id);
    const perMonth = t.schedule_every_days ? est.total * (30 / t.schedule_every_days) : null;
    out.push({
      id: t.id, name: t.name, domain: t.domain, status: t.status, keywords: mine.length, selfTracked: self, pairs,
      scheduleLabel: SCHEDULE_LABEL(t as ScheduleFields), nextRun: t.next_run_at ? fmt(t.next_run_at, t.timezone) : null, lastRun: fmt(t.last_run_at, t.timezone),
      costPerRun: est.total, costPerMonth: perMonth, running: run ? { runId: run.id, done: run.checks_done + run.checks_failed, total: run.checks_total } : null,
      sources: { self: t.self_enabled, gsc: t.gsc_enabled, bing: t.bing_enabled }, placeName: t.location_name, competitors: t.competitors_enabled, up: 0, down: 0, top3: 0, top10: 0,
    });
  }
  return out;
}

export interface SeriesCell { key: string; label: string; pos: number | null; at: string | null; old: number | null; oldAt: string | null; status: string | null; url: string | null; /** how deep the latest check read (its "not in top N") */ depth: number | null }
export interface KwRow {
  id: string; keyword: string; tags: string[]; origin: string; originDetail: string | null; selfTracked: boolean; gsc: boolean; bing: boolean; paused: boolean; targetUrl: string | null;
  series: SeriesCell[]; start: number | null; best: number | null; trend: [string, number | null][];
  gscPos: number | null; gscOld: number | null; bingPos: number | null; bingOld: number | null;
  clicks: number | null; imps: number | null; prevClicks: number | null; prevImps: number | null; gscLatest: string | null;
  volume: number | null; volumePlace: string | null; page: string | null; pending: boolean; poisoned: { at: string | null } | null; checkUrl: string | null;
}

/** The keyword list of one tracker with every figure the screen shows, read through the query layer (never summed in the browser). */
export async function loadKeywordRows(ctx: OrtContext, t: Row, compareDays: number): Promise<KwRow[]> {
  // paged: the API returns at most 1,000 rows a request, and a tracker can hold more keywords than that
  const { data: kws, error: kwErr } = await pagedRows<Row>((a, b) => ctx.admin.from("ort_keywords").select("*").eq("tracker_id", t.id).is("removed_at", null).is("hidden_at", null).order("id").range(a, b), 200_000);
  if (kwErr) throw new OrtLoadError(`The keywords could not be loaded (${(kwErr as { message?: string }).message ?? "the database did not answer"}). Reload the page to try again.`);
  if (!kws?.length) return [];
  const pairs = trackerPairs(t);
  const [perPair, gsc, bing, seriesRes, metrics, lastChecks] = await Promise.all([
    Promise.all(pairs.map((p) => t.self_enabled ? ctx.admin.rpc("ort_rank_rows", { p_tracker: t.id, p_engine: p.engine, p_device: p.device, p_compare: compareDays }) : Promise.resolve({ data: [] as Row[] }))),
    t.gsc_enabled ? ctx.admin.rpc("ort_import_rows", { p_tracker: t.id, p_source: "gsc", p_compare: compareDays }) : Promise.resolve({ data: [] as Row[] }),
    t.bing_enabled ? ctx.admin.rpc("ort_import_rows", { p_tracker: t.id, p_source: "bing", p_compare: compareDays }) : Promise.resolve({ data: [] as Row[] }),
    // the ids go out in chunks: thousands of ids in one request address are refused ("Bad Request")
    pagedIn<Row>(kws.map((k) => k.id as string), (ids, a, b) => ctx.admin.from("ort_keyword_series").select("id, keyword_id, series, first_position, best_position").in("keyword_id", ids).order("id").range(a, b)),
    // volumes of this tracker's place and language only (paged: the API returns at most 1,000 rows a request)
    t.location_code != null ? pagedRows<Row>((a, b) => ctx.admin.from("ort_keyword_metrics").select("keyword, search_volume, location_code").eq("client_id", t.client_id).eq("location_code", t.location_code).eq("language_code", t.language_code).order("keyword").range(a, b)) : Promise.resolve({ data: [] as Row[], error: null }),
    ctx.admin.from("ort_checks").select("keyword_id, engine, device, check_url, possibly_poisoned, status, checked_at").eq("tracker_id", t.id).in("status", ["carried"]).order("checked_at", { ascending: false }).limit(5000),
  ]);
  const failed = [...perPair, gsc, bing, seriesRes, metrics, lastChecks].map((r) => (r as { error?: { message?: string } | null }).error).find(Boolean);
  if (failed) {
    console.error("ort-load-rows", t.id, failed.message);
    throw new OrtLoadError(`The rankings could not be loaded (${failed.message ?? "the database did not answer"}). Reload the page to try again.`);
  }
  const gscBy = new Map<string, Row>((gsc.data ?? []).map((r: Row) => [r.keyword_id, r]));
  const bingBy = new Map<string, Row>((bing.data ?? []).map((r: Row) => [r.keyword_id, r]));
  const serBy = new Map<string, Row[]>();
  for (const s of seriesRes.data ?? []) serBy.set(s.keyword_id, [...(serBy.get(s.keyword_id) ?? []), s]);
  const volBy = new Map<string, number | null>((metrics.data ?? []).map((m) => [String(m.keyword), m.search_volume]));
  const carried = new Map<string, string>(); for (const c of lastChecks.data ?? []) if (!carried.has(c.keyword_id)) carried.set(c.keyword_id, c.checked_at);
  const rankBy = pairs.map((p, i) => ({ p, rows: new Map<string, Row>(((perPair[i].data ?? []) as Row[]).map((r) => [r.keyword_id, r])) }));

  return kws.map((k): KwRow => {
    const cells: SeriesCell[] = rankBy.map(({ p, rows }) => {
      const r = rows.get(k.id);
      return { key: `${p.engine}:${p.device}`, label: pairLabel(p), pos: r?.new_pos ?? null, at: r?.new_at ?? null, old: r?.old_pos ?? null, oldAt: r?.old_at ?? null, status: r?.new_status ?? null, url: r?.new_url ?? null, depth: r?.new_depth != null ? Number(r.new_depth) : t.depth != null ? Number(t.depth) : null };
    });
    const primary = rankBy[0]?.rows.get(k.id);
    const ser = serBy.get(k.id) ?? [];
    const first = pairs[0] ? ser.find((s) => s.series === `${pairs[0].engine}:${pairs[0].device}`) : undefined;
    const g = gscBy.get(k.id), b = bingBy.get(k.id);
    const trend = ((primary?.trend as [string, number | null][] | undefined) ?? []);
    return {
      id: k.id, keyword: k.keyword, tags: k.tags ?? [], origin: k.origin, originDetail: k.origin_detail, selfTracked: k.self_tracked, gsc: k.gsc_imported, bing: k.bing_imported,
      paused: !!k.paused_at, targetUrl: k.target_url, series: cells, start: first?.first_position != null ? Number(first.first_position) : null, best: first?.best_position != null ? Number(first.best_position) : null, trend,
      gscPos: g?.new_pos != null ? Number(g.new_pos) : null, gscOld: g?.old_pos != null ? Number(g.old_pos) : null,
      bingPos: b?.new_pos != null ? Number(b.new_pos) : null, bingOld: b?.old_pos != null ? Number(b.old_pos) : null,
      clicks: g ? g.clicks28 : null, imps: g ? g.imps28 : null, prevClicks: g ? g.prev_clicks28 : null, prevImps: g ? g.prev_imps28 : null, gscLatest: g?.latest_day ?? null,
      volume: volBy.get(k.keyword) ?? null, volumePlace: t.location_name, page: primary?.new_url ?? null,
      pending: k.self_tracked && !k.paused_at && !cells.some((c) => c.pos != null || c.status), poisoned: carried.has(k.id) ? { at: carried.get(k.id)! } : null, checkUrl: null,
    };
  });
}

export const nextRunPreview = (t: ScheduleFields, now = new Date()) => nextRunAt(t, now);
export { estimate };
export type { SupabaseClient };
