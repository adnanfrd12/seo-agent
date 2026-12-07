import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { AI_MODEL, aiErrorMessage, anthropicFor, costUsd } from "@/lib/ai/claude";
import { budgetMessage, claudeBudget, recordClaudeUse } from "@/lib/ai/usage";
import { dfsTarget, resultHost } from "@/lib/aiqw/dfs";
import { readSettings } from "@/lib/aiqw/settings";
import { assertBudget, recordSpend } from "@/lib/dataforseo/budget";
import { dfsConfigured, dfsPost } from "@/lib/dataforseo/client";
import { arr, num, obj, str, type Json } from "@/lib/dataforseo/research";
import { pagedRows } from "@/lib/db/paged";
import { clientNap } from "@/lib/reviews/listings";

/**
 * "Set up competitors": competitors are never picked automatically. The setup works out who the client's real
 * competitors are, step by step, and an owner or admin chooses which ones to track:
 *   1. keywords  : the client's own searches (Search Console, Business Profile, Rank Tracking, GMB Rank Tracker,
 *                  Local Brand Manager geogrids); Claude keeps the ones that describe what the business sells
 *   2. discovery : live Google results (organic top 20 and the map pack) for those keywords, where the business is
 *   3. candidates: every site that shows up, with how often and how high, plus its estimated traffic
 *   4. ranking   : Claude ranks the candidates and stars the top 3-4, with a reason for each
 * Everything is stored in dfs_cache ("comp_setup", one row per client), so the page can be reopened for free.
 */
export const SETUP_ENDPOINT = "comp_setup";
export const MAX_SETUP_KEYWORDS = 25;
export const MAX_CANDIDATES = 25;
export const MAX_PICKS = 4;
export const SERP_EST = 0.004; // live advanced, depth 20
export const TRAFFIC_EST = 0.02;
export const CLAUDE_EST = 0.15; // one Claude call, with room to spare
export const discoveryEstimate = (keywords: number) => Number((keywords * SERP_EST + TRAFFIC_EST + CLAUDE_EST).toFixed(2));

export type KwSource = "Search Console" | "Business Profile" | "Rank Tracking" | "GMB Rank Tracker" | "Geogrid" | "Added by you";
export interface SetupKeyword { keyword: string; sources: KwSource[]; impressions: number | null; clicks: number | null; position: number | null; picked: boolean; reason: string | null }
export interface CandidateKw { keyword: string; position: number | null; pack: boolean }
export interface Candidate {
  domain: string; name: string | null; keywords: number; top3: number; top10: number; avgPosition: number | null; best: number | null;
  pack: number; rating: number | null; reviews: number | null; traffic: number | null; rankingKeywords: number | null;
  sample: CandidateKw[];
  kind: string; competitor: boolean; rank: number | null; star: boolean; reason: string;
  manual?: boolean;
}
export interface SetupState {
  business: { name: string | null; domain: string; category: string | null; city: string | null; state: string | null; summary: string | null };
  keywords: SetupKeyword[];
  keywordsAt: string | null;
  location: string | null;
  candidates: Candidate[];
  candidatesAt: string | null;
  summary: string | null; topReason: string | null; othersNote: string | null;
  cost: { dataforseo: number; claude: number };
  savedAt: string | null; saved: string[];
}

const norm = (k: string) => k.trim().toLowerCase().replace(/\s+/g, " ");
export const bareDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");

/** Sites that list businesses rather than compete with them: shown as reasons, never as candidates. */
const NOT_COMPETITORS = /(^|\.)(google|youtube|facebook|instagram|twitter|x|linkedin|pinterest|tiktok|reddit|quora|wikipedia|yelp|bbb|angi|angieslist|homeadvisor|thumbtack|houzz|nextdoor|yellowpages|superpages|mapquest|manta|porch|bark|tripadvisor|indeed|glassdoor|zillow|apple|bing|yahoo|amazon|ebay|etsy|walmart|chamberofcommerce|birdeye|expertise|threebestrated|forbes|nerdwallet|consumeraffairs|trustpilot)\.[a-z.]+$/;
export const isDirectory = (d: string) => NOT_COMPETITORS.test(d);

/* ------------------------------------------------------------------ stored state */
export async function loadSetup(admin: SupabaseClient, clientId: string): Promise<SetupState | null> {
  const { data } = await admin.from("dfs_cache").select("data").eq("client_id", clientId).eq("endpoint", SETUP_ENDPOINT).eq("params_hash", "latest").maybeSingle();
  return (data?.data as SetupState | undefined) ?? null;
}
export async function saveSetup(admin: SupabaseClient, clientId: string, s: SetupState, cost = 0) {
  await admin.from("dfs_cache").upsert({
    client_id: clientId, endpoint: SETUP_ENDPOINT, params_hash: "latest", params: { step: s.candidatesAt ? "candidates" : "keywords" },
    data: s, row_count: s.candidates.length || s.keywords.length, cost, fetched_at: new Date().toISOString(),
  }, { onConflict: "client_id,endpoint,params_hash" });
}

/* ------------------------------------------------------------------ the business */
async function business(admin: SupabaseClient, clientId: string, domain: string) {
  const [nap, { data: res }, { data: prof }] = await Promise.all([
    clientNap(admin, clientId).catch(() => null),
    admin.from("integration_resources").select("metadata").eq("client_id", clientId).eq("provider", "gbp").eq("is_selected", true).limit(1).maybeSingle(),
    admin.from("dfs_cache").select("data").eq("client_id", clientId).eq("endpoint", "gbp_profile").eq("params_hash", "self").maybeSingle(),
  ]);
  const loc = obj(obj(res?.metadata).lbm_location), p = obj(prof?.data);
  const pc = loc.primary_category;
  const category = str(pc) ?? str(obj(pc).display_name) ?? str(obj(pc).name) ?? str(p.category) ?? null;
  const extra = arr(loc.additional_categories).map((c) => str(c) ?? str(obj(c).display_name) ?? str(obj(c).name)).filter((x): x is string => Boolean(x));
  const description = (str(loc.description) ?? str(p.description) ?? "").slice(0, 600) || null;
  return { name: nap?.name ?? null, domain, category, extraCategories: extra.slice(0, 8), city: nap?.city ?? null, state: nap?.state ?? null, description };
}

/* ------------------------------------------------------------------ step 1: keywords */
/** Every keyword the client already has data for, merged and ordered by evidence (free: stored data only). */
export async function gatherKeywords(admin: SupabaseClient, clientId: string): Promise<SetupKeyword[]> {
  const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const [gsc, gbp, rank, rt, res] = await Promise.all([
    pagedRows<{ query: string; clicks: number | null; impressions: number | null; position_x_impressions: number | null }>((from, to) =>
      admin.from("gsc_query_metrics").select("query, clicks, impressions, position_x_impressions").eq("client_id", clientId).gte("metric_date", since(90)).order("metric_date").order("query").range(from, to), 30_000),
    admin.from("gbp_keyword_metrics").select("keyword, impressions").eq("client_id", clientId).gte("month", since(190)).limit(5000),
    admin.from("rank_keywords").select("keyword").eq("client_id", clientId).limit(500),
    admin.from("rt_keywords").select("keyword").eq("client_id", clientId).eq("tracking", true).limit(500),
    admin.from("integration_resources").select("metadata").eq("client_id", clientId).eq("provider", "gbp").eq("is_selected", true).limit(5),
  ]);
  const m = new Map<string, SetupKeyword & { px: number }>();
  const add = (k: string | null | undefined, src: KwSource, imp = 0, clicks = 0, px = 0) => {
    const key = norm(k ?? "");
    if (key.length < 2 || key.length > 80) return;
    const cur = m.get(key) ?? { keyword: key, sources: [], impressions: null, clicks: null, position: null, picked: false, reason: null, px: 0 };
    if (!cur.sources.includes(src)) cur.sources.push(src);
    if (imp) cur.impressions = (cur.impressions ?? 0) + imp;
    if (clicks) cur.clicks = (cur.clicks ?? 0) + clicks;
    if (src === "Search Console") cur.px += px;
    m.set(key, cur);
  };
  for (const r of gsc.data) add(r.query, "Search Console", Number(r.impressions ?? 0), Number(r.clicks ?? 0), Number(r.position_x_impressions ?? 0));
  for (const r of gbp.data ?? []) add(r.keyword as string, "Business Profile", Number(r.impressions ?? 0));
  for (const r of rank.data ?? []) add(r.keyword as string, "Rank Tracking");
  for (const r of rt.data ?? []) add(r.keyword as string, "GMB Rank Tracker");
  for (const r of res.data ?? []) {
    for (const c of arr(obj(r.metadata).lbm_geogrid_configs)) for (const t of arr(c.search_terms)) if (t.active !== false) add(str(t.text), "Geogrid");
  }
  // position is only known for Search Console queries: impressions-weighted
  return [...m.values()].map(({ px, ...k }) => ({ ...k, position: k.sources.includes("Search Console") && px && k.impressions ? Math.round((px / k.impressions) * 10) / 10 : null }))
    .sort((a, b) => b.sources.length - a.sources.length || (b.impressions ?? 0) - (a.impressions ?? 0));
}

const KeywordPick = z.object({
  business_summary: z.string().describe("One or two sentences: what the business sells and where, in plain words."),
  chosen: z.array(z.object({ keyword: z.string(), reason: z.string().describe("Short: why a customer searching this would hire or buy from this business") })),
  dropped: z.array(z.object({ keyword: z.string(), reason: z.string() })).describe("Up to 10 notable keywords left out, with why (brand name, unrelated, job search, too vague...)"),
});

async function claudeCheck(admin: SupabaseClient, clientId: string) {
  const b = await claudeBudget(admin, clientId);
  if (b.left < CLAUDE_EST) throw new Error(budgetMessage(b.budget));
}

/** Claude keeps the keywords that describe what the business sells (one Claude call). */
export async function pickKeywords(admin: SupabaseClient, clientId: string, domain: string): Promise<{ state: SetupState; cost: number }> {
  const [all, biz, prev] = await Promise.all([gatherKeywords(admin, clientId), business(admin, clientId, domain), loadSetup(admin, clientId)]);
  if (!all.length) throw new Error("No keywords found yet. Connect Search Console or Business Profile, or add keywords below, then try again.");
  await claudeCheck(admin, clientId);
  const ai = await anthropicFor(clientId);
  const list = all.slice(0, 250).map((k) => ({ keyword: k.keyword, sources: k.sources, impressions: k.impressions, clicks: k.clicks, position: k.position }));
  let res;
  try {
    res = await ai.messages.parse({
      model: AI_MODEL, max_tokens: 12000,
      output_config: { effort: "low", format: zodOutputFormat(KeywordPick) },
      system: "You help a local SEO agency find a business's real competitors. You pick the search keywords a potential customer would type when looking for what this business sells, so the businesses ranking for them are true competitors.",
      messages: [{ role: "user", content: `The business:\n${JSON.stringify(biz)}\n\nIts keywords (from Search Console, Business Profile and rank tracking; impressions are over the last 90 days):\n${JSON.stringify(list)}\n\nChoose up to ${MAX_SETUP_KEYWORDS} keywords that best describe what the business sells, as a customer would search for it. Prefer keywords with real demand (impressions) and keywords tracked on purpose (Rank Tracking, GMB Rank Tracker, Geogrid). Leave out the business's own brand name, other brands' names, job searches, how-to and research questions, and anything the business doesn't sell. Copy each keyword exactly as given.` }],
    });
  } catch (e) { throw new Error(aiErrorMessage(e)); }
  const cost = costUsd(res.usage);
  await recordClaudeUse(admin, clientId, "competitor_setup", AI_MODEL, cost);
  const out = res.parsed_output;
  if (!out) throw new Error(res.stop_reason === "refusal" ? "Claude declined this request." : "Claude's answer couldn't be read. Try again.");
  const reasons = new Map(out.chosen.map((c) => [norm(c.keyword), c.reason]));
  const dropped = new Map(out.dropped.map((c) => [norm(c.keyword), c.reason]));
  const picked = new Set([...reasons.keys()].slice(0, MAX_SETUP_KEYWORDS));
  const keywords = all.slice(0, 250).map((k) => ({ ...k, picked: picked.has(k.keyword), reason: reasons.get(k.keyword) ?? dropped.get(k.keyword) ?? null }))
    .sort((a, b) => Number(b.picked) - Number(a.picked) || Number(Boolean(b.reason)) - Number(Boolean(a.reason)));
  const state: SetupState = {
    business: { name: biz.name, domain, category: biz.category, city: biz.city, state: biz.state, summary: out.business_summary },
    keywords, keywordsAt: new Date().toISOString(), location: null,
    candidates: [], candidatesAt: null, summary: null, topReason: null, othersNote: null,
    cost: { dataforseo: prev?.cost.dataforseo ?? 0, claude: (prev?.cost.claude ?? 0) + cost },
    savedAt: prev?.savedAt ?? null, saved: prev?.saved ?? [],
  };
  await saveSetup(admin, clientId, state, cost);
  return { state, cost };
}

/* ------------------------------------------------------------------ steps 2-4: who ranks, candidates, AI ranking */
const Ranking = z.object({
  summary: z.string().describe("2-4 sentences: how the competitors were decided, in plain words for a business owner."),
  top_reason: z.string().describe("Why the starred businesses are the top competitors."),
  others_note: z.string().describe("Why the next ones (4th, 5th, 6th...) are ranked lower."),
  candidates: z.array(z.object({
    domain: z.string(),
    kind: z.enum(["local business", "regional business", "national brand", "national retailer", "marketplace or directory", "publisher or blog", "unrelated"]),
    competitor: z.boolean().describe("true if this is a real competitor of the business"),
    rank: z.number().int().describe("1 = strongest competitor"),
    star: z.boolean().describe("true for the top 3 or 4 real competitors only"),
    reason: z.string().describe("One sentence citing the numbers"),
  })),
});

/**
 * Live Google results for the chosen keywords where the business is, every site found with how often and how high it
 * ranks (organic and map pack), its estimated traffic, then Claude's ranking. Budget-checked before any paid call.
 */
export async function discoverCompetitors(admin: SupabaseClient, clientId: string, keywordsIn: string[]): Promise<{ state: SetupState; cost: number }> {
  if (!(await dfsConfigured(clientId))) throw new Error("DataForSEO isn't set up for this organization. An owner adds it in Settings → Integrations.");
  const prev = await loadSetup(admin, clientId);
  if (!prev) throw new Error("Start with step 1 (your business keywords).");
  const keywords = [...new Set(keywordsIn.map(norm).filter((k) => k.length > 1))].slice(0, MAX_SETUP_KEYWORDS);
  if (!keywords.length) throw new Error("Choose at least one keyword.");
  const { data: c } = await admin.from("clients").select("settings").eq("id", clientId).maybeSingle();
  const t = await dfsTarget(admin, clientId, readSettings(obj(c?.settings).ai_qw));
  if (!t) throw new Error("Set the client's website first.");
  await assertBudget(admin, clientId, keywords.length * SERP_EST + TRAFFIC_EST, "manual");
  await claudeCheck(admin, clientId);

  /* 2. who ranks */
  let dfsCost = 0;
  const self = t.domain;
  const found = new Map<string, Omit<Candidate, "kind" | "competitor" | "rank" | "star" | "reason" | "traffic" | "rankingKeywords"> & { positions: number[] }>();
  const hit = (domain: string, name: string | null, kw: string, pos: number | null, pack: boolean, rating?: number | null, reviews?: number | null) => {
    const d = bareDomain(domain);
    if (!d || !d.includes(".") || d === self || d.endsWith(`.${self}`)) return;
    const cur = found.get(d) ?? { domain: d, name: null, keywords: 0, top3: 0, top10: 0, avgPosition: null, best: null, pack: 0, rating: null, reviews: null, sample: [], positions: [] };
    if (name && (!cur.name || pack)) cur.name = name;
    const seen = cur.sample.find((s) => s.keyword === kw);
    if (pack) { cur.pack++; if (rating != null) cur.rating = rating; if (reviews != null) cur.reviews = reviews; }
    if (pos != null && !pack) { cur.positions.push(pos); if (pos <= 3) cur.top3++; if (pos <= 10) cur.top10++; cur.best = cur.best == null ? pos : Math.min(cur.best, pos); }
    if (seen) { if (pack) seen.pack = true; else if (pos != null && (seen.position == null || pos < seen.position)) seen.position = pos; }
    else { cur.keywords++; cur.sample.push({ keyword: kw, position: pack ? null : pos, pack }); }
    found.set(d, cur);
  };
  const errors: string[] = [];
  await Promise.all(keywords.map(async (keyword) => {
    try {
      const { result, cost } = await dfsPost(clientId, "/serp/google/organic/live/advanced", { keyword, ...t.serpLoc, language_code: t.language_code, depth: 20 });
      dfsCost += cost;
      await recordSpend(admin, clientId, "comp_setup_serp", cost, "manual");
      for (const i of arr(result?.items)) {
        if (i.type === "organic") hit(resultHost(i), str(i.title), keyword, num(i.rank_group), false);
        else if (i.type === "local_pack") {
          const r = obj(i.rating);
          const d = str(i.domain) ?? (str(i.url) ? resultHost(i) : null);
          if (d) hit(d, str(i.title), keyword, null, true, num(r.value), num(r.votes_count));
        }
      }
    } catch (e) { errors.push(`${keyword}: ${e instanceof Error ? e.message : "failed"}`); }
  }));
  if (errors.length === keywords.length) throw new Error(`Google results couldn't be fetched: ${errors[0]}`);

  /* 3. candidates: most keywords first, then map pack, then position */
  const score = (x: { keywords: number; top3: number; top10: number; pack: number }) => x.keywords * 2 + x.top10 + x.top3 * 2 + x.pack * 3;
  const list = [...found.values()].filter((x) => !isDirectory(x.domain)).sort((a, b) => score(b) - score(a)).slice(0, MAX_CANDIDATES)
    .map(({ positions, ...x }) => ({ ...x, avgPosition: positions.length ? Math.round((positions.reduce((s, p) => s + p, 0) / positions.length) * 10) / 10 : null }));
  const directories = [...found.values()].filter((x) => isDirectory(x.domain)).sort((a, b) => score(b) - score(a)).slice(0, 8).map((x) => x.domain);

  // estimated organic traffic for every candidate (one call)
  const traffic = new Map<string, { etv: number | null; count: number | null }>();
  if (list.length) {
    try {
      const { result, cost } = await dfsPost(clientId, "/dataforseo_labs/google/bulk_traffic_estimation/live", { targets: list.map((x) => x.domain), location_code: (t.loc as Json).location_code ?? 2840, language_code: t.language_code, item_types: ["organic"] });
      dfsCost += cost;
      await recordSpend(admin, clientId, "comp_setup_traffic", cost, "manual");
      for (const i of arr(result?.items)) { const o = obj(obj(i.metrics).organic); traffic.set(bareDomain(str(i.target) ?? ""), { etv: num(o.etv), count: num(o.count) }); }
    } catch (e) { errors.push(`traffic: ${e instanceof Error ? e.message : "failed"}`); }
  }
  const withTraffic = list.map((x) => ({ ...x, traffic: traffic.get(x.domain)?.etv == null ? null : Math.round(traffic.get(x.domain)!.etv!), rankingKeywords: traffic.get(x.domain)?.count ?? null }));

  /* 4. Claude ranks them */
  const ai = await anthropicFor(clientId);
  const biz = { name: prev.business.name, website: self, category: prev.business.category, city: prev.business.city, state: prev.business.state, what_it_sells: prev.business.summary };
  const table = withTraffic.map((x) => ({
    domain: x.domain, name: x.name, keywords_found: `${x.keywords} of ${keywords.length}`, top3: x.top3, top10: x.top10, avg_position: x.avgPosition, best_position: x.best,
    in_map_pack: x.pack, google_rating: x.rating, google_reviews: x.reviews, est_monthly_traffic: x.traffic, total_ranking_keywords: x.rankingKeywords,
    examples: x.sample.slice(0, 5).map((s) => `${s.keyword} (${s.pack ? "map pack" : `#${s.position}`})`),
  }));
  let res;
  try {
    res = await ai.messages.parse({
      model: AI_MODEL, max_tokens: 16000,
      output_config: { effort: "medium", format: zodOutputFormat(Ranking) },
      system: "You help a local SEO agency decide who a business's real competitors are. A real competitor sells the same products or services to the same customers in the same area. Big national retailers and marketplaces that rank for everything (Home Depot, Lowe's, Amazon...) are usually not the competitors a local business should track, unless the business itself is national. Directories and publishers are not competitors.",
      messages: [{ role: "user", content: `The business:\n${JSON.stringify(biz)}\n\nWe searched Google (${t.serpLocLabel}) for these ${keywords.length} keywords: ${JSON.stringify(keywords)}\n\nThese sites showed up in the organic top 20 or the map pack:\n${JSON.stringify(table)}\n\nRank every site from most to least relevant as a competitor. Star the top 3 or 4 real competitors only (fewer if there aren't that many). Give every site a one-sentence reason that cites the numbers. Copy each domain exactly as given.` }],
    });
  } catch (e) { throw new Error(aiErrorMessage(e)); }
  const aiCost = costUsd(res.usage);
  await recordClaudeUse(admin, clientId, "competitor_setup", AI_MODEL, aiCost);
  const out = res.parsed_output;
  if (!out) throw new Error(res.stop_reason === "refusal" ? "Claude declined this request." : "Claude's answer couldn't be read. Try again.");
  const verdict = new Map(out.candidates.map((x) => [bareDomain(x.domain), x]));
  let stars = 0;
  const candidates: Candidate[] = withTraffic.map((x) => {
    const v = verdict.get(x.domain);
    return { ...x, kind: v?.kind ?? "unrelated", competitor: v?.competitor ?? false, rank: v?.rank ?? null, star: Boolean(v?.star && v.competitor), reason: v?.reason ?? "Not assessed." };
  }).sort((a, b) => Number(b.star) - Number(a.star) || Number(b.competitor) - Number(a.competitor) || (a.rank ?? 999) - (b.rank ?? 999))
    .map((x) => (x.star && ++stars > MAX_PICKS ? { ...x, star: false } : x));

  const kwSet = new Set(keywords);
  const state: SetupState = {
    ...prev,
    keywords: prev.keywords.map((k) => ({ ...k, picked: kwSet.has(k.keyword) })).concat(keywords.filter((k) => !prev.keywords.some((p) => p.keyword === k)).map((k) => ({ keyword: k, sources: ["Added by you"], impressions: null, clicks: null, position: null, picked: true, reason: null }))),
    location: t.serpLocLabel,
    candidates, candidatesAt: new Date().toISOString(),
    summary: out.summary + (directories.length ? ` Directories and social sites that also showed up (${directories.join(", ")}) were left out: they list businesses rather than compete with them.` : "") + (errors.length ? ` ${errors.length} lookup${errors.length > 1 ? "s" : ""} failed and ${errors.length > 1 ? "were" : "was"} skipped.` : ""),
    topReason: out.top_reason, othersNote: out.others_note,
    cost: { dataforseo: prev.cost.dataforseo + dfsCost, claude: prev.cost.claude + aiCost },
  };
  await saveSetup(admin, clientId, state, dfsCost + aiCost);
  return { state, cost: dfsCost + aiCost };
}
