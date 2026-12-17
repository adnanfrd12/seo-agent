import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { aiName, AI_SOURCES } from "@/lib/ga4x/model";
import { pagedRows } from "@/lib/db/paged";
import type { AivContext } from "./context";
import { ENGINE } from "./engines";
import { registrableDomain } from "./extract";
import {
  brandStats, dayList, domainStats, fanoutStats, gaps, kpis, series, weekOf,
  type BrandRow, type BrandStat, type CiteRow, type DomainStat, type FanRow, type Kpis, type RunRow,
} from "./metrics";

export interface ReportFilters { tracker: string | null; engine: string | null; days: 7 | 30 | 90 | 180; topic: string | null; tag: string | null; list: string | null; region: string | null }
export interface FilterOptions { topics: { id: string; name: string }[]; tags: { id: string; name: string }[]; lists: { id: string; name: string }[]; regions: string[] }
export { RANGES } from "./ranges";

export interface PromptRow {
  id: string; text: string; trackerId: string; aiVolume: number | null; googleVolume: number | null; runs: number; visibility: number; position: number | null;
  sentiment: number | null; citations: number; perEngine: Record<string, number | null>; costPerRun: number; every: number | null;
  history: { engine: string; at: string; position: number | null; detected: boolean; cost: number }[];
  /** engines whose newest run of this prompt did not give an answer: failed (with the reason) or still waiting */
  outcome?: Record<string, { status: "failed" | "waiting" | "not_shown"; reason: string | null }>;
}
export interface UrlRow { url: string; title: string | null; domain: string; prompts: number; brands: string[]; engines: string[]; names: boolean; links: boolean; citations: number }
export interface TrafficRow { source: string; engine: string | null; sessions: number; users: number; engaged: number; keyEvents: number }

/** One tracked prompt and the searches engines ran for it (never the prompt itself). */
export interface PromptSearches {
  id: string; prompt: string; engines: number; searches: number; different: number; last: string;
  runs: { engine: string; date: string; detected: boolean; queries: string[] }[];
  /** engines that answered this prompt but do not report their searches */
  silent: string[];
}

export interface ReportData {
  meta: { tracker: string | null; trackerName: string; engines: number; enginesTotal: number; prompts: number; snapshots: number; answers: number; updated: string | null; ownName: string; ownDomain: string | null;
    /** prompts where Google showed no AI answer (AI Overview or AI Mode) in this period: listed apart, never counted as "not named" */
    notShown: { prompts: number; answers: number; byEngine: Record<string, number> } };
  options: FilterOptions;
  days: string[];
  kpis: Kpis; prev: Kpis;
  /** brand series for every KPI, then the top competitors for the metrics that have a per-brand value */
  seriesKpi: Record<string, (number | null)[]>;
  seriesBrands: { name: string; isOwn: boolean; series: Record<string, (number | null)[]> }[];
  /** the same KPIs per calendar month of the period ("Sep 2026"), for the month to month chart; null for a month with no run */
  months: string[];
  monthKpi: Record<string, (number | null)[]>;
  monthBrands: { name: string; isOwn: boolean; series: Record<string, (number | null)[]> }[];
  byEngine: Record<string, { engine: string; value: number | null }[]>;
  prompts: PromptRow[];
  brands: (BrandStat & { status: "you" | "confirmed" | "suggested" | "ignored" })[];
  gaps: { prompt: string; engine: string; competitors: string[] }[];
  bubbles: { name: string; x: number; y: number; z: number; me: boolean }[];
  domains: DomainStat[]; urls: UrlRow[]; citationsByDay: { date: string; [k: string]: string | number }[]; topDomains: string[]; typeMix: { type: string; count: number }[];
  citeTotals: { total: number; urls: number; domains: number; brands: number; rate: number; ownedShare: number };
  sentiment: { byBrand: { brand: string; engine: string; score: number | null; positive: number; neutral: number; negative: number; mentions: number }[]; split: { positive: number; neutral: number; negative: number }; positive: { phrase: string; count: number }[]; negative: { phrase: string; count: number }[]; byDay: { date: string; [k: string]: string | number | null }[] };
  fanouts: ReturnType<typeof fanoutStats> & { weekly: { week: string; [k: string]: string | number }[]; table: { query: string; fanouts: number; detection: number; rank: number | null }[]; byPrompt: PromptSearches[]; probed: { domain: string; owned: boolean; appearances: number; engines: string[] }[] };
  traffic: { connected: boolean; sessions: number; share: number; users: number; engaged: number; keyEvents: number; rows: TrafficRow[]; byDay: { date: string; [k: string]: string | number }[]; allSessions: number };
  recs: { priority: "High" | "Medium" | "Low"; what: string; why: string; href: string; label: string }[];
}

const CHUNK = 250;
async function inChunks<T>(admin: SupabaseClient, table: string, cols: string, ids: string[]): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
  // each chunk is read page by page: one run can carry dozens of citations, so 250 runs pass 1,000 rows easily
  const out = await Promise.all(parts.map(async (p) => {
    const { data, error } = await pagedRows<T>((from, to) => admin.from(table).select(cols).in("run_id", p).order("id").range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: unknown }>, 200_000);
    if (error) throw error;
    return data;
  }));
  return out.flat();
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Everything the report shows for the filters in force: one load, one set of numbers for every section. */
export async function loadReport(ctx: AivContext, f: ReportFilters, trackers: { id: string; name: string; engines: string[]; days: number | null }[]): Promise<ReportData> {
  const { admin, brand, client } = ctx;
  const today = new Date();
  const to = iso(today);
  const from = iso(new Date(today.getTime() - (f.days - 1) * 864e5));
  const prevFrom = iso(new Date(today.getTime() - (2 * f.days - 1) * 864e5));
  const tracker = trackers.find((t) => t.id === f.tracker) ?? null;
  const trafficP = loadTraffic(ctx, from, to, dayList(from, to));

  // the prompt, list and region filters of the header: each narrows the set of prompts or trackers the runs may come from.
  // Only answered rows count (not "not shown", never a stored error); every read pages past the 1,000-row cap.
  type Q = PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>;
  const runQuery = (cols: string, outcome: "answered" | "not_shown") => (from: number, to: number) => {
    let q = admin.from("aiv_runs").select(cols).eq("brand_id", brand.id).is("error", null).eq("outcome", outcome).gte("run_at", `${prevFrom}T00:00:00Z`);
    if (tracker) q = q.eq("tracker_id", tracker.id);
    if (f.engine) q = q.eq("engine", f.engine);
    return q.order("run_at", { ascending: false }).order("id").range(from, to) as unknown as Q;
  };
  const all_ = <T,>(build: (from: number, to: number) => Q) => pagedRows(build as never, 200_000) as Promise<{ data: T[]; error: unknown }>;
  const [{ data: topicRows }, { data: tagRows }, { data: listRows }, { data: ptRows }, { data: liRows }, { data: trRows }, { data: compRows }, { data: runData, error: runErr }, { data: promptData }, { count: snapCount }, { data: notShownRows }] = await Promise.all([
    admin.from("aiv_topics").select("id, name").eq("brand_id", brand.id).order("name"),
    admin.from("aiv_tags").select("id, name").eq("brand_id", brand.id).order("name"),
    admin.from("aiv_prompt_lists").select("id, name").eq("client_id", client.id).is("deleted_at", null).order("name"),
    all_<{ prompt_id: string; tag_id: string }>((a, b) => admin.from("aiv_prompt_tags").select("prompt_id, tag_id").eq("client_id", client.id).order("prompt_id").order("tag_id").range(a, b) as unknown as Q),
    all_<{ id: string; list_id: string }>((a, b) => admin.from("aiv_prompt_list_items").select("id, list_id").eq("client_id", client.id).order("id").range(a, b) as unknown as Q),
    admin.from("aiv_trackers").select("id, country, location").eq("brand_id", brand.id).is("deleted_at", null),
    admin.from("aiv_competitors").select("name, is_confirmed, is_ignored").eq("brand_id", brand.id).limit(5000),
    all_<Record<string, unknown>>(runQuery("id, prompt_id, tracker_id, engine, run_at, batch_id, detected, mention_count, position, in_top3, owned_citation, sentiment, sentiment_keywords, searched, cost", "answered")),
    all_<{ id: string; text: string; tracker_id: string; ai_volume: number | null; search_volume: number | null; topic_id: string | null; list_item_id: string | null }>((a, b) => admin.from("aiv_prompts").select("id, text, tracker_id, ai_volume, search_volume, topic_id, list_item_id").eq("brand_id", brand.id).is("deleted_at", null).order("id").range(a, b) as unknown as Q),
    admin.from("aiv_snapshots").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).gte("started_at", `${from}T00:00:00Z`),
    all_<{ prompt_id: string; tracker_id: string; engine: string; run_at: string }>(runQuery("id, prompt_id, tracker_id, engine, run_at", "not_shown")),
  ]);
  if (runErr) throw runErr;
  const regionOf = (t: { country: string; location: string | null }) => t.location?.trim() || (new Intl.DisplayNames(["en"], { type: "region" }).of(t.country.toUpperCase()) ?? t.country);
  const regionByTracker = new Map((trRows ?? []).map((t) => [t.id, regionOf(t)]));
  const options: FilterOptions = { topics: topicRows ?? [], tags: tagRows ?? [], lists: listRows ?? [], regions: [...new Set(regionByTracker.values())].sort() };
  type RunFull = RunRow & { tracker_id: string; sentiment_keywords: { phrase: string; tone: string }[] };
  const allRuns = (runData ?? []).map((r) => ({ ...r, cost: Number(r.cost) })) as unknown as RunFull[];
  const allowed = (() => {
    if (!f.topic && !f.tag && !f.list) return null;
    const ok = new Set<string>();
    const tagged = new Set((ptRows ?? []).filter((x) => x.tag_id === f.tag).map((x) => x.prompt_id));
    const inList = new Set((liRows ?? []).filter((x) => x.list_id === f.list).map((x) => x.id));
    for (const p of promptData ?? []) {
      if (f.topic && p.topic_id !== f.topic) continue;
      if (f.tag && !tagged.has(p.id)) continue;
      if (f.list && !(p.list_item_id && inList.has(p.list_item_id))) continue;
      ok.add(p.id);
    }
    return ok;
  })();
  const regionOk = (trackerId: string) => !f.region || regionByTracker.get(trackerId) === f.region;
  const keep = (r: { prompt_id: string; tracker_id: string }) => (!allowed || allowed.has(r.prompt_id)) && regionOk(r.tracker_id);
  const all = allRuns.filter(keep);
  const cur = all.filter((r) => r.run_at.slice(0, 10) >= from);
  const prevRuns = all.filter((r) => r.run_at.slice(0, 10) < from);
  const shownNot = (notShownRows ?? []).filter((r) => keep(r) && r.run_at.slice(0, 10) >= from);
  const notShownBy: Record<string, number> = {};
  for (const r of shownNot) notShownBy[r.engine] = (notShownBy[r.engine] ?? 0) + 1;

  const ids = all.map((r) => r.id);
  const [brandsAll, citesAll, fansAll] = ids.length ? await Promise.all([
    inChunks<BrandRow>(admin, "aiv_run_brands", "run_id, brand_name, domain, position, mention_count, is_own, sentiment", ids),
    inChunks<CiteRow>(admin, "aiv_run_citations", "run_id, url, canonical_url, domain, title, is_owned, near_brand_mention", ids),
    inChunks<FanRow>(admin, "aiv_run_fanouts", "run_id, query, probed_domain", ids),
  ]) : [[], [], []] as [BrandRow[], CiteRow[], FanRow[]];

  const curIds = new Set(cur.map((r) => r.id));
  const brands = brandsAll.filter((b) => curIds.has(b.run_id));
  const cites = citesAll.filter((c) => curIds.has(c.run_id));
  const fans = fansAll.filter((x) => curIds.has(x.run_id));
  const days = dayList(from, to);
  const k = kpis(cur, brands, cites), pk = kpis(prevRuns, brandsAll, citesAll);

  // brand series for every KPI; competitors for the metrics a brand has
  const stats = brandStats(cur, brands, cites, brand.brand_name);
  const compMap = new Map((compRows ?? []).map((c) => [c.name.toLowerCase(), c]));
  const statusOf = (b: BrandStat): "you" | "confirmed" | "suggested" | "ignored" => {
    if (b.isOwn) return "you";
    const c = compMap.get(b.name.toLowerCase());
    return c?.is_ignored ? "ignored" : c?.is_confirmed ? "confirmed" : "suggested";
  };
  const keys = Object.keys(k) as (keyof Kpis)[];
  const seriesKpi: Record<string, (number | null)[]> = {};
  for (const key of keys) seriesKpi[key] = series(cur, brands, cites, key, days);
  const PER_BRAND = ["visibility", "detection", "top3", "position", "mentions", "sov"] as const;
  const byDayRuns = new Map<string, RunFull[]>();
  for (const r of cur) { const d = r.run_at.slice(0, 10); const l = byDayRuns.get(d) ?? []; l.push(r); byDayRuns.set(d, l); }
  const seriesBrands = stats.slice(0, 21).map((s) => {
    const out: Record<string, (number | null)[]> = Object.fromEntries(PER_BRAND.map((m) => [m, []]));
    days.forEach((_, i) => {
      const win = days.slice(Math.max(0, i - 6), i + 1).flatMap((d) => byDayRuns.get(d) ?? []);
      const st = win.length ? brandStats(win, brands, cites, brand.brand_name).find((x) => (s.isOwn ? x.isOwn : x.name.toLowerCase() === s.name.toLowerCase())) : null;
      for (const m of PER_BRAND) (out[m] as (number | null)[]).push(!win.length ? null : m === "visibility" ? st?.visibility ?? 0 : m === "detection" ? st?.visibility ?? 0 : m === "top3" ? st?.top3 ?? 0 : m === "position" ? st?.position ?? null : m === "mentions" ? st?.mentions ?? 0 : st?.sov ?? 0);
    });
    return { name: s.name, isOwn: s.isOwn, series: out };
  });

  // month to month: every KPI and every brand's value over all runs of each calendar month in the period
  const monthKeys = [...new Set(days.map((d) => d.slice(0, 7)))];
  const byMonthRuns = new Map<string, RunFull[]>();
  for (const r of cur) { const m = r.run_at.slice(0, 7); const l = byMonthRuns.get(m) ?? []; l.push(r); byMonthRuns.set(m, l); }
  const monthKpi: Record<string, (number | null)[]> = Object.fromEntries(keys.map((key) => [key, []]));
  const monthStats = monthKeys.map((m) => {
    const runs = byMonthRuns.get(m) ?? [];
    const kk = runs.length ? kpis(runs, brands, cites) : null;
    for (const key of keys) monthKpi[key].push(kk?.[key] == null ? null : Number(kk[key]));
    return runs.length ? brandStats(runs, brands, cites, brand.brand_name) : null;
  });
  const monthBrands = stats.slice(0, 21).map((s) => {
    const out: Record<string, (number | null)[]> = Object.fromEntries(PER_BRAND.map((m) => [m, []]));
    monthStats.forEach((ms) => {
      const st = ms ? ms.find((x) => (s.isOwn ? x.isOwn : x.name.toLowerCase() === s.name.toLowerCase())) : null;
      for (const m of PER_BRAND) (out[m] as (number | null)[]).push(!ms ? null : m === "visibility" ? st?.visibility ?? 0 : m === "detection" ? st?.visibility ?? 0 : m === "top3" ? st?.top3 ?? 0 : m === "position" ? st?.position ?? null : m === "mentions" ? st?.mentions ?? 0 : st?.sov ?? 0);
    });
    return { name: s.name, isOwn: s.isOwn, series: out };
  });
  const months = monthKeys.map((m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }));

  const engineKeys = [...new Set(cur.map((r) => r.engine))];
  const byEngine: ReportData["byEngine"] = {};
  for (const key of keys) {
    byEngine[key] = engineKeys.map((e) => {
      const rs = cur.filter((r) => r.engine === e);
      const ids2 = new Set(rs.map((r) => r.id));
      const v = kpis(rs, brands.filter((b) => ids2.has(b.run_id)), cites.filter((c) => ids2.has(c.run_id)))[key];
      return { engine: e, value: v == null ? null : Number(v) };
    });
  }

  // prompts
  const promptMap = new Map((promptData ?? []).map((p) => [p.id, p]));
  const perPrompt = new Map<string, RunFull[]>();
  for (const r of cur) { const l = perPrompt.get(r.prompt_id) ?? []; l.push(r); perPrompt.set(r.prompt_id, l); }
  const citeByRun = new Map<string, number>(); for (const c of cites) citeByRun.set(c.run_id, (citeByRun.get(c.run_id) ?? 0) + 1);
  const brandByRun = new Map<string, BrandRow[]>(); for (const b of brands) { const l = brandByRun.get(b.run_id) ?? []; l.push(b); brandByRun.set(b.run_id, l); }
  const tr = new Map(trackers.map((t) => [t.id, t]));
  const prompts: PromptRow[] = [...promptMap.values()].filter((p) => (!tracker || p.tracker_id === tracker.id) && (!allowed || allowed.has(p.id)) && regionOk(p.tracker_id)).map((p) => {
    const rs = perPrompt.get(p.id) ?? [];
    const named = rs.filter((r) => r.detected && r.position != null);
    const own = rs.flatMap((r) => (brandByRun.get(r.id) ?? []).filter((b) => b.is_own && b.sentiment));
    const perEngine: Record<string, number | null> = {};
    for (const e of engineKeys) {
      const er = rs.filter((r) => r.engine === e && r.detected && r.position != null);
      perEngine[e] = er.length ? er.reduce((s, r) => s + r.position!, 0) / er.length : null;
    }
    const t = tr.get(p.tracker_id);
    const per = (t?.engines ?? []).reduce((s, e) => s + (ctx.engines.find((x) => x.key === e && x.connected)?.price ?? 0), 0);
    return {
      id: p.id, text: p.text, trackerId: p.tracker_id, aiVolume: p.ai_volume, googleVolume: p.search_volume, runs: rs.length,
      visibility: rs.length ? (rs.filter((r) => r.detected).length / rs.length) * 100 : 0,
      position: named.length ? named.reduce((s, r) => s + r.position!, 0) / named.length : null,
      sentiment: own.length ? (own.filter((b) => b.sentiment === "positive").length / own.length) * 100 : null,
      citations: rs.reduce((s, r) => s + (citeByRun.get(r.id) ?? 0), 0), perEngine, costPerRun: per, every: t?.days ?? null,
      history: rs.slice(0, 60).map((r) => ({ engine: r.engine, at: r.run_at, position: r.position, detected: r.detected, cost: r.cost })),
    };
  });

  // competitors
  const compDomains = new Set<string>(stats.filter((s) => !s.isOwn && s.domain).map((s) => registrableDomain(s.domain!)).filter((d): d is string => !!d));
  const ownDomain = brand.domain ? registrableDomain(brand.domain) : null;
  const gapRows = gaps(cur, brands, new Map([...promptMap].map(([id, p]) => [id, p.text]))).slice(0, 200);
  const bubbles = stats.filter((s) => s.runs > 0 && statusOf(s) !== "ignored").slice(0, 25).map((s) => ({ name: s.name, x: s.visibility, y: s.position ?? 0, z: s.mentions, me: s.isOwn })).filter((b) => b.y > 0);

  // citations
  const domains = domainStats(cites, cur, brands, ownDomain, compDomains);
  const byUrl = new Map<string, { row: UrlRow; prompts: Set<string> }>();
  // what happened to the prompts that have no answer: the unfinished and failed jobs of each tracker's newest run
  {
    const { data: snaps } = await admin.from("aiv_snapshots").select("id, tracker_id").eq("brand_id", brand.id).order("started_at", { ascending: false }).limit(40);
    const newest = new Map<string, string>();
    for (const x of snaps ?? []) if (!newest.has(x.tracker_id)) newest.set(x.tracker_id, x.id);
    const sids = [...newest.entries()].filter(([t]) => !tracker || t === tracker.id).map(([, id]) => id);
    const byId = new Map(prompts.map((p) => [p.id, p]));
    for (let from0 = 0; sids.length && from0 < 100_000; from0 += 1000) {
      const { data: js } = await admin.from("aiv_jobs").select("engine, status, last_error, payload").in("snapshot_id", sids).eq("kind", "tracker_answer").in("status", ["queued", "running", "dead", "failed"]).order("id").range(from0, from0 + 999);
      for (const j of js ?? []) {
        const row = byId.get(String((j.payload as { prompt_id?: string })?.prompt_id));
        if (!row || !j.engine || row.perEngine[j.engine] != null) continue;
        const waiting = j.status === "queued" || j.status === "running";
        row.outcome = { ...(row.outcome ?? {}), [j.engine]: { status: waiting ? "waiting" : "failed", reason: waiting ? null : (j.last_error ?? "No reason was stored.").slice(0, 200) } };
      }
      if ((js?.length ?? 0) < 1000) break;
    }
  }
  {
    // Google showed no AI answer for this prompt: its own mark, never "not named"
    const byId = new Map(prompts.map((p) => [p.id, p]));
    for (const r of shownNot) {
      const row = byId.get(r.prompt_id);
      if (!row || row.perEngine[r.engine] != null || row.outcome?.[r.engine]) continue;
      row.outcome = { ...(row.outcome ?? {}), [r.engine]: { status: "not_shown", reason: "Google showed no AI answer for this search." } };
    }
  }
  const runById = new Map(cur.map((r) => [r.id, r]));
  for (const c of cites) {
    const r = runById.get(c.run_id); if (!r) continue;
    const e = byUrl.get(c.canonical_url) ?? { row: { url: c.canonical_url, title: c.title, domain: c.domain, prompts: 0, brands: [], engines: [], names: false, links: false, citations: 0 }, prompts: new Set<string>() };
    e.row.citations++; e.prompts.add(r.prompt_id); if (!e.row.engines.includes(r.engine)) e.row.engines.push(r.engine);
    if (c.near_brand_mention) e.row.names = true; if (c.is_owned) e.row.links = true; if (!e.row.title && c.title) e.row.title = c.title;
    for (const b of brandByRun.get(c.run_id) ?? []) if (!e.row.brands.includes(b.brand_name) && e.row.brands.length < 5) e.row.brands.push(b.brand_name);
    byUrl.set(c.canonical_url, e);
  }
  const urls = [...byUrl.values()].map((e) => ({ ...e.row, prompts: e.prompts.size })).sort((a, b) => b.citations - a.citations).slice(0, 1500);
  const topDomains = domains.slice(0, 5).map((d) => d.domain);
  const cbd = new Map<string, Record<string, number>>();
  for (const c of cites) { const r = runById.get(c.run_id); if (!r || !topDomains.includes(c.domain)) continue; const d = r.run_at.slice(0, 10); const o = cbd.get(d) ?? {}; o[c.domain] = (o[c.domain] ?? 0) + 1; cbd.set(d, o); }
  const citationsByDay = days.map((d) => ({ date: d.slice(5), ...Object.fromEntries(topDomains.map((x) => [x, cbd.get(d)?.[x] ?? 0])) }));
  const typeCount = new Map<string, number>(); for (const d of domains) typeCount.set(d.type, (typeCount.get(d.type) ?? 0) + d.citations);
  const citeTotals = {
    total: cites.length, urls: new Set(cites.map((c) => c.canonical_url)).size, domains: new Set(cites.map((c) => c.domain)).size,
    brands: new Set(brands.map((b) => b.brand_name.toLowerCase())).size, rate: cur.length ? (cur.filter((r) => r.owned_citation).length / cur.length) * 100 : 0,
    ownedShare: cites.length ? (cites.filter((c) => c.is_owned).length / cites.length) * 100 : 0,
  };

  // sentiment
  const bySent = new Map<string, { brand: string; engine: string; positive: number; neutral: number; negative: number }>();
  for (const b of brands) {
    if (!b.sentiment) continue;
    const e = runById.get(b.run_id)?.engine ?? "";
    const key = `${b.is_own ? "\u0000" : b.brand_name.toLowerCase()}|${e}`;
    const row = bySent.get(key) ?? { brand: b.is_own ? brand.brand_name : b.brand_name, engine: e, positive: 0, neutral: 0, negative: 0 };
    row[b.sentiment]++; bySent.set(key, row);
  }
  const sentRows = [...bySent.values()].map((r) => { const n = r.positive + r.neutral + r.negative; return { ...r, mentions: n, score: n ? (r.positive / n) * 100 : null }; }).sort((a, b) => b.mentions - a.mentions);
  const ownTones = brands.filter((b) => b.is_own && b.sentiment);
  const split = { positive: ownTones.filter((b) => b.sentiment === "positive").length, neutral: ownTones.filter((b) => b.sentiment === "neutral").length, negative: ownTones.filter((b) => b.sentiment === "negative").length };
  const kw = new Map<string, { phrase: string; tone: string; count: number }>();
  for (const r of cur) for (const x of r.sentiment_keywords ?? []) { const key = `${x.tone}|${x.phrase.toLowerCase()}`; const e = kw.get(key) ?? { phrase: x.phrase, tone: x.tone, count: 0 }; e.count++; kw.set(key, e); }
  const kws = [...kw.values()].sort((a, b) => b.count - a.count);
  const sentimentByDay = days.map((d, i) => ({ date: d.slice(5), score: seriesKpi.sentiment[i] }));

  // fanouts
  const fs = fanoutStats(cur, fans);
  const fanRunIds = new Map<string, Set<string>>();
  for (const x of fans) { const key = x.query.toLowerCase(); const s = fanRunIds.get(key) ?? new Set(); s.add(x.run_id); fanRunIds.set(key, s); }
  const fanText = new Map<string, string>(); for (const x of fans) if (!fanText.has(x.query.toLowerCase())) fanText.set(x.query.toLowerCase(), x.query);
  const weekly = new Map<string, Record<string, number>>();
  for (const x of fans) { const r = runById.get(x.run_id); if (!r) continue; const w = weekOf(r.run_at); const o = weekly.get(w) ?? {}; o[r.engine] = (o[r.engine] ?? 0) + 1; weekly.set(w, o); }
  const table = [...fanRunIds].map(([q, set]) => {
    const rs = [...set].map((id) => runById.get(id)!).filter(Boolean);
    const named = rs.filter((r) => r.detected && r.position != null);
    return { query: fanText.get(q) ?? q, fanouts: fans.filter((x) => x.query.toLowerCase() === q).length, detection: rs.length ? (rs.filter((r) => r.detected).length / rs.length) * 100 : 0, rank: named.length ? named.reduce((s, r) => s + r.position!, 0) / named.length : null };
  }).sort((a, b) => b.fanouts - a.fanouts).slice(0, 500);
  const runQueries = new Map<string, string[]>();
  for (const x of fans) { const l = runQueries.get(x.run_id) ?? []; l.push(x.query); runQueries.set(x.run_id, l); }
  const promptText = new Map([...promptMap.values()].map((p) => [p.id, p.text as string]));
  const runsOfPrompt = new Map<string, typeof cur>();
  for (const r of cur) { const l = runsOfPrompt.get(r.prompt_id) ?? []; l.push(r); runsOfPrompt.set(r.prompt_id, l); }
  const byPrompt: PromptSearches[] = [...runsOfPrompt].map(([id, rs]) => {
    const sorted = [...rs].sort((a, b) => (a.run_at < b.run_at ? 1 : -1));
    const all = sorted.flatMap((r) => runQueries.get(r.id) ?? []);
    return {
      id, prompt: promptText.get(id) ?? "", engines: new Set(sorted.filter((r) => (runQueries.get(r.id) ?? []).length).map((r) => r.engine)).size,
      searches: all.length, different: new Set(all.map((q) => q.trim().toLowerCase())).size, last: sorted[0]?.run_at.slice(0, 10) ?? "",
      runs: sorted.slice(0, 40).map((r) => ({ engine: r.engine, date: r.run_at.slice(0, 10), detected: r.detected, queries: (runQueries.get(r.id) ?? []).slice(0, 30) })),
      silent: [...new Set(sorted.filter((r) => ENGINE[r.engine]?.searches === false).map((r) => r.engine))],
    };
  }).filter((p) => p.prompt).sort((a, b) => b.searches - a.searches).slice(0, 500);
  const probed = new Map<string, { domain: string; appearances: number; engines: Set<string> }>();
  for (const x of fans) { if (!x.probed_domain) continue; const r = runById.get(x.run_id); const e = probed.get(x.probed_domain) ?? { domain: x.probed_domain, appearances: 0, engines: new Set<string>() }; e.appearances++; if (r) e.engines.add(r.engine); probed.set(x.probed_domain, e); }

  const traffic = await trafficP;
  const recs = recommend({ k, stats, gaps: gapRows, domains, cur, prompts, ctx, tracker: !!tracker, traffic });

  return {
    meta: {
      tracker: tracker?.id ?? null, trackerName: tracker?.name ?? "All trackers", engines: tracker ? tracker.engines.length : ctx.engines.filter((e) => e.connected).length, enginesTotal: ctx.engines.length,
      prompts: prompts.length, snapshots: snapCount ?? 0, answers: cur.length, updated: cur[0]?.run_at ? new Intl.DateTimeFormat("en-US", { timeZone: client.timezone || "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(cur[0].run_at)) : null,
      ownName: brand.brand_name, ownDomain,
      notShown: { prompts: new Set(shownNot.map((r) => r.prompt_id)).size, answers: shownNot.length, byEngine: notShownBy },
    },
    options, days: days.map((d) => d.slice(5)), kpis: k, prev: pk, seriesKpi, seriesBrands, months, monthKpi, monthBrands, byEngine, prompts, brands: stats.map((b) => ({ ...b, status: statusOf(b) })), gaps: gapRows, bubbles, domains, urls, citationsByDay, topDomains,
    typeMix: [...typeCount].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count), citeTotals,
    sentiment: { byBrand: sentRows, split, positive: kws.filter((x) => x.tone === "positive").slice(0, 30), negative: kws.filter((x) => x.tone === "negative").slice(0, 30), byDay: sentimentByDay },
    fanouts: { ...fs, byPrompt, weekly: [...weekly].sort().map(([week, o]) => ({ week: week.slice(5), ...o })), table, probed: [...probed.values()].map((p) => ({ domain: p.domain, owned: !!ownDomain && registrableDomain(p.domain) === ownDomain, appearances: p.appearances, engines: [...p.engines] })).sort((a, b) => b.appearances - a.appearances).slice(0, 200) },
    traffic, recs: recs,
  };
}

/* ------------------------------------------------------------------ AI traffic (GA4 data already synced) */
const SOURCE_ENGINE: Record<string, string> = { ChatGPT: "chatgpt", Perplexity: "perplexity", Gemini: "gemini", Claude: "claude", Copilot: "copilot", DeepSeek: "deepseek", Grok: "grok" };
async function loadTraffic(ctx: AivContext, from: string, to: string, days: string[]): Promise<ReportData["traffic"]> {
  const empty = { connected: false, sessions: 0, share: 0, users: 0, engaged: 0, keyEvents: 0, rows: [], byDay: [], allSessions: 0 };
  try {
    const supabase = await createClient();
    const { data: res } = await supabase.from("integration_resources").select("id").eq("client_id", ctx.client.id).eq("provider", "ga4").eq("is_selected", true).limit(1);
    if (!res?.length) return empty;
    const rows: { metric_date: string; source: string; sessions: number; users: number; engaged_sessions: number; key_events: number }[] = [];
    let all = 0;
    for (let page = 0; page < 12; page++) {
      const { data } = await supabase.from("ga4_traffic_sources").select("metric_date, source, sessions, users, engaged_sessions, key_events").eq("client_id", ctx.client.id).gte("metric_date", from).lte("metric_date", to).range(page * 1000, page * 1000 + 999);
      if (!data?.length) break;
      for (const r of data) { all += Number(r.sessions); if (AI_SOURCES.test(r.source)) rows.push({ ...r, sessions: Number(r.sessions), users: Number(r.users), engaged_sessions: Number(r.engaged_sessions), key_events: Number(r.key_events) }); }
      if (data.length < 1000) break;
    }
    const by = new Map<string, TrafficRow>();
    const day = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const name = aiName(r.source);
      const e = by.get(name) ?? { source: name, engine: SOURCE_ENGINE[name] ?? null, sessions: 0, users: 0, engaged: 0, keyEvents: 0 };
      e.sessions += r.sessions; e.users += r.users; e.engaged += r.engaged_sessions; e.keyEvents += r.key_events; by.set(name, e);
      const d = day.get(r.metric_date) ?? {}; d[name] = (d[name] ?? 0) + r.sessions; day.set(r.metric_date, d);
    }
    const list = [...by.values()].sort((a, b) => b.sessions - a.sessions);
    const sessions = list.reduce((s, r) => s + r.sessions, 0);
    const names = list.map((r) => r.source);
    return {
      connected: true, sessions, share: all ? (sessions / all) * 100 : 0, users: list.reduce((s, r) => s + r.users, 0), engaged: list.reduce((s, r) => s + r.engaged, 0), keyEvents: list.reduce((s, r) => s + r.keyEvents, 0), rows: list, allSessions: all,
      byDay: days.map((d) => ({ date: d.slice(5), ...Object.fromEntries(names.map((n) => [n, day.get(d)?.[n] ?? 0])) })),
    };
  } catch { return empty; }
}

/* ------------------------------------------------------------------ recommendations (rules over the evidence) */
function recommend(a: { k: Kpis; stats: BrandStat[]; gaps: { prompt: string; engine: string; competitors: string[] }[]; domains: DomainStat[]; cur: RunRow[]; prompts: PromptRow[]; ctx: AivContext; tracker: boolean; traffic: ReportData["traffic"] }): ReportData["recs"] {
  const out: ReportData["recs"] = [];
  const off = a.ctx.engines.filter((e) => !e.connected && !e.app);
  if (!a.cur.length) { out.push({ priority: "High", what: "Run a tracker to collect the first answers", why: "The report fills in once a tracker has asked its prompts. Nothing has been collected for this period.", href: "/ai-visibility/trackers", label: "Open trackers" }); return out; }
  if (a.k.detection < 30) out.push({ priority: "High", what: "Your brand is named in few answers: strengthen pages AI engines can cite", why: `Detection rate is ${a.k.detection.toFixed(0)}%. Engines name the brand in fewer than one answer in three.`, href: "/site-audit", label: "Open site audit" });
  const top = a.gaps[0];
  if (top) out.push({ priority: "High", what: `Win the prompt “${top.prompt}” on ${ENGINE[top.engine]?.name ?? top.engine}`, why: `${top.competitors.slice(0, 3).join(", ")} ${top.competitors.length > 1 ? "are" : "is"} named there and your brand is not. ${a.gaps.length} prompt and engine pairs have this gap.`, href: "/ai-visibility#competitors", label: "See the gap table" });
  if (a.k.citations && a.k.owned === 0) out.push({ priority: "High", what: "None of the cited sources is your own site", why: `${a.k.citations} citations were attached to answers naming your brand and none link to your domain. Publish pages that answer these prompts directly.`, href: "/blog", label: "Open blog content" });
  else if (a.k.citations && a.k.owned / a.k.citations < 0.15) out.push({ priority: "Medium", what: "Few citations point to your own site", why: `Only ${((a.k.owned / a.k.citations) * 100).toFixed(0)}% of citations are your domain. Add schema, clear headings and a llms.txt file so engines can quote your pages.`, href: "/toolkit/seo-page", label: "Open page toolkit" });
  const ext = a.domains.filter((d) => d.type !== "owned" && d.type !== "competitor").slice(0, 3);
  if (ext.length) out.push({ priority: "Medium", what: `Get listed or mentioned on ${ext.map((d) => d.domain).join(", ")}`, why: "These outside sites are the ones engines cite most for your prompts.", href: "/ai-visibility#citations", label: "See cited sources" });
  if (a.k.sentiment != null && a.k.sentiment < 60) out.push({ priority: "Medium", what: "Improve how answers describe your brand", why: `Only ${a.k.sentiment.toFixed(0)}% of the tone words about your brand are positive.`, href: "/ai-visibility#sentiment", label: "See sentiment" });
  if (off.length) out.push({ priority: "Low", what: `Connect ${off.slice(0, 3).map((e) => e.name).join(", ")}${off.length > 3 ? ` and ${off.length - 3} more` : ""}`, why: "Engines that are not connected are left out of every run and every number here.", href: "/integrations", label: "Open integrations" });
  if (a.traffic.connected && a.traffic.sessions === 0) out.push({ priority: "Low", what: "No visits from AI assistants yet in Google Analytics", why: "People may be seeing answers without clicking. Tracked links and brand searches are the next signals to watch.", href: "/analytics", label: "Open analytics" });
  return out;
}
