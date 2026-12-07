import "server-only";
import { cache } from "react";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clientOrgId } from "@/lib/org/config";
import { assertBudget, BudgetError, recordSpend, type SpendSource } from "./budget";
import { dfsPost, DfsError } from "./client";

export interface Target { domain: string; location_code: number; language_code: string }
export type Json = Record<string, unknown>;
export type Row = Record<string, unknown>;
export const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
export const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
export const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const str = (v: unknown) => (typeof v === "string" ? v : null);
const day = (v: unknown) => (typeof v === "string" ? v.slice(0, 10) : null);
const top = (v: unknown, n = 10) =>
  Object.entries(obj(v)).map(([name, count]) => ({ name, count: Number(count) || 0 })).filter((x) => x.count > 0).sort((a, b) => b.count - a.count).slice(0, n);

export interface Spec {
  key: string;
  tier: 1 | 2;
  /** how long a stored answer is reused before a refresh is allowed */
  ttlDays: number;
  /** pre-call budget estimate in dollars (measured on real calls, rounded up) */
  est: number;
  path: string;
  body: (t: Target, extra?: string) => Json;
  shape: (result: Json | null, extra?: string) => unknown;
}

const monthsAgo = (n: number) => new Date(Date.now() - n * 30.4 * 86_400_000).toISOString().slice(0, 10);

const backlinkRow = (i: Json): Row => ({
  from: str(i.url_from), domain: str(i.domain_from), to: str(i.url_to), anchor: str(i.anchor), dofollow: i.dofollow === true,
  first_seen: day(i.first_seen), last_seen: day(i.last_seen), rank: num(i.rank), domain_rank: num(i.domain_from_rank), page_rank: num(i.page_from_rank),
  spam: num(i.backlink_spam_score), is_new: i.is_new === true, is_lost: i.is_lost === true, type: str(i.item_type), title: str(i.page_from_title)?.slice(0, 120) ?? null,
  country: str(i.domain_from_country), broken: i.is_broken === true,
});
const keywordRow = (k: Json): Row => {
  const info = obj(k.keyword_info);
  const months = arr(info.monthly_searches).slice(0, 12).reverse().map((m) => num(m.search_volume) ?? 0);
  return {
    keyword: str(k.keyword), volume: num(info.search_volume), cpc: num(info.cpc), competition: str(info.competition_level),
    difficulty: num(obj(k.keyword_properties).keyword_difficulty), intent: str(obj(k.search_intent_info).main_intent),
    low_bid: num(info.low_top_of_page_bid), high_bid: num(info.high_top_of_page_bid), trend: months,
  };
};

export const SPECS = {
  // ---------------------------------------------------------------- tier 1: scheduled, cheap
  summary: {
    key: "summary", tier: 1, ttlDays: 7, est: 0.03, path: "/backlinks/summary/live",
    body: (t) => ({ target: t.domain, include_subdomains: true, internal_list_limit: 1 }),
    shape: (r) => r && {
      rank: num(r.rank), backlinks: num(r.backlinks), referring_domains: num(r.referring_domains), referring_pages: num(r.referring_pages),
      referring_main_domains: num(r.referring_main_domains), referring_ips: num(r.referring_ips), referring_subnets: num(r.referring_subnets),
      spam_score: num(r.backlinks_spam_score), broken_backlinks: num(r.broken_backlinks), broken_pages: num(r.broken_pages),
      crawled_pages: num(r.crawled_pages), first_seen: day(r.first_seen),
      nofollow: num(obj(r.referring_links_attributes).nofollow), dofollow: (num(r.backlinks) ?? 0) - (num(obj(r.referring_links_attributes).nofollow) ?? 0),
      tld: top(r.referring_links_tld), types: top(r.referring_links_types), platforms: top(r.referring_links_platform_types),
      countries: top(r.referring_links_countries), attributes: top(r.referring_links_attributes), semantic: top(r.referring_links_semantic_locations),
    },
  },
  new_lost: {
    key: "new_lost", tier: 1, ttlDays: 7, est: 0.03, path: "/backlinks/timeseries_new_lost_summary/live",
    body: (t) => ({ target: t.domain, date_from: monthsAgo(18), date_to: new Date().toISOString().slice(0, 10), group_range: "month" }),
    shape: (r) => arr(r?.items).map((i) => ({
      date: day(i.date), new_backlinks: num(i.new_backlinks) ?? 0, lost_backlinks: num(i.lost_backlinks) ?? 0,
      new_domains: num(i.new_referring_domains) ?? 0, lost_domains: num(i.lost_referring_domains) ?? 0,
    })),
  },
  history: {
    key: "history", tier: 1, ttlDays: 60, est: 0.03, path: "/backlinks/history/live",
    body: (t) => ({ target: t.domain, date_from: monthsAgo(24) }),
    shape: (r) => arr(r?.items).map((i) => ({
      date: day(i.date), rank: num(i.rank), backlinks: num(i.backlinks), referring_domains: num(i.referring_domains), referring_pages: num(i.referring_pages),
      new_backlinks: num(i.new_backlinks), lost_backlinks: num(i.lost_backlinks), new_domains: num(i.new_referring_domains), lost_domains: num(i.lost_referring_domains),
      broken: num(i.broken_backlinks),
    })),
  },
  rank_overview: {
    key: "rank_overview", tier: 1, ttlDays: 7, est: 0.02, path: "/dataforseo_labs/google/domain_rank_overview/live",
    body: (t) => ({ target: t.domain, location_code: t.location_code, language_code: t.language_code }),
    shape: (r) => {
      const m = obj(obj(arr(r?.items)[0]).metrics);
      const o = obj(m.organic), p = obj(m.paid);
      const buckets = ["pos_1", "pos_2_3", "pos_4_10", "pos_11_20", "pos_21_30", "pos_31_40", "pos_41_50", "pos_51_60", "pos_61_70", "pos_71_80", "pos_81_90", "pos_91_100"];
      return {
        keywords: num(o.count) ?? 0, traffic: num(o.etv) ?? 0, traffic_value: num(o.estimated_paid_traffic_cost) ?? 0,
        new: num(o.is_new) ?? 0, up: num(o.is_up) ?? 0, down: num(o.is_down) ?? 0, lost: num(o.is_lost) ?? 0,
        buckets: buckets.map((b) => ({ name: b, count: num(o[b]) ?? 0 })), paid_keywords: num(p.count) ?? 0,
      };
    },
  },
  ranked_keywords: {
    key: "ranked_keywords", tier: 1, ttlDays: 7, est: 0.05, path: "/dataforseo_labs/google/ranked_keywords/live",
    body: (t) => ({ target: t.domain, location_code: t.location_code, language_code: t.language_code, limit: 1000 }),
    shape: (r) => arr(r?.items).map((i) => {
      const kd = obj(i.keyword_data), info = obj(kd.keyword_info), serp = obj(obj(i.ranked_serp_element).serp_item), ch = obj(serp.rank_changes);
      return {
        keyword: str(kd.keyword), position: num(serp.rank_absolute), group: num(serp.rank_group), previous: num(ch.previous_rank_absolute),
        is_new: ch.is_new === true, is_up: ch.is_up === true, is_down: ch.is_down === true,
        volume: num(info.search_volume), cpc: num(info.cpc), competition: str(info.competition_level),
        difficulty: num(obj(kd.keyword_properties).keyword_difficulty), intent: str(obj(kd.search_intent_info).main_intent),
        traffic: num(serp.etv), url: str(serp.url), type: str(serp.type),
      };
    }),
  },
  // the pages that earn the organic traffic, with how many keywords each ranks for and where
  relevant_pages: {
    key: "relevant_pages", tier: 2, ttlDays: 14, est: 0.03, path: "/dataforseo_labs/google/relevant_pages/live",
    body: (t) => ({ target: t.domain, location_code: t.location_code, language_code: t.language_code, limit: 100, order_by: ["metrics.organic.etv,desc"] }),
    shape: (r) => arr(r?.items).map((i) => {
      const o = obj(obj(i.metrics).organic);
      return {
        page: str(i.page_address), traffic: num(o.etv), keywords: num(o.count), value: num(o.estimated_paid_traffic_cost),
        top3: (num(o.pos_1) ?? 0) + (num(o.pos_2_3) ?? 0), top10: (num(o.pos_1) ?? 0) + (num(o.pos_2_3) ?? 0) + (num(o.pos_4_10) ?? 0),
        p11_20: num(o.pos_11_20), new: num(o.is_new), up: num(o.is_up), down: num(o.is_down), lost: num(o.is_lost),
      };
    }),
  },
  // ---------------------------------------------------------------- tier 2: on demand ("deep dive")
  backlinks: {
    key: "backlinks", tier: 2, ttlDays: 14, est: 0.06, path: "/backlinks/backlinks/live",
    body: (t) => ({ target: t.domain, mode: "as_is", limit: 1000, order_by: ["rank,desc"] }),
    shape: (r) => ({ total: num(r?.total_count) ?? 0, rows: arr(r?.items).map(backlinkRow) }),
  },
  new_backlinks: {
    key: "new_backlinks", tier: 2, ttlDays: 14, est: 0.04, path: "/backlinks/backlinks/live",
    body: (t) => ({ target: t.domain, mode: "as_is", limit: 300, filters: ["is_new", "=", true], order_by: ["rank,desc"] }),
    shape: (r) => ({ total: num(r?.total_count) ?? 0, rows: arr(r?.items).map(backlinkRow) }),
  },
  lost_backlinks: {
    key: "lost_backlinks", tier: 2, ttlDays: 14, est: 0.04, path: "/backlinks/backlinks/live",
    body: (t) => ({ target: t.domain, mode: "as_is", limit: 300, filters: ["is_lost", "=", true], order_by: ["rank,desc"] }),
    shape: (r) => ({ total: num(r?.total_count) ?? 0, rows: arr(r?.items).map(backlinkRow) }),
  },
  // backlinks whose target page on our site answers 4xx/5xx: links worth recovering with a redirect (weekly, research job)
  broken_backlinks: {
    key: "broken_backlinks", tier: 2, ttlDays: 7, est: 0.03, path: "/backlinks/backlinks/live",
    body: (t) => ({ target: t.domain, mode: "as_is", limit: 300, filters: ["is_broken", "=", true], order_by: ["rank,desc"] }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => ({ ...backlinkRow(i), status: num(i.url_to_status_code), redirect_to: str(i.url_to_redirect_target) })),
    }),
  },
  referring_domains: {
    key: "referring_domains", tier: 2, ttlDays: 14, est: 0.06, path: "/backlinks/referring_domains/live",
    body: (t) => ({ target: t.domain, limit: 1000, order_by: ["rank,desc"] }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => ({
        domain: str(i.domain), rank: num(i.rank), backlinks: num(i.backlinks), pages: num(i.referring_pages), first_seen: day(i.first_seen),
        lost: day(i.lost_date), spam: num(i.backlinks_spam_score), broken: num(i.broken_backlinks),
        nofollow: num(obj(i.referring_links_attributes).nofollow),
      })),
    }),
  },
  anchors: {
    key: "anchors", tier: 2, ttlDays: 14, est: 0.04, path: "/backlinks/anchors/live",
    body: (t) => ({ target: t.domain, limit: 500, order_by: ["backlinks,desc"] }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => ({
        anchor: str(i.anchor), backlinks: num(i.backlinks), domains: num(i.referring_domains), first_seen: day(i.first_seen), lost: day(i.lost_date),
        spam: num(i.backlinks_spam_score), rank: num(i.rank),
      })),
    }),
  },
  domain_pages: {
    key: "domain_pages", tier: 2, ttlDays: 14, est: 0.04, path: "/backlinks/domain_pages/live",
    body: (t) => ({ target: t.domain, limit: 300, order_by: ["page_summary.backlinks,desc"] }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => {
        const s = obj(i.page_summary);
        return { page: str(i.page), backlinks: num(s.backlinks), domains: num(s.referring_domains), rank: num(s.rank), status: num(i.status_code), first_seen: day(i.first_visited) };
      }),
    }),
  },
  competitors: {
    key: "competitors", tier: 2, ttlDays: 14, est: 0.03, path: "/dataforseo_labs/google/competitors_domain/live",
    body: (t) => ({ target: t.domain, location_code: t.location_code, language_code: t.language_code, limit: 50, exclude_top_domains: true }),
    shape: (r) => arr(r?.items).filter((i) => str(i.domain)).map((i) => {
      const o = obj(obj(i.full_domain_metrics).organic);
      return { domain: str(i.domain), shared: num(i.intersections), avg_position: num(i.avg_position), keywords: num(o.count), traffic: num(o.etv) };
    }),
  },
  link_gap: {
    key: "link_gap", tier: 2, ttlDays: 14, est: 0.04, path: "/backlinks/domain_intersection/live",
    // domains that link to the competitor but not to us
    body: (t, competitor) => ({ targets: { "1": competitor }, exclude_targets: [t.domain], limit: 300, order_by: ["1.rank,desc"] }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => {
        const x = obj(obj(i.domain_intersection)["1"]);
        return { domain: str(x.target), rank: num(x.rank), backlinks: num(x.backlinks), pages: num(x.referring_pages), first_seen: day(x.first_seen), spam: num(x.backlinks_spam_score) };
      }),
    }),
  },
} satisfies Record<string, Spec>;
export type SpecKey = keyof typeof SPECS;
export const TIER1: SpecKey[] = ["summary", "new_lost", "rank_overview", "ranked_keywords", "history"];
export const TIER2: SpecKey[] = ["backlinks", "new_backlinks", "lost_backlinks", "referring_domains", "anchors", "domain_pages", "competitors", "relevant_pages"];

const hash = (v: unknown) => createHash("sha1").update(JSON.stringify(v)).digest("hex");
const ageDays = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000;

export interface Ctx { admin: SupabaseClient; clientId: string; source: SpendSource }
export interface Fetched { data: unknown; fetchedAt: string; fromCache: boolean; cost: number }

/**
 * Returns a stored answer when it is still fresh, otherwise (budget permitting) makes ONE paid call,
 * stores the compact result and logs its cost. `force` skips only the freshness check, never the budget.
 */
export async function ensure(ctx: Ctx, spec: Spec, target: Target, opts: { force?: boolean; extra?: string } = {}): Promise<Fetched> {
  const body = spec.body(target, opts.extra);
  const params_hash = hash(body);
  const { data: row } = await ctx.admin.from("dfs_cache").select("data, fetched_at")
    .eq("client_id", ctx.clientId).eq("endpoint", spec.key).eq("params_hash", params_hash).maybeSingle();
  if (row && !opts.force && ageDays(row.fetched_at) < spec.ttlDays) return { data: row.data, fetchedAt: row.fetched_at, fromCache: true, cost: 0 };

  await assertBudget(ctx.admin, ctx.clientId, spec.est, ctx.source);
  const { result, cost } = await dfsPost(ctx.clientId, spec.path, body);
  await recordSpend(ctx.admin, ctx.clientId, spec.key, cost, ctx.source);
  const data = spec.shape(result, opts.extra) ?? null;
  const rows = Array.isArray(data) ? data.length : Array.isArray((data as { rows?: unknown[] } | null)?.rows) ? (data as { rows: unknown[] }).rows.length : 0;
  const fetched_at = new Date().toISOString();
  await ctx.admin.from("dfs_cache").upsert(
    { client_id: ctx.clientId, endpoint: spec.key, params_hash, params: { ...body, ...(opts.extra ? { competitor: opts.extra } : {}) }, data, row_count: rows, cost, fetched_at },
    { onConflict: "client_id,endpoint,params_hash" },
  );
  return { data, fetchedAt: fetched_at, fromCache: false, cost };
}

export interface RunReport { fetched: string[]; cached: string[]; cost: number; errors: string[]; stoppedByBudget: boolean }

async function runSpecs(ctx: Ctx, target: Target, keys: SpecKey[], force: boolean): Promise<RunReport> {
  const rep: RunReport = { fetched: [], cached: [], cost: 0, errors: [], stoppedByBudget: false };
  for (const key of keys) {
    try {
      const r = await ensure(ctx, SPECS[key], target, { force });
      (r.fromCache ? rep.cached : rep.fetched).push(key);
      rep.cost += r.cost;
    } catch (e) {
      if (e instanceof BudgetError) { rep.stoppedByBudget = true; rep.errors.push(e.message); break; }
      rep.errors.push(`${key}: ${e instanceof Error ? e.message : "failed"}`);
      if (e instanceof DfsError && ["auth", "payment", "config"].includes(e.kind)) break;
    }
  }
  return rep;
}

/** The cheap core set: also records today's snapshot so trends keep growing without extra calls. */
export async function refreshCore(ctx: Ctx, target: Target, force = false): Promise<RunReport> {
  const rep = await runSpecs(ctx, target, TIER1, force);
  if (rep.fetched.includes("summary") || rep.fetched.includes("rank_overview")) {
    const { data: rows } = await ctx.admin.from("dfs_cache").select("endpoint, data").eq("client_id", ctx.clientId).in("endpoint", ["summary", "rank_overview"]);
    const sum = (rows?.find((r) => r.endpoint === "summary")?.data ?? {}) as Row;
    const ov = (rows?.find((r) => r.endpoint === "rank_overview")?.data ?? {}) as Row;
    await ctx.admin.from("dfs_snapshots").upsert({
      client_id: ctx.clientId, snapshot_date: new Date().toISOString().slice(0, 10),
      backlinks: num(sum.backlinks), referring_domains: num(sum.referring_domains), referring_pages: num(sum.referring_pages), rank: num(sum.rank),
      spam_score: num(sum.spam_score), organic_keywords: num(ov.keywords), organic_traffic: num(ov.traffic),
    }, { onConflict: "client_id,snapshot_date" });
  }
  return rep;
}

export const refreshDeep = (ctx: Ctx, target: Target, force = false) => runSpecs(ctx, target, TIER2, force);
export const estimate = (keys: SpecKey[]) => keys.reduce((a, k) => a + SPECS[k].est, 0);

/* ------------------------------------------------------------------ reading (no API calls) */
export interface CacheEntry { endpoint: string; data: unknown; fetched_at: string; params: Json }

/** Everything stored for a client, newest first. Pages and reports read only this. */
export async function loadCache(supabase: SupabaseClient, clientId: string): Promise<{
  get: <T = unknown>(endpoint: SpecKey | "link_changes" | (string & {})) => { data: T; fetchedAt: string } | null;
  gaps: { competitor: string; data: { total: number; rows: Row[] }; fetchedAt: string }[];
  snapshots: Row[];
  target: (Target & { auto_refresh: boolean; competitors: string[] }) | null;
}> {
  const [{ data: rows }, { data: snaps }, { data: t }] = await Promise.all([
    // research rows only: the GA4 / Search Console cubes, quick wins, social, SEOSignalX, Clarity recordings, toolkit
    // and coach rows (several MB, read by their own loaders) would otherwise be downloaded here and could push older
    // research rows out of the 200 newest
    supabase.from("dfs_cache").select("endpoint, data, fetched_at, params").eq("client_id", clientId)
      .not("endpoint", "in", "(gscx,ga4x,aiqw,aiqw_kw,aiqw_serp,social,seosignalx,clarity_recordings,audit_detail,gsc_index_ai,security_audit,ai_view,ai_brief)").not("endpoint", "like", "tk_%").not("endpoint", "like", "coach_%")
      .order("fetched_at", { ascending: false }).limit(200),
    supabase.from("dfs_snapshots").select("*").eq("client_id", clientId).order("snapshot_date").limit(500),
    supabase.from("research_targets").select("domain, location_code, language_code, auto_refresh, competitors").eq("client_id", clientId).maybeSingle(),
  ]);
  const list = (rows ?? []) as CacheEntry[];
  return {
    get: <T,>(endpoint: string) => {
      const r = list.find((x) => x.endpoint === endpoint);
      return r ? { data: r.data as T, fetchedAt: r.fetched_at } : null;
    },
    gaps: list.filter((x) => x.endpoint === "link_gap").map((x) => ({
      competitor: String(x.params.competitor ?? ""), data: x.data as { total: number; rows: Row[] }, fetchedAt: x.fetched_at,
    })),
    snapshots: (snaps ?? []) as Row[],
    target: t as (Target & { auto_refresh: boolean; competitors: string[] }) | null,
  };
}

/* ------------------------------------------------------------------ link spike detection */
export interface LinkSpike { month: string; newDomains: number; newBacklinks: number; baseline: number; ratio: number }
type Month = { date: string | null; new_backlinks: number; new_domains: number };

/**
 * A month whose new referring domains are far above the usual level (at least 40, and 5x the median
 * of the earlier months) is flagged: typically a link farm, negative SEO or a viral mention.
 */
export function detectLinkSpike(months: Month[]): LinkSpike | null {
  const m = months.filter((x) => x.date);
  let worst: LinkSpike | null = null;
  for (let i = Math.max(1, m.length - 3); i < m.length; i++) {
    const before = m.slice(Math.max(0, i - 6), i).map((x) => x.new_domains).sort((a, b) => a - b);
    const baseline = before.length ? before[Math.floor(before.length / 2)] : 0;
    const cur = m[i].new_domains;
    if (cur >= 40 && cur >= 5 * Math.max(baseline, 1)) {
      const ratio = cur / Math.max(baseline, 1);
      if (!worst || ratio > worst.ratio) worst = { month: m[i].date!.slice(0, 7), newDomains: cur, newBacklinks: m[i].new_backlinks, baseline, ratio };
    }
  }
  return worst;
}

/* ------------------------------------------------------------------ daily link change tracking */
export interface LinkChange {
  kind: "new" | "lost"; detected: string; from: string | null; domain: string | null; to: string | null; anchor: string | null;
  rank: number | null; domain_rank: number | null; spam: number | null; dofollow: boolean;
}
export interface LinkChanges {
  checkedAt: string;
  /** true on the first check: it only records what already exists, so nothing is reported as "new" */
  baseline: boolean;
  /** newest first, at most 90 days / 300 entries */
  events: LinkChange[];
  /** links the previous check already knew about, used to tell what changed since */
  known: { new: string[]; lost: string[] };
}
const LINK_CHANGES_EST = 0.06;
const linkKey = (r: Row) => `${r.from ?? ""}>${r.to ?? ""}`;

/**
 * One cheap check per day (two calls, about $0.05): the newest and the lost backlinks, strongest first.
 * What is NOT in the previous check is the change since yesterday; those events are stored for the
 * Backlinks page and the alerts. The first check only records a baseline. Backlink databases update
 * continuously but not every day, so some days simply show no change.
 */
export async function trackLinkChanges(ctx: Ctx, target: Target, force = false): Promise<{ fromCache: boolean; cost: number; added: number }> {
  const { data: row } = await ctx.admin.from("dfs_cache").select("data, fetched_at").eq("client_id", ctx.clientId).eq("endpoint", "link_changes").eq("params_hash", "link_changes").maybeSingle();
  if (row && !force && ageDays(row.fetched_at) < 0.9) return { fromCache: true, cost: 0, added: 0 };

  await assertBudget(ctx.admin, ctx.clientId, LINK_CHANGES_EST, ctx.source);
  let cost = 0;
  const fetchList = async (flag: "is_new" | "is_lost") => {
    const r = await dfsPost(ctx.clientId, "/backlinks/backlinks/live", { target: target.domain, mode: "as_is", limit: 200, filters: [flag, "=", true], order_by: ["rank,desc"] });
    cost += r.cost;
    await recordSpend(ctx.admin, ctx.clientId, `link_changes_${flag}`, r.cost, ctx.source);
    return arr(r.result?.items).map(backlinkRow);
  };
  const fresh = await fetchList("is_new");
  const gone = await fetchList("is_lost");

  const prev = row?.data as LinkChanges | undefined;
  const today = new Date().toISOString().slice(0, 10);
  const slim = (r: Row, kind: "new" | "lost"): LinkChange => ({
    kind, detected: today, from: r.from as string | null, domain: r.domain as string | null, to: r.to as string | null, anchor: r.anchor as string | null,
    rank: r.rank as number | null, domain_rank: r.domain_rank as number | null, spam: r.spam as number | null, dofollow: r.dofollow === true,
  });
  const knownNew = new Set(prev?.known.new ?? []), knownLost = new Set(prev?.known.lost ?? []);
  const added: LinkChange[] = prev ? [
    ...fresh.filter((r) => !knownNew.has(linkKey(r))).map((r) => slim(r, "new")),
    ...gone.filter((r) => !knownLost.has(linkKey(r))).map((r) => slim(r, "lost")),
  ] : [];
  const cutoff = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const events = [...added, ...(prev?.events ?? [])].filter((e) => e.detected >= cutoff).slice(0, 300);
  const data: LinkChanges = {
    checkedAt: new Date().toISOString(), baseline: !prev, events,
    known: { new: fresh.map(linkKey), lost: gone.map(linkKey) },
  };
  await ctx.admin.from("dfs_cache").upsert(
    { client_id: ctx.clientId, endpoint: "link_changes", params_hash: "link_changes", params: { domain: target.domain }, data, row_count: events.length, cost, fetched_at: data.checkedAt },
    { onConflict: "client_id,endpoint,params_hash" },
  );
  return { fromCache: false, cost, added: added.length };
}

/* ------------------------------------------------------------------ keyword research (cached per organization) */
export type KwKind = "ideas" | "suggestions" | "related";
const KW_PATH: Record<KwKind, string> = {
  ideas: "/dataforseo_labs/google/keyword_ideas/live",
  suggestions: "/dataforseo_labs/google/keyword_suggestions/live",
  related: "/dataforseo_labs/google/related_keywords/live",
};
const KW_EST: Record<KwKind, number> = { ideas: 0.03, suggestions: 0.03, related: 0.02 };
export const KW_TTL_DAYS = 30;

export async function keywordResearch(
  ctx: Ctx, kind: KwKind, seed: string, location_code: number, language_code: string, force = false,
): Promise<{ rows: Row[]; total: number; fetchedAt: string; fromCache: boolean; cost: number }> {
  const term = seed.trim().toLowerCase().replace(/\s+/g, " ");
  const body: Json = kind === "ideas"
    ? { keywords: [term], location_code, language_code, limit: 200, order_by: ["keyword_info.search_volume,desc"] }
    : kind === "suggestions"
      ? { keyword: term, location_code, language_code, limit: 200, order_by: ["keyword_info.search_volume,desc"] }
      : { keyword: term, location_code, language_code, limit: 200, depth: 2 };
  // keyword data isn't client-specific, so every client of the organization reuses it; it was paid with the
  // organization's own DataForSEO account, so it is never shared with another organization
  const orgId = await clientOrgId(ctx.clientId);
  const params_hash = hash({ kind, body, org: orgId });
  // matched on the request itself, so answers stored before the cache was per organization are found too
  const { data: row } = await ctx.admin.from("dfs_keyword_cache").select("data, fetched_at").eq("organization_id", orgId).eq("endpoint", `keywords_${kind}`)
    .contains("params", body).order("fetched_at", { ascending: false }).limit(1).maybeSingle();
  if (row && !force && ageDays(row.fetched_at) < KW_TTL_DAYS) {
    const d = row.data as { rows: Row[]; total: number };
    return { rows: d.rows, total: d.total, fetchedAt: row.fetched_at, fromCache: true, cost: 0 };
  }
  await assertBudget(ctx.admin, ctx.clientId, KW_EST[kind], ctx.source);
  const { result, cost } = await dfsPost(ctx.clientId, KW_PATH[kind], body);
  await recordSpend(ctx.admin, ctx.clientId, `keywords_${kind}`, cost, ctx.source);
  const items = arr(result?.items);
  const rows = (kind === "related" ? items.map((i) => obj(i.keyword_data)) : items).map(keywordRow).filter((r) => r.keyword);
  const data = { rows, total: num(result?.total_count) ?? rows.length };
  const fetched_at = new Date().toISOString();
  await ctx.admin.from("dfs_keyword_cache").upsert({ params_hash, organization_id: orgId, endpoint: `keywords_${kind}`, params: body, data, row_count: rows.length, cost, fetched_at }, { onConflict: "params_hash" });
  return { ...data, fetchedAt: fetched_at, fromCache: false, cost };
}

/* ------------------------------------------------------------------ targets */
const hostOf = (u: string | null | undefined) => {
  if (!u) return null;
  const raw = u.replace(/^sc-domain:/, "");
  try { return new URL(/^https?:/.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./, "").toLowerCase() || null; } catch { return null; }
};

/** The client's research domain: the saved target, else the Bing / Search Console / Business Profile website. */
export type TargetRow = Target & { auto_refresh: boolean; competitors: string[]; competitors_excluded: string[]; competitor_mode: "auto" | "manual" };
/**
 * One read per request: a page and its sections asked for the research target up to 7 times. Writers change it
 * through server actions, which re-render, so a request never sees its own stale copy. (Outside a React request,
 * e.g. in cron jobs, React's cache simply calls through.)
 */
export function resolveTarget(admin: SupabaseClient, clientId: string): Promise<TargetRow | null> {
  const slot = targetSlot(clientId);
  // a failed read isn't kept for the rest of the request
  return (slot.p ??= readTarget(admin, clientId).catch((e) => { slot.p = null; throw e; }));
}
// keyed by the client only: callers pass different Supabase clients for the same (already authorized) client
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the argument is the cache key
const targetSlot = cache((_clientId: string) => ({ p: null as Promise<TargetRow | null> | null }));

async function readTarget(admin: SupabaseClient, clientId: string): Promise<TargetRow | null> {
  const full = await admin.from("research_targets").select("domain, location_code, language_code, auto_refresh, competitors, competitors_excluded, competitor_mode").eq("client_id", clientId).maybeSingle();
  // before migration 18 the two newest columns don't exist: fall back so everything else keeps working
  const t = full.error
    ? (await admin.from("research_targets").select("domain, location_code, language_code, auto_refresh, competitors").eq("client_id", clientId).maybeSingle()).data
    : full.data;
  if (t) return { competitors_excluded: [], competitor_mode: "auto", ...t } as TargetRow;
  const { data: res } = await admin.from("integration_resources").select("provider, external_id, metadata").eq("client_id", clientId).eq("is_selected", true);
  const pickHost = (provider: string, f: (r: { external_id: string; metadata: Json | null }) => string | null | undefined) =>
    (res ?? []).filter((r) => r.provider === provider).map((r) => hostOf(f(r as { external_id: string; metadata: Json | null }))).find(Boolean);
  const domain = pickHost("bing", (r) => r.external_id) ?? pickHost("gsc", (r) => r.external_id)
    ?? pickHost("gbp", (r) => str((r.metadata as Json | null)?.website));
  if (!domain) return null;
  const row = { client_id: clientId, domain, location_code: 2840, language_code: "en", auto_refresh: true, competitors: [] as string[] };
  const { error } = await admin.from("research_targets").upsert(row, { onConflict: "client_id" });
  return error ? null : { ...row, competitors_excluded: [], competitor_mode: "auto" };
}
export { hostOf };
