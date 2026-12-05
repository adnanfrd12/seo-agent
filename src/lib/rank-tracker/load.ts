import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Business, RunConfig, ScanRow } from "./engine";
import type { GridPoint, List, Priority, RunStatus, Schedule } from "./shared";

/** What the Rank Tracker pages read (members of the client, through RLS). */
export interface RunInfo {
  id: string; status: RunStatus; trigger: "manual" | "schedule"; at: string; finishedAt: string | null; total: number; done: number; failed: number;
  cost: number; estCost: number; error: string | null; note: string | null; config: RunConfig;
}
export interface ResultInfo { runId: string; keywordId: string | null; keyword: string; list: List; ranks: (number | null)[]; agr: number | null; atgr: number | null; solv: number | null; sov: number | null; found: number; searched: number; top3: number; top10: number; top20: number }
export interface KeywordInfo { id: string; keyword: string; tags: string[]; tracking: boolean; createdAt: string }
export interface ScanSummary {
  id: string; name: string; business: Business; shape: string; size: number; unit: string; mode: string; radiusM: number; spacingM: number;
  points: number; active: number; lists: List[]; priority: Priority; schedule: Schedule; nextRunAt: string | null; tags: string[]; groupId: string | null;
  keywords: number; tracking: number; createdAt: string;
  lastRun: { id: string; status: RunStatus; at: string; total: number; done: number; failed: number; cost: number } | null;
  /** per completed run, oldest first: average AGR per list and the Maps SoLV */
  history: { at: string; maps: number | null; pack: number | null; finder: number | null; solv: number | null }[];
}

const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null; };
const num = (v: unknown) => (v == null ? null : Number(v));
export const DONE: RunStatus[] = ["complete", "partial"];

export interface ListKeyword { id: string; scanId: string; keyword: string; tags: string[]; tracking: boolean; maps: number | null; prev: number | null; at: string | null }
export interface ListRun { id: string; scanId: string; status: RunStatus; at: string; total: number; done: number; failed: number; cost: number; maps: number | null }
export interface ListReport { id: string; scanId: string; name: string; updatedAt: string; progress: boolean }
export interface ListData { ready: boolean; scans: ScanSummary[]; groups: { id: string; name: string }[]; keywords: ListKeyword[]; runs: ListRun[]; reports: ListReport[] }

export async function loadList(db: SupabaseClient, clientId: string): Promise<ListData> {
  const [scans, groups, kws, runs] = await Promise.all([
    db.from("rt_scans").select("id, name, business, shape, grid_size, unit, mode, radius_m, spacing_m, points, lists, priority, schedule, next_run_at, tags, group_id, created_at").eq("client_id", clientId).order("created_at", { ascending: false }),
    db.from("rt_groups").select("id, name").eq("client_id", clientId).order("name"),
    db.from("rt_keywords").select("id, scan_id, keyword, tags, tracking").eq("client_id", clientId).limit(20_000),
    db.from("rt_runs").select("id, scan_id, status, created_at, total, done, failed, cost").eq("client_id", clientId).order("created_at", { ascending: false }).limit(3000),
  ]);
  if (scans.error) return { ready: false, scans: [], groups: [], keywords: [], runs: [], reports: [] };
  const reps = await db.from("rt_report_configs").select("id, scan_id, name, config, updated_at").eq("client_id", clientId).order("updated_at", { ascending: false }).limit(500);
  const doneRuns = (runs.data ?? []).filter((r) => DONE.includes(r.status as RunStatus));
  const res = doneRuns.length
    ? await db.from("rt_results").select("run_id, keyword_id, list, agr, solv").eq("client_id", clientId).in("run_id", doneRuns.slice(0, 600).map((r) => r.id)).limit(50_000)
    : { data: [] as { run_id: string; keyword_id: string | null; list: List; agr: number | null; solv: number | null }[] };
  const byRun = new Map<string, { list: List; agr: number | null; solv: number | null }[]>();
  for (const r of res.data ?? []) byRun.set(r.run_id, [...(byRun.get(r.run_id) ?? []), { list: r.list as List, agr: num(r.agr), solv: num(r.solv) }]);

  // per keyword: the Maps AGR of its latest two runs (runs are newest first)
  const runAt = new Map(doneRuns.map((r) => [r.id, r.created_at as string]));
  const kwHist = new Map<string, { at: string; agr: number | null }[]>();
  for (const r of res.data ?? []) if (r.list === "maps" && r.keyword_id && runAt.has(r.run_id)) kwHist.set(r.keyword_id, [...(kwHist.get(r.keyword_id) ?? []), { at: runAt.get(r.run_id)!, agr: num(r.agr) }]);
  const keywords: ListKeyword[] = (kws.data ?? []).map((k) => {
    const h = (kwHist.get(k.id) ?? []).sort((a, b) => b.at.localeCompare(a.at));
    return { id: k.id, scanId: k.scan_id, keyword: k.keyword, tags: k.tags ?? [], tracking: k.tracking, maps: h[0]?.agr ?? null, prev: h[1]?.agr ?? null, at: h[0]?.at ?? null };
  });
  const listRuns: ListRun[] = (runs.data ?? []).slice(0, 300).map((r) => ({ id: r.id, scanId: r.scan_id, status: r.status as RunStatus, at: r.created_at, total: r.total, done: r.done, failed: r.failed, cost: Number(r.cost), maps: avg((byRun.get(r.id) ?? []).filter((x) => x.list === "maps").map((x) => x.agr)) }));
  const reports: ListReport[] = (reps.data ?? []).map((r) => ({ id: r.id, scanId: r.scan_id, name: r.name, updatedAt: r.updated_at, progress: (r.config as Record<string, unknown> | null)?.type === "progress" }));

  return {
    ready: true, keywords, runs: listRuns, reports,
    groups: groups.data ?? [],
    scans: (scans.data ?? []).map((s) => {
      const k = (kws.data ?? []).filter((x) => x.scan_id === s.id);
      const mine = (runs.data ?? []).filter((r) => r.scan_id === s.id);
      const last = mine[0];
      const pts = (s.points ?? []) as GridPoint[];
      return {
        id: s.id, name: s.name, business: s.business as Business, shape: s.shape, size: s.grid_size, unit: s.unit, mode: s.mode,
        radiusM: Number(s.radius_m), spacingM: Number(s.spacing_m), points: pts.length, active: pts.filter((p) => p.on).length,
        lists: s.lists as List[], priority: s.priority as Priority, schedule: s.schedule as Schedule, nextRunAt: s.next_run_at, tags: s.tags ?? [], groupId: s.group_id,
        keywords: k.length, tracking: k.filter((x) => x.tracking).length, createdAt: s.created_at,
        lastRun: last ? { id: last.id, status: last.status as RunStatus, at: last.created_at, total: last.total, done: last.done, failed: last.failed, cost: Number(last.cost) } : null,
        history: mine.filter((r) => DONE.includes(r.status as RunStatus)).reverse().map((r) => {
          const rs = byRun.get(r.id) ?? [];
          const of = (l: List) => avg(rs.filter((x) => x.list === l).map((x) => x.agr));
          return { at: r.created_at, maps: of("maps"), pack: avg(rs.filter((x) => x.list === "pack").map((x) => x.solv)), finder: of("finder"), solv: avg(rs.filter((x) => x.list === "maps").map((x) => x.solv)) };
        }),
      };
    }),
  };
}

export interface Detail {
  scan: ScanRow; keywords: KeywordInfo[]; runs: RunInfo[]; results: ResultInfo[];
  reports: { id: string; name: string; config: Record<string, unknown>; updatedAt: string }[];
  groups: { id: string; name: string }[];
}

export async function loadDetail(db: SupabaseClient, clientId: string, scanId: string): Promise<Detail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(scanId)) return null;
  const { data: scan } = await db.from("rt_scans").select("*").eq("client_id", clientId).eq("id", scanId).maybeSingle();
  if (!scan) return null;
  const [kws, runs, results, reports, groups] = await Promise.all([
    db.from("rt_keywords").select("id, keyword, tags, tracking, created_at").eq("scan_id", scanId).order("created_at"),
    db.from("rt_runs").select("id, status, trigger, created_at, finished_at, total, done, failed, cost, est_cost, error, note, config").eq("scan_id", scanId).order("created_at", { ascending: false }).limit(400),
    db.from("rt_results").select("run_id, keyword_id, keyword, list, ranks, agr, atgr, solv, sov, found, searched, top3, top10, top20").eq("scan_id", scanId).order("created_at").limit(20_000),
    db.from("rt_report_configs").select("id, name, config, updated_at").eq("scan_id", scanId).order("updated_at", { ascending: false }),
    db.from("rt_groups").select("id, name").eq("client_id", clientId).order("name"),
  ]);
  return {
    scan: scan as ScanRow,
    keywords: (kws.data ?? []).map((k) => ({ id: k.id, keyword: k.keyword, tags: k.tags ?? [], tracking: k.tracking, createdAt: k.created_at })),
    runs: (runs.data ?? []).map((r) => ({
      id: r.id, status: r.status as RunStatus, trigger: r.trigger, at: r.created_at, finishedAt: r.finished_at, total: r.total, done: r.done, failed: r.failed,
      cost: Number(r.cost), estCost: Number(r.est_cost), error: r.error, note: r.note, config: r.config as RunConfig,
    })),
    results: (results.data ?? []).map((r) => ({
      runId: r.run_id, keywordId: r.keyword_id, keyword: r.keyword, list: r.list as List, ranks: (r.ranks ?? []) as (number | null)[],
      agr: num(r.agr), atgr: num(r.atgr), solv: num(r.solv), sov: num(r.sov), found: r.found, searched: r.searched, top3: r.top3, top10: r.top10, top20: r.top20,
    })),
    reports: (reports.data ?? []).map((r) => ({ id: r.id, name: r.name, config: (r.config ?? {}) as Record<string, unknown>, updatedAt: r.updated_at })),
    groups: groups.data ?? [],
  };
}
