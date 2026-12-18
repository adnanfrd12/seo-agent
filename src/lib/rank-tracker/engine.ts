import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url";
import { pagedIn, pagedRows } from "@/lib/db/paged";
import { assertBudget, BudgetError, recordSpend, type SpendSource } from "@/lib/dataforseo/budget";
import { dfsGet, dfsGetAll, DfsError, dfsPost, dfsTaskPostMany } from "@/lib/dataforseo/client";
import {
  coordinate, DEPTH, estimateCost, failAction, LIST_ORDER, mainList, MAX_ATTEMPTS, MAX_POINTS, nextRun, normName, pointMetrics, pricePerCheck, resultRank,
  retryState, runOutcome, runZoom, TOP_KEPT, zoomsFor,
  type GridPoint, type List, type Priority, type RunStatus, type Schedule, type Shape, type Unit, type Mode,
  MAX_RUN_SEARCHES,
} from "./shared";

/**
 * Google Business Rank Tracker runs. A run is one search per active grid point x keyword x result list, posted to
 * DataForSEO's task queue (Standard, or Priority for "High"). Results come back by pingback (deployed) and by polling
 * (the tick and the 5-minute sweep), so a run finishes without the page staying open; the page only reads. Every search
 * is a row in rt_tasks, unique per run, keyword, list and point, and is claimed by one worker before it is posted
 * (rt_claim_tasks): advancing a run from several places at once never pays for a search twice.
 */
export class RunError extends Error {}

export interface Business {
  name: string; address?: string | null; place_id?: string | null; cid?: string | null; category?: string | null; maps_url?: string | null; phone?: string | null; website?: string | null; rating?: number | null; reviews?: number | null;
  /** where the listing is (saved since the zoom is worked out from the grid); older scans use the grid centre */
  lat?: number | null; lng?: number | null;
}
/** The business's own spot when known, else the grid centre: the zoom makes every point's map reach it. */
export const anchorOf = (b: Business | null | undefined, center: { lat: number; lng: number }) =>
  (typeof b?.lat === "number" && typeof b?.lng === "number" ? { lat: b.lat, lng: b.lng } : center);
export interface ScanRow {
  id: string; client_id: string; name: string; business: Business; center_lat: number; center_lng: number; shape: Shape; grid_size: number;
  unit: Unit; mode: Mode; radius_m: number; spacing_m: number; polygon: [number, number][] | null; points: GridPoint[]; lists: List[];
  language_code: string; location_code: number | null; device: "desktop" | "mobile"; priority: Priority; zoom: number;
  schedule: Schedule; next_run_at: string | null; tags: string[]; group_id: string | null; config_version: number; created_at: string; updated_at: string;
  /** "lbm" = imported from Local Brand Manager (read-only: never runs our searches); missing before migration 43 */
  source?: "dfs" | "lbm"; external_id?: string | null; synced_at?: string | null;
  /** why the last scheduled run didn't start (migration 73) */
  last_start_error?: string | null; last_start_error_at?: string | null;
}
export interface RunConfig {
  points: { idx: number; lat: number; lng: number; row: number | null; col: number | null }[];
  center: { lat: number; lng: number }; shape: Shape; size: number; unit: Unit; mode: Mode; radiusM: number; spacingM: number;
  lists: List[]; priority: Priority; language: string; device: string;
  /** the main list's zoom (shown on older screens); `zooms` holds each list's own zoom. Runs before the repair have no `zooms`. */
  zoom: number; zooms?: Partial<Record<List, number>>;
  business: Business; keywordIds: string[] | null;
}
export interface TopEntry {
  title: string; cid: string | null; place_id: string | null; rank: number; abs?: number | null; address: string | null; rating: number | null; reviews: number | null;
  category: string | null; phone: string | null; hours: string | null; lat: number | null; lng: number | null; domain: string | null; url: string | null;
}
/** A listing with the business's name or website but another Google ID: not counted, shown as a possible duplicate listing. */
export interface NearMiss { title: string; cid: string | null; place_id: string | null; rank: number; by: "name" | "website" }

const PATH: Record<List, string> = { maps: "/serp/google/maps", pack: "/serp/google/organic", finder: "/serp/google/local_finder" };
/** A posted search with no answer after this long is checked once more, then sent again on the priority queue. */
export const LATE_MS = 60 * 60_000;
/** At most this many paid posts per point; after that the point fails with a plain reason. */
export const MAX_POSTS = 3;
/** A row claimed for posting ("posting") that is older than this was cut off: its tag is looked up before it is sent again. */
export const POSTING_STALE_MS = 10 * 60_000;
/** ~$0.0054 per my_business_info call (the business's CID, looked up once per scan). */
const CID_LOOKUP_EST = 0.006;

export function runConfig(scan: ScanRow, keywordIds: string[] | null = null, lists?: List[] | null): RunConfig {
  const pts = (scan.points ?? []).map((p, i) => ({ ...p, idx: i })).filter((p) => p.on).map((p) => ({ idx: p.idx, lat: p.lat, lng: p.lng, row: p.row, col: p.col }));
  const center = { lat: scan.center_lat, lng: scan.center_lng };
  const use = lists?.length ? lists : scan.lists;
  const zooms = zoomsFor(pts, anchorOf(scan.business, center));
  const main = mainList(use);
  return {
    points: pts, center, shape: scan.shape, size: scan.grid_size, unit: scan.unit, mode: scan.mode,
    radiusM: Number(scan.radius_m), spacingM: Number(scan.spacing_m), lists: use, priority: scan.priority,
    language: scan.language_code || "en", device: scan.device || "desktop", zoom: main === "maps" ? zooms.maps : zooms.finder, zooms, business: scan.business, keywordIds,
  };
}

/** "This scan is already running": a schedule keeps its slot and starts the run once the open one closes. */
export class BusyError extends RunError {}

/* ------------------------------------------------------------------ pingback signature */
const secret = () => process.env.CRON_SECRET ?? "";
export const sign = (v: string) => createHmac("sha256", secret()).update(`rt:${v}`).digest("hex").slice(0, 32);
export function verify(v: string, sig: string) {
  const a = Buffer.from(sign(v)), b = Buffer.from(String(sig));
  return a.length === b.length && timingSafeEqual(a, b);
}
function pingback(taskId: string): string | null {
  const base = appUrl();
  if (!/^https:\/\//.test(base) || !secret()) return null; // DataForSEO can't reach localhost
  return `${base}/api/rank-tracker/pingback?t=${taskId}&s=${sign(taskId)}&id=$id`;
}

/* ------------------------------------------------------------------ start */
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * The business is matched by its Google IDs only. A scan saved with a Place ID but no CID gets its CID once, from
 * DataForSEO my_business_info ("place_id:..."), and keeps it. Returns the business, with the CID when one was found.
 */
export async function resolveCid(admin: SupabaseClient, s: ScanRow, source: SpendSource): Promise<Business> {
  const b = s.business ?? ({ name: "" } as Business);
  if (b.cid || !b.place_id) return b;
  await assertBudget(admin, s.client_id, CID_LOOKUP_EST, source);
  let cid: string | null = null;
  try {
    const { result, cost } = await dfsPost(s.client_id, "/business_data/google/my_business_info/live", {
      keyword: `place_id:${b.place_id}`, location_coordinate: `${s.center_lat},${s.center_lng},20000`, language_code: s.language_code || "en",
    });
    await recordSpend(admin, s.client_id, "rank_tracker_cid", cost, source);
    const it = (Array.isArray(result?.items) ? result!.items[0] : null) as Record<string, unknown> | null;
    // only an answer about this very listing counts
    if (it && (!str(it.place_id) || str(it.place_id) === b.place_id)) cid = str(it.cid);
  } catch (e) {
    if (e instanceof DfsError && (e.kind === "payment" || e.kind === "auth" || e.kind === "config")) throw e;
  }
  if (!cid) return b;
  const business = { ...b, cid };
  await admin.from("rt_scans").update({ business }).eq("id", s.id);
  return business;
}

export async function startRun(admin: SupabaseClient, input: {
  scanId: string; clientId: string; keywordIds?: string[] | null; lists?: List[] | null; trigger: "manual" | "schedule"; userId?: string | null; confirmed?: boolean;
  /** always show the cost first (Run this keyword now), not only above $1 */
  ask?: boolean;
}): Promise<{ runId: string; estimate: number; searches: number } | { confirm: true; estimate: number; searches: number }> {
  const { data: scan } = await admin.from("rt_scans").select("*").eq("id", input.scanId).eq("client_id", input.clientId).maybeSingle();
  if (!scan) throw new RunError("Scan not found.");
  const s = scan as ScanRow;
  if (s.source === "lbm") throw new RunError("This report comes from Local Brand Manager: use Sync to bring in its latest scans.");
  if (!s.business?.name) throw new RunError("Choose the business first (Edit configuration).");
  // checked first, so a schedule waiting for an open run neither spends on a lookup nor reads as a budget problem
  const { data: openRun } = await admin.from("rt_runs").select("id").eq("scan_id", s.id).in("status", ["queued", "running"]).limit(1);
  if (openRun?.length) throw new BusyError("This scan is already running. Wait for it to finish.");
  // paged and in chunks: a scan can hold up to 1,000 keywords, past one request's row and address limits
  const { data: kws } = input.keywordIds?.length
    ? await pagedIn<{ id: string; keyword: string }>(input.keywordIds, (ids, a, b) => admin.from("rt_keywords").select("id, keyword").eq("scan_id", s.id).is("deleted_at", null).in("id", ids).order("id").range(a, b))
    : await pagedRows<{ id: string; keyword: string }>((a, b) => admin.from("rt_keywords").select("id, keyword").eq("scan_id", s.id).is("deleted_at", null).eq("tracking", true).order("id").range(a, b));
  if (!kws?.length) throw new RunError(input.keywordIds?.length ? "That keyword wasn't found." : "No keywords are being tracked: add keywords or turn tracking on.");
  const source: SpendSource = input.trigger === "schedule" ? "auto" : "manual";
  const cfg0 = runConfig(s, input.keywordIds?.length ? kws.map((k) => k.id) : null, input.lists);
  if (!cfg0.points.length) throw new RunError("Every grid point is turned off: turn some on in Edit configuration.");
  if (cfg0.points.length > MAX_POINTS) throw new RunError(`At most ${MAX_POINTS} grid points per scan.`);
  const est = estimateCost(cfg0.points.length, kws.length, cfg0.lists, cfg0.priority);
  if (est.searches > MAX_RUN_SEARCHES) throw new RunError(`This run would be ${est.searches.toLocaleString("en-US")} searches; one run can do up to ${MAX_RUN_SEARCHES.toLocaleString("en-US")}. Run fewer keywords at a time, or use a smaller grid or fewer lists.`);
  await assertBudget(admin, s.client_id, est.cost, source, { runCost: true });
  if (input.trigger === "manual" && (est.cost > 1 || input.ask) && !input.confirmed) return { confirm: true, estimate: est.cost, searches: est.searches };

  // the business is recognised by its Google IDs only: without a CID the run would count no point as found
  const business = await resolveCid(admin, s, source);
  if (!business.cid) throw new RunError("This business has no Google listing ID (CID), so its rank can't be matched exactly. Choose the business again in Edit configuration.");
  const cfg: RunConfig = { ...cfg0, business };
  // the scan's zoom is worked out from its grid each time a run starts (older scans used one fixed zoom)
  if (Number(s.zoom) !== cfg.zoom) await admin.from("rt_scans").update({ zoom: cfg.zoom }).eq("id", s.id);

  const { data: run, error } = await admin.from("rt_runs").insert({
    scan_id: s.id, client_id: s.client_id, status: "queued", trigger: input.trigger, config: cfg, config_version: s.config_version,
    total: est.searches, est_cost: est.cost, created_by: input.userId ?? null,
  }).select("id").single();
  if (error) {
    if (/rt_runs_one_active|duplicate key/.test(error.message)) throw new BusyError("This scan is already running. Wait for it to finish.");
    if (/rt_runs|relation/.test(error.message)) throw new RunError("Rank Tracker storage isn't set up yet: apply migration 20261205000042_rank_tracker.sql.");
    throw new RunError(error.message);
  }
  const rows = kws.flatMap((k) => cfg.lists.flatMap((list) => cfg.points.map((p) => ({
    run_id: run.id, client_id: s.client_id, keyword_id: k.id, keyword: k.keyword, list, point_idx: p.idx, lat: p.lat, lng: p.lng,
  }))));
  // 1,000 rows a request, 6 requests at a time: a 1,000-keyword run sets up in well under a minute
  const parts: (typeof rows)[] = [];
  for (let i = 0; i < rows.length; i += 1000) parts.push(rows.slice(i, i + 1000));
  for (let i = 0; i < parts.length; i += 6) {
    const res = await Promise.all(parts.slice(i, i + 6).map((p) => admin.from("rt_tasks").upsert(p, { onConflict: "run_id,keyword_id,list,point_idx", ignoreDuplicates: true })));
    const e = res.find((r) => r.error)?.error;
    if (e) { await admin.from("rt_runs").update({ status: "failed", error: e.message.slice(0, 300), finished_at: new Date().toISOString() }).eq("id", run.id); throw new RunError(e.message); }
  }
  await admin.from("rt_runs").update({ status: "running", started_at: new Date().toISOString() }).eq("id", run.id);
  // a person waiting at the screen sees the first searches go out; a scheduled start leaves the posting to the tick
  if (input.trigger === "manual") await pump(admin, run.id as string, 20_000).catch((e) => console.error("rank-tracker pump", e));
  return { runId: run.id as string, estimate: est.cost, searches: est.searches };
}

/* ------------------------------------------------------------------ advance */
export type TaskRow = {
  id: string; client_id: string; keyword: string; list: List; lat: number; lng: number; dfs_id: string | null; attempts: number; updated_at: string;
  posts?: number | null; posted_at?: string | null; boost?: boolean | null;
};
const TASK_COLS = "id, client_id, keyword, list, lat, lng, dfs_id, attempts, updated_at, posts, posted_at, boost";
type RunRef = { id: string; client_id: string; trigger: string };
export interface PostDeps {
  post: typeof dfsTaskPostMany;
  spend: (admin: SupabaseClient, clientId: string, endpoint: string, cost: number, source: SpendSource) => Promise<void>;
}
const DEPS: PostDeps = { post: dfsTaskPostMany, spend: recordSpend };

/**
 * Claims up to `limit` due searches of a run in one statement (rt_claim_tasks: FOR UPDATE SKIP LOCKED): each claimed
 * row is 'posting' and belongs to this worker only, so two workers never post, and pay for, the same search.
 */
export async function claimDue(admin: SupabaseClient, runId: string, limit = 100): Promise<TaskRow[]> {
  const { data, error } = await admin.rpc("rt_claim_tasks", { p_run: runId, p_limit: limit });
  if (error) { console.error("rank-tracker claim (apply migration 20261220000073_gmb_repair.sql)", error.message); return []; }
  return (data ?? []) as TaskRow[];
}

/**
 * Posts claimed searches, 100 per request, grouped by list. Only rows this worker claimed are sent. A point already
 * posted MAX_POSTS times is not paid for again: it fails with a plain reason. Returns true when the run had to stop.
 */
export async function postClaimed(admin: SupabaseClient, run: RunRef, cfg: RunConfig, claimed: TaskRow[], deps: PostDeps = DEPS): Promise<boolean> {
  const source: SpendSource = run.trigger === "schedule" ? "auto" : "manual";
  const spent = claimed.filter((t) => Number(t.posts ?? 0) >= MAX_POSTS);
  if (spent.length) await admin.from("rt_tasks").update({ status: "failed", error: `DataForSEO did not answer this search after ${MAX_POSTS} tries.`, updated_at: new Date().toISOString() }).in("id", spent.map((t) => t.id)).eq("status", "posting");
  const todo = claimed.filter((t) => Number(t.posts ?? 0) < MAX_POSTS);
  for (const list of LIST_ORDER) {
    const batch = todo.filter((t) => t.list === list);
    for (let i = 0; i < batch.length; i += 100) {
      const chunk = batch.slice(i, i + 100);
      const bodies = chunk.map((t) => {
        const body: Record<string, unknown> = {
          keyword: t.keyword, language_code: cfg.language, device: cfg.device, depth: DEPTH[list], tag: t.id,
          // a search DataForSEO left unanswered for an hour goes again on the priority queue
          priority: cfg.priority === "high" || t.boost ? 2 : 1,
          // Maps and Local Finder: "lat,lng,zoom"; Google Search (local pack): "lat,lng,radius in meters"
          location_coordinate: coordinate(list, t.lat, t.lng, runZoom(cfg, list)),
        };
        const pb = pingback(t.id);
        if (pb) body.pingback_url = pb;
        return body;
      });
      let answers: Awaited<ReturnType<typeof dfsTaskPostMany>>;
      try { answers = await deps.post(run.client_id, `${PATH[list]}/task_post`, bodies); }
      catch (e) {
        if (e instanceof DfsError && (e.kind === "payment" || e.kind === "auth" || e.kind === "config")) {
          await haltRun(admin, run.id, e.kind === "payment" ? 40200 : e.kind === "auth" ? 40100 : null, e.message, todo.map((t) => t.id));
          return true;
        }
        // busy, timed out or unreachable: nothing was accepted, every search of the request waits and tries again
        await Promise.all(chunk.map((t) => retryLater(admin, t, null, e instanceof Error ? e.message : "Couldn't reach DataForSEO.")));
        continue;
      }
      let cost = 0, stop: { code: number | null; why: string } | null = null;
      const now = new Date().toISOString();
      await Promise.all(chunk.map(async (t, k) => {
        const a = answers.find((x) => x.tag === t.id) ?? answers[k];
        cost += a?.cost ?? 0;
        if (a?.id) {
          return admin.from("rt_tasks").update({
            status: "posted", dfs_id: a.id, cost: Number(a.cost ?? 0), attempts: t.attempts + 1, posts: Number(t.posts ?? 0) + 1, posted_at: now, error: null, updated_at: now,
          }).eq("id", t.id).eq("status", "posting");
        }
        const why = `${a?.message ?? "not accepted"}`.slice(0, 200), code = a?.status ?? null;
        if (failAction(code) === "stop") { stop = { code, why }; return; }
        return retryLater(admin, t, code, why);
      }));
      await deps.spend(admin, run.client_id, `rank_tracker_${list}`, cost, source);
      if (stop) { const st = stop as { code: number | null; why: string }; await haltRun(admin, run.id, st.code, st.why, todo.map((t) => t.id)); return true; }
    }
  }
  return false;
}

/**
 * Rows left in 'posting' for 10 minutes were cut off between the claim and the answer: the post may have been paid.
 * Their tag is looked up in DataForSEO's list of finished tasks first, so a paid search is collected, not bought
 * again. A row whose tag is still not there after an hour is sent again.
 */
export async function repairPosting(admin: SupabaseClient, run: RunRef): Promise<number> {
  const stale = new Date(Date.now() - POSTING_STALE_MS).toISOString();
  const { data } = await admin.from("rt_tasks").select(TASK_COLS).eq("run_id", run.id).eq("status", "posting").lt("updated_at", stale).limit(300);
  const rows = (data ?? []) as TaskRow[];
  if (!rows.length) return 0;
  let fixed = 0;
  for (const list of LIST_ORDER) {
    const mine = rows.filter((t) => t.list === list);
    if (!mine.length) continue;
    const ready = await readyTags(run.client_id, list);
    for (const t of mine) {
      const id = ready?.get(t.id);
      const now = new Date().toISOString();
      if (id) {
        await admin.from("rt_tasks").update({ status: "posted", dfs_id: id, posts: Number(t.posts ?? 0) + 1, attempts: t.attempts + 1, posted_at: now, error: null, updated_at: now }).eq("id", t.id).eq("status", "posting");
        fixed++;
      } else if (ready && Date.now() - new Date(t.updated_at).getTime() > LATE_MS) {
        // no finished task carries this tag after an hour: the first post never reached DataForSEO
        await admin.from("rt_tasks").update({ status: "pending", next_at: null, error: "Sent again: the first try was cut off before DataForSEO answered.", updated_at: now }).eq("id", t.id).eq("status", "posting");
        fixed++;
      }
    }
  }
  return fixed;
}
/** tag -> DataForSEO task id of the account's finished, not yet collected tasks of one list (free). Null if unreadable. */
async function readyTags(clientId: string, list: List): Promise<Map<string, string> | null> {
  try {
    const items = await dfsGetAll(clientId, `${PATH[list]}/tasks_ready`, 30_000);
    return new Map(items.filter((x) => typeof x.tag === "string" && typeof x.id === "string").map((x) => [x.tag as string, x.id as string]));
  } catch { return null; }
}

/** Posts waiting searches and collects finished ones for one run, for up to `budgetMs`. Safe to call any number of times, from any number of workers. */
export async function pump(admin: SupabaseClient, runId: string, budgetMs = 20_000): Promise<RunStatus> {
  const until = Date.now() + budgetMs;
  const { data: run } = await admin.from("rt_runs").select("id, client_id, scan_id, status, config, trigger").eq("id", runId).maybeSingle();
  if (!run) throw new RunError("Run not found.");
  if (!["queued", "running"].includes(run.status)) return run.status as RunStatus;
  const cfg = run.config as RunConfig;
  await repairPosting(admin, run).catch((e) => console.error("rank-tracker repair posting", e instanceof Error ? e.message : e));

  // 1. post waiting searches (those not waiting out a retry delay)
  for (let stopped = false; Date.now() < until && !stopped;) {
    const claimed = await claimDue(admin, runId, 100);
    if (!claimed.length) break;
    stopped = await postClaimed(admin, run, cfg, claimed);
  }

  // 2. collect finished searches
  const { data: posted } = await admin.from("rt_tasks").select(TASK_COLS).eq("run_id", runId).eq("status", "posted").order("updated_at").limit(400);
  const queue = (posted ?? []) as TaskRow[];
  let next = 0;
  const worker = async () => {
    while (next < queue.length && Date.now() < until) {
      const t = queue[next++];
      await collect(admin, t, cfg).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(20, queue.length) }, worker));
  return settle(admin, runId);
}

/** What to do with a posted search DataForSEO has not answered yet. */
export function lateAction(t: { posts?: number | null; posted_at?: string | null; updated_at: string }, nowMs: number): "wait" | "repost" | "fail" {
  const at = new Date(t.posted_at ?? t.updated_at).getTime();
  if (nowMs - at <= LATE_MS) return "wait";
  return Number(t.posts ?? 1) < MAX_POSTS ? "repost" : "fail";
}

/** Reads one posted search's result (free). Leaves it posted while DataForSEO is still working on it. */
export async function collect(admin: SupabaseClient, t: TaskRow, cfg: RunConfig): Promise<boolean> {
  if (!t.dfs_id) return false;
  let r: Awaited<ReturnType<typeof dfsGet>>;
  try { r = await dfsGet(t.client_id, `${PATH[t.list]}/task_get/advanced/${t.dfs_id}`); }
  catch { return false; }
  if (r.status === 40601 || r.status === 40602) { // handed / in queue
    const act = lateAction(t, Date.now());
    const now = new Date().toISOString();
    if (act === "repost") await admin.from("rt_tasks").update({ status: "pending", boost: true, dfs_id: null, next_at: null, error: "DataForSEO had not answered after an hour: sent again on the priority queue.", updated_at: now }).eq("id", t.id).eq("status", "posted");
    if (act === "fail") await admin.from("rt_tasks").update({ status: "failed", error: `DataForSEO did not answer this search after ${MAX_POSTS} tries.`, updated_at: now }).eq("id", t.id).eq("status", "posted");
    return act !== "wait";
  }
  if (r.status === 20000) {
    const all = parseTop(t.list, r.result);
    const hit = matchHit(all, cfg.business);
    const miss = hit ? null : nearMiss(all, cfg.business);
    const checkUrl = typeof r.result?.check_url === "string" ? r.result.check_url : null;
    await writeDone(admin, t.id, {
      rank: hit?.rank ?? null, top: all.slice(0, TOP_KEPT), error: null, error_code: null, check_url: checkUrl, matched_by: hit?.by ?? null, rank_absolute: hit?.abs ?? null,
      near_miss: miss, results_count: all.length,
    });
    return true;
  }
  if (r.status === 40102) {
    // Google had no results here: a real answer (not in the list), noted so the point can say "no results"
    await writeDone(admin, t.id, { rank: null, top: [], error: "No search results at this point.", error_code: 40102, results_count: 0 });
    return true;
  }
  const why = `DataForSEO ${r.status}`;
  if (failAction(r.status) === "stop") { await admin.from("rt_tasks").update({ status: "failed", error: why, error_code: r.status }).eq("id", t.id); return true; }
  await retryLater(admin, t, r.status, why);
  return true;
}

/** Saves a finished search (the audit columns arrive with migrations 49 and 73: without them the rank is still saved). */
async function writeDone(admin: SupabaseClient, id: string, v: Record<string, unknown>) {
  const now = new Date().toISOString();
  const { error } = await admin.from("rt_tasks").update({ status: "done", ...v, updated_at: now }).eq("id", id).eq("status", "posted");
  if (error) await admin.from("rt_tasks").update({ status: "done", rank: v.rank, top: v.top, error: v.error ?? null, updated_at: now }).eq("id", id).eq("status", "posted");
}

/**
 * One point's search failed for a reason worth retrying: it waits (full-jitter backoff) and is sent again, up to
 * MAX_ATTEMPTS times in all. After that it is an error point: shown as "E", left out of every average, never "20+".
 */
async function retryLater(admin: SupabaseClient, t: TaskRow, code: number | null, why: string) {
  const st = retryState(t.attempts, code, Math.random(), Date.now());
  const base = { attempts: st.attempts, error: why.slice(0, 200), dfs_id: null, updated_at: new Date().toISOString(), error_code: code, next_at: st.nextAt };
  const v = st.status === "failed"
    ? { ...base, status: "failed", error: st.attempts >= MAX_ATTEMPTS ? `${why.slice(0, 160)} (gave up after ${st.attempts} tries)` : why.slice(0, 200) }
    : { ...base, status: "pending" };
  await admin.from("rt_tasks").update(v).eq("id", t.id);
}

/** A problem every further search would hit too (payment, login): the run stops and says why. `mine` = rows this worker claimed. */
async function haltRun(admin: SupabaseClient, runId: string, code: number | null, why: string, mine: string[]) {
  const msg = `Stopped: ${why}${code ? ` (DataForSEO ${code})` : ""}`.slice(0, 300);
  const v = { status: "failed", error: why.slice(0, 200), error_code: code, updated_at: new Date().toISOString() };
  await admin.from("rt_tasks").update(v).eq("run_id", runId).eq("status", "pending");
  for (let i = 0; i < mine.length; i += 100) await admin.from("rt_tasks").update(v).in("id", mine.slice(i, i + 100)).eq("status", "posting");
  await admin.from("rt_runs").update({ error: msg }).eq("id", runId);
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The organic local listings of a result, numbered 1, 2, 3... on their own (ads left out), as deep as the list was read. */
export function parseTop(list: List, result: Record<string, unknown> | null): TopEntry[] {
  const items = (Array.isArray(result?.items) ? result!.items : []) as Record<string, unknown>[];
  const organic = items.filter((x) => (list === "maps" ? x.type === "maps_search" : x.type === "local_pack" && x.is_paid !== true));
  return organic.slice(0, DEPTH[list]).map((x, i) => {
    const rating = (x.rating ?? {}) as { value?: number; votes_count?: number };
    const wh = (x.work_hours ?? {}) as { current_status?: string };
    return {
      title: String(x.title ?? ""), cid: str(x.cid), place_id: str(x.place_id), rank: i + 1, abs: n(x.rank_absolute),
      address: str(x.address) ?? addressFrom(x.description), rating: n(rating.value), reviews: n(rating.votes_count),
      category: str(x.category), phone: str(x.phone), hours: str(wh.current_status), lat: n(x.latitude), lng: n(x.longitude), domain: str(x.domain), url: str(x.url),
    };
  });
}
/** Local Finder / Local Pack listings put the address in the description ("4.8 (200) · Roofer · 1750 Highland Rd"). */
function addressFrom(d: unknown): string | null {
  if (typeof d !== "string") return null;
  const parts = d.split(/\n|·/).map((x) => x.trim()).filter(Boolean);
  return parts.find((p) => /\d/.test(p) && /[a-z]{3}/i.test(p) && !/^\(?\+?\d[\d\s().-]{6,}$/.test(p) && !/years? in business|reviews?|^\d\.\d/i.test(p))?.slice(0, 140) ?? null;
}

/** A website's host without "www." (both sides of a comparison go through this). */
export const siteHost = (u: string | null | undefined) => {
  if (!u) return null;
  try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
};
/** Position of the tracked business: by CID, then Place ID. Null when neither ID is in the list. */
export function matchRank(top: TopEntry[], b: Business): number | null {
  return matchHit(top, b)?.rank ?? null;
}
/**
 * The tracked business's listing and which ID recognised it. Only the Google IDs decide: another location of the same
 * brand (same name, same website, another ID) is never counted as the business.
 */
export function matchHit(top: TopEntry[], b: Business): { rank: number; abs: number | null; by: "cid" | "place_id" } | null {
  const byCid = b.cid ? top.find((e) => e.cid === b.cid) : undefined;
  if (byCid) return { rank: byCid.rank, abs: byCid.abs ?? null, by: "cid" };
  const byPlace = b.place_id ? top.find((e) => e.place_id === b.place_id) : undefined;
  if (byPlace) return { rank: byPlace.rank, abs: byPlace.abs ?? null, by: "place_id" };
  return null;
}
/** When the business wasn't found: the first listing with its name or website (another ID), flagged as a possible duplicate listing. */
export function nearMiss(top: TopEntry[], b: Business): NearMiss | null {
  const name = b.name ? normName(b.name) : "", site = siteHost(b.website);
  for (const e of top) {
    if ((b.cid && e.cid === b.cid) || (b.place_id && e.place_id === b.place_id)) return null;
    const by = name && normName(e.title) === name ? "name" : site && siteHost(e.domain ?? e.url) === site ? "website" : null;
    if (by) return { title: e.title, cid: e.cid, place_id: e.place_id, rank: e.rank, by };
  }
  return null;
}

type SettleRow = { keyword_id: string; keyword: string; list: List; point_idx: number; status: string; rank: number | null; cost: number | null };
/**
 * Every search of a run. The database hands out at most 1,000 rows per request, so a large run (13x13 x 5 keywords x
 * 2 lists = 1,690 searches) is read page by page: reading only the first page closed runs early and showed the
 * unread points as errors. Null if a page can't be read.
 */
export async function allTasks(admin: SupabaseClient, runId: string): Promise<SettleRow[] | null> {
  const out: SettleRow[] = [];
  for (let from = 0; from < 200_000; from += 1000) {
    const { data, error } = await admin.from("rt_tasks").select("keyword_id, keyword, list, point_idx, status, rank, cost").eq("run_id", runId).order("id").range(from, from + 999);
    if (error) return null;
    out.push(...((data ?? []) as SettleRow[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Updates the run's counters, and when nothing is left to search, stores the results per keyword and list. */
export async function settle(admin: SupabaseClient, runId: string): Promise<RunStatus> {
  const all = await allTasks(admin, runId);
  if (!all) return "running"; // couldn't read every search: decide nothing this time
  const done = all.filter((t) => t.status === "done").length, failed = all.filter((t) => t.status === "failed").length;
  const cost = all.reduce((a, t) => a + Number(t.cost ?? 0), 0);
  const open = all.length - done - failed;
  if (open > 0) {
    await admin.from("rt_runs").update({ done, failed, cost }).eq("id", runId).in("status", ["queued", "running"]);
    return "running";
  }
  const { data: run } = await admin.from("rt_runs").select("scan_id, client_id, config, status, error").eq("id", runId).single();
  if (!["queued", "running"].includes(run!.status)) return run!.status as RunStatus;
  const cfg = run!.config as RunConfig;
  const groups = new Map<string, typeof all>();
  for (const t of all) { const k = `${t.keyword_id}|${t.list}`; groups.set(k, [...(groups.get(k) ?? []), t]); }
  const rows = [...groups.values()].map((g) => {
    const byIdx = new Map(g.map((t) => [t.point_idx, t]));
    const ranks = cfg.points.map((p) => resultRank(byIdx.get(p.idx)));
    const m = pointMetrics(ranks);
    return {
      run_id: runId, scan_id: run!.scan_id, client_id: run!.client_id, keyword_id: g[0].keyword_id, keyword: g[0].keyword, list: g[0].list, ranks,
      agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched, top3: m.top3, top10: m.top10, top20: m.top20,
    };
  });
  if (rows.length) await admin.from("rt_results").upsert(rows, { onConflict: "run_id,keyword_id,list" });
  // failed when more than half of the searches failed: a map with most points missing is not a result
  const status: RunStatus = runOutcome(done, failed);
  const why = done === 0 ? "Every search failed." : status === "failed" ? `${failed} of ${done + failed} searches failed.` : null;
  await admin.from("rt_runs").update({ status, done, failed, cost, finished_at: new Date().toISOString(), error: run!.error ?? why }).eq("id", runId).in("status", ["queued", "running"]);
  return status;
}

/**
 * "Retry errors": searches the failed points of a finished run again (all of them, one keyword's, or one point) and
 * merges the answers into the same run. Points that already have an answer are not searched (or paid) again. The run
 * is reopened with a fresh time limit (reopenRun), so the sweep doesn't end it at its old one.
 */
export async function retryFailed(admin: SupabaseClient, runId: string, only: { keywordId?: string | null; list?: List | null; pointIdx?: number | null } = {}) {
  const { data: run } = await admin.from("rt_runs").select("id, scan_id, client_id, status, config").eq("id", runId).maybeSingle();
  if (!run) throw new RunError("Run not found.");
  if (["queued", "running"].includes(run.status)) throw new RunError("This run is still in progress.");
  if (run.status === "cancelled") throw new RunError("This run was cancelled. Start a new run instead.");
  const cfg = run.config as RunConfig;
  const failedQ = (list: List) => {
    let q = admin.from("rt_tasks").select("id", { count: "exact", head: true }).eq("run_id", runId).eq("status", "failed").neq("error", "Cancelled").eq("list", list);
    if (only.keywordId) q = q.eq("keyword_id", only.keywordId);
    if (only.pointIdx != null) q = q.eq("point_idx", only.pointIdx);
    return q;
  };
  const lists = (only.list ? [only.list] : cfg.lists ?? LIST_ORDER) as List[];
  const counts = await Promise.all(lists.map(async (l) => ({ l, n: (await failedQ(l)).count ?? 0 })));
  const count = counts.reduce((a, c) => a + c.n, 0);
  const est = counts.reduce((a, c) => a + c.n * pricePerCheck(c.l, cfg.priority ?? "normal"), 0);
  if (est > 0) await assertBudget(admin, run.client_id, est, "manual", { runCost: true });
  // with no failed search the run is still reopened: answers that arrived after it closed are collected (free) and its
  // maps are rebuilt from every stored answer
  const { reopenRun } = await import("@/lib/runs/sweep"); // lazy: the sweep imports this file
  const { error: busy } = await reopenRun(admin, "gmb", runId, { status: "running", error: null });
  if (busy) throw new RunError(/rt_runs_one_active|duplicate key/.test(busy.message) ? "Another run of this scan is in progress. Wait for it to finish." : busy.message);
  let u = admin.from("rt_tasks").update({ status: "pending", attempts: 0, posts: 0, boost: false, error: null, error_code: null, next_at: null, dfs_id: null, updated_at: new Date().toISOString() })
    .eq("run_id", runId).eq("status", "failed").neq("error", "Cancelled");
  if (only.keywordId) u = u.eq("keyword_id", only.keywordId);
  if (only.list) u = u.eq("list", only.list);
  if (only.pointIdx != null) u = u.eq("point_idx", only.pointIdx);
  await u;
  await pump(admin, runId, 15_000).catch((e) => console.error("rank-tracker retry", e));
  return count;
}

/** Stops a run: searches not yet posted are cancelled (not billed); finished ones are kept. */
export async function cancelRun(admin: SupabaseClient, runId: string) {
  await admin.from("rt_tasks").update({ status: "failed", error: "Cancelled" }).eq("run_id", runId).in("status", ["pending", "posting", "posted"]);
  const st = await settle(admin, runId);
  await admin.from("rt_runs").update({ status: "cancelled" }).eq("id", runId);
  return st;
}

/* ------------------------------------------------------------------ cron */
/** A schedule that can't start for a day (budget) gives up that slot, keeps the reason, and waits for the next one. */
const GIVE_UP_MS = 24 * 3600_000;

/**
 * Advances every open run, then starts the scheduled scans that are due (both on the 5-minute sweep and on the
 * twice-daily call). A scheduled start never pumps inline: the tick moves the new runs on. A scan whose previous run is
 * still open keeps its slot; any other reason a run didn't start is stored on the scan and shown there.
 */
export async function cronTick(admin: SupabaseClient, deadline: number, opts: { sweepOnly?: boolean } = {}) {
  void opts;
  const out = { advanced: 0, started: 0, waiting: 0, failed: 0 };
  const { data: open } = await admin.from("rt_runs").select("id").in("status", ["queued", "running"]).order("created_at").limit(50);
  // leave time to start the due scans: an open run is also moved on by the next tick, a missed start waits 5 minutes
  for (const r of open ?? []) {
    if (Date.now() > deadline - 60_000) break;
    await pump(admin, r.id, Math.min(20_000, deadline - Date.now() - 50_000)).catch(() => undefined);
    out.advanced++;
  }
  const { data: due } = await admin.from("rt_scans").select("id, client_id, schedule, next_run_at, clients!inner(archived_at)")
    .eq("source", "dfs").lte("next_run_at", new Date().toISOString()).is("clients.archived_at", null).order("next_run_at").limit(100);
  for (const sc of due ?? []) {
    if (Date.now() > deadline - 15_000) break;
    const now = new Date();
    const next = () => nextRun(sc.schedule as Schedule, now, now)?.toISOString() ?? null;
    try {
      await startRun(admin, { scanId: sc.id, clientId: sc.client_id, trigger: "schedule" });
      out.started++;
      await admin.from("rt_scans").update({ next_run_at: next(), last_start_error: null, last_start_error_at: null }).eq("id", sc.id);
    } catch (e) {
      // the previous run is still open: keep the slot, it starts once that run closes
      if (e instanceof BusyError) { out.waiting++; continue; }
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      if (e instanceof BudgetError) {
        out.waiting++;
        const late = sc.next_run_at && now.getTime() - new Date(sc.next_run_at).getTime() > GIVE_UP_MS;
        await admin.from("rt_scans").update({
          last_start_error: late ? `The run due ${String(sc.next_run_at).slice(0, 10)} was skipped. ${msg}` : msg, last_start_error_at: now.toISOString(),
          ...(late ? { next_run_at: next() } : {}),
        }).eq("id", sc.id);
        continue;
      }
      out.failed++;
      await admin.from("rt_scans").update({ next_run_at: next(), last_start_error: msg, last_start_error_at: now.toISOString() }).eq("id", sc.id);
    }
  }
  return out;
}
