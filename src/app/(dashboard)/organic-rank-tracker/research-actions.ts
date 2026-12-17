"use server";

import { pagedRows } from "@/lib/db/paged";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { budgetBlock, budgetOf, recordUsage } from "@/lib/aiv/pricing";
import { DfsError, dfsPostAll } from "@/lib/dataforseo/client";
import { ortContext } from "@/lib/ort/data";
import { estimateRun } from "@/lib/ort/prices";
import { SOURCES } from "@/lib/ort/sources";
import { loadRates, trackerPairs } from "@/lib/ort/runs";
import { SCHEDULE_LABEL } from "@/lib/ort/schedule";
import { revalidatePath } from "@/lib/revalidate";

type Fail = { ok: false; error: string };
const fail = (e: unknown): Fail => ({ ok: false, error: e instanceof DfsError ? e.message : e instanceof Error ? e.message : "Something went wrong. Try again." });

const QUESTION = /^(how|what|why|when|where|which|who|can|does|is|are|do|will|should)\b/i;

const input = z.object({
  source: z.enum(["ideas", "phrases", "questions", "gap", "mysite", "gsc", "bing", "paste"]),
  seed: z.string().trim().max(2000).default(""),
  trackerId: z.string().uuid().optional(),
  location: z.number().int().optional(), language: z.string().max(8).default("en"),
  rows: z.union([z.literal(100), z.literal(300), z.literal(500), z.literal(1000)]).default(100),
  exact: z.boolean().default(false),
});
export interface ResearchRow { keyword: string; volume: number | null; trend: number | null; cpc: number | null; competition: string | null; difficulty: number | null; intent: string | null; features: string[]; position: number | null }
type Item = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
function parse(item: Item): ResearchRow | null {
  const kd = (item.keyword_data as Item | undefined) ?? item;
  const keyword = String(kd.keyword ?? "").toLowerCase().trim();
  if (!keyword) return null;
  const info = (kd.keyword_info as Item | undefined) ?? {};
  const props = (kd.keyword_properties as Item | undefined) ?? {};
  const intent = (kd.search_intent_info as Item | undefined)?.main_intent;
  const monthly = (info.monthly_searches as { search_volume?: number }[] | null) ?? [];
  const last = monthly.slice(-1)[0]?.search_volume, third = monthly.slice(-4)[0]?.search_volume;
  const serp = (kd.serp_info as Item | undefined)?.serp_item_types as string[] | undefined;
  const ranked = ((item.ranked_serp_element as Item | undefined)?.serp_item as Item | undefined)?.rank_group;
  return {
    keyword, volume: num(info.search_volume), trend: last != null && third ? Math.round(((last - third) / third) * 100) : null, cpc: num(info.cpc),
    competition: typeof info.competition_level === "string" ? info.competition_level.toLowerCase() : null, difficulty: num(props.keyword_difficulty),
    intent: typeof intent === "string" ? intent : null, features: (serp ?? []).slice(0, 4), position: num(ranked),
  };
}
const own = async (ctx: NonNullable<Awaited<ReturnType<typeof ortContext>>>, trackerId: string | undefined) => {
  if (!trackerId) return null;
  return (await ctx.admin.from("ort_trackers").select("*").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle()).data;
};

/** The price shown before the click: calls plus a cap on rows (brief 9). */
export async function researchPriceAction(source: string, rows: number, exact: boolean): Promise<{ ok: true; price: number } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const s = SOURCES.find((x) => x.key === source); if (!s) return { ok: false, error: "Unknown source." };
    if (!s.paid) return { ok: true, price: 0 };
    const calls = source === "gap" ? 2 : 1;
    return { ok: true, price: calls * 0.012 + calls * rows * 0.00012 + (exact ? 0.075 + (rows / 1000) * 0.09 : 0) };
  } catch (e) { return fail(e); }
}


/** The country-level code the DataForSEO Labs endpoints accept for a place: a country stays as it is, a city, state or ZIP code becomes its country. */
async function labsLocation(admin: SupabaseClient, code: number): Promise<number> {
  const { data: row } = await admin.from("ort_locations").select("location_type, country_iso_code").eq("location_code", code).maybeSingle();
  if (!row || row.location_type === "Country" || !row.country_iso_code) return code;
  const { data: c } = await admin.from("ort_locations").select("location_code").eq("country_iso_code", row.country_iso_code).eq("location_type", "Country").limit(1).maybeSingle();
  return c?.location_code ?? code;
}
export async function runResearchAction(raw: z.input<typeof input>): Promise<{ ok: true; id: string; rows: ResearchRow[]; cost: number; tracked: Record<string, string[]> } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can run research." };
    const p = input.safeParse(raw); if (!p.success) return { ok: false, error: "Check the inputs and try again." };
    const i = p.data;
    const t = await own(ctx, i.trackerId);
    const loc = i.location ?? t?.location_code ?? 2840, lang = i.language || t?.language_code || "en";
    const seeds = i.seed.split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    let rows: ResearchRow[] = [], cost = 0;
    if (i.source === "gsc" || i.source === "bing") {
      if (!t) return { ok: false, error: "Pick a tracker that has this connection on." };
      const { data } = await ctx.admin.rpc("ort_top_imports", { p_tracker: t.id, p_source: i.source, p_top: i.rows });
      rows = ((data ?? []) as { keyword: string; clicks: number; impressions: number }[]).map((r) => ({ keyword: r.keyword, volume: null, trend: null, cpc: null, competition: null, difficulty: null, intent: null, features: [], position: null }));
    } else {
      if (!seeds.length) return { ok: false, error: i.source === "mysite" || i.source === "gap" ? "Enter a website." : "Enter a keyword." };
      const est = (await researchPriceAction(i.source, i.rows, i.exact)); if (!est.ok) return est;
      const block = budgetBlock(await budgetOf(ctx.admin, ctx.client.id), est.price); if (block) return { ok: false, error: block };
      const base = { location_code: loc, language_code: lang };
      // the Labs endpoints take whole countries only (a city code answers 40501 "Invalid Field: location_code"); the Google Ads volume call below keeps the tracker's own place
      const labs = { location_code: await labsLocation(ctx.admin, loc), language_code: lang };
      const call = async (path: string, body: Record<string, unknown>) => { const r = await dfsPostAll(ctx.client.id, path, { ...labs, ...body }); cost += r.cost; return ((r.results[0]?.items ?? []) as Item[]); };
      if (i.source === "ideas") rows = (await call("/dataforseo_labs/google/keyword_ideas/live", { keywords: seeds.slice(0, 20), limit: i.rows })).map(parse).filter((r): r is ResearchRow => !!r);
      else if (i.source === "phrases") rows = (await call("/dataforseo_labs/google/keyword_suggestions/live", { keyword: seeds[0], limit: i.rows })).map(parse).filter((r): r is ResearchRow => !!r);
      else if (i.source === "questions") rows = (await call("/dataforseo_labs/google/keyword_suggestions/live", { keyword: seeds[0], limit: Math.min(1000, i.rows * 3) })).map(parse).filter((r): r is ResearchRow => !!r && QUESTION.test(r.keyword)).slice(0, i.rows);
      else if (i.source === "mysite") rows = (await call("/dataforseo_labs/google/ranked_keywords/live", { target: seeds[0].replace(/^https?:\/\//, "").replace(/\/.*$/, ""), limit: i.rows })).map(parse).filter((r): r is ResearchRow => !!r);
      else if (i.source === "gap") {
        const mine = t?.domain as string | undefined;
        if (!mine) return { ok: false, error: "Pick the tracker whose site to compare with." };
        const [theirs, ours] = await Promise.all([call("/dataforseo_labs/google/ranked_keywords/live", { target: seeds[0].replace(/^https?:\/\//, "").replace(/\/.*$/, ""), limit: Math.min(1000, i.rows * 2) }), call("/dataforseo_labs/google/ranked_keywords/live", { target: mine, limit: 1000 })]);
        const have = new Set(ours.map((x) => parse(x)?.keyword));
        rows = theirs.map(parse).filter((r): r is ResearchRow => !!r && !have.has(r.keyword)).slice(0, i.rows);
      } else if (i.source === "paste") rows = (await call("/dataforseo_labs/google/keyword_overview/live", { keywords: seeds.slice(0, 700) })).map(parse).filter((r): r is ResearchRow => !!r);
      if (i.exact && rows.length) {
        const r = await dfsPostAll(ctx.client.id, "/keywords_data/google_ads/search_volume/live", { ...base, keywords: rows.slice(0, 1000).map((x) => x.keyword) }); cost += r.cost;
        const vol = new Map(r.results.map((x) => [String(x.keyword).toLowerCase(), num(x.search_volume)]));
        rows = rows.map((x) => ({ ...x, volume: vol.get(x.keyword) ?? x.volume }));
      }
      await recordUsage(ctx.admin, { clientId: ctx.client.id, brandId: null, provider: "dataforseo", model: `labs_${i.source}`, engine: null, purpose: "ort_research", usage: { input: 0, output: 0, cached: 0 }, cost, mode: "vendor" });
    }
    const { data: run } = await ctx.admin.from("ort_research_runs").insert({ client_id: ctx.client.id, source: i.source, params: { seed: i.seed.slice(0, 500), rows: i.rows, location: loc, language: lang, tracker: i.trackerId ?? null }, rows: rows.length, estimated_cost: i.source === "gsc" || i.source === "bing" ? 0 : (await researchPriceAction(i.source, i.rows, i.exact) as { price: number }).price, cost, results: rows, created_by: ctx.user.id }).select("id").maybeSingle();
    return { ok: true, id: run?.id as string, rows, cost, tracked: await trackedBy(ctx, rows.map((r) => r.keyword)) };
  } catch (e) { return fail(e); }
}

async function trackedBy(ctx: NonNullable<Awaited<ReturnType<typeof ortContext>>>, words: string[]) {
  const out: Record<string, string[]> = {};
  for (let k = 0; k < words.length; k += 400) {
    const { data } = await ctx.admin.from("ort_keywords").select("keyword, ort_trackers(name)").eq("client_id", ctx.client.id).is("removed_at", null).in("keyword", words.slice(k, k + 400));
    for (const r of data ?? []) { const n = (r as unknown as { ort_trackers?: { name?: string } }).ort_trackers?.name; if (n) (out[r.keyword as string] ??= []).push(n); }
  }
  return out;
}

export async function researchHistoryAction() {
  const ctx = await ortContext(); if (!ctx) return [];
  const { data } = await ctx.admin.from("ort_research_runs").select("id, source, params, rows, cost, created_at").eq("client_id", ctx.client.id).order("created_at", { ascending: false }).limit(30);
  return (data ?? []).map((r) => ({ id: r.id as string, source: r.source as string, seed: String((r.params as { seed?: string }).seed ?? ""), rows: r.rows as number, cost: Number(r.cost), at: r.created_at as string }));
}
export async function openResearchAction(id: string): Promise<{ ok: true; rows: ResearchRow[]; tracked: Record<string, string[]> } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const { data } = await ctx.admin.from("ort_research_runs").select("results").eq("id", id).eq("client_id", ctx.client.id).maybeSingle();
    if (!data) return { ok: false, error: "That search no longer exists." };
    const rows = (data.results as ResearchRow[]) ?? [];
    return { ok: true, rows, tracked: await trackedBy(ctx, rows.map((r) => r.keyword)) };
  } catch (e) { return fail(e); }
}

/* the tracker picker (brief 9): one row per tracker with what a run costs now and after adding */
export interface PickerTracker { id: string; name: string; keywords: number; sources: string; engines: string; place: string; schedule: string; holds: number; now: number; after: number; selfOn: boolean }
export async function pickerDataAction(words: string[]): Promise<{ ok: true; trackers: PickerTracker[] } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const { data: ts } = await ctx.admin.from("ort_trackers").select("*").eq("client_id", ctx.client.id).is("deleted_at", null).order("created_at");
    const rates = await loadRates(ctx.admin);
    const list = words.map((w) => w.trim().toLowerCase()).filter(Boolean);
    const out: PickerTracker[] = [];
    for (const t of ts ?? []) {
      // paged: one request returns at most 1,000 rows, which undercounted big trackers
      const { data: kws } = await pagedRows<{ keyword: string; self_tracked: boolean; paused_at: string | null }>((a, z) => ctx.admin.from("ort_keywords").select("id, keyword, self_tracked, paused_at").eq("tracker_id", t.id).is("removed_at", null).order("id").range(a, z), 200_000);
      const live = (kws ?? []).filter((k) => k.self_tracked && !k.paused_at);
      const have = new Set((kws ?? []).map((k) => k.keyword as string));
      const holds = list.filter((w) => have.has(w)).length, fresh = list.length - holds;
      const pairs = trackerPairs(t);
      const cost = (n: number) => estimateRun(rates, { depth: t.depth, priority: t.priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, lines: pairs.map((p) => ({ ...p, keywords: n })) }).total;
      out.push({ id: t.id, name: t.name, keywords: kws?.length ?? 0, sources: [t.self_enabled && "Checked by us", t.gsc_enabled && "Search Console", t.bing_enabled && "Bing"].filter(Boolean).join(", ") || "None", engines: pairs.map((p) => `${p.engine === "bing" ? "Bing" : "Google"} ${p.device}`).join(", "), place: t.location_name ?? "No place", schedule: SCHEDULE_LABEL(t), holds, now: t.self_enabled ? cost(live.length) : 0, after: cost(live.length + fresh), selfOn: t.self_enabled });
    }
    return { ok: true, trackers: out };
  } catch (e) { return fail(e); }
}

/* saved lists */
export async function listsAction() {
  const ctx = await ortContext(); if (!ctx) return [];
  const { data } = await ctx.admin.from("ort_keyword_lists").select("id, name, source, updated_at, ort_keyword_list_items(keyword)").eq("client_id", ctx.client.id).order("updated_at", { ascending: false }).limit(100);
  const all = (data ?? []).flatMap((l) => ((l as unknown as { ort_keyword_list_items: { keyword: string }[] }).ort_keyword_list_items ?? []).map((x) => x.keyword));
  const tracked = Object.keys(await trackedBy(ctx, [...new Set(all)].slice(0, 2000)));
  const set = new Set(tracked);
  return (data ?? []).map((l) => { const items = ((l as unknown as { ort_keyword_list_items: { keyword: string }[] }).ort_keyword_list_items ?? []).map((x) => x.keyword); return { id: l.id as string, name: l.name as string, source: l.source as string | null, at: l.updated_at as string, keywords: items, tracked: items.filter((k) => set.has(k)).length }; });
}
export async function saveListAction(name: string, rows: ResearchRow[], source: string): Promise<{ ok: true } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can save lists." };
    const n = name.trim().slice(0, 80); if (!n) return { ok: false, error: "Name the list first." };
    if (!rows.length) return { ok: false, error: "Tick at least one keyword." };
    const { data: l, error } = await ctx.admin.from("ort_keyword_lists").insert({ client_id: ctx.client.id, name: n, source, created_by: ctx.user.id }).select("id").maybeSingle();
    if (error || !l) return { ok: false, error: "Couldn't save the list." };
    for (let k = 0; k < rows.length; k += 500) await ctx.admin.from("ort_keyword_list_items").upsert(rows.slice(k, k + 500).map((r) => ({ client_id: ctx.client.id, list_id: l.id, keyword: r.keyword, metrics: r })), { onConflict: "list_id,keyword" });
    revalidatePath("/organic-rank-tracker/research");
    return { ok: true };
  } catch (e) { return fail(e); }
}
export async function deleteListAction(id: string): Promise<{ ok: true } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can delete lists." };
    await ctx.admin.from("ort_keyword_lists").delete().eq("id", id).eq("client_id", ctx.client.id);
    revalidatePath("/organic-rank-tracker/research");
    return { ok: true };
  } catch (e) { return fail(e); }
}
