import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Business, RunConfig, ScanRow } from "./engine";
import type { GridPoint, List, Priority, RunStatus, Schedule } from "./shared";

/** What the Rank Tracker pages read (members of the client, through RLS). */
export interface RunInfo {
  id: string; status: RunStatus; trigger: "manual" | "schedule"; at: string; finishedAt: string | null; total: number; done: number; failed: number;
  cost: number; estCost: number; error: string | null; note: string | null; config: RunConfig;
  /** the first screen leaves out older runs' grid points (config.points is empty until the rest arrives) */
  lite?: true;
}
export interface ResultInfo {
  runId: string; keywordId: string | null; keyword: string; list: List; ranks: (number | null)[]; agr: number | null; atgr: number | null; solv: number | null; sov: number | null; found: number; searched: number; top3: number; top10: number; top20: number;
  /** the first screen leaves out older runs' ranks per point (ranks is empty until the rest arrives) */
  lite?: true;
}
export interface KeywordInfo { id: string; keyword: string; tags: string[]; tracking: boolean; createdAt: string }
export interface ScanSummary {
  id: string; name: string; business: Business; shape: string; size: number; unit: string; mode: string; radiusM: number; spacingM: number;
  points: number; active: number; lists: List[]; priority: Priority; schedule: Schedule; nextRunAt: string | null; tags: string[]; groupId: string | null;
  keywords: number; tracking: number; createdAt: string;
  /** "lbm" = imported from Local Brand Manager */
  source: "dfs" | "lbm"; syncedAt: string | null;
  lastRun: { id: string; status: RunStatus; at: string; total: number; done: number; failed: number; cost: number } | null;
  /** per completed run, oldest first: average AGR per list and the Maps SoLV */
  history: { at: string; maps: number | null; pack: number | null; finder: number | null; solv: number | null }[];
}

const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null; };
const num = (v: unknown) => (v == null ? null : Number(v));
export const DONE: RunStatus[] = ["complete", "partial"];

/**
 * Results without the keyword runs deleted from Scan history (rt_results.deleted_at, migration 49). Before that
 * migration the column doesn't exist: then every result is shown (`plain` is the same query without the filter).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function liveResults<T extends PromiseLike<{ data: any; error: any }> & { is: (c: string, v: null) => T }>(q: T, plain: () => T) {
  const r = await q.is("deleted_at", null);
  return r.error && /deleted_at/.test(String(r.error.message)) ? await plain() : r;
}

export async function loadList(db: SupabaseClient, clientId: string): Promise<{ ready: boolean; scans: ScanSummary[]; groups: { id: string; name: string }[] }> {
  const cols = "id, name, business, shape, grid_size, unit, mode, radius_m, spacing_m, points, lists, priority, schedule, next_run_at, tags, group_id, created_at";
  const scanQuery = async () => {
    // source / synced_at arrive with migration 20261206000043; without it every scan is our own
    const withSource = await db.from("rt_scans").select(`${cols}, source, synced_at`).eq("client_id", clientId).order("created_at", { ascending: false });
    return withSource.error ? db.from("rt_scans").select(cols).eq("client_id", clientId).order("created_at", { ascending: false }) : withSource;
  };
  const [scans, groups, kws, runs] = await Promise.all([
    scanQuery(),
    db.from("rt_groups").select("id, name").eq("client_id", clientId).order("name"),
    db.from("rt_keywords").select("scan_id, tracking").eq("client_id", clientId).limit(20_000),
    db.from("rt_runs").select("id, scan_id, status, created_at, total, done, failed, cost").eq("client_id", clientId).order("created_at", { ascending: false }).limit(3000),
  ]);
  if (scans.error) return { ready: false, scans: [], groups: [] };
  const doneRuns = (runs.data ?? []).filter((r) => DONE.includes(r.status as RunStatus));
  const res = doneRuns.length
    ? await liveResults(db.from("rt_results").select("run_id, list, agr, solv").eq("client_id", clientId).in("run_id", doneRuns.slice(0, 600).map((r) => r.id)).limit(50_000), () => db.from("rt_results").select("run_id, list, agr, solv").eq("client_id", clientId).in("run_id", doneRuns.slice(0, 600).map((r) => r.id)).limit(50_000))
    : { data: [] as { run_id: string; list: List; agr: number | null; solv: number | null }[] };
  const byRun = new Map<string, { list: List; agr: number | null; solv: number | null }[]>();
  for (const r of res.data ?? []) byRun.set(r.run_id, [...(byRun.get(r.run_id) ?? []), { list: r.list as List, agr: num(r.agr), solv: num(r.solv) }]);

  return {
    ready: true,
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
        source: ((s as { source?: string }).source === "lbm" ? "lbm" : "dfs") as "dfs" | "lbm", syncedAt: (s as { synced_at?: string | null }).synced_at ?? null,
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

const RUN_COLS = "id, status, trigger, created_at, finished_at, total, done, failed, cost, est_cost, error, note";
/** a run's settings without its grid points (the first screen shows grid size, radius and dates for every run) */
const CFG_KEYS = ["mode", "size", "unit", "zoom", "lists", "shape", "center", "device", "lbm_sig", "radiusM", "business", "language", "priority", "spacingM", "keywordIds"];
const LITE_RUN_COLS = `${RUN_COLS}, ${CFG_KEYS.map((k) => `cfg_${k}:config->${k}`).join(", ")}`;
const RES_COLS ="run_id, keyword_id, keyword, list, agr, atgr, solv, sov, found, searched, top3, top10, top20";
type Pts = RunConfig["points"];
/** Runs of a scan nearly always share one grid: keep one copy of each distinct point list (smaller page data). */
function sharePoints() {
  const seen = new Map<string, Pts>();
  return (c: RunConfig): RunConfig => {
    const k = JSON.stringify(c.points ?? []);
    const got = seen.get(k);
    if (got) return { ...c, points: got };
    seen.set(k, c.points ?? []);
    return c;
  };
}
type RunRow = { id: string; status: string; trigger: "manual" | "schedule"; created_at: string; finished_at: string | null; total: number; done: number; failed: number; cost: number; est_cost: number; error: string | null; note: string | null; config?: unknown };
type ResRow = { run_id: string; keyword_id: string | null; keyword: string; list: string; ranks?: unknown; agr: unknown; atgr: unknown; solv: unknown; sov: unknown; found: number; searched: number; top3: number; top10: number; top20: number };
const runInfo = (r: RunRow, config: RunConfig | null): RunInfo => ({
  id: r.id, status: r.status as RunStatus, trigger: r.trigger, at: r.created_at, finishedAt: r.finished_at, total: r.total, done: r.done, failed: r.failed,
  cost: Number(r.cost), estCost: Number(r.est_cost), error: r.error, note: r.note,
  ...(config ? { config } : {
    config: { ...Object.fromEntries(CFG_KEYS.map((k) => [k, (r as Record<string, unknown>)[`cfg_${k}`] ?? null])), points: [] } as unknown as RunConfig,
    lite: true as const,
  }),
});
const resultInfo = (r: ResRow, ranks: (number | null)[] | null): ResultInfo => ({
  runId: r.run_id, keywordId: r.keyword_id, keyword: r.keyword, list: r.list as List,
  agr: num(r.agr), atgr: num(r.atgr), solv: num(r.solv), sov: num(r.sov), found: r.found, searched: r.searched, top3: r.top3, top10: r.top10, top20: r.top20,
  ...(ranks ? { ranks } : { ranks: [], lite: true as const }),
});

/**
 * Everything one scan's pages show. `lite` (the scan screen) loads the grid points and ranks of only the latest run of
 * each keyword and list, so the first screen arrives quickly; the screen then asks for the rest (`loadRunData`).
 */
export async function loadDetail(db: SupabaseClient, clientId: string, scanId: string, opts: { lite?: boolean } = {}): Promise<Detail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(scanId)) return null;
  const lite = !!opts.lite;
  const [{ data: scan }, kws, runs, results, reports, groups] = await Promise.all([
    db.from("rt_scans").select("*").eq("client_id", clientId).eq("id", scanId).maybeSingle(),
    db.from("rt_keywords").select("id, keyword, tags, tracking, created_at").eq("scan_id", scanId).order("created_at"),
    db.from("rt_runs").select(lite ? LITE_RUN_COLS : `${RUN_COLS}, config`).eq("scan_id", scanId).order("created_at", { ascending: false }).limit(400),
    liveResults(db.from("rt_results").select(lite ? RES_COLS : `${RES_COLS}, ranks`).eq("scan_id", scanId).order("created_at").limit(20_000), () => db.from("rt_results").select(lite ? RES_COLS : `${RES_COLS}, ranks`).eq("scan_id", scanId).order("created_at").limit(20_000)),
    db.from("rt_report_configs").select("id, name, config, updated_at").eq("scan_id", scanId).order("updated_at", { ascending: false }),
    db.from("rt_groups").select("id, name").eq("client_id", clientId).order("name"),
  ]);
  if (!scan) return null;
  const runRows = (runs.data ?? []) as unknown as RunRow[];
  const resRows = (results.data ?? []) as unknown as ResRow[];
  const share = sharePoints();
  let configOf = (r: RunRow): RunConfig | null => (r.config ? share(r.config as RunConfig) : null);
  let ranksOf = (r: ResRow): (number | null)[] | null => (r.ranks ?? []) as (number | null)[];
  if (lite) {
    // the latest two finished runs of each keyword and list (the map and what it is compared with) are on the first screen
    const order = new Map(runRows.map((r, i) => [r.id, i]));
    const latest = new Map<string, number[]>();
    for (const r of resRows) {
      const i = order.get(r.run_id);
      if (i == null || !DONE.includes(runRows[i].status as RunStatus)) continue;
      const k = `${r.keyword_id}|${r.list}`;
      latest.set(k, [...(latest.get(k) ?? []), i].sort((a, b) => a - b).slice(0, 2));
    }
    // plus the newest run (one in progress, or one with no results yet)
    const want = [...new Set([...[...latest.values()].flat().map((i) => runRows[i].id), ...runRows.slice(0, 1).map((r) => r.id)])];
    const [cfgs, rks] = want.length ? await Promise.all([
      db.from("rt_runs").select("id, config").eq("scan_id", scanId).in("id", want),
      db.from("rt_results").select("run_id, keyword_id, list, ranks").eq("scan_id", scanId).in("run_id", want).limit(20_000),
    ]) : [{ data: [] }, { data: [] }];
    const cfgBy = new Map(((cfgs.data ?? []) as { id: string; config: unknown }[]).map((c) => [c.id, share(c.config as RunConfig)]));
    const rkBy = new Map(((rks.data ?? []) as { run_id: string; keyword_id: string | null; list: string; ranks: unknown }[]).map((x) => [`${x.run_id}|${x.keyword_id}|${x.list}`, (x.ranks ?? []) as (number | null)[]]));
    configOf = (r) => cfgBy.get(r.id) ?? null;
    ranksOf = (r) => rkBy.get(`${r.run_id}|${r.keyword_id}|${r.list}`) ?? null;
  }
  return {
    scan: scan as ScanRow,
    keywords: (kws.data ?? []).map((k) => ({ id: k.id, keyword: k.keyword, tags: k.tags ?? [], tracking: k.tracking, createdAt: k.created_at })),
    runs: runRows.map((r) => runInfo(r, configOf(r))),
    results: resRows.map((r) => resultInfo(r, ranksOf(r))),
    reports: (reports.data ?? []).map((r) => ({ id: r.id, name: r.name, config: (r.config ?? {}) as Record<string, unknown>, updatedAt: r.updated_at })),
    groups: groups.data ?? [],
  };
}

/** The rest of a scan for the scan screen: every run's grid points and every result's ranks per point. */
export interface RunData { configs: { id: string; config: RunConfig }[]; ranks: { runId: string; keywordId: string | null; list: List; ranks: (number | null)[] }[] }
export async function loadRunData(db: SupabaseClient, clientId: string, scanId: string): Promise<RunData | null> {
  if (!/^[0-9a-f-]{36}$/i.test(scanId)) return null;
  const [runs, res] = await Promise.all([
    db.from("rt_runs").select("id, config").eq("client_id", clientId).eq("scan_id", scanId).order("created_at", { ascending: false }).limit(400),
    liveResults(db.from("rt_results").select("run_id, keyword_id, list, ranks").eq("client_id", clientId).eq("scan_id", scanId).limit(20_000), () => db.from("rt_results").select("run_id, keyword_id, list, ranks").eq("client_id", clientId).eq("scan_id", scanId).limit(20_000)),
  ]);
  if (runs.error || res.error) return null;
  const share = sharePoints();
  return {
    configs: (runs.data ?? []).map((r) => ({ id: r.id as string, config: share(r.config as RunConfig) })),
    ranks: (res.data ?? []).map((r) => ({ runId: r.run_id as string, keywordId: r.keyword_id as string | null, list: r.list as List, ranks: (r.ranks ?? []) as (number | null)[] })),
  };
}
