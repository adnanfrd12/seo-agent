import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url";
import { assertBudget, BudgetError, recordSpend, type SpendSource } from "@/lib/dataforseo/budget";
import { dfsGet, DfsError, dfsTaskPostMany } from "@/lib/dataforseo/client";
import {
  DEPTH, estimateCost, MAX_POINTS, nextRun, normName, pointMetrics,
  type GridPoint, type List, type Priority, type RunStatus, type Schedule, type Shape, type Unit, type Mode,
} from "./shared";

/**
 * Google Business Rank Tracker runs. A run is one search per active grid point x keyword x result list, posted to
 * DataForSEO's task queue (Standard, or Priority for "High"). Results come back by pingback (deployed) and by polling
 * (the open page and the cron), so a run finishes without the page staying open. Every search is a row in rt_tasks,
 * unique per run, keyword, list and point: advancing a run twice never pays for a search twice.
 */
export class RunError extends Error {}

export interface Business { name: string; address?: string | null; place_id?: string | null; cid?: string | null; category?: string | null; maps_url?: string | null; phone?: string | null; website?: string | null; rating?: number | null; reviews?: number | null }
export interface ScanRow {
  id: string; client_id: string; name: string; business: Business; center_lat: number; center_lng: number; shape: Shape; grid_size: number;
  unit: Unit; mode: Mode; radius_m: number; spacing_m: number; polygon: [number, number][] | null; points: GridPoint[]; lists: List[];
  language_code: string; location_code: number | null; device: "desktop" | "mobile"; priority: Priority; zoom: number;
  schedule: Schedule; next_run_at: string | null; tags: string[]; group_id: string | null; config_version: number; created_at: string; updated_at: string;
  /** "lbm" = imported from Local Brand Manager (read-only: never runs our searches); missing before migration 43 */
  source?: "dfs" | "lbm"; external_id?: string | null; synced_at?: string | null;
}
export interface RunConfig {
  points: { idx: number; lat: number; lng: number; row: number | null; col: number | null }[];
  center: { lat: number; lng: number }; shape: Shape; size: number; unit: Unit; mode: Mode; radiusM: number; spacingM: number;
  lists: List[]; priority: Priority; language: string; device: string; zoom: number; business: Business; keywordIds: string[] | null;
}
export interface TopEntry {
  title: string; cid: string | null; place_id: string | null; rank: number; address: string | null; rating: number | null; reviews: number | null;
  category: string | null; phone: string | null; hours: string | null; lat: number | null; lng: number | null; domain: string | null; url: string | null;
}

const PATH: Record<List, string> = { maps: "/serp/google/maps", pack: "/serp/google/organic", finder: "/serp/google/local_finder" };
const STALE_MS = 24 * 3600_000;

export function runConfig(scan: ScanRow, keywordIds: string[] | null = null, lists?: List[] | null): RunConfig {
  const pts = (scan.points ?? []).map((p, i) => ({ ...p, idx: i })).filter((p) => p.on).map((p) => ({ idx: p.idx, lat: p.lat, lng: p.lng, row: p.row, col: p.col }));
  return {
    points: pts, center: { lat: scan.center_lat, lng: scan.center_lng }, shape: scan.shape, size: scan.grid_size, unit: scan.unit, mode: scan.mode,
    radiusM: Number(scan.radius_m), spacingM: Number(scan.spacing_m), lists: lists?.length ? lists : scan.lists, priority: scan.priority,
    language: scan.language_code || "en", device: scan.device || "desktop", zoom: scan.zoom || 13, business: scan.business, keywordIds,
  };
}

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
export async function startRun(admin: SupabaseClient, input: {
  scanId: string; clientId: string; keywordIds?: string[] | null; lists?: List[] | null; trigger: "manual" | "schedule"; userId?: string | null; confirmed?: boolean;
}): Promise<{ runId: string; estimate: number; searches: number } | { confirm: true; estimate: number; searches: number }> {
  const { data: scan } = await admin.from("rt_scans").select("*").eq("id", input.scanId).eq("client_id", input.clientId).maybeSingle();
  if (!scan) throw new RunError("Scan not found.");
  const s = scan as ScanRow;
  if (s.source === "lbm") throw new RunError("This report comes from Local Brand Manager: use Sync to bring in its latest scans.");
  if (!s.business?.name) throw new RunError("Choose the business first (Edit configuration).");
  let q = admin.from("rt_keywords").select("id, keyword").eq("scan_id", s.id);
  q = input.keywordIds?.length ? q.in("id", input.keywordIds) : q.eq("tracking", true);
  const { data: kws } = await q;
  if (!kws?.length) throw new RunError(input.keywordIds?.length ? "That keyword wasn't found." : "No keywords are being tracked: add keywords or turn tracking on.");
  const cfg = runConfig(s, input.keywordIds?.length ? kws.map((k) => k.id) : null, input.lists);
  if (!cfg.points.length) throw new RunError("Every grid point is turned off: turn some on in Edit configuration.");
  if (cfg.points.length > MAX_POINTS) throw new RunError(`At most ${MAX_POINTS} grid points per scan.`);
  const est = estimateCost(cfg.points.length, kws.length, cfg.lists, cfg.priority);
  const source: SpendSource = input.trigger === "schedule" ? "auto" : "manual";
  await assertBudget(admin, s.client_id, est.cost, source);
  if (input.trigger === "manual" && est.cost > 1 && !input.confirmed) return { confirm: true, estimate: est.cost, searches: est.searches };

  const { data: run, error } = await admin.from("rt_runs").insert({
    scan_id: s.id, client_id: s.client_id, status: "queued", trigger: input.trigger, config: cfg, config_version: s.config_version,
    total: est.searches, est_cost: est.cost, created_by: input.userId ?? null,
  }).select("id").single();
  if (error) {
    if (/rt_runs_one_active|duplicate key/.test(error.message)) throw new RunError("This scan is already running. Wait for it to finish.");
    if (/rt_runs|relation/.test(error.message)) throw new RunError("Rank Tracker storage isn't set up yet: apply migration 20261205000042_rank_tracker.sql.");
    throw new RunError(error.message);
  }
  const rows = kws.flatMap((k) => cfg.lists.flatMap((list) => cfg.points.map((p) => ({
    run_id: run.id, client_id: s.client_id, keyword_id: k.id, keyword: k.keyword, list, point_idx: p.idx, lat: p.lat, lng: p.lng,
  }))));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e } = await admin.from("rt_tasks").upsert(rows.slice(i, i + 500), { onConflict: "run_id,keyword_id,list,point_idx", ignoreDuplicates: true });
    if (e) { await admin.from("rt_runs").update({ status: "failed", error: e.message.slice(0, 300), finished_at: new Date().toISOString() }).eq("id", run.id); throw new RunError(e.message); }
  }
  await admin.from("rt_runs").update({ status: "running", started_at: new Date().toISOString() }).eq("id", run.id);
  await pump(admin, run.id as string, 25_000).catch((e) => console.error("rank-tracker pump", e));
  return { runId: run.id as string, estimate: est.cost, searches: est.searches };
}

/* ------------------------------------------------------------------ advance */
type TaskRow = { id: string; client_id: string; keyword: string; list: List; lat: number; lng: number; dfs_id: string | null; attempts: number; updated_at: string };

/** Posts waiting searches and collects finished ones for one run, for up to `budgetMs`. Safe to call any number of times. */
export async function pump(admin: SupabaseClient, runId: string, budgetMs = 20_000): Promise<RunStatus> {
  const until = Date.now() + budgetMs;
  const { data: run } = await admin.from("rt_runs").select("id, client_id, scan_id, status, config, trigger").eq("id", runId).maybeSingle();
  if (!run) throw new RunError("Run not found.");
  if (!["queued", "running"].includes(run.status)) return run.status as RunStatus;
  const cfg = run.config as RunConfig;
  const source: SpendSource = run.trigger === "schedule" ? "auto" : "manual";

  // 1. post waiting searches, 100 per request
  while (Date.now() < until) {
    const { data: pending } = await admin.from("rt_tasks").select("id, client_id, keyword, list, lat, lng, dfs_id, attempts, updated_at").eq("run_id", runId).eq("status", "pending").limit(300);
    if (!pending?.length) break;
    for (const list of ["maps", "pack", "finder"] as List[]) {
      const batch = (pending as TaskRow[]).filter((t) => t.list === list);
      for (let i = 0; i < batch.length; i += 100) {
        const chunk = batch.slice(i, i + 100);
        const bodies = chunk.map((t) => {
          const body: Record<string, unknown> = {
            keyword: t.keyword, language_code: cfg.language, device: cfg.device, depth: DEPTH[list], priority: cfg.priority === "high" ? 2 : 1, tag: t.id,
            // Maps and Local Finder: "lat,lng,zoom"; Google Search (local pack): "lat,lng,radius in meters"
            location_coordinate: list === "pack" ? `${t.lat},${t.lng},200` : `${t.lat},${t.lng},${Math.min(list === "finder" ? 18 : 21, cfg.zoom)}z`,
          };
          const pb = pingback(t.id);
          if (pb) body.pingback_url = pb;
          return body;
        });
        let answers: Awaited<ReturnType<typeof dfsTaskPostMany>>;
        try { answers = await dfsTaskPostMany(run.client_id, `${PATH[list]}/task_post`, bodies); }
        catch (e) {
          if (e instanceof DfsError && (e.kind === "payment" || e.kind === "auth" || e.kind === "config")) {
            await admin.from("rt_tasks").update({ status: "failed", error: e.message.slice(0, 200) }).eq("run_id", runId).eq("status", "pending");
            await admin.from("rt_runs").update({ error: e.message.slice(0, 300) }).eq("id", runId);
            break;
          }
          await admin.from("rt_tasks").update({ attempts: chunk[0].attempts + 1 }).in("id", chunk.map((t) => t.id));
          if (chunk[0].attempts + 1 >= 3) await admin.from("rt_tasks").update({ status: "failed", error: e instanceof Error ? e.message.slice(0, 200) : "post failed" }).in("id", chunk.map((t) => t.id));
          continue;
        }
        let spent = 0;
        await Promise.all(chunk.map((t, k) => {
          const a = answers.find((x) => x.tag === t.id) ?? answers[k];
          spent += a?.cost ?? 0;
          return a?.id
            ? admin.from("rt_tasks").update({ status: "posted", dfs_id: a.id, cost: a.cost, attempts: t.attempts + 1, updated_at: new Date().toISOString() }).eq("id", t.id).eq("status", "pending")
            : admin.from("rt_tasks").update({ status: "failed", attempts: t.attempts + 1, error: `${a?.message ?? "not accepted"} (${a?.status ?? "?"})`.slice(0, 200) }).eq("id", t.id);
        }));
        await recordSpend(admin, run.client_id, `rank_tracker_${list}`, spent, source);
      }
    }
  }

  // 2. collect finished searches
  const { data: posted } = await admin.from("rt_tasks").select("id, client_id, keyword, list, lat, lng, dfs_id, attempts, updated_at").eq("run_id", runId).eq("status", "posted").order("updated_at").limit(400);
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

/** Reads one posted search's result (free). Leaves it posted while DataForSEO is still working on it. */
export async function collect(admin: SupabaseClient, t: TaskRow, cfg: RunConfig): Promise<boolean> {
  if (!t.dfs_id) return false;
  let r: Awaited<ReturnType<typeof dfsGet>>;
  try { r = await dfsGet(t.client_id, `${PATH[t.list]}/task_get/advanced/${t.dfs_id}`); }
  catch { return false; }
  if (r.status === 40601 || r.status === 40602) { // handed / in queue
    if (Date.now() - new Date(t.updated_at).getTime() > STALE_MS) await admin.from("rt_tasks").update({ status: "failed", error: "DataForSEO didn't finish the search within 24 hours." }).eq("id", t.id);
    return false;
  }
  if (r.status === 20000 || r.status === 40102) {
    const top = r.status === 20000 ? parseTop(t.list, r.result) : [];
    const rank = matchRank(top, cfg.business);
    await admin.from("rt_tasks").update({ status: "done", rank, top, error: null, updated_at: new Date().toISOString() }).eq("id", t.id).eq("status", "posted");
    return true;
  }
  await admin.from("rt_tasks").update({ status: "failed", error: `DataForSEO ${r.status}` }).eq("id", t.id);
  return true;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The organic local listings of a result, numbered 1, 2, 3... on their own (ads left out), top 20. */
export function parseTop(list: List, result: Record<string, unknown> | null): TopEntry[] {
  const items = (Array.isArray(result?.items) ? result!.items : []) as Record<string, unknown>[];
  const organic = items.filter((x) => (list === "maps" ? x.type === "maps_search" : x.type === "local_pack" && x.is_paid !== true));
  return organic.slice(0, 20).map((x, i) => {
    const rating = (x.rating ?? {}) as { value?: number; votes_count?: number };
    const wh = (x.work_hours ?? {}) as { current_status?: string };
    return {
      title: String(x.title ?? ""), cid: s(x.cid), place_id: s(x.place_id), rank: i + 1,
      address: s(x.address) ?? addressFrom(x.description), rating: n(rating.value), reviews: n(rating.votes_count),
      category: s(x.category), phone: s(x.phone), hours: s(wh.current_status), lat: n(x.latitude), lng: n(x.longitude), domain: s(x.domain), url: s(x.url),
    };
  });
}
/** Local Finder / Local Pack listings put the address in the description ("4.8 (200) · Roofer · 1750 Highland Rd"). */
function addressFrom(d: unknown): string | null {
  if (typeof d !== "string") return null;
  const parts = d.split(/\n|·/).map((x) => x.trim()).filter(Boolean);
  return parts.find((p) => /\d/.test(p) && /[a-z]{3}/i.test(p) && !/^\(?\+?\d[\d\s().-]{6,}$/.test(p) && !/years? in business|reviews?|^\d\.\d/i.test(p))?.slice(0, 140) ?? null;
}

const host = (u: string | null | undefined) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : null; } catch { return null; } };
/** Position of the tracked business: by CID, then Place ID, then the same name (and website when known). */
export function matchRank(top: TopEntry[], b: Business): number | null {
  const hit = (b.cid && top.find((e) => e.cid === b.cid)) || (b.place_id && top.find((e) => e.place_id === b.place_id))
    || top.find((e) => normName(e.title) === normName(b.name) && (!b.website || !e.domain || e.domain === host(b.website)));
  return hit ? hit.rank : null;
}

/** Updates the run's counters, and when nothing is left to search, stores the results per keyword and list. */
export async function settle(admin: SupabaseClient, runId: string): Promise<RunStatus> {
  const { data: tasks } = await admin.from("rt_tasks").select("keyword_id, keyword, list, point_idx, status, rank, cost").eq("run_id", runId).limit(100_000);
  const all = tasks ?? [];
  const done = all.filter((t) => t.status === "done").length, failed = all.filter((t) => t.status === "failed").length;
  const cost = all.reduce((a, t) => a + Number(t.cost ?? 0), 0);
  const open = all.length - done - failed;
  if (open > 0) {
    await admin.from("rt_runs").update({ done, failed, cost }).eq("id", runId).in("status", ["queued", "running"]);
    return "running";
  }
  const { data: run } = await admin.from("rt_runs").select("scan_id, client_id, config, status").eq("id", runId).single();
  if (!["queued", "running"].includes(run!.status)) return run!.status as RunStatus;
  const cfg = run!.config as RunConfig;
  const groups = new Map<string, typeof all>();
  for (const t of all) { const k = `${t.keyword_id}|${t.list}`; groups.set(k, [...(groups.get(k) ?? []), t]); }
  const rows = [...groups.values()].map((g) => {
    const byIdx = new Map(g.map((t) => [t.point_idx, t]));
    const ranks = cfg.points.map((p) => { const t = byIdx.get(p.idx); return !t || t.status !== "done" ? -1 : t.rank ?? null; });
    const m = pointMetrics(ranks);
    return {
      run_id: runId, scan_id: run!.scan_id, client_id: run!.client_id, keyword_id: g[0].keyword_id, keyword: g[0].keyword, list: g[0].list, ranks,
      agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched, top3: m.top3, top10: m.top10, top20: m.top20,
    };
  });
  if (rows.length) await admin.from("rt_results").upsert(rows, { onConflict: "run_id,keyword_id,list" });
  const status: RunStatus = done === 0 ? "failed" : failed > 0 ? "partial" : "complete";
  await admin.from("rt_runs").update({ status, done, failed, cost, finished_at: new Date().toISOString(), error: done === 0 ? "Every search failed." : null }).eq("id", runId).in("status", ["queued", "running"]);
  return status;
}

/** Stops a run: searches not yet posted are cancelled (not billed); finished ones are kept. */
export async function cancelRun(admin: SupabaseClient, runId: string) {
  await admin.from("rt_tasks").update({ status: "failed", error: "Cancelled" }).eq("run_id", runId).in("status", ["pending", "posted"]);
  const st = await settle(admin, runId);
  await admin.from("rt_runs").update({ status: "cancelled" }).eq("id", runId);
  return st;
}

/* ------------------------------------------------------------------ cron */
/** Advances every open run, then starts scheduled scans that are due. */
export async function cronTick(admin: SupabaseClient, deadline: number) {
  const out = { advanced: 0, started: 0, waiting: 0, failed: 0 };
  const { data: open } = await admin.from("rt_runs").select("id").in("status", ["queued", "running"]).order("created_at").limit(50);
  for (const r of open ?? []) {
    if (Date.now() > deadline - 30_000) break;
    await pump(admin, r.id, Math.min(40_000, deadline - Date.now() - 20_000)).catch(() => undefined);
    out.advanced++;
  }
  const { data: due } = await admin.from("rt_scans").select("id, client_id, schedule, clients!inner(archived_at)").lte("next_run_at", new Date().toISOString()).is("clients.archived_at", null).limit(100);
  for (const sc of due ?? []) {
    if (Date.now() > deadline - 40_000) break;
    try {
      await startRun(admin, { scanId: sc.id, clientId: sc.client_id, trigger: "schedule" });
      out.started++;
    } catch (e) {
      if (e instanceof BudgetError) { out.waiting++; continue; } // tried again next time
      out.failed++;
    }
    const now = new Date();
    await admin.from("rt_scans").update({ next_run_at: nextRun(sc.schedule as Schedule, now, now)?.toISOString() ?? null }).eq("id", sc.id);
  }
  return out;
}
