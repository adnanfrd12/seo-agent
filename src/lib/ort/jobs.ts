import "server-only";
import { pagedIn, pagedRows } from "@/lib/db/paged";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adsBatch } from "./words";
import { DfsError, dfsPostAll } from "@/lib/dataforseo/client";
import { budgetBlock, budgetOf, recordUsage } from "@/lib/aiv/pricing";
import { Blocked, enqueue, type Job, type Outcome } from "@/lib/aiv/queue";
import { RateLimited } from "@/lib/aiv/providers";
import { refreshPlaces } from "./places";
import { competitorPositions, type CompactItem } from "./reader";

/**
 * The free and small paid jobs of the module (brief 6A): places refresh and cleanup, monthly searches, competitor backfill and
 * the imports merge. Paid ones check the budget first and write the real cost to the ledger.
 */
const asBlocked = (e: unknown) => { if (e instanceof DfsError) { if (e.kind === "rate_limit") throw new RateLimited(e.message, 60); if (e.kind !== "other") throw new Blocked(e.message); } throw e; };

export async function maintenance(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const what = String(job.payload.what ?? "daily");
  try {
    if (what === "places" || what === "daily") {
      const { data: last } = await admin.from("ort_locations").select("fetched_at").order("fetched_at", { ascending: false }).limit(1).maybeSingle();
      if (what === "places" || !last || Date.now() - new Date(last.fetched_at).getTime() > 7 * 864e5) await refreshPlaces(admin, job.client_id);
    }
  } catch (e) { asBlocked(e); }
  if (what === "daily") {
    const now = new Date().toISOString();
    await admin.from("ort_ai_analyses").delete().lt("expires_at", now);
    await admin.from("ort_page_compares").delete().lt("expires_at", now);
    const cut = new Date(Date.now() - 30 * 864e5).toISOString();
    await admin.from("ort_keywords").delete().lt("removed_at", cut);
    await admin.from("ort_trackers").delete().lt("deleted_at", cut);
  }
  return { cost: 0 };
}

/** Monthly searches, difficulty and trend for a tracker's keywords: one bulk call per 1,000 (brief section 9). Cached per keyword, place and language. */
export async function keywordMetrics(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const trackerId = String(job.payload.tracker_id);
  const { data: t } = await admin.from("ort_trackers").select("id, client_id, location_code, language_code, location_name").eq("id", trackerId).maybeSingle();
  if (!t || !t.location_code) return { cost: 0 };
  const { data: kws } = await pagedRows<{ id: string; keyword: string }>((a, b) => admin.from("ort_keywords").select("id, keyword").eq("tracker_id", trackerId).is("removed_at", null).order("id").range(a, b), 200_000);
  const words = [...new Set((kws ?? []).map((k) => k.keyword as string))];
  // keywords go out in chunks of 100: a long list in one request address is refused ("Bad Request")
  const { data: have } = await pagedIn<{ id: string; keyword: string; fetched_at: string }>(words.slice(0, 5000), (c, a, b) => admin.from("ort_keyword_metrics").select("id, keyword, fetched_at").eq("client_id", t.client_id).eq("location_code", t.location_code).eq("language_code", t.language_code).in("keyword", c).order("id").range(a, b), 100);
  const fresh = new Set((have ?? []).filter((h) => Date.now() - new Date(h.fetched_at).getTime() < 30 * 864e5).map((h) => h.keyword as string));
  const todo = words.filter((w) => !fresh.has(w)).slice(0, 1000);
  if (!todo.length) return { cost: 0 };
  const need = 0.09 + todo.length * 0.00012;
  const block = budgetBlock(await budgetOf(admin, t.client_id), need);
  if (block) throw new Blocked("budget reached");
  const origin = adsBatch(todo);
  let send = [...origin.keys()];
  if (!send.length) return { cost: 0 };
  let results: Record<string, unknown>[] = [], cost = 0;
  for (let attempt = 0; ; attempt++) {
    try { const r = await dfsPostAll(t.client_id, "/keywords_data/google_ads/search_volume/live", { keywords: send, location_code: t.location_code, language_code: t.language_code }); results = r.results; cost = r.cost; break; }
    catch (e) {
      // a search the provider still refuses is left out and the rest are sent again
      const bad = e instanceof Error ? /invalid characters or symbols: '([^']+)'/.exec(e.message)?.[1] : undefined;
      if (bad && attempt < 5 && send.includes(bad)) { send = send.filter((x) => x !== bad); if (send.length) continue; return { cost: 0 }; }
      asBlocked(e);
    }
  }
  await recordUsage(admin, { clientId: t.client_id, brandId: null, provider: "dataforseo", model: "ads_search_volume", engine: null, purpose: "ort_keyword_metrics", jobId: job.id, usage: { input: 0, output: 0, cached: 0 }, cost, mode: "vendor" });
  const rows = results.flatMap((r) => (origin.get(String(r.keyword ?? "").toLowerCase()) ?? [String(r.keyword ?? "").toLowerCase()]).map((kw) => ({ r, kw }))).map(({ r, kw }) => {
    const monthly = (r.monthly_searches as { search_volume?: number }[] | null) ?? [];
    const last = monthly.slice(-1)[0]?.search_volume, third = monthly.slice(-4)[0]?.search_volume;
    return {
      client_id: t.client_id, keyword: kw, location_code: t.location_code, language_code: t.language_code, search_volume: r.search_volume == null ? null : Number(r.search_volume),
      monthly_searches: monthly, volume_trend_3m: last != null && third ? Math.round(((last - third) / third) * 100) : null, cpc: r.cpc == null ? null : Number(r.cpc),
      ads_competition: typeof r.competition === "string" ? String(r.competition).toLowerCase() : null, source: "google_ads", fetched_at: new Date().toISOString(),
    };
  }).filter((r) => r.keyword);
  if (rows.length) await admin.from("ort_keyword_metrics").upsert(rows, { onConflict: "client_id,keyword,location_code,language_code" });
  return { cost };
}

/** Reads a new competitor's places from the results pages already stored: free, no provider call. */
export async function competitorBackfill(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const trackerId = String(job.payload.tracker_id), domain = String(job.payload.domain);
  const { data: comp } = await admin.from("ort_competitors").select("id, domain").eq("tracker_id", trackerId).eq("domain", domain).maybeSingle();
  if (!comp) return { cost: 0 };
  const { data: serps } = await admin.from("ort_serps").select("check_id, client_id, items").eq("tracker_id", trackerId).limit(50000);
  const rows = (serps ?? []).map((s) => {
    const [p] = competitorPositions((s.items as CompactItem[]) ?? [], [{ id: comp.id, domain: comp.domain }]);
    return { client_id: s.client_id, check_id: s.check_id, competitor_id: comp.id, position: p.position, url: p.url };
  });
  for (let i = 0; i < rows.length; i += 1000) await admin.from("ort_competitor_positions").upsert(rows.slice(i, i + 1000), { onConflict: "check_id,competitor_id" });
  await admin.from("ort_competitors").update({ backfilled_through: new Date().toISOString() }).eq("id", comp.id);
  return { cost: 0 };
}

/** After an import: puts the imported flag on the matching keywords and adds the top searches (brief 4A). Free, never blocked by the budget. */
export async function importMerge(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const trackerId = String(job.payload.tracker_id);
  const auto = !!job.payload.auto;
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", trackerId).is("deleted_at", null).maybeSingle();
  if (!t) return { cost: 0 };
  for (const [source, on, top] of [["gsc", t.gsc_enabled, t.gsc_top], ["bing", t.bing_enabled, t.bing_top]] as const) {
    if (!on) continue;
    const { data: top_ } = await admin.rpc("ort_top_imports", { p_tracker: t.id, p_source: source, p_top: top });
    const list = ((top_ ?? []) as { keyword: string }[]).map((r) => r.keyword);
    const flag = source === "gsc" ? "gsc_imported" : "bing_imported";
    const { data: have } = await pagedIn<{ id: string; keyword: string; hidden_at: string | null; removed_at: string | null }>(list.length ? list : ["\u0000"], (c, a, b) => admin.from("ort_keywords").select("id, keyword, hidden_at, removed_at").eq("tracker_id", t.id).in("keyword", c).order("id").range(a, b), 100);
    const by = new Map((have ?? []).map((k) => [k.keyword as string, k]));
    const first = !(await admin.from("ort_import_runs").select("id", { head: true, count: "exact" }).eq("tracker_id", t.id).eq("source", source)).count;
    const addNew = (first || t.import_auto_add || auto);
    const fresh = addNew ? list.filter((k) => !by.has(k)).map((keyword) => ({ client_id: t.client_id, tracker_id: t.id, keyword, [flag]: true, origin: source === "gsc" ? "search_console" : "bing", origin_detail: `Top ${top} by clicks` })) : [];
    for (let i = 0; i < fresh.length; i += 500) await admin.from("ort_keywords").insert(fresh.slice(i, i + 500));
    const mark = (have ?? []).filter((k) => !k.hidden_at && !k.removed_at).map((k) => k.id as string);
    if (mark.length) await admin.from("ort_keywords").update({ [flag]: true }).in("id", mark);
    await admin.from("ort_import_runs").insert({ client_id: t.client_id, tracker_id: t.id, source, searches_read: list.length, searches_added: fresh.length });
  }
  const day = new Date().toISOString().slice(0, 10);
  await enqueue(admin, [
    { client_id: t.client_id, kind: "ort_recommendations", payload: { tracker_id: t.id }, idempotency_key: `ort-recs-import:${t.id}:${day}`, max_attempts: 2, timeout_seconds: 120 },
    { client_id: t.client_id, kind: "ort_trending_site", payload: { tracker_id: t.id }, idempotency_key: `ort-trend-site:${t.id}:${day}`, max_attempts: 2, timeout_seconds: 120 },
    { client_id: t.client_id, kind: "ort_keyword_metrics", payload: { tracker_id: t.id }, idempotency_key: `ort-metrics:${t.id}:${day}`, max_attempts: 2, timeout_seconds: 120 }]);
  return { cost: 0 };
}
