import "server-only";
import { cache as requestCache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brandStats, loadAi, type EngineKey } from "@/lib/ai/visibility";
import { loadCompetitors, pageType, type CompetitorData } from "@/lib/dataforseo/competitors";
import { loadPosts, type PostsRow } from "@/lib/dataforseo/gbp-posts";
import { loadLocal, reviewStats, type Profile, type Review } from "@/lib/dataforseo/local";
import { loadRanks, type RankRow } from "@/lib/dataforseo/rank";
import type { Json, Row } from "@/lib/dataforseo/research";
import { moduleSites, type ModuleSite } from "./fetch";

/* ===================================================================================================
   The Competitors module, built only from stored data (dfs_cache, competitor_snapshots, rank_checks).
   Every number keeps the DataForSEO field it comes from so the screens can explain it. Nothing here
   calls an API.
   =================================================================================================== */

export const SITE_COLORS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-7)", "var(--cat-5)"];
export const CTR: Record<number, number> = { 1: 0.28, 2: 0.15, 3: 0.1, 4: 0.07, 5: 0.05, 6: 0.04, 7: 0.03, 8: 0.025, 9: 0.02, 10: 0.018 };
export const ctr = (p: number | null | undefined) => (p == null ? 0 : p <= 10 ? CTR[Math.max(1, Math.round(p))] : p <= 20 ? 0.01 : 0);

const bare = (d: string | null | undefined) => (d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
const onSite = (d: string | null | undefined, site: string) => { const x = bare(d); return !!x && (x === site || x.endsWith(`.${site}`)); };
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((t, x) => t + (f(x) || 0), 0);
const pathOf = (u: string | null | undefined) => { if (!u) return ""; try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).pathname || "/"; } catch { return u; } };
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
const monthLabel = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });

export interface Site {
  k: number; domain: string; name: string; short: string; color: string; own: boolean;
  rank: number | null; kw: number | null; etv: number | null; value: number | null; rd: number | null; bl: number | null; dof: number | null; spam: number | null;
  broken: number | null; ips: number | null; rating: number | null; reviews: number | null; sov: number; sovClicks: number;
  hKw: (number | null)[]; hEtv: (number | null)[]; hRd: (number | null)[]; newRd: (number | null)[]; lostRd: (number | null)[]; newRd30: number | null; lostRd30: number | null;
  pb: number[] | null; top3: number; top10: number; top20: number; avgPos: number | null; pack1: number; pack23: number; aiCite: number; adShare: number;
  paidKw: number | null; paidCost: number | null; tld: Record<string, number>; profile: Profile | null; profileKey: string | null;
}
export interface TrackedKw { kw: string; grp: string; vol: number | null; pos: (number | null)[]; pack: (number | null)[]; urls: (string | null)[]; feats: string[]; best: string; lead: string; status: string; packWin: string; aiCited: string[] }
export type GapCat = "missing" | "untapped" | "weak" | "shared" | "strong" | "unique";
export interface GapKw { kw: string; vol: number | null; kd: number | null; intent: string; pos: (number | null)[]; urls: (string | null)[]; cats: GapCat[]; page: string; section: string; action: string }
export interface TopPage { url: string; full: string; type: string; traffic: number; kws: number; top: string | null; pos: number | null; words: number | null; match: string }
export interface LinkSite { rds: { domain: string; rank: number | null; spam: number | null; backlinks: number | null; first: string | null; dofollow: string; also: string }[]; anchors: { anchor: string; domains: number }[]; pages: { page: string; rd: number; bl: number }[]; fetchedAt: string | null }
export interface GapLink { dom: string; dr: number | null; spam: number | null; n: number; type: string; links: boolean[]; first: string | null; how: string }
export interface Citation { name: string; kind: string; domain: string; listed: boolean[]; urls: (string | null)[] }
export interface ReviewSite { platform: string; r: ([number, number] | null)[]; source: string }
export interface Win { key: string; type: string; title: string; page: string; where: string; why: string; steps: string[]; suggest?: string; gain: number; effort: "Low" | "Medium" | "High"; conf: "High" | "Medium" | "Low"; rank: number; screen: string[] }

/* ------------------------------------------------------------------ fixed lists */
export const DIRECTORIES: [string, string, string][] = [
  ["Google Business Profile", "Maps / search", "google.com"], ["Bing Places", "Maps / search", "bing.com"], ["Apple Maps", "Maps / search", "apple.com"],
  ["Yelp", "Review site", "yelp.com"], ["BBB", "Review site", "bbb.org"], ["Trustpilot", "Review site", "trustpilot.com"], ["Facebook", "Social", "facebook.com"],
  ["Instagram", "Social", "instagram.com"], ["LinkedIn", "Social", "linkedin.com"], ["Nextdoor", "Local", "nextdoor.com"], ["YouTube", "Social", "youtube.com"],
  ["Angi", "Home services", "angi.com"], ["HomeAdvisor", "Home services", "homeadvisor.com"], ["Thumbtack", "Home services", "thumbtack.com"], ["Houzz", "Home services", "houzz.com"],
  ["Porch", "Home services", "porch.com"], ["Yellow Pages", "Directory", "yellowpages.com"], ["Manta", "Directory", "manta.com"], ["MapQuest", "Directory", "mapquest.com"],
  ["Foursquare", "Directory", "foursquare.com"], ["Chamber of Commerce", "Local", "chamberofcommerce.com"], ["Superpages", "Directory", "superpages.com"],
  ["Hotfrog", "Directory", "hotfrog.com"], ["Merchant Circle", "Directory", "merchantcircle.com"], ["Alignable", "Local", "alignable.com"], ["Brownbook", "Directory", "brownbook.net"],
  ["Cylex", "Directory", "cylex.us.com"], ["EZlocal", "Directory", "ezlocal.com"], ["Birdeye", "Review site", "birdeye.com"], ["Bizapedia", "Directory", "bizapedia.com"],
];
const DIRECTORY_SITES = new Set(["angi.com", "yelp.com", "homeadvisor.com", "bbb.org", "thumbtack.com", "houzz.com", "yellowpages.com", "facebook.com", "nextdoor.com", "porch.com", "mapquest.com", "manta.com", "expertise.com", "bark.com", "indeed.com", "linkedin.com", "wikipedia.org", "amazon.com", "reddit.com", "youtube.com", "pinterest.com"]);
const SOCIAL: [string, string][] = [["Facebook", "facebook.com"], ["Instagram", "instagram.com"], ["YouTube", "youtube.com"], ["TikTok", "tiktok.com"], ["LinkedIn", "linkedin.com"], ["Nextdoor", "nextdoor.com"], ["Pinterest", "pinterest.com"], ["X (Twitter)", "x.com"]];
const REVIEW_SITES: [string, string][] = [["Facebook", "facebook.com"], ["Yelp", "yelp.com"], ["BBB", "bbb.org"], ["Angi", "angi.com"], ["HomeAdvisor", "homeadvisor.com"], ["Houzz", "houzz.com"], ["Yellow Pages", "yellowpages.com"], ["Trustpilot", "trustpilot.com"], ["Thumbtack", "thumbtack.com"], ["Nextdoor", "nextdoor.com"]];
export const SECTIONS: Record<"home" | "svc" | "about", { label: string; rows: [string, RegExp][] }> = {
  home: { label: "Home page", rows: [
    ["Phone number on the page", /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/], ["Call-to-action (quote / call / book)", /free (quote|estimate)|get (a|your) quote|request (a )?quote|call (us|now|today)|book (now|online)|schedule/i],
    ["Reviews or testimonials", /review|testimonial|what (our )?(customers|clients) say|stars?\b/i], ["Services list", /our services|services we offer|what we do|services/i],
    ["Service-area list", /service area|areas (we )?serve|serving|proudly serv/i], ["Projects / gallery", /gallery|portfolio|our work|projects|before (and|&) after/i],
    ["Process steps", /our process|how it works|step \d|steps/i], ["Payment / financing options", /financ|payment plan|pay over time|credit/i], ["Warranty", /warrant|guarantee/i],
    ["Insurance / licensed", /licen[cs]ed|insured|bonded|insurance/i], ["Emergency / 24-7 service", /24\/7|24 hours|emergency/i], ["FAQ", /faq|frequently asked|questions/i],
    ["Video", /video|youtube|watch/i], ["Owner / team", /owner|founder|our team|meet (the|our)/i], ["Years in business", /since (19|20)\d\d|\d+\+? years/i],
  ] },
  svc: { label: "Main service page", rows: [
    ["Cost / price information", /\$\d|cost|price|pricing|how much/i], ["Materials or options compared", /material|option|types of|compare|vs\.?/i], ["Step-by-step process", /process|step \d|how it works/i],
    ["Timeline", /timeline|how long|days|weeks/i], ["Warranty", /warrant|guarantee/i], ["Payment options", /financ|payment/i], ["Photos of real jobs", /gallery|project|our work|portfolio/i],
    ["Reviews for the service", /review|testimonial/i], ["Service FAQ", /faq|frequently asked|questions/i], ["Certifications", /certif|accredit|member of|award/i],
    ["Lead form or quote button", /quote|estimate|contact us|get started|form/i], ["Towns served", /serving|service area|areas we serve|near/i],
  ] },
  about: { label: "About page", rows: [
    ["Owner named", /owner|founder|president|ceo/i], ["Year founded / years in business", /since (19|20)\d\d|founded|established|\d+\+? years/i], ["Company story", /story|began|started|history|journey/i],
    ["Team", /team|staff|crew|employees/i], ["License number", /licen[cs]e (no|number|#)|lic\.? ?#/i], ["Insurance", /insured|insurance|bonded/i], ["Certifications", /certif|accredit/i],
    ["Community involvement", /community|charit|sponsor|volunteer/i], ["Awards", /award|winner|best of|recogni/i], ["Reviews", /review|testimonial/i],
  ] },
};
export const EEAT: [string, RegExp][] = [
  ["About page", /about/i], ["Team / staff page", /team|staff|meet/i], ["Reviews / testimonials page", /review|testimonial/i], ["License and insurance", /licen|insur/i],
  ["Certifications / awards", /certif|award|accredit/i], ["Warranty page", /warrant|guarantee/i], ["Projects / case studies", /project|portfolio|gallery|case-stud|our-work/i],
  ["Service-area pages", /locations?\/|service-area|areas|-tx|-ky|-tn|-ca|-fl|-ny/i], ["Contact page with address", /contact/i], ["Privacy policy", /privacy/i], ["Blog / author bylines", /blog|news|articles|author/i], ["FAQ page", /faq|questions/i],
];

/* ------------------------------------------------------------------ the model */
export interface Module {
  clientId: string; target: NonNullable<CompetitorData["target"]>; sites: Site[]; months: string[]; weeks: string[];
  wAvg: (number | null)[][]; wSov: (number | null)[][]; tk: TrackedKw[]; gk: GapKw[]; tp: TopPage[][]; links: LinkSite[]; lg: GapLink[]; lgFetched: string | null;
  discovery: Row[]; cit: Citation[]; citExtra: number[]; rev: ReviewSite[]; social: { name: string; on: boolean[] }[]; yt: { site: number; title: string; url: string | null; views: number | null; date: string | null }[];
  gbp: { posts: PostsRow | null; replyRate: number | null; monthly: number[]; dist: number[]; topics: Record<string, number> }[];
  build: { lh: ({ m: Json; d: Json } | null)[]; words: (number | null)[][]; sect: Record<string, boolean[][]>; eeat: boolean[][]; pages: number[]; types: Record<string, number[]> };
  ai: { engines: EngineKey[]; mentions: number[][]; prompts: number; kws: { kw: string; vol: number | null; cited: string; you: string }[] };
  ads: { kw: string; who: string[] }[]; wins: Win[]; today: string; lastCheck: string | null; nameSearched: boolean; contentFetched: boolean; lhFetched: boolean; ytFetched: boolean;
  fetched: Record<string, string | null>;
}

const cityOf = (k: string) => { const m = k.match(/\b(?:in|near)\s+([a-z .]+?)(?:\s+(?:tx|texas|ky|tn|ca|fl|ny))?$/i) ?? k.match(/^(.*?)\s+(?:tx|texas|ky|tn|ca|fl|ny)$/i); const c = m ? m[1].trim() : null; return c && !/^(me|you|my area|by me)$/i.test(c) ? c : null; };

// Begin these reads while the stored competitor target and connection are being resolved.
export const rankingInputs = requestCache(async (supabase: SupabaseClient, clientId: string) => {
  const [ranks, { data: checks }] = await Promise.all([
    loadRanks(supabase, clientId),
    supabase.from("rank_checks").select("keyword_id, checked_on, position, top").eq("client_id", clientId)
      .gte("checked_on", new Date(Date.now() - 91 * 86_400_000).toISOString().slice(0, 10)).order("checked_on").limit(6000),
  ]);
  return { ranks, checks };
});

const loadCompetitorRankingData = requestCache(async (
  supabase: SupabaseClient, clientId: string,
  domain: string, trackedKey: string,
) => {
  const [ms, { ranks, checks }] = await Promise.all([
    moduleSites(supabase, clientId, { domain }, JSON.parse(trackedKey) as string[]),
    rankingInputs(supabase, clientId),
  ]);
  const domains = ms.map((s) => s.domain);
  /* ---------- tracked keywords (latest check) and weekly history */
  const rows: RankRow[] = ranks.ok ? ranks.rows.filter((r) => r.checkedOn) : [];
  const posOn = (r: { position: number | null; top: { position: number; domain: string | null }[] }, i: number) => (i === 0 ? r.position : r.top.find((t) => onSite(t.domain, domains[i]))?.position ?? null);
  const nameHit = (title: string | null, i: number) => { if (!title) return false; const t = title.toLowerCase(), nm = ms[i].name.toLowerCase(); return t === nm || t.startsWith(nm.slice(0, Math.max(6, Math.min(14, nm.length)))) || nm.startsWith(t.slice(0, 10)); };
  const packOn = (serp: RankRow["serp"], i: number) => {
    if (!serp) return null;
    const idx = serp.local_pack.findIndex((p) => (i === 0 ? p.own : onSite(p.domain, domains[i]) || nameHit(p.title, i)));
    return idx >= 0 ? idx + 1 : null;
  };
  const tk: TrackedKw[] = rows.map((r) => {
    const pos = domains.map((_, i) => posOn(r, i)), pack = domains.map((_, i) => packOn(r.serp, i));
    const q = /^(how|what|why|when|which|who|can|do|does|is|are|should)\b|\?$/i.test(r.keyword);
    const c = cityOf(r.keyword);
    const grp = q ? "Questions" : c ? c.replace(/\b\w/g, (x) => x.toUpperCase()) : "Services";
    const ranked = pos.map((p, i) => ({ p, i })).filter((x) => x.i > 0 && x.p != null).sort((a, b) => a.p! - b.p!);
    const allR = pos.map((p, i) => ({ p, i })).filter((x) => x.p != null).sort((a, b) => a.p! - b.p!);
    const me = pos[0];
    const pw = pack.findIndex((p) => p === 1);
    return {
      kw: r.keyword, grp, vol: r.volume, pos, pack, urls: domains.map((d, i) => (i === 0 ? r.url : r.top.find((t) => onSite(t.domain, d))?.url ?? null)),
      feats: (r.serp?.features ?? []).map((f) => f.replace(/_/g, " ")), best: ranked[0] ? ms[ranked[0].i].name : "–",
      lead: allR[0] ? (allR[0].i === 0 ? "You" : ms[allR[0].i].name) : "Nobody tracked",
      status: me == null ? "Not in top 100" : me <= 3 ? "Top 3" : me <= 10 ? "4-10" : me <= 20 ? "11-20" : "21-100",
      packWin: pw >= 0 ? ms[pw].name : r.serp?.local_pack[0]?.title ?? "–",
      aiCited: (r.serp?.ai_overview ?? []).map((a) => bare(a.domain)).filter(Boolean),
    };
  });
  // weekly averages and share of voice from the stored checks (competitors only from the stored top 10)
  const vol = new Map(rows.map((r) => [r.id, r.volume ?? 0]));
  const byWeek = new Map<string, { kid: string; position: number | null; top: { position: number; domain: string | null }[] }[]>();
  const wk = (d: string) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
  for (const c of checks ?? []) {
    const w = wk(c.checked_on as string);
    const list = byWeek.get(w) ?? [];
    list.push({ kid: c.keyword_id as string, position: c.position as number | null, top: (c.top ?? []) as { position: number; domain: string | null }[] });
    byWeek.set(w, list);
  }
  const weeks = [...byWeek.keys()].sort().slice(-12);
  const wAvg = domains.map((_, i) => weeks.map((w) => { const p = byWeek.get(w)!.map((c) => posOn(c, i)).filter((x): x is number => x != null && x <= (i === 0 ? 100 : 10)); return p.length ? Math.round((sum(p, (x) => x) / p.length) * 10) / 10 : null; }));
  const sovOf = (list: { kid: string; position: number | null; top: { position: number; domain: string | null }[] }[], i: number) => {
    const latestPer = new Map<string, (typeof list)[number]>(); for (const c of list) latestPer.set(c.kid, c);
    const all = [...latestPer.values()], base = sum(all, (c) => (vol.get(c.kid) || 10) * CTR[1]);
    return base ? sum(all, (c) => (vol.get(c.kid) || 10) * ctr(posOn(c, i))) / base : 0;
  };
  const wSov = domains.map((_, i) => weeks.map((w) => Math.round(sovOf(byWeek.get(w)!, i) * 1000) / 1000));

  return { ms, ranks, tk, weeks, wAvg, wSov, rows, posOn };
});

export async function loadRankingsReport(
  supabase: SupabaseClient, clientId: string, target: NonNullable<CompetitorData["target"]>, tracked: string[],
) {
  const { ms, tk, weeks, wAvg, wSov, rows, posOn } = await loadCompetitorRankingData(supabase, clientId, target.domain, JSON.stringify(tracked));
  const baseline = sum(rows, (r) => (r.volume ?? 0) * CTR[1]) || 1;
  const sites = ms.map((s, i) => ({
    name: s.name, short: siteShortName(s.name), color: SITE_COLORS[i],
    ...rankStats(tk, i, sum(rows, (r) => (r.volume ?? 0) * ctr(posOn(r, i))), baseline),
  }));
  return { sites, tk, weeks, wAvg, wSov };
}

const siteShortName = (name: string) => name.length > 18 ? name.split(/\s+/).slice(0, 2).join(" ") : name;

function rankStats(tk: TrackedKw[], i: number, clicks: number, baseline: number) {
  const positions = tk.map((t) => t.pos[i]).filter((p): p is number => p != null);
  return {
    sov: clicks / baseline,
    sovClicks: Math.round(clicks),
    top3: positions.filter((p) => p <= 3).length,
    top10: positions.filter((p) => p > 3 && p <= 10).length,
    top20: positions.filter((p) => p > 10 && p <= 20).length,
    avgPos: positions.length ? Math.round((sum(positions, (p) => p) / positions.length) * 10) / 10 : null,
    pack1: tk.filter((t) => t.pack[i] === 1).length,
    pack23: tk.filter((t) => t.pack[i] === 2 || t.pack[i] === 3).length,
  };
}

export async function loadModule(supabase: SupabaseClient, admin: SupabaseClient, clientId: string, comp?: CompetitorData): Promise<Module | null> {
  comp ??= await loadCompetitors(supabase, clientId);
  if (!comp.target) return null;
  const target = comp.target;
  const [ranking, local, posts, ai, { data: cache }] = await Promise.all([
    loadCompetitorRankingData(supabase, clientId, target.domain, JSON.stringify(comp.tracked)),
    loadLocal(supabase, admin, clientId), loadPosts(supabase, clientId), loadAi(supabase, clientId),
    supabase.from("dfs_cache").select("endpoint, params, data, fetched_at").eq("client_id", clientId)
      .in("endpoint", ["domain_overview", "comp_links", "summary", "relevant_pages", "comp_pages", "ranked_keywords", "history", "comp_history", "cm_hist", "cm_rd", "cm_anchors", "cm_dpages", "cm_linkgap", "cm_name", "cm_youtube", "cm_content", "cm_lighthouse"])
      .order("fetched_at", { ascending: false }).limit(400),
  ]);
  const { ms, ranks } = ranking;
  const domains = ms.map((s) => s.domain);
  const C = cache ?? [];
  const extraOf = (r: { params: unknown }) => { const p = r.params as Json; return String(p.competitor ?? p.target ?? ""); };
  const latest = (endpoint: string, key: string) => C.find((r) => r.endpoint === endpoint && bare(extraOf(r)) === key);
  const fetched: Record<string, string | null> = {};
  const stamp = (endpoint: string) => (fetched[endpoint] = C.find((r) => r.endpoint === endpoint)?.fetched_at as string ?? null);
  ["cm_hist", "cm_rd", "cm_linkgap", "cm_name", "cm_youtube", "cm_content", "cm_lighthouse", "domain_overview", "comp_pages", "kw_gap"].forEach(stamp);

  /* ---------- months axis (historical_rank_overview) */
  const hist = domains.map((d) => (latest("cm_hist", d)?.data ?? null) as { month: string; keywords: number | null; traffic: number | null; value: number | null; paidKeywords: number | null; paidCost: number | null }[] | null);
  const monthKeys = [...new Set(hist.flatMap((h) => (h ?? []).map((m) => m.month)))].sort().slice(-12);
  const linkMonths = domains.map((d, i) => {
    const r = i === 0 ? C.find((x) => x.endpoint === "history") : latest("comp_history", d);
    return Array.isArray(r?.data) ? (r!.data as { date: string; referring_domains: number | null; new_domains: number | null; lost_domains: number | null }[]) : [];
  });
  const mk = monthKeys.length ? monthKeys : [...new Set(linkMonths.flatMap((l) => l.map((m) => m.date.slice(0, 7))))].sort().slice(-12);

  const { tk, weeks, wAvg, wSov, rows, posOn } = ranking;

  /* ---------- sites */
  const latestPosts = (key: string | null) => (key ? posts.find((p) => p.key === key) ?? null : null);
  const profileFor = (s: ModuleSite) => (s.own ? local.profile?.data ?? null : local.rivals.find((r) => r.key === s.profileKey)?.profile ?? null);
  const reviewsFor = (s: ModuleSite): Review[] => (s.own ? local.reviews?.items ?? [] : local.rivals.find((r) => r.key === s.profileKey)?.reviews?.items ?? []);
  const adsBy = domains.map(() => 0), aiBy = domains.map(() => 0);
  for (const r of rows) {
    domains.forEach((d, i) => { if ((r.serp?.ads ?? []).some((a) => onSite(a, d))) adsBy[i]++; if ((r.serp?.ai_overview ?? []).some((a) => onSite(a.domain, d))) aiBy[i]++; });
  }
  const sovClicks = domains.map((_, i) => sum(rows, (r) => (r.volume ?? 0) * ctr(posOn(r, i))));
  const sovBase = sum(rows, (r) => (r.volume ?? 0) * CTR[1]) || 1;
  const sites: Site[] = ms.map((s, i) => {
    const d = s.domain;
    const ov = (latest("domain_overview", d)?.data ?? null) as { keywords: number; traffic: number; traffic_value: number; buckets?: { name: string; count: number }[]; paid?: { keywords: number | null; cost: number | null } } | null;
    const ln = (latest("comp_links", d)?.data ?? (i === 0 ? C.find((x) => x.endpoint === "summary")?.data : null) ?? null) as Json | null;
    const snap = [...comp!.snapshots].filter((x) => bare(x.domain) === d).sort((a, b) => b.snapshot_date.localeCompare(a.snapshot_date))[0];
    const b = ov?.buckets ? Object.fromEntries(ov.buckets.map((x) => [x.name, x.count])) : null;
    const pb = b ? [b.pos_1 + b.pos_2_3, b.pos_4_10, b.pos_11_20, b.pos_21_30 + b.pos_31_40 + b.pos_41_50, b.pos_51_60 + b.pos_61_70 + b.pos_71_80 + b.pos_81_90 + b.pos_91_100] : null;
    const h = hist[i] ?? [];
    const lm = linkMonths[i];
    const byM = (key: "referring_domains" | "new_domains" | "lost_domains") => mk.map((m) => lm.find((x) => x.date.startsWith(m))?.[key] ?? null);
    const prof = profileFor(s);
    const bl = typeof ln?.backlinks === "number" ? (ln.backlinks as number) : null;
    const nof = typeof ln?.nofollow === "number" ? (ln.nofollow as number) : null;
    const lastH = h.at(-1);
    return {
      k: i, domain: d, name: s.name, short: siteShortName(s.name), color: SITE_COLORS[i], own: s.own,
      rank: typeof ln?.rank === "number" ? (ln.rank as number) : null, kw: ov?.keywords ?? snap?.keywords ?? lastH?.keywords ?? null, etv: ov?.traffic ?? snap?.traffic ?? lastH?.traffic ?? null,
      value: ov?.traffic_value ?? snap?.traffic_value ?? lastH?.value ?? null, rd: (ln?.referring_domains as number) ?? null, bl, dof: bl && nof != null ? Math.max(0, 1 - nof / bl) : null,
      spam: (ln?.spam_score as number) ?? null, broken: (ln?.broken_backlinks as number) ?? null, ips: (ln?.referring_ips as number) ?? null,
      rating: prof?.rating ?? null, reviews: prof?.votes ?? null, ...rankStats(tk, i, sovClicks[i], sovBase),
      hKw: mk.map((m) => h.find((x) => x.month === m)?.keywords ?? null), hEtv: mk.map((m) => { const v = h.find((x) => x.month === m)?.traffic; return v == null ? null : Math.round(v); }),
      hRd: byM("referring_domains"), newRd: byM("new_domains"), lostRd: byM("lost_domains"), newRd30: lm.at(-1)?.new_domains ?? null, lostRd30: lm.at(-1)?.lost_domains ?? null,
      pb,
      aiCite: aiBy[i], adShare: rows.length ? adsBy[i] / rows.length : 0,
      paidKw: ov?.paid?.keywords ?? lastH?.paidKeywords ?? null, paidCost: ov?.paid?.cost ?? lastH?.paidCost ?? null,
      tld: (ln?.tld ?? {}) as Record<string, number>, profile: prof, profileKey: s.own ? "self" : s.profileKey,
    };
  });

  /* ---------- keyword gap */
  const brands = domains.map((d) => d.split(".")[0]).filter((b) => b.length > 3);
  const branded = (k: string) => brands.some((b) => k.replace(/\s/g, "").includes(b));
  const G = new Map<string, GapKw>();
  const g = (k: string, r: Row) => { let x = G.get(k); if (!x) { x = { kw: k, vol: (r.volume as number) ?? null, kd: (r.difficulty as number) ?? null, intent: String(r.intent ?? "–"), pos: domains.map(() => null), urls: domains.map(() => null), cats: [], page: "", section: "", action: "" }; G.set(k, x); } return x; };
  domains.forEach((d, i) => {
    if (i === 0) return;
    for (const gp of comp!.gaps.filter((x) => bare(x.competitor) === d)) for (const r of gp.rows) { const k = String(r.keyword); if (branded(k)) continue; const x = g(k, r); x.pos[i] = (r.their_position as number) ?? null; x.urls[i] = (r.their_url as string) ?? null; }
    for (const sh of comp!.shared.filter((x) => bare(x.competitor) === d)) for (const r of sh.rows) { const k = String(r.keyword); if (branded(k)) continue; const x = g(k, r); x.pos[i] = (r.them as number) ?? null; x.urls[i] = (r.them_url as string) ?? null; x.pos[0] = (r.you as number) ?? x.pos[0]; x.urls[0] = (r.you_url as string) ?? x.urls[0]; }
  });
  const ownKw = ((C.find((r) => r.endpoint === "ranked_keywords")?.data as { rows?: Row[] } | null)?.rows ?? []) as Row[];
  for (const r of ownKw) { const k = String(r.keyword ?? ""); if (!k || G.has(k) || branded(k) || !(Number(r.volume) > 0)) continue; const x = g(k, r); x.pos[0] = (r.position as number) ?? null; x.urls[0] = (r.url as string) ?? null; }
  // the client's own pages (from its top pages) for placing keywords
  const ownPages = ((C.find((r) => r.endpoint === "relevant_pages")?.data ?? []) as { page: string | null; traffic: number | null; keywords: number | null }[]).filter((p) => p.page);
  const bestPage = (k: string) => {
    const w = words(k); let best: string | null = null, sc = 0;
    for (const p of ownPages) { const pw = words(pathOf(p.page).replace(/[-/]/g, " ")); const s = w.filter((x) => pw.includes(x)).length; if (s > sc) { sc = s; best = pathOf(p.page); } }
    return sc ? best : null;
  };
  const gk = [...G.values()].map((x) => {
    const me = x.pos[0], comps = x.pos.slice(1), rk = comps.filter((p): p is number => p != null);
    const cats: GapCat[] = [];
    if (me == null && rk.length) cats.push("untapped");
    if (me == null && rk.length === comps.length && comps.length > 0) cats.push("missing");
    if (me != null && rk.length && rk.every((p) => p < me)) cats.push("weak");
    if (me != null && rk.length && rk.every((p) => p > me)) cats.push("strong");
    if (me != null && rk.length === comps.length && comps.length > 0) cats.push("shared");
    if (me != null && !rk.length) cats.push("unique");
    const q = /^(how|what|why|when|which|who|can|do|does|is|are|should)\b/i.test(x.kw);
    const city = cityOf(x.kw);
    const ownUrl = x.urls[0] ? pathOf(x.urls[0]) : null, match = ownUrl ?? bestPage(x.kw);
    const title = x.kw.replace(/\b\w/g, (c) => c.toUpperCase());
    const action = cats.includes("strong") || cats.includes("unique") ? "Keep" : q ? (match ? "Add FAQ" : "Blog post") : match ? "Add to existing page" : "New page";
    const page = action === "Keep" ? ownUrl ?? "–" : match ?? (city ? `/new: ${city.toLowerCase().replace(/\s+/g, "-")} page` : `/new: ${x.kw.split(" ").slice(0, 4).join("-")}`);
    const section = action === "Keep" ? "Already ranks well: keep the page up to date" : action === "Add FAQ" ? `FAQ item: "${x.kw.replace(/\?$/, "")}?" with a 2-3 sentence answer`
      : action === "Blog post" ? `Short guide answering "${x.kw}"; link it to the matching service page` : action === "New page" ? `New page titled "${title}" (only if the business offers it)`
      : cats.includes("weak") ? `Strengthen the section about "${x.kw}": add detail, photos and an FAQ` : `New H2 section "${title}" with 120-200 words`;
    return { ...x, cats, page, section, action };
  }).filter((x) => x.cats.length).sort((a, b) => (b.vol ?? 0) - (a.vol ?? 0));

  /* ---------- top pages */
  const typeName = (u: string) => { const p = pathOf(u); if (p === "/" || p === "") return "Home"; const t = pageType(u); return t === "service" ? "Service" : t === "location" ? "Location" : t === "guide" ? (/faq|question/i.test(p) ? "FAQ" : "Blog") : t === "pricing" ? "Pricing" : /about|team|review|testimonial|award|licen/i.test(p) ? "Trust" : /gallery|portfolio|project|our-work/i.test(p) ? "Gallery" : "Other"; };
  const contents = new Map(C.filter((r) => r.endpoint === "cm_content").map((r) => [pathOf(extraOf(r)) + "@" + bare(extraOf(r)), r.data as { words: number; headings: string[]; text: string; status: number | null }]));
  const kwFor = (i: number) => { const m = new Map<string, { kw: string; vol: number; pos: number | null }>(); for (const x of [...G.values()]) { const u = x.urls[i]; if (!u) continue; const p = pathOf(u); const cur = m.get(p); if (!cur || (x.vol ?? 0) > cur.vol) m.set(p, { kw: x.kw, vol: x.vol ?? 0, pos: x.pos[i] }); } return m; };
  // the client's page for a keyword (where it ranks) and its first page of each type, for "Your matching page"
  const kws0 = new Map<string, string>(); for (const x of G.values()) if (x.urls[0]) kws0.set(x.kw, pathOf(x.urls[0]));
  const tp0Types = new Map<string, string>(); for (const p of ownPages) { const t = typeName(p.page!); if (t !== "Other" && !tp0Types.has(t)) tp0Types.set(t, pathOf(p.page)); }
  const tp = domains.map((d, i) => {
    const raw = (i === 0 ? ownPages : ((latest("comp_pages", d)?.data ?? []) as typeof ownPages)).filter((p) => p.page);
    const kws = kwFor(i);
    return raw.slice(0, 50).map((p) => {
      const path = pathOf(p.page), t = typeName(p.page!), k = kws.get(path) ?? null;
      let match = "–";
      if (i > 0) { const myType = tp0Types.get(t); const own = k ? kws0.get(k.kw) : null; match = own ?? (t === "Home" ? "/" : myType ?? "Missing"); }
      return { url: path, full: /^https?:/.test(p.page!) ? p.page! : `https://${p.page}`, type: t, traffic: Math.round(p.traffic ?? 0), kws: p.keywords ?? 0, top: k?.kw ?? null, pos: k?.pos ?? null, words: contents.get(`${path}@${d}`)?.words ?? null, match };
    });
  }) as TopPage[][];

  /* ---------- backlinks per site, link graph data, link gap */
  const rdSets = domains.map((d) => new Set((((latest("cm_rd", d)?.data ?? { rows: [] }) as { rows: { domain: string }[] }).rows).map((r) => bare(r.domain))));
  const links: LinkSite[] = domains.map((d, i) => {
    const rd = (latest("cm_rd", d)?.data ?? null) as { rows: { domain: string; rank: number | null; spam: number | null; backlinks: number | null; first_seen: string | null; nofollow: number | null }[] } | null;
    return {
      rds: (rd?.rows ?? []).map((r) => ({ domain: r.domain, rank: r.rank, spam: r.spam, backlinks: r.backlinks, first: r.first_seen, dofollow: r.nofollow && r.backlinks && r.nofollow >= r.backlinks ? "Nofollow" : "Dofollow", also: domains.filter((_, j) => j !== i && rdSets[j].has(bare(r.domain))).map((x) => ms[domains.indexOf(x)].name).join(", ") })),
      anchors: ((latest("cm_anchors", d)?.data ?? []) as { anchor: string; domains: number | null }[]).map((a) => ({ anchor: a.anchor, domains: a.domains ?? 0 })),
      pages: ((latest("cm_dpages", d)?.data ?? []) as { page: string; domains: number | null; backlinks: number | null }[]).map((p) => ({ page: p.page, rd: p.domains ?? 0, bl: p.backlinks ?? 0 })),
      fetchedAt: (latest("cm_rd", d)?.fetched_at as string) ?? null,
    };
  });
  // dofollow share from the strongest linking sites when the summary doesn't report nofollow counts
  sites.forEach((s, i) => { if (s.dof == null && links[i].rds.length) s.dof = links[i].rds.filter((r) => r.dofollow === "Dofollow").length / links[i].rds.length; });
  const lgRow = C.find((r) => r.endpoint === "cm_linkgap");
  const classify = (dom: string, spam: number | null) => {
    if ((spam ?? 0) >= 50) return "Spam / low quality";
    if (DIRECTORY_SITES.has(dom) || DIRECTORIES.some((x) => x[2] === dom)) return "Directory / review site";
    if (/\.(gov|edu)$|\.k12\./.test(dom)) return "Government / school";
    if (/chamber|association|assoc|council|society|institute|\.org$/.test(dom)) return "Local organization / association";
    if (/news|times|post|herald|journal|tribune|gazette|magazine|press/.test(dom)) return "News / media";
    if (/blog|wordpress|blogspot|medium\.com|substack/.test(dom)) return "Blog";
    if (/supply|supplier|wholesale|manufactur|distribut/.test(dom)) return "Supplier / manufacturer";
    return "Business / other";
  };
  const HOW: Record<string, string> = {
    "Directory / review site": "Create or claim the free listing with the exact name, address and phone from the website.",
    "Government / school": "Look for a vendor, sponsor or community page; offer a local sponsorship or donation where it fits.",
    "Local organization / association": "Join or sponsor the organization; members are usually listed with a link.",
    "News / media": "Pitch a local story (project, milestone, charity work) to the editor or offer an expert quote.",
    "Blog": "Offer a useful guest post or a photo case study the author can use, with a credit link.",
    "Supplier / manufacturer": "Ask your supplier for a listing on their dealer / installer / where-to-buy page.",
    "Business / other": "Check why it links to competitors (partner, client, sponsor) and ask for the same.",
    "Spam / low quality": "Skip: a spam score of 50+ can hurt more than help.",
  };
  const lg: GapLink[] = ((lgRow?.data ?? []) as { domain: string; rank: number | null; spam: number | null; first_seen: string | null; links: string[] }[]).map((r) => {
    const type = classify(bare(r.domain), r.spam);
    return { dom: r.domain, dr: r.rank == null ? null : Math.round(r.rank / 10), spam: r.spam, n: r.links.length, type, links: domains.slice(1).map((d) => r.links.some((x) => bare(x) === d)), first: r.first_seen, how: HOW[type] };
  });

  /* ---------- discovery */
  const tracked = new Set(domains.slice(1));
  const disc = (comp.auto?.data ?? []).map((a) => {
    const d = bare(a.domain), common = a.shared ?? 0, theirs = a.keywords ?? 0, mine = sites[0].kw ?? 0;
    return { dom: d, type: DIRECTORY_SITES.has(d) ? "Directory" : (a.traffic ?? 0) > 50_000 ? "National publisher" : "Local business", common, theirs, traffic: a.traffic ?? 0, pos: a.avg_position, level: common / Math.max(1, mine + theirs - common), tracked: tracked.has(d) ? "Tracked" : "Not tracked" };
  });

  /* ---------- citations, review sites, social (Google results for the business name) */
  const nameRes = ms.map((s) => C.filter((r) => r.endpoint === "cm_name" && extraOf(r).includes(`"${s.name}"`)).flatMap((r) => (r.data ?? []) as { domain: string; url: string | null; title: string | null; snippet: string | null; rating: number | null; votes: number | null }[]));
  const nameSearched = nameRes.some((l) => l.length > 0);
  const mentions = (i: number, r: { title: string | null; snippet: string | null; url: string | null }) => {
    const t = `${r.title ?? ""} ${r.snippet ?? ""} ${r.url ?? ""}`.toLowerCase(), nm = ms[i].name.toLowerCase(), ph = (ms[i].phone ?? "").replace(/\D/g, "").slice(-7);
    return t.includes(nm.slice(0, Math.min(14, nm.length))) || (ph.length === 7 && t.replace(/\D/g, "").includes(ph)) || t.includes(domains[i].split(".")[0]);
  };
  const cit: Citation[] = DIRECTORIES.map(([name, kind, dom]) => {
    const hits = ms.map((s, i) => (dom === "google.com" ? (s.own ? !!local.profile : !!s.profileKey) ? `https://www.google.com/maps?cid=${sites[i].profile?.cid ?? ""}` : null : nameRes[i].find((r) => onSite(r.domain, dom) && mentions(i, r))?.url ?? null));
    return { name, kind, domain: dom, listed: hits.map((h, i) => (dom === "google.com" ? !!(i === 0 ? local.profile : ms[i].profileKey) : !!h)), urls: hits };
  });
  const known = new Set([...DIRECTORIES.map((d) => d[2]), ...domains]);
  const citExtra = ms.map((_, i) => new Set(nameRes[i].filter((r) => r.domain && !known.has(r.domain) && ![...known].some((k) => r.domain.endsWith(`.${k}`)) && mentions(i, r)).map((r) => r.domain)).size);
  const rev: ReviewSite[] = [
    { platform: "Google", r: sites.map((s) => (s.rating != null ? [s.rating, s.reviews ?? 0] as [number, number] : null)), source: "my_business_info" },
    ...REVIEW_SITES.map(([platform, dom]) => ({ platform, source: "Rating shown in Google results (rich snippet)", r: ms.map((_, i) => { const h = nameRes[i].find((r) => onSite(r.domain, dom) && r.rating != null && mentions(i, r)); return h ? [h.rating!, h.votes ?? 0] as [number, number] : null; }) })),
  ].filter((x) => x.r.some(Boolean));
  const social = SOCIAL.map(([name, dom]) => ({ name, on: ms.map((_, i) => nameRes[i].some((r) => onSite(r.domain, dom) && mentions(i, r)) || (dom === "x.com" && nameRes[i].some((r) => onSite(r.domain, "twitter.com") && mentions(i, r)))) }));
  const ytRows = C.filter((r) => r.endpoint === "cm_youtube");
  const yt = ms.flatMap((s, i) => {
    const vids = ytRows.filter((r) => extraOf(r) === s.name).flatMap((r) => (r.data ?? []) as { title: string | null; url: string | null; channel: string | null; views: number | null; date: string | null }[]);
    const nm = s.name.toLowerCase().slice(0, 10), br = domains[i].split(".")[0];
    return vids.filter((v) => { const ch = (v.channel ?? "").toLowerCase().replace(/\s/g, ""); return ch.includes(nm.replace(/\s/g, "")) || ch.includes(br); }).map((v) => ({ site: i, title: v.title ?? "", url: v.url, views: v.views, date: v.date }));
  });

  /* ---------- Google Business Profile */
  const gbp = ms.map((s, i) => {
    const items = reviewsFor(s), st = items.length ? reviewStats(items) : null;
    const prof = sites[i].profile;
    const dist = prof?.distribution ? [5, 4, 3, 2, 1].map((k) => Number(prof.distribution[String(k)] ?? 0)) : st ? st.distribution.map((d) => d.count) : [0, 0, 0, 0, 0];
    return {
      posts: latestPosts(sites[i].profileKey), replyRate: st?.replyRate ?? null, dist,
      monthly: mk.map((m) => st?.monthly.find((x) => x.month === m)?.count ?? 0),
      topics: Object.fromEntries((prof?.topics ?? []).map((t) => [t.topic, t.count])),
    };
  });

  /* ---------- website build */
  const lh = domains.map((d) => { const r = C.find((x) => x.endpoint === "cm_lighthouse" && extraOf(x) === d) ?? C.find((x) => x.endpoint === "cm_lighthouse" && String((x.params as Json).domain) === d); const v = r?.data as Json | undefined; return v ? { m: (v.mobile ?? {}) as Json, d: (v.desktop ?? {}) as Json } : null; });
  const pagesOf = (i: number) => C.filter((r) => r.endpoint === "cm_content" && onSite(bare(extraOf(r)), domains[i])).map((r) => ({ url: extraOf(r), ...(r.data as { words: number; headings: string[]; text: string }) }));
  const moneyOf = (i: number) => { const l = pagesOf(i); return { home: l.find((p) => pathOf(p.url) === "/"), svc: l.find((p) => pathOf(p.url) !== "/" && !/about/i.test(p.url)), about: l.find((p) => /about/i.test(p.url)) }; };
  const money = domains.map((_, i) => moneyOf(i));
  const sect: Record<string, boolean[][]> = {};
  for (const [k, s] of Object.entries(SECTIONS)) sect[k] = s.rows.map(([, re]) => money.map((m) => { const p = m[k as "home" | "svc" | "about"]; return !!p && re.test(`${p.headings.join(" \n")} \n${p.text}`); }));
  const urlsOf = (i: number) => [...tp[i].map((p) => p.url), ...links[i].pages.map((p) => pathOf(p.page)), ...pagesOf(i).map((p) => pathOf(p.url))];
  const eeat = EEAT.map(([, re]) => domains.map((_, i) => urlsOf(i).some((u) => re.test(u))));
  const TYPES = ["Service", "Location", "Blog", "Gallery", "Other"];
  const types = Object.fromEntries(TYPES.map((t) => [t, tp.map((l) => l.filter((p) => (t === "Other" ? !["Service", "Location", "Blog", "Gallery"].includes(p.type) : p.type === t)).length)]));

  /* ---------- AI answers */
  const engines = [...new Set(ai.latest.map((c) => c.engine))] as EngineKey[];
  const bs = ai.ok ? brandStats(ai, domains[0]) : [];
  const mentionsAi = engines.map((e) => ms.map((s, i) => { const b = bs.find((x) => (i === 0 ? x.own : bare(x.domain) === domains[i] || x.name.toLowerCase().startsWith(s.name.toLowerCase().slice(0, 8)))); return b?.engines[e]?.mentions ?? 0; }));
  const aikws = tk.filter((t) => t.feats.includes("ai overview")).map((t) => ({ kw: t.kw, vol: t.vol, cited: t.aiCited.slice(0, 6).join(", ") || "–", you: t.aiCited.some((d) => onSite(d, domains[0])) ? "Yes" : "No" }));
  const ads = rows.filter((r) => (r.serp?.ads ?? []).length).map((r) => ({ kw: r.keyword, who: r.serp!.ads }));

  const m: Module = {
    clientId, today: new Date().toISOString().slice(0, 10), target, sites, months: mk.map(monthLabel), weeks: weeks.map((w) => new Date(`${w}T00:00:00Z`).toLocaleString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })),
    wAvg, wSov, tk, gk, tp, links, lg, lgFetched: (lgRow?.fetched_at as string) ?? null, discovery: disc, cit, citExtra, rev, social, yt, gbp,
    build: { lh, words: [money.map((x) => x.home?.words ?? null), money.map((x) => x.svc?.words ?? null), money.map((x) => x.about?.words ?? null)], sect, eeat, pages: tp.map((l) => l.length), types },
    ai: { engines, mentions: mentionsAi, prompts: ai.latest.length, kws: aikws }, ads, wins: [], lastCheck: ranks.lastChecked,
    nameSearched, contentFetched: C.some((r) => r.endpoint === "cm_content"), lhFetched: lh.some(Boolean), ytFetched: ytRows.length > 0, fetched,
  };
  m.wins = quickWins(m);
  return m;
}

/* ------------------------------------------------------------------ quick wins (code computes, rules word them) */
const EFF = { Low: 1, Medium: 2, High: 3 } as const, CONF = { High: 1, Medium: 0.75, Low: 0.5 } as const;
export function quickWins(m: Module): Win[] {
  const me = m.sites[0], comps = m.sites.slice(1), out: Omit<Win, "rank">[] = [];
  // only keywords that share a word with what the business itself tracks (its services), never unrelated high-volume terms
  const STOP = new Set(["near", "best", "the", "for", "and", "with", "how", "what", "cost", "price", "company", "companies", "services", "service", "local", "top"]);
  const vocab = new Set(m.tk.flatMap((t) => words(t.kw)).filter((w) => !STOP.has(w)));
  const relevant = (k: string) => words(k).some((w) => vocab.has(w) || vocab.has(w.replace(/s$/, "")));
  for (const g of m.gk.filter((x) => (x.cats.includes("untapped") || x.cats.includes("weak")) && (x.vol ?? 0) >= 30 && (x.kd ?? 0) <= 40 && relevant(x.kw)).slice(0, 25)) {
    const gain = Math.round((g.vol ?? 0) * ctr(5) * 10) / 10;
    out.push({ key: `gap:${g.kw}`, type: "Target a keyword gap", title: `Rank for "${g.kw}"`, page: g.page, where: g.section, gain, effort: g.action === "New page" ? "High" : "Low", conf: g.cats.includes("weak") ? "High" : "Medium", screen: ["kwgap", "rankings", "overview"],
      why: `${g.vol} searches a month. ${comps.filter((_, i) => g.pos[i + 1] != null).map((c) => `${c.name} ranks #${g.pos[c.k]}`).join(", ") || "Competitors rank"}; ${g.pos[0] != null ? `you rank #${g.pos[0]}` : "you don't rank"}.`,
      steps: [g.action === "New page" ? "Create the page (only if the business offers this)." : `Open ${g.page}.`, g.section, "Use the keyword in a heading and once in the first paragraph.", "Link to it from the home page or a related service page."] });
  }
  const myCities = new Set(m.tp[0].filter((p) => p.type === "Location").map((p) => p.url.toLowerCase()));
  const seenCity = new Set<string>();
  for (const [i, list] of m.tp.entries()) {
    if (i === 0) continue;
    for (const p of list.filter((x) => x.type === "Location" && x.match === "Missing")) {
      const slug = p.url.split("/").filter(Boolean).pop() ?? p.url; if (seenCity.has(slug) || myCities.has(p.url.toLowerCase())) continue; seenCity.add(slug);
      out.push({ key: `city:${slug}`, type: "Create a city page", title: `Create a page for ${slug.replace(/-/g, " ")}`, page: `/new: ${slug}`, where: "New page", gain: Math.round(p.traffic * 0.3 * 10) / 10, effort: "High", conf: "Medium", screen: ["toppages", "kwgap"],
        why: `${m.sites[i].name} gets about ${p.traffic} visits a month from ${p.url}; you have no matching page.`, steps: ["Only if you serve this town: create a page with the town in the title and H1.", "Add local proof: projects, reviews and the drive time from your office.", "Link it from the service-area list."] });
      if (seenCity.size >= 8) break;
    }
  }
  for (const [k, s] of Object.entries(SECTIONS)) s.rows.forEach(([label], r) => {
    const b = m.build.sect[k][r]; const c = b.slice(1).filter(Boolean).length;
    if (!b[0] && c >= 2 && m.contentFetched) out.push({ key: `sect:${k}:${label}`, type: "Add a missing section", title: `Add "${label}" to your ${s.label.toLowerCase()}`, page: k === "home" ? "/" : s.label, where: "New section", gain: 3, effort: "Low", conf: "Medium", screen: ["build"],
      why: `${c} of ${b.length - 1} competitors have it on their ${s.label.toLowerCase()}; yours doesn't.`, steps: ["Add the section only if it's true for the business.", "Keep it short and near the call to action."] });
  });
  for (const c of m.cit.filter((x) => !x.listed[0] && x.listed.slice(1).filter(Boolean).length >= 2))
    out.push({ key: `cit:${c.name}`, type: "Get listed (citation)", title: `Get listed on ${c.name}`, page: c.domain, where: "Business listing", gain: 2, effort: "Low", conf: "Medium", screen: ["citations", "backlinks"],
      why: `${c.listed.slice(1).filter(Boolean).length} competitors are listed on ${c.name}; you weren't found there.`, steps: [`Create or claim the listing on ${c.domain}.`, "Use exactly the same name, address and phone as the website and Google profile.", "Add the website link, hours, photos and services."] });
  for (const l of m.lg.filter((x) => (x.dr ?? 0) >= 25 && (x.spam ?? 0) < 30 && x.n >= 2).slice(0, 15))
    out.push({ key: `link:${l.dom}`, type: "Win a backlink", title: `Get a link from ${l.dom}`, page: l.dom, where: l.type, gain: Math.round((l.dr ?? 0) / 10 * 10) / 10, effort: "Medium", conf: l.n >= 3 ? "High" : "Medium", screen: ["linkgap", "backlinks"],
      why: `Links to ${l.n} competitors, not to you. Domain Rank ${l.dr}, spam score ${l.spam ?? "–"}.`, steps: [l.how, "Note the result in the task when done."] });
  const pm = m.gbp.map((g) => (g.posts?.posts ?? []).filter((p) => (p.date ?? "") >= new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)).length / 3);
  const leadPosts = Math.max(...pm.slice(1), 0);
  if (pm[0] < leadPosts) out.push({ key: "gbp:posts", type: "Google Business Profile", title: "Post on Google Business Profile every week", page: "Google Business Profile", where: "Posts", gain: 4, effort: "Low", conf: "Medium", screen: ["gbp", "social", "rankings"],
    why: `You post about ${pm[0].toFixed(1)} times a month; the most active competitor posts ${leadPosts.toFixed(1)}.`, steps: ["Post one update a week: a recent project with a photo.", "Add a button to the matching service page."] });
  const rv = m.gbp.map((g) => sum(g.monthly.slice(-3), (x) => x) / 3), leadRv = Math.max(...rv.slice(1), 0);
  if (rv[0] < leadRv) out.push({ key: "gbp:reviews", type: "Reviews", title: "Ask every finished job for a Google review", page: "Google Business Profile", where: "Reviews", gain: 5, effort: "Low", conf: "Medium", screen: ["gbp", "citations", "rankings"],
    why: `You get about ${rv[0].toFixed(1)} new Google reviews a month; the leader gets ${leadRv.toFixed(1)}.`, steps: ["Send the review link by text after each job.", "Reply to every review within two days."] });
  const lhm = m.build.lh[0]?.m;
  if (lhm && ((typeof lhm.performance === "number" && lhm.performance < 50) || (typeof lhm.lcp_ms === "number" && lhm.lcp_ms > 4000)))
    out.push({ key: "speed:home", type: "Speed", title: "Make the home page load faster on phones", page: "/", where: "Whole page", gain: 3, effort: "Medium", conf: "Medium", screen: ["build"],
      why: `Mobile speed score ${lhm.performance ?? "–"}, LCP ${typeof lhm.lcp_ms === "number" ? (lhm.lcp_ms / 1000).toFixed(1) : "–"} s.`, steps: ["Compress and resize the hero image.", "Remove unused scripts and plugins.", "Turn on caching and a CDN."] });
  const ytm = m.sites.map((_, i) => m.yt.filter((v) => v.site === i && (v.date ?? "") >= new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)).length / 12);
  if (ytm[0] < Math.max(...ytm.slice(1), 0)) out.push({ key: "social:yt", type: "Social and video", title: "Publish short project videos on YouTube", page: "YouTube", where: "Channel", gain: 2, effort: "Medium", conf: "Low", screen: ["social"],
    why: `Competitors publish up to ${Math.max(...ytm.slice(1)).toFixed(1)} videos a month; you publish ${ytm[0].toFixed(1)}.`, steps: ["Film a 30-60 second walk-through of a finished job.", "Use the service and town in the title.", "Embed it on the matching service page."] });
  void me;
  return out.map((w) => ({ ...w, score: (w.gain * CONF[w.conf]) / EFF[w.effort] })).sort((a, b) => b.score - a.score).map((w, i) => { const { score: _s, ...rest } = w; void _s; return { ...rest, rank: i + 1 }; });
}
