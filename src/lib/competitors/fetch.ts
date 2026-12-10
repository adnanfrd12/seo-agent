import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertBudget, BudgetError, recordSpend } from "@/lib/dataforseo/budget";
import { dfsPost, DfsError } from "@/lib/dataforseo/client";
import { COMP_SPECS } from "@/lib/dataforseo/competitors";
import { fetchProfile, localIdentity, type Profile } from "@/lib/dataforseo/local";
import { realSite } from "@/lib/dataforseo/rank";
import { arr, ensure, num, obj, str, type Ctx, type Json, type Spec, type Target } from "@/lib/dataforseo/research";

/**
 * Data for the Competitors module screens that the daily competitor analysis doesn't already store.
 * Every call goes through ensure() (stored in dfs_cache, reused while fresh, budget-checked, cost logged),
 * so the screens only ever read the database. Weekly: history, links, link gap. Monthly: name searches
 * (citations, review sites, social profiles), YouTube, Lighthouse and page content.
 */
const day = (v: unknown) => (typeof v === "string" ? v.slice(0, 10) : null);
const bare = (d: string | null | undefined) => (d ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
const monthStart = (back: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - back); return d.toISOString().slice(0, 10); };

export const CM_SPECS = {
  // 12+ months of organic keywords and estimated traffic (and paid) per site
  cm_hist: {
    key: "cm_hist", tier: 2, ttlDays: 30, est: 0.14, path: "/dataforseo_labs/google/historical_rank_overview/live",
    body: (t, d) => ({ target: d, location_code: t.location_code, language_code: t.language_code, date_from: monthStart(13) }),
    shape: (r) => arr(r?.items).map((i) => {
      const m = obj(i.metrics), o = obj(m.organic), p = obj(m.paid);
      return { month: `${num(i.year)}-${String(num(i.month)).padStart(2, "0")}`, keywords: num(o.count), traffic: num(o.etv), value: num(o.estimated_paid_traffic_cost), paidKeywords: num(p.count), paidCost: num(p.estimated_paid_traffic_cost) };
    }).sort((a, b) => a.month.localeCompare(b.month)),
  },
  // strongest linking websites per site (rank, spam, dofollow, first seen)
  cm_rd: {
    key: "cm_rd", tier: 2, ttlDays: 7, est: 0.035, path: "/backlinks/referring_domains/live",
    body: (_t, d) => ({ target: d, limit: 200, order_by: ["rank,desc"], include_subdomains: true }),
    shape: (r) => ({
      total: num(r?.total_count) ?? 0,
      rows: arr(r?.items).map((i) => ({
        domain: str(i.domain), rank: num(i.rank), backlinks: num(i.backlinks), spam: num(i.backlinks_spam_score), first_seen: day(i.first_seen),
        nofollow: num(obj(i.referring_links_attributes).nofollow), tld: str(i.domain)?.split(".").slice(-1)[0] ?? null,
      })).filter((x) => x.domain),
    }),
  },
  cm_anchors: {
    key: "cm_anchors", tier: 2, ttlDays: 7, est: 0.03, path: "/backlinks/anchors/live",
    body: (_t, d) => ({ target: d, limit: 60, order_by: ["referring_domains,desc"], include_subdomains: true }),
    shape: (r) => arr(r?.items).map((i) => ({ anchor: str(i.anchor) ?? "", domains: num(i.referring_domains), backlinks: num(i.backlinks) })),
  },
  cm_dpages: {
    key: "cm_dpages", tier: 2, ttlDays: 7, est: 0.03, path: "/backlinks/domain_pages/live",
    body: (_t, d) => ({ target: d, limit: 25, order_by: ["page_summary.referring_domains,desc"] }),
    shape: (r) => arr(r?.items).map((i) => { const s = obj(i.page_summary); return { page: str(i.page), domains: num(s.referring_domains), backlinks: num(s.backlinks) }; }).filter((x) => x.page),
  },
  // websites linking to at least one tracked competitor and not to the client; extra = "c1,c2,c3,c4"
  cm_linkgap: {
    key: "cm_linkgap", tier: 2, ttlDays: 7, est: 0.05, path: "/backlinks/domain_intersection/live",
    body: (t, list) => ({
      targets: Object.fromEntries((list ?? "").split(",").filter(Boolean).map((d, i) => [String(i + 1), d])),
      exclude_targets: [t.domain], intersection_mode: "partial", limit: 400, include_subdomains: true,
    }),
    shape: (r, list) => {
      const comps = (list ?? "").split(",").filter(Boolean);
      return arr(r?.items).map((i) => {
        const x = obj(i.domain_intersection);
        const hits = comps.map((_, k) => { const h = obj(x[String(k + 1)]); return str(h.target) ? h : null; });
        const any = hits.find(Boolean) ?? {};
        return {
          domain: str(any.target), rank: num(any.rank), spam: num(any.backlinks_spam_score), first_seen: day(any.first_seen),
          links: comps.map((c, k) => (hits[k] ? c : null)).filter(Boolean) as string[], backlinks: hits.reduce((a, h) => a + (num(h?.backlinks) ?? 0), 0),
        };
      }).filter((x) => x.domain);
    },
  },
  // Google results for the business name with its phone / with its city: listings, review-site ratings, social profiles
  cm_name: {
    key: "cm_name", tier: 2, ttlDays: 30, est: 0.02, path: "/serp/google/organic/live/advanced",
    body: (t, q) => ({ keyword: q, location_code: t.location_code, language_code: t.language_code, depth: 30 }),
    shape: (r) => arr(r?.items).filter((i) => i.type === "organic").map((i) => {
      const rt = obj(i.rating);
      const real = realSite(i); // Google links results through google.com/goto: the breadcrumb names the real site
      return { domain: real.domain ? bare(real.domain) : null, url: real.url, title: str(i.title)?.slice(0, 140) ?? null, snippet: str(i.description)?.slice(0, 220) ?? null, rating: num(rt.rating_value) ?? num(rt.value), votes: num(rt.votes_count) };
    }),
  },
  cm_youtube: {
    key: "cm_youtube", tier: 2, ttlDays: 30, est: 0.01, path: "/serp/youtube/organic/live/advanced",
    body: (t, q) => ({ keyword: q, location_code: t.location_code, language_code: t.language_code }),
    shape: (r) => arr(r?.items).filter((i) => i.type === "youtube_video").map((i) => ({
      title: str(i.title), url: str(i.url), channel: str(i.channel_name), channelUrl: str(i.channel_url), views: num(i.views_count), date: day(i.timestamp),
    })),
  },
  cm_content: {
    key: "cm_content", tier: 2, ttlDays: 30, est: 0.003, path: "/on_page/content_parsing/live",
    body: (_t, url) => ({ url, enable_javascript: false }),
    shape: (r) => {
      const it = obj(arr(r?.items)[0]), pc = obj(it.page_content);
      const heads: string[] = [], texts: string[] = [];
      const walk = (v: unknown) => {
        for (const t of arr(v)) {
          const h = str(t.h_title); if (h) heads.push(h.slice(0, 160));
          for (const c of arr(t.primary_content)) { const x = str(c.text); if (x) texts.push(x); }
          for (const c of arr(t.secondary_content)) { const x = str(c.text); if (x) texts.push(x); }
        }
      };
      walk(pc.main_topic); walk(pc.secondary_topic);
      const header = arr(obj(pc.header).primary_content).map((c) => str(c.text) ?? "").join(" ");
      const footer = arr(obj(pc.footer).primary_content).map((c) => str(c.text) ?? "").join(" ");
      const body = texts.join(" ");
      return { status: num(it.status_code), words: body.split(/\s+/).filter(Boolean).length, headings: heads.slice(0, 80), text: `${header}\n${body}\n${footer}`.slice(0, 30_000) };
    },
  },
} satisfies Record<string, Spec>;

export interface ModuleSite { domain: string; own: boolean; name: string; phone: string | null; city: string | null; profileKey: string | null }

/** The client and up to 4 tracked competitors, with each business's Google name, phone and the gbp_profile key that matches it. */
export async function moduleSites(db: SupabaseClient, clientId: string, target: Pick<Target, "domain">, tracked: string[]): Promise<ModuleSite[]> {
  const [{ data: profs }, { data: packs }, me] = await Promise.all([
    db.from("dfs_cache").select("params_hash, data").eq("client_id", clientId).eq("endpoint", "gbp_profile").order("fetched_at", { ascending: false }).limit(60),
    db.from("rank_checks").select("serp").eq("client_id", clientId).order("checked_on", { ascending: false }).limit(200),
    localIdentity(db, clientId),
  ]);
  const P = (profs ?? []).map((r) => ({ key: r.params_hash as string, p: r.data as Profile | null })).filter((x) => x.p);
  const packNames = new Map<string, string>();
  for (const r of packs ?? []) for (const lp of arr(obj(r.serp).local_pack)) { const d = bare(str(lp.domain)), t = str(lp.title); if (d && t && !packNames.has(d)) packNames.set(d, t); }
  const city = me?.city ?? null;
  const self = P.find((x) => x.key === "self")?.p ?? null;
  const out: ModuleSite[] = [{ domain: bare(target.domain), own: true, name: self?.title ?? me?.name ?? bare(target.domain), phone: self?.phone ?? null, city, profileKey: self ? "self" : null }];
  for (const d0 of tracked.slice(0, 4)) {
    const d = bare(d0);
    const hit = P.find((x) => x.key !== "self" && (bare(x.p?.domain) === d || bare(x.p?.url) === d));
    const brand = d.split(".")[0].replace(/-/g, " ");
    out.push({ domain: d, own: false, name: hit?.p?.title ?? packNames.get(d) ?? brand, phone: hit?.p?.phone ?? null, city, profileKey: hit?.key ?? null });
  }
  return out;
}

export interface ModuleRun { fetched: number; cost: number; errors: string[]; stoppedByBudget: boolean }
export const moduleEstimate = (sites: number) => Number((sites * (0.14 + 0.035 + 0.03 + 0.03 + 0.02 * 2 + 0.01 + 0.003 * 3 + 0.01 + 0.006) + 0.05 + 0.025).toFixed(2));

/** Weekly and monthly pulls for the module; anything still fresh is skipped (costs nothing). */
export async function refreshModule(ctx: Ctx, target: Target, tracked: string[], opts: { force?: boolean; deadline?: number; speed?: boolean } = {}): Promise<ModuleRun> {
  const rep: ModuleRun = { fetched: 0, cost: 0, errors: [], stoppedByBudget: false };
  const late = () => opts.deadline != null && Date.now() > opts.deadline;
  const run = async (label: string, spec: Spec, extra: string) => {
    if (rep.stoppedByBudget || late()) return null;
    try {
      const r = await ensure(ctx, spec, target, { force: opts.force, extra });
      if (!r.fromCache) { rep.fetched++; rep.cost += r.cost; }
      return r.data;
    } catch (e) {
      if (e instanceof BudgetError) { rep.stoppedByBudget = true; rep.errors.push(e.message); return null; }
      rep.errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
      if (e instanceof DfsError && ["auth", "payment", "config"].includes(e.kind)) rep.stoppedByBudget = true;
      return null;
    }
  };
  const comps = tracked.slice(0, 4).map(bare);
  const domains = [bare(target.domain), ...comps];
  // links summary for the client too (the competitors' come from the daily analysis)
  await run(`links ${domains[0]}`, COMP_SPECS.comp_links, domains[0]);
  await Promise.all(domains.map(async (d) => {
    await run(`history ${d}`, CM_SPECS.cm_hist, d);
    await run(`referring domains ${d}`, CM_SPECS.cm_rd, d);
    await run(`anchors ${d}`, CM_SPECS.cm_anchors, d);
    await run(`linked pages ${d}`, CM_SPECS.cm_dpages, d);
  }));
  if (comps.length) await run("link gap", CM_SPECS.cm_linkgap, comps.join(","));

  // Google Business Profile for competitors that don't have one matched yet (accepted only when the listing's website matches)
  let sites = await moduleSites(ctx.admin, ctx.clientId, target, comps);
  const me = await localIdentity(ctx.admin, ctx.clientId);
  for (const s of sites.filter((x) => !x.own && !x.profileKey)) {
    if (rep.stoppedByBudget || late()) break;
    try {
      const p = await fetchProfile(ctx, { name: s.name }, `site:${s.domain}`, me ? { lat: me.lat, lng: me.lng } : undefined);
      rep.fetched++;
      if (p && bare(p.domain ?? p.url) !== s.domain) await ctx.admin.from("dfs_cache").delete().eq("client_id", ctx.clientId).eq("endpoint", "gbp_profile").eq("params_hash", `site:${s.domain}`);
    } catch (e) { if (e instanceof BudgetError) { rep.stoppedByBudget = true; break; } rep.errors.push(`profile ${s.domain}: ${e instanceof Error ? e.message : "failed"}`); }
  }
  sites = await moduleSites(ctx.admin, ctx.clientId, target, comps);
  await Promise.all(sites.map(async (s) => {
    const q = s.phone ? `"${s.name}" "${s.phone}"` : `"${s.name}"`;
    await Promise.all([
      run(`listings ${s.domain}`, CM_SPECS.cm_name, q),
      s.city ? run(`listings ${s.domain}`, CM_SPECS.cm_name, `"${s.name}" ${s.city}`) : null,
      run(`youtube ${s.domain}`, CM_SPECS.cm_youtube, s.name),
      run(`home page ${s.domain}`, CM_SPECS.cm_content, `https://${s.domain}/`),
    ]);
  }));
  // money pages: the top service page and the About page found in each site's stored top pages
  const { data: pg } = await ctx.admin.from("dfs_cache").select("endpoint, params, data").eq("client_id", ctx.clientId).in("endpoint", ["comp_pages", "relevant_pages"]).order("fetched_at", { ascending: false }).limit(40);
  await Promise.all(domains.map(async (d) => {
    const row = (pg ?? []).find((r) => (r.endpoint === "relevant_pages" ? d === domains[0] : bare(String((r.params as Json).competitor ?? "")) === d));
    const urls = (Array.isArray(row?.data) ? (row!.data as { page: string | null }[]) : []).map((p) => p.page).filter((u): u is string => !!u);
    const svc = urls.find((u) => /servic|install|repair|replace|product|sign|roof/i.test(u) && !/blog|about|contact/i.test(u));
    const about = urls.find((u) => /about/i.test(u));
    await Promise.all([svc, about].filter((x): x is string => !!x).map((u) => run(`page ${u}`, CM_SPECS.cm_content, /^https?:/.test(u) ? u : `https://${u}`)));
  }));
  if (opts.speed !== false) await lighthouse(ctx, domains, rep, opts.force, late);
  return rep;
}

const LH_EST = 0.005;
/** Lighthouse (mobile + desktop) for each site's home page, monthly, stored per site under cm_lighthouse. */
async function lighthouse(ctx: Ctx, domains: string[], rep: ModuleRun, force: boolean | undefined, late: () => boolean) {
  const { data } = await ctx.admin.from("dfs_cache").select("params_hash, fetched_at, data").eq("client_id", ctx.clientId).eq("endpoint", "cm_lighthouse");
  // a site counts as fresh only when both devices returned a score: a failed test is retried on the next run
  const scored = (v: unknown) => ["mobile", "desktop"].every((k) => num(obj(obj(v)[k]).performance) != null);
  const fresh = new Set((data ?? []).filter((r) => Date.now() - Date.parse(r.fetched_at as string) < 30 * 86_400_000 && scored(r.data)).map((r) => r.params_hash as string));
  const todo = domains.filter((d) => force || !fresh.has(d));
  if (!todo.length || rep.stoppedByBudget || late()) return;
  try { await assertBudget(ctx.admin, ctx.clientId, todo.length * 2 * LH_EST, ctx.source); } catch (e) { if (e instanceof BudgetError) { rep.stoppedByBudget = true; return; } throw e; }
  await Promise.all(todo.map(async (d) => {
    // keep a device's score from the last month and test only the devices that have none (or everything when forced)
    const prev = (data ?? []).find((r) => r.params_hash === d && Date.now() - Date.parse(r.fetched_at as string) < 30 * 86_400_000);
    const res: Json = force ? {} : { ...obj(prev?.data) };
    let cost = 0;
    for (const device of ["mobile", "desktop"] as const) {
      if (num(obj(res[device]).performance) != null) continue;
      try {
        const r = await dfsPost(ctx.clientId, "/on_page/lighthouse/live/json", { url: `https://${d}/`, for_mobile: device === "mobile" }, { timeoutMs: 125_000, attempts: 1 });
        cost += r.cost;
        const x = obj(r.result), au = obj(x.audits), a = (k: string) => num(obj(au[k]).numericValue);
        const sc = num(obj(obj(x.categories).performance).score);
        res[device] = { performance: sc == null ? null : Math.round(sc * 100), lcp_ms: a("largest-contentful-paint"), cls: a("cumulative-layout-shift"), tbt_ms: a("total-blocking-time") };
      } catch (e) { res[device] = { error: e instanceof Error ? e.message : "failed" }; }
    }
    await recordSpend(ctx.admin, ctx.clientId, "cm_lighthouse", cost, ctx.source);
    rep.fetched++; rep.cost += cost;
    await ctx.admin.from("dfs_cache").upsert({ client_id: ctx.clientId, endpoint: "cm_lighthouse", params_hash: d, params: { domain: d }, data: res, row_count: 2, cost, fetched_at: new Date().toISOString() }, { onConflict: "client_id,endpoint,params_hash" });
  }));
}
