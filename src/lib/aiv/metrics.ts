import { runScore, weightsFor } from "./engines";

/**
 * The report's numbers (brief section 5), as pure functions over the stored rows. The page loads the rows once
 * for the filters in force and every section reads from the same results, so the numbers always agree.
 */
export interface RunRow { id: string; prompt_id: string; engine: string; run_at: string; batch_id: string; detected: boolean; mention_count: number; position: number | null; in_top3: boolean; owned_citation: boolean; sentiment: "positive" | "neutral" | "negative" | null; searched: boolean; cost: number;
  /** answered (the default), not_shown (Google showed no AI answer) or failed: only answered rows are in any denominator */
  outcome?: "answered" | "not_shown" | "failed" }

/** The rows every number counts: answered ones. A "not shown" Google search or a failed answer is never "brand not named". */
export const counted = <T extends { outcome?: string | null }>(runs: T[]): T[] => runs.filter((r) => (r.outcome ?? "answered") === "answered");
export interface BrandRow { run_id: string; brand_name: string; domain: string | null; position: number; mention_count: number; is_own: boolean; sentiment: "positive" | "neutral" | "negative" | null }
export interface CiteRow { run_id: string; url: string; canonical_url: string; domain: string; title: string | null; is_owned: boolean; near_brand_mention: boolean }
export interface FanRow { run_id: string; query: string; probed_domain: string | null }

const avg = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
export const pct = (n: number, d: number) => (d ? (n / d) * 100 : 0);

export interface Kpis {
  runs: number; visibility: number; detection: number; top3: number; position: number | null; latestPosition: number | null;
  mentions: number; citations: number; owned: number; sentiment: number | null; sov: number;
}

/** Visibility score: each engine's average run score, weighted by the engine weights renormalised over the engines present. */
export function visibilityScore(all: RunRow[], weights?: Record<string, number>): number {
  const runs = counted(all);
  if (!runs.length) return 0;
  const by = new Map<string, number[]>();
  for (const r of runs) { const l = by.get(r.engine) ?? []; l.push(runScore(r.detected ? r.position : null)); by.set(r.engine, l); }
  const w = weights ?? weightsFor([...by.keys()]);
  const keys = [...by.keys()];
  const sum = keys.reduce((s, k) => s + (w[k] ?? 0), 0);
  return keys.reduce((s, k) => s + (avg(by.get(k)!) ?? 0) * (sum > 0 ? (w[k] ?? 0) / sum : 1 / keys.length), 0);
}

/** All ten KPIs for a set of runs; `latest` is the most recent snapshot's runs (batch) for "Latest position". */
export function kpis(all: RunRow[], brands: BrandRow[], cites: CiteRow[], weights?: Record<string, number>): Kpis {
  const runs = counted(all);
  const ids = new Set(runs.map((r) => r.id));
  const bs = brands.filter((b) => ids.has(b.run_id));
  const detected = runs.filter((r) => r.detected);
  const lastBatch = [...runs].sort((a, b) => b.run_at.localeCompare(a.run_at))[0]?.batch_id;
  const latest = runs.filter((r) => r.batch_id === lastBatch && r.detected && r.position != null).map((r) => r.position!);
  const own = bs.filter((b) => b.is_own);
  const ownMentions = own.reduce((s, b) => s + b.mention_count, 0);
  const allMentions = bs.reduce((s, b) => s + b.mention_count, 0);
  const tones = own.filter((b) => b.sentiment);
  const detectedIds = new Set(detected.map((r) => r.id));
  const cs = cites.filter((c) => detectedIds.has(c.run_id));
  return {
    runs: runs.length,
    visibility: visibilityScore(runs, weights),
    detection: pct(detected.length, runs.length),
    top3: pct(runs.filter((r) => r.in_top3).length, runs.length),
    position: avg(detected.filter((r) => r.position != null).map((r) => r.position!)),
    latestPosition: avg(latest),
    mentions: ownMentions || detected.reduce((s, r) => s + r.mention_count, 0),
    citations: cs.length,
    owned: cites.filter((c) => ids.has(c.run_id) && c.is_owned).length,
    sentiment: tones.length ? pct(tones.filter((b) => b.sentiment === "positive").length, tones.length) : null,
    sov: pct(ownMentions, allMentions),
  };
}

/** One value per day (or the trailing average of `smooth` days) of a KPI, for the chart. */
export function series(runs: RunRow[], brands: BrandRow[], cites: CiteRow[], key: keyof Kpis, days: string[], smooth = 7): (number | null)[] {
  const byDay = new Map<string, RunRow[]>();
  for (const r of runs) { const d = r.run_at.slice(0, 10); const l = byDay.get(d) ?? []; l.push(r); byDay.set(d, l); }
  return days.map((_, i) => {
    const window = days.slice(Math.max(0, i - smooth + 1), i + 1).flatMap((d) => byDay.get(d) ?? []);
    if (!window.length) return null;
    const v = kpis(window, brands, cites)[key];
    return v == null ? null : Number(v);
  });
}

export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/* ------------------------------------------------------------------ competitors */
export interface BrandStat { name: string; domain: string | null; isOwn: boolean; mentions: number; runs: number; visibility: number; top3: number; position: number | null; latest: number | null; sov: number; citations: number; sentiment: number | null }

/** Per brand: the share of runs naming it, how high, mentions and share of voice, over the same runs as the KPIs. */
export function brandStats(all: RunRow[], brands: BrandRow[], cites: CiteRow[], ownName: string): BrandStat[] {
  const runs = counted(all);
  const ids = new Set(runs.map((r) => r.id));
  const total = runs.length;
  const allMentions = brands.filter((b) => ids.has(b.run_id)).reduce((s, b) => s + b.mention_count, 0);
  const lastBatch = [...runs].sort((a, b) => b.run_at.localeCompare(a.run_at))[0]?.batch_id;
  const batchIds = new Set(runs.filter((r) => r.batch_id === lastBatch).map((r) => r.id));
  const byName = new Map<string, BrandRow[]>();
  for (const b of brands) { if (!ids.has(b.run_id)) continue; const k = b.is_own ? "\u0000own" : b.brand_name.toLowerCase(); const l = byName.get(k) ?? []; l.push(b); byName.set(k, l); }
  const citeByRun = new Map<string, number>();
  for (const c of cites) if (ids.has(c.run_id)) citeByRun.set(c.run_id, (citeByRun.get(c.run_id) ?? 0) + 1);
  const out: BrandStat[] = [];
  for (const [k, rows] of byName) {
    const runIds = new Set(rows.map((r) => r.run_id));
    const tones = rows.filter((r) => r.sentiment);
    const mentions = rows.reduce((s, r) => s + r.mention_count, 0);
    out.push({
      name: k === "\u0000own" ? ownName : rows[0].brand_name, domain: rows.find((r) => r.domain)?.domain ?? null, isOwn: k === "\u0000own",
      mentions, runs: runIds.size, visibility: pct(runIds.size, total), top3: pct(new Set(rows.filter((r) => r.position <= 3).map((r) => r.run_id)).size, total),
      position: avg(rows.map((r) => r.position)), latest: avg(rows.filter((r) => batchIds.has(r.run_id)).map((r) => r.position)), sov: pct(mentions, allMentions),
      citations: [...runIds].reduce((s, id) => s + (citeByRun.get(id) ?? 0), 0), sentiment: tones.length ? pct(tones.filter((r) => r.sentiment === "positive").length, tones.length) : null,
    });
  }
  if (!out.some((b) => b.isOwn)) out.unshift({ name: ownName, domain: null, isOwn: true, mentions: 0, runs: 0, visibility: 0, top3: 0, position: null, latest: null, sov: 0, citations: 0, sentiment: null });
  return out.sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || b.mentions - a.mentions);
}

/** Prompts and engines where a competitor is named and the brand is not (the gap table). */
export function gaps(runs: RunRow[], brands: BrandRow[], prompts: Map<string, string>): { prompt: string; engine: string; competitors: string[] }[] {
  const byRun = new Map<string, BrandRow[]>();
  for (const b of brands) { const l = byRun.get(b.run_id) ?? []; l.push(b); byRun.set(b.run_id, l); }
  const out = new Map<string, { prompt: string; engine: string; competitors: Set<string> }>();
  for (const r of runs) {
    if (r.detected) continue;
    const others = (byRun.get(r.id) ?? []).filter((b) => !b.is_own);
    if (!others.length) continue;
    const k = `${r.prompt_id}|${r.engine}`;
    const e = out.get(k) ?? { prompt: prompts.get(r.prompt_id) ?? "(removed prompt)", engine: r.engine, competitors: new Set<string>() };
    for (const b of others) e.competitors.add(b.brand_name);
    out.set(k, e);
  }
  return [...out.values()].map((e) => ({ ...e, competitors: [...e.competitors] })).sort((a, b) => b.competitors.length - a.competitors.length);
}

/* ------------------------------------------------------------------ citations */
export interface DomainStat { domain: string; type: SourceType; urls: number; citations: number; brands: number; share: number; first: string; last: string }
export type SourceType = "owned" | "competitor" | "editorial" | "community" | "directory" | "reference";

const COMMUNITY = /(reddit|quora|stackexchange|stackoverflow|twitter|x\.com|facebook|instagram|linkedin|youtube|tiktok|pinterest|medium|substack|nextdoor)\./i;
const DIRECTORY = /(yelp|yellowpages|bbb\.org|angi|angieslist|thumbtack|houzz|trustpilot|g2\.com|capterra|clutch|mapquest|foursquare|tripadvisor|glassdoor|crunchbase|manta|porch)\./i;
const REFERENCE = /(wikipedia|wikihow|britannica|\.gov|\.edu|investopedia|healthline|webmd|nih\.gov|mayoclinic)/i;

/** A domain's type: owned, a named competitor's site, community, directory, reference or editorial (everything else). */
export function sourceType(domain: string, ownDomain: string | null, competitorDomains: Set<string>): SourceType {
  if (ownDomain && domain === ownDomain) return "owned";
  if (competitorDomains.has(domain)) return "competitor";
  if (COMMUNITY.test(domain + ".")) return "community";
  if (DIRECTORY.test(domain + ".")) return "directory";
  if (REFERENCE.test(domain)) return "reference";
  return "editorial";
}

export function domainStats(cites: CiteRow[], runs: RunRow[], brands: BrandRow[], ownDomain: string | null, competitorDomains: Set<string>): DomainStat[] {
  const when = new Map(runs.map((r) => [r.id, r.run_at]));
  const named = new Map<string, Set<string>>();
  for (const b of brands) { const l = named.get(b.run_id) ?? new Set<string>(); l.add(b.brand_name.toLowerCase()); named.set(b.run_id, l); }
  const by = new Map<string, { urls: Set<string>; n: number; brands: Set<string>; first: string; last: string }>();
  for (const c of cites) {
    const t = when.get(c.run_id); if (!t) continue;
    const e = by.get(c.domain) ?? { urls: new Set(), n: 0, brands: new Set(), first: t, last: t };
    e.urls.add(c.canonical_url); e.n++; for (const b of named.get(c.run_id) ?? []) e.brands.add(b);
    if (t < e.first) e.first = t; if (t > e.last) e.last = t;
    by.set(c.domain, e);
  }
  const total = [...by.values()].reduce((s, e) => s + e.n, 0);
  return [...by].map(([domain, e]) => ({ domain, type: sourceType(domain, ownDomain, competitorDomains), urls: e.urls.size, citations: e.n, brands: e.brands.size, share: pct(e.n, total), first: e.first, last: e.last })).sort((a, b) => b.citations - a.citations);
}

/* ------------------------------------------------------------------ fanouts */
export function fanoutStats(runs: RunRow[], fans: FanRow[]) {
  const ids = new Set(runs.map((r) => r.id));
  const f = fans.filter((x) => ids.has(x.run_id));
  const searched = runs.filter((r) => r.searched).length;
  const withFan = new Set(f.map((x) => x.run_id)).size;
  return { searches: f.length, perRun: searched ? f.length / searched : 0, unique: new Set(f.map((x) => x.query.toLowerCase())).size, coverage: pct(withFan, runs.length) };
}

/** Week start (Monday) of an ISO date, for the weekly fanout chart. */
export const weekOf = (iso: string) => { const d = new Date(iso.slice(0, 10) + "T00:00:00Z"); const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); return d.toISOString().slice(0, 10); };
