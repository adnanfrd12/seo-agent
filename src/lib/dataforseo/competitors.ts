import { cache } from "react";
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BudgetError } from "./budget";
import { DfsError } from "./client";
import { arr, ensure, hostOf, num, obj, SPECS, str, type Ctx, type Json, type Row, type Spec, type Target } from "./research";

/**
 * Daily competitor intelligence (DataForSEO Labs). Everything is stored, so the dashboard only ever
 * reads Supabase:
 *   - overview per domain  : daily snapshot (keywords, estimated traffic, positions) -> trend history
 *   - keyword gap          : keywords a competitor ranks top-20 for that the client doesn't rank for (weekly)
 *   - shared keywords      : both rank, with both positions (weekly)
 *   - competitor discovery : who overlaps most with the client (weekly)
 * All figures are DataForSEO model estimates from its own SERP index, not measured traffic.
 */
const BUCKETS = ["pos_1", "pos_2_3", "pos_4_10", "pos_11_20", "pos_21_30", "pos_31_40", "pos_41_50", "pos_51_60", "pos_61_70", "pos_71_80", "pos_81_90", "pos_91_100"];
export const MAX_TRACKED = 5;
export const DEFAULT_TRACKED = 3;

const brand = (domain: string) => domain.replace(/^www\./, "").split(".")[0].toLowerCase();

export const COMP_SPECS = {
  competitors_auto: {
    key: "competitors_auto", tier: 2, ttlDays: 7, est: 0.02, path: "/dataforseo_labs/google/competitors_domain/live",
    body: (t) => ({ target: t.domain, location_code: t.location_code, language_code: t.language_code, limit: 30, exclude_top_domains: true }),
    shape: (r) => arr(r?.items).filter((i) => str(i.domain)).map((i) => {
      const o = obj(obj(i.full_domain_metrics).organic);
      return { domain: str(i.domain), shared: num(i.intersections), avg_position: num(i.avg_position), keywords: num(o.count), traffic: num(o.etv) };
    }),
  },
  domain_overview: {
    key: "domain_overview", tier: 1, ttlDays: 0.9, est: 0.02, path: "/dataforseo_labs/google/domain_rank_overview/live",
    body: (t, domain) => ({ target: domain ?? t.domain, location_code: t.location_code, language_code: t.language_code }),
    shape: (r) => {
      const m = obj(obj(arr(r?.items)[0]).metrics), o = obj(m.organic), pd = obj(m.paid);
      return {
        paid: { keywords: num(pd.count), traffic: num(pd.etv), cost: num(pd.estimated_paid_traffic_cost) },
        keywords: num(o.count) ?? 0, traffic: num(o.etv) ?? 0, traffic_value: num(o.estimated_paid_traffic_cost) ?? 0,
        new: num(o.is_new) ?? 0, up: num(o.is_up) ?? 0, down: num(o.is_down) ?? 0, lost: num(o.is_lost) ?? 0,
        top3: (num(o.pos_1) ?? 0) + (num(o.pos_2_3) ?? 0), top10: (num(o.pos_1) ?? 0) + (num(o.pos_2_3) ?? 0) + (num(o.pos_4_10) ?? 0),
        buckets: BUCKETS.map((b) => ({ name: b, count: num(o[b]) ?? 0 })),
      };
    },
  },
  kw_gap: {
    key: "kw_gap", tier: 2, ttlDays: 7, est: 0.03, path: "/dataforseo_labs/google/domain_intersection/live",
    // keywords the competitor ranks in the top 20 for, with real demand, that the client doesn't rank for at all
    body: (t, competitor) => ({
      target1: competitor, target2: t.domain, location_code: t.location_code, language_code: t.language_code, intersections: false, limit: 150,
      filters: [["keyword_data.keyword_info.search_volume", ">=", 50], "and", ["first_domain_serp_element.rank_absolute", "<=", 20]],
      order_by: ["keyword_data.keyword_info.search_volume,desc"],
    }),
    shape: (r, competitor) => {
      const b = brand(competitor ?? "");
      return {
        total: num(r?.total_count) ?? 0,
        rows: arr(r?.items).map((i) => {
          const k = obj(i.keyword_data), info = obj(k.keyword_info), f = obj(i.first_domain_serp_element);
          return {
            keyword: str(k.keyword), volume: num(info.search_volume), cpc: num(info.cpc), difficulty: num(obj(k.keyword_properties).keyword_difficulty),
            intent: str(obj(k.search_intent_info).main_intent), their_position: num(f.rank_absolute), their_url: str(f.url), their_traffic: num(f.etv),
          };
        }).filter((x) => x.keyword && !(b.length > 3 && x.keyword.includes(b))), // a competitor's own brand name isn't an opportunity
      };
    },
  },
  kw_shared: {
    key: "kw_shared", tier: 2, ttlDays: 7, est: 0.03, path: "/dataforseo_labs/google/domain_intersection/live",
    body: (t, competitor) => ({
      target1: competitor, target2: t.domain, location_code: t.location_code, language_code: t.language_code, intersections: true, limit: 150,
      order_by: ["keyword_data.keyword_info.search_volume,desc"],
    }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => {
        const k = obj(i.keyword_data), info = obj(k.keyword_info), f = obj(i.first_domain_serp_element), s = obj(i.second_domain_serp_element);
        return {
          keyword: str(k.keyword), volume: num(info.search_volume), difficulty: num(obj(k.keyword_properties).keyword_difficulty),
          you: num(s.rank_absolute), you_url: str(s.url), them: num(f.rank_absolute), them_url: str(f.url),
        };
      }).filter((x) => x.keyword),
    }),
  },
  // the pages that earn each competitor its organic traffic (weekly; up to 100, the same depth as the client's own top pages)
  comp_pages: {
    key: "comp_pages", tier: 2, ttlDays: 7, est: 0.03, path: "/dataforseo_labs/google/relevant_pages/live",
    body: (t, competitor) => ({ target: competitor, location_code: t.location_code, language_code: t.language_code, limit: 100, order_by: ["metrics.organic.etv,desc"] }),
    shape: (r) => arr(r?.items).map((i) => {
      const o = obj(obj(i.metrics).organic);
      return { page: str(i.page_address), traffic: num(o.etv), keywords: num(o.count), value: num(o.estimated_paid_traffic_cost), top3: (num(o.pos_1) ?? 0) + (num(o.pos_2_3) ?? 0) };
    }).filter((x) => x.page),
  },
  // each competitor's link authority (weekly), for the side-by-side and link-building comparison
  comp_links: {
    key: "comp_links", tier: 2, ttlDays: 7, est: 0.03, path: "/backlinks/summary/live",
    body: (_t, competitor) => ({ target: competitor, include_subdomains: true, internal_list_limit: 1 }),
    shape: (r) => r && {
      rank: num(r.rank), backlinks: num(r.backlinks), referring_domains: num(r.referring_domains), spam_score: num(r.backlinks_spam_score),
      broken_backlinks: num(r.broken_backlinks), referring_ips: num(r.referring_ips),
      nofollow: num(obj(r.referring_links_attributes).nofollow), tld: obj(r.referring_links_tld), types: obj(r.referring_links_types),
      referring_main_domains: num(r.referring_main_domains),
    },
  },
  // each competitor's monthly backlink history (referring domains, new and lost links), 13 months, weekly
  comp_history: {
    key: "comp_history", tier: 2, ttlDays: 7, est: 0.03, path: "/backlinks/history/live",
    // from the first of the month 13 months back, so the stored answer's key stays the same all month
    body: (_t, competitor) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 13); return { target: competitor, date_from: d.toISOString().slice(0, 10) }; },
    shape: (r) => SPECS.history.shape(r),
  },
} satisfies Record<string, Spec>;

export interface AutoCompetitor { domain: string; shared: number | null; avg_position: number | null; keywords: number | null; traffic: number | null }
export interface TargetFull extends Target { competitors: string[]; competitors_excluded: string[]; competitor_mode: "auto" | "manual" }

/**
 * The competitors to track: only the ones chosen in "Set up competitors" (or added by hand), never hidden ones.
 * Nothing is picked automatically any more: a client with none chosen tracks none, and no competitor data is loaded.
 * (`auto` is kept in the signature for callers; it no longer adds anything.)
 */
export function pickTracked(target: TargetFull, _auto: AutoCompetitor[] = []): string[] {
  void _auto;
  const self = target.domain.toLowerCase().replace(/^www\./, "");
  const excluded = new Set(target.competitors_excluded.map((d) => d.toLowerCase()));
  return [...new Set(target.competitors.map((d) => d.toLowerCase().replace(/^www\./, "")).filter((d) => d && d !== self && !excluded.has(d)))].slice(0, MAX_TRACKED);
}
export const NOT_SET_UP = "No competitors are set up yet. Use Competitors → Set up competitors to choose them; nothing is loaded until then.";

export interface AnalysisReport { tracked: string[]; fetched: number; cached: number; cost: number; errors: string[]; stoppedByBudget: boolean }

type Overview = { keywords: number; traffic: number; traffic_value: number; new: number; up: number; down: number; lost: number; top3: number; top10: number }

/**
 * One full competitor analysis. Each call is skipped while its stored answer is still fresh (daily
 * for the overviews, weekly for the heavier lists), so running it twice in a day costs nothing.
 */
export async function runCompetitorAnalysis(ctx: Ctx, target: TargetFull, opts: { force?: boolean } = {}): Promise<AnalysisReport> {
  const rep: AnalysisReport = { tracked: [], fetched: 0, cached: 0, cost: 0, errors: [], stoppedByBudget: false };
  const today = new Date().toISOString().slice(0, 10);
  const run = async (spec: Spec, extra?: string) => {
    const r = await ensure(ctx, spec, target, { force: opts.force, extra });
    if (r.fromCache) rep.cached++; else { rep.fetched++; rep.cost += r.cost; }
    return r.data;
  };
  const guard = async <T,>(label: string, fn: () => Promise<T>): Promise<T | null> => {
    if (rep.stoppedByBudget) return null;
    try { return await fn(); } catch (e) {
      if (e instanceof BudgetError) { rep.stoppedByBudget = true; rep.errors.push(e.message); return null; }
      rep.errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
      if (e instanceof DfsError && ["auth", "payment", "config"].includes(e.kind)) rep.stoppedByBudget = true;
      return null;
    }
  };

  // nothing is loaded until competitors are chosen (Set up competitors)
  rep.tracked = pickTracked(target);
  if (!rep.tracked.length) { rep.errors.push(NOT_SET_UP); return rep; }
  // the overlap figures (shared keywords, average position) for the chosen competitors
  const auto = (await guard("discovery", () => run(COMP_SPECS.competitors_auto))) as AutoCompetitor[] | null;
  const stored = auto ?? ((await ctx.admin.from("dfs_cache").select("data").eq("client_id", ctx.clientId).eq("endpoint", "competitors_auto").order("fetched_at", { ascending: false }).limit(1).maybeSingle()).data?.data as AutoCompetitor[] | undefined) ?? [];

  // daily visibility snapshot for the client and each tracked competitor
  for (const [domain, isSelf] of [[target.domain, true] as const, ...rep.tracked.map((d) => [d, false] as const)]) {
    const o = (await guard(`overview ${domain}`, () => run(COMP_SPECS.domain_overview, domain))) as Overview | null;
    if (!o) continue;
    const shared = stored.find((a) => a.domain.toLowerCase() === domain);
    await ctx.admin.from("competitor_snapshots").upsert({
      client_id: ctx.clientId, domain, is_self: isSelf, snapshot_date: today, keywords: o.keywords, traffic: o.traffic, traffic_value: o.traffic_value,
      top3: o.top3, top10: o.top10, new_kw: o.new, up_kw: o.up, down_kw: o.down, lost_kw: o.lost,
      shared_keywords: shared?.shared ?? null, avg_position: shared?.avg_position ?? null,
    }, { onConflict: "client_id,domain,snapshot_date" });
  }
  // weekly heavier lists, one pair per tracked competitor
  for (const d of rep.tracked) {
    await guard(`gap ${d}`, () => run(COMP_SPECS.kw_gap, d));
    await guard(`shared ${d}`, () => run(COMP_SPECS.kw_shared, d));
    await guard(`pages ${d}`, () => run(COMP_SPECS.comp_pages, d));
    await guard(`links ${d}`, () => run(COMP_SPECS.comp_links, d));
  }
  return rep;
}

/* ------------------------------------------------------------------ reading (no API calls) */
export interface SnapshotRow { domain: string; is_self: boolean; snapshot_date: string; keywords: number | null; traffic: number | null; traffic_value: number | null; top3: number | null; top10: number | null; shared_keywords: number | null; avg_position: number | null }
export interface Threat { domain: string; kind: "rising" | "overtaking"; keywordsFrom: number; keywordsTo: number; trafficFrom: number; trafficTo: number; days: number }

/** Competitors whose estimated visibility grew fast over the stored history (at least 5 days apart). */
export function detectThreats(snaps: SnapshotRow[]): Threat[] {
  const by = new Map<string, SnapshotRow[]>();
  for (const s of snaps) by.set(s.domain, [...(by.get(s.domain) ?? []), s]);
  const self = [...by.values()].find((l) => l[0].is_self)?.sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
  const out: Threat[] = [];
  for (const [domain, list] of by) {
    if (list[0].is_self) continue;
    const l = [...list].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
    const first = l[0], last = l.at(-1)!;
    const days = (Date.parse(last.snapshot_date) - Date.parse(first.snapshot_date)) / 86_400_000;
    if (days < 5) continue;
    const kf = first.keywords ?? 0, kt = last.keywords ?? 0, tf = first.traffic ?? 0, tt = last.traffic ?? 0;
    const mine = self?.at(-1)?.keywords ?? 0, mineThen = self?.find((s) => s.snapshot_date >= first.snapshot_date)?.keywords ?? mine;
    if (kt > mine && kf <= mineThen && kt - kf >= 10) out.push({ domain, kind: "overtaking", keywordsFrom: kf, keywordsTo: kt, trafficFrom: tf, trafficTo: tt, days });
    else if (kt - kf >= 20 && kt >= kf * 1.2) out.push({ domain, kind: "rising", keywordsFrom: kf, keywordsTo: kt, trafficFrom: tf, trafficTo: tt, days });
  }
  return out.sort((a, b) => (b.keywordsTo - b.keywordsFrom) - (a.keywordsTo - a.keywordsFrom));
}

export interface CompetitorData {
  target: TargetFull | null;
  auto: { data: AutoCompetitor[]; fetchedAt: string } | null;
  tracked: string[];
  snapshots: SnapshotRow[];
  gaps: { competitor: string; total: number; rows: Row[]; fetchedAt: string }[];
  shared: { competitor: string; total: number; rows: Row[]; fetchedAt: string }[];
  pages: { competitor: string; rows: Row[]; fetchedAt: string }[];
  links: { competitor: string; data: { rank: number | null; backlinks: number | null; referring_domains: number | null; spam_score: number | null; broken_backlinks: number | null; referring_ips: number | null }; fetchedAt: string }[];
  latestAt: string | null;
  threats: Threat[];
}

/** The stored target and configured competitors, without fetching their analytics. */
async function readCompetitorTarget(supabase: SupabaseClient, clientId: string) {
  const { data } = await supabase.from("research_targets")
    .select("domain, location_code, language_code, competitors, competitors_excluded, competitor_mode")
    .eq("client_id", clientId).maybeSingle();
  return data as TargetFull | null;
}

export const loadCompetitorTarget = cache(readCompetitorTarget);

type CompetitorOverview = Pick<CompetitorData, "snapshots" | "threats" | "latestAt">;

function competitorOverview(snapshots: SnapshotRow[], tracked: Set<string>): CompetitorOverview {
  const visible = snapshots.filter((s) => s.is_self || tracked.has(s.domain.toLowerCase().replace(/^www\./, "")));
  return { snapshots: visible, threats: detectThreats(visible), latestAt: visible.at(-1)?.snapshot_date ?? null };
}

const loadCompetitorSnapshots = cache(async (supabase: SupabaseClient, clientId: string) => {
  const { data } = await supabase.from("competitor_snapshots")
    .select("domain, is_self, snapshot_date, keywords, traffic, traffic_value, top3, top10, shared_keywords, avg_position")
    .eq("client_id", clientId).order("snapshot_date").limit(3000);
  return (data ?? []) as SnapshotRow[];
});

export async function loadCompetitorOverview(supabase: SupabaseClient, clientId: string): Promise<CompetitorOverview> {
  const [target, snapshots] = await Promise.all([
    loadCompetitorTarget(supabase, clientId),
    loadCompetitorSnapshots(supabase, clientId),
  ]);
  return competitorOverview(snapshots, new Set(target ? pickTracked(target) : []));
}

/** Everything the Competitors tab, Overview and reports show, from storage only. */
export async function loadCompetitors(supabase: SupabaseClient, clientId: string, freshTarget = false): Promise<CompetitorData> {
  const [target, { data: cache }, snaps] = await Promise.all([
    (freshTarget ? readCompetitorTarget : loadCompetitorTarget)(supabase, clientId),
    supabase.from("dfs_cache").select("endpoint, data, params, fetched_at").eq("client_id", clientId).in("endpoint", ["competitors_auto", "kw_gap", "kw_shared", "comp_pages", "comp_links"]).order("fetched_at", { ascending: false }).limit(120),
    loadCompetitorSnapshots(supabase, clientId),
  ]);
  const rows = cache ?? [];
  const autoRow = rows.find((r) => r.endpoint === "competitors_auto");
  const own = target?.domain.toLowerCase();
  const auto = autoRow ? { data: (autoRow.data as AutoCompetitor[]).filter((a) => a.domain.toLowerCase() !== own), fetchedAt: autoRow.fetched_at as string } : null;
  const list = (endpoint: string) => {
    const seen = new Set<string>();
    return rows.filter((r) => r.endpoint === endpoint).flatMap((r) => {
      const d = String((r.params as Json).target1 ?? "");
      if (!d || seen.has(d)) return [];
      seen.add(d);
      const data = r.data as { total: number; rows: Row[] };
      return [{ competitor: d, total: data.total, rows: data.rows, fetchedAt: r.fetched_at as string }];
    });
  };
  // removed competitors (competitors_excluded) stay hidden everywhere: their stored history isn't shown
  const gone = new Set((target?.competitors_excluded ?? []).map((d) => d.toLowerCase().replace(/^www\./, "")));
  const isGone = (d: string) => gone.has(d.toLowerCase().replace(/^www\./, ""));
  const tracked = target ? pickTracked(target) : [];
  // only the chosen competitors are shown; data stored for sites that were picked automatically before stays hidden
  const keep = new Set(tracked);
  const wasAuto = new Set((auto?.data ?? []).map((a) => a.domain.toLowerCase().replace(/^www\./, "")));
  const shown = (d: string) => { const x = d.toLowerCase().replace(/^www\./, ""); return keep.has(x) || (!wasAuto.has(x) && !isGone(x)); };
  const { snapshots, threats, latestAt } = competitorOverview(snaps, keep);
  const byCompetitor = (endpoint: string) => {
    const seen = new Set<string>();
    return rows.filter((r) => r.endpoint === endpoint && r.data).flatMap((r) => {
      const d = String((r.params as Json).competitor ?? (r.params as Json).target ?? "");
      if (!d || seen.has(d)) return [];
      seen.add(d);
      return [{ competitor: d, data: r.data, fetchedAt: r.fetched_at as string }];
    });
  };
  return {
    // kw_gap keeps on-demand gaps ("Find content gaps" for any site) as well as the chosen competitors' gaps
    target, auto, tracked, snapshots, gaps: list("kw_gap").filter((g) => shown(g.competitor)), shared: list("kw_shared").filter((g) => keep.has(g.competitor.toLowerCase().replace(/^www\./, ""))), latestAt, threats,
    pages: byCompetitor("comp_pages").filter((x) => keep.has(x.competitor.toLowerCase().replace(/^www\./, ""))).map((x) => ({ competitor: x.competitor, rows: x.data as Row[], fetchedAt: x.fetchedAt })),
    links: byCompetitor("comp_links").filter((x) => keep.has(x.competitor.toLowerCase().replace(/^www\./, ""))) as CompetitorData["links"],
  };
}

/* ------------------------------------------------------------------ extras: rank history, link growth, content mix */
export const EXTRAS_MAX = 3;
export const extrasEstimate = (n: number) => Number((n * (COMP_SPECS.comp_history.est + COMP_SPECS.comp_pages.est) + SPECS.history.est).toFixed(2));

/**
 * Link history for each tracked competitor (max 3) and the client, and the competitors' top pages.
 * Each call is skipped while its stored answer is fresh (a week; the client's own history 60 days).
 */
export async function refreshCompetitorExtras(ctx: Ctx, target: Target, tracked: string[], force = false): Promise<{ fetched: number; cost: number; errors: string[]; stoppedByBudget: boolean }> {
  const rep = { fetched: 0, cost: 0, errors: [] as string[], stoppedByBudget: false };
  const jobs: [Spec, string | undefined][] = [[SPECS.history, undefined], ...tracked.slice(0, EXTRAS_MAX).flatMap((d) => [[COMP_SPECS.comp_history, d], [COMP_SPECS.comp_pages, d]] as [Spec, string][])];
  for (const [spec, extra] of jobs) {
    try {
      const r = await ensure(ctx, spec, target, { force, extra });
      if (!r.fromCache) { rep.fetched++; rep.cost += r.cost; }
    } catch (e) {
      if (e instanceof BudgetError) { rep.stoppedByBudget = true; rep.errors.push(e.message); break; }
      rep.errors.push(`${spec.key} ${extra ?? ""}: ${e instanceof Error ? e.message : "failed"}`);
      if (e instanceof DfsError && ["auth", "payment", "config"].includes(e.kind)) break;
    }
  }
  return rep;
}

export interface LinkMonth { date: string; referring_domains: number | null; backlinks: number | null; new_domains: number | null; lost_domains: number | null; new_backlinks: number | null; lost_backlinks: number | null }
/** avg = average position where the site is in the top 10; ranked/avgRanked = the client's own positions up to 100 */
export interface RankPoint { date: string; domain: string; avg: number | null; top10: number; checks: number; ranked: number; avgRanked: number | null }
export type PageType = "service" | "location" | "guide" | "pricing" | "other";
export interface ContentRow { domain: string; own: boolean; pages: number; traffic: number; keywords: number; topPage: string | null; topTraffic: number | null; types: Record<PageType, number>; fetchedAt: string | null }
export interface CompetitorExtras {
  rankTrend: RankPoint[];
  links: { domain: string; own: boolean; months: LinkMonth[]; fetchedAt: string }[];
  content: ContentRow[];
}

const STATES = "al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc";
const LOCATION = new RegExp(`/(locations?|areas?|service-areas?|cities|near-me|stores?)/|-(${STATES})(/|$)|/[a-z-]+-(${STATES})/|houston|dallas|austin|san-antonio|katy|sugar-land|pearland|the-woodlands|cypress`);
/** A page's type from its address: pricing, guide/blog, location, service/product, or other (home, about, contact...). */
export function pageType(url: string): PageType {
  let path = url.toLowerCase();
  try { path = new URL(/^https?:/.test(url) ? url : `https://${url}`).pathname.toLowerCase(); } catch { /* keep the raw text */ }
  if (/cost|price|pricing|how-much|quote/.test(path)) return "pricing";
  if (/\/(blog|news|articles?|guides?|resources|learn|insights|faq|tips|ideas|news-press)\/|\/(what|how|why|when|which|best|top|guide|can|do|does|is|are)-/.test(path)) return "guide";
  if (LOCATION.test(path)) return "location";
  if (/\/(services?|products?|signs?|signage|categories|solutions|led|neon|billboards?|displays?|lighting|wraps?|banners?|install|repair|custom)/.test(path)) return "service";
  return "other";
}

const host = (d: string | null | undefined) => (d ?? "").toLowerCase().replace(/^www\./, "");
const onDomain = (d: string | null | undefined, site: string) => { const x = host(d); return !!x && (x === site || x.endsWith(`.${site}`)); };

/** Rank history (from the stored top 10 of every rank check), link history and the content mix, from storage only. */
export async function loadCompetitorExtras(supabase: SupabaseClient, clientId: string, self: string, tracked: string[]): Promise<CompetitorExtras> {
  const site = host(self);
  const domains = [site, ...tracked.slice(0, EXTRAS_MAX).map(host)];
  const [{ data: checks }, { data: cache }] = await Promise.all([
    supabase.from("rank_checks").select("checked_on, position, top").eq("client_id", clientId).order("checked_on").limit(5000),
    supabase.from("dfs_cache").select("endpoint, params, data, fetched_at").eq("client_id", clientId).in("endpoint", ["history", "comp_history", "comp_pages", "relevant_pages"]).order("fetched_at", { ascending: false }).limit(60),
  ]);
  // average position on the client's tracked keywords where each site is in the top 10 (the depth stored for other sites)
  const byDate = new Map<string, { position: number | null; top: { position: number; domain: string | null }[] }[]>();
  for (const c of checks ?? []) byDate.set(c.checked_on as string, [...(byDate.get(c.checked_on as string) ?? []), { position: c.position as number | null, top: (c.top ?? []) as { position: number; domain: string | null }[] }]);
  const rankTrend: RankPoint[] = [];
  for (const [date, list] of byDate) {
    for (const d of domains) {
      const pos = list.map((c) => (d === site ? (c.position != null && c.position <= 10 ? c.position : null) : (c.top.find((t) => onDomain(t.domain, d))?.position ?? null))).filter((p): p is number => p != null);
      const all = d === site ? list.map((c) => c.position).filter((p): p is number => p != null) : pos;
      const mean = (l: number[]) => (l.length ? Number((l.reduce((a, b) => a + b, 0) / l.length).toFixed(1)) : null);
      rankTrend.push({ date, domain: d, avg: mean(pos), top10: pos.length, checks: list.length, ranked: all.length, avgRanked: mean(all) });
    }
  }
  const rows = cache ?? [];
  const firstFor = (endpoint: string, d: string) => rows.find((r) => r.endpoint === endpoint && host(String((r.params as Json).competitor ?? (r.params as Json).target ?? "")) === d);
  const links = domains.flatMap((d) => {
    const r = d === site ? rows.find((x) => x.endpoint === "history") : firstFor("comp_history", d);
    return r && Array.isArray(r.data) ? [{ domain: d, own: d === site, months: (r.data as LinkMonth[]).filter((m) => m.date).slice(-13), fetchedAt: r.fetched_at as string }] : [];
  });
  const content = domains.flatMap((d): ContentRow[] => {
    const r = d === site ? rows.find((x) => x.endpoint === "relevant_pages") : firstFor("comp_pages", d);
    if (!r || !Array.isArray(r.data)) return [];
    const pages = (r.data as { page: string | null; traffic: number | null; keywords: number | null }[]).filter((p) => p.page);
    const types: Record<PageType, number> = { service: 0, location: 0, guide: 0, pricing: 0, other: 0 };
    for (const p of pages) types[pageType(p.page!)]++;
    const top = [...pages].sort((a, b) => (b.traffic ?? 0) - (a.traffic ?? 0))[0];
    return [{
      domain: d, own: d === site, pages: pages.length, traffic: Math.round(pages.reduce((a, p) => a + (p.traffic ?? 0), 0)), keywords: pages.reduce((a, p) => a + (p.keywords ?? 0), 0),
      topPage: top?.page ?? null, topTraffic: top?.traffic == null ? null : Math.round(top.traffic), types, fetchedAt: r.fetched_at as string,
    }];
  });
  return { rankTrend: rankTrend.sort((a, b) => a.date.localeCompare(b.date)), links, content };
}

export { hostOf };
