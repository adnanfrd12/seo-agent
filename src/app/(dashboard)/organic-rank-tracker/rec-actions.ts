"use server";

import { enqueue } from "@/lib/aiv/queue";
import { budgetBlock, budgetOf } from "@/lib/aiv/pricing";
import { configForClient } from "@/lib/org/config";
import { runWorker } from "@/lib/aiv/jobs";
import { after } from "next/server";
import { ortContext } from "@/lib/ort/data";
import { pagesFor } from "@/lib/ort/jobs-more";
import { addToLatestRun } from "@/lib/ort/runs";
import { pagedIn } from "@/lib/db/paged";
import { revalidatePath } from "@/lib/revalidate";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
const fail = (e: unknown): Fail => ({ ok: false, error: e instanceof Error ? e.message : "Something went wrong. Try again." });
const kick = () => after(async () => { await runWorker(createAdminClient(), 250_000).catch((e) => console.error("ort-kick", e instanceof Error ? e.message : e)); });

/** The price shown on the "Analyse with AI" button, worked out from the stored settings (brief 10A: estimate before the click). */
function aiEstimate(r: Record<string, number>) {
  const perPage = r.ai_tokens_per_page ?? 4000, fixed = r.ai_tokens_fixed ?? 2500, out = r.ai_output_tokens ?? 4000;
  return ((perPage * 4 + fixed) / 1e6) * (r.ai_input_per_million ?? 4) + (out / 1e6) * (r.ai_output_per_million ?? 20);
}
async function rates(admin: import("@supabase/supabase-js").SupabaseClient) {
  return Object.fromEntries(((await admin.from("ort_rates").select("key, price")).data ?? []).map((r) => [r.key as string, Number(r.price)])) as Record<string, number>;
}

export interface KeywordTools {
  page: string | null; target: string | null; aiConnected: boolean; aiPrice: number;
  compare: { at: string; result: { rows: { label: string; yours: string | number; top: string | number }[]; missing: string[]; urls: { url: string; error: string | null }[] } } | null;
  analysis: { id: string; status: string; error: string | null; at: string; model: string | null; cost: number; price: number; result: { summary: string; top_pages: { url: string; what_it_does_well: string }[]; steps: { action: string; why: string; gain: string; time: string }[]; missing_topics: string[]; cautions: string[] } | null } | null;
}

export async function keywordToolsAction(trackerId: string, keywordId: string, engine: string, device: string): Promise<{ ok: true; tools: KeywordTools } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const { data: k } = await ctx.admin.from("ort_keywords").select("id, target_url").eq("id", keywordId).eq("tracker_id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
    if (!k) return { ok: false, error: "That keyword no longer exists." };
    const [{ data: cmp }, { data: an }, { data: chk }, r, cfg] = await Promise.all([
      ctx.admin.from("ort_page_compares").select("result, compared_at").eq("keyword_id", keywordId).gte("expires_at", new Date().toISOString()).order("compared_at", { ascending: false }).limit(1).maybeSingle(),
      ctx.admin.from("ort_ai_analyses").select("id, status, error, created_at, model, cost, result, facts").eq("keyword_id", keywordId).gte("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ctx.admin.from("ort_checks").select("url").eq("keyword_id", keywordId).eq("engine", engine).eq("device", device).eq("status", "ok").order("checked_at", { ascending: false }).limit(1).maybeSingle(),
      rates(ctx.admin), configForClient(ctx.client.id),
    ]);
    return { ok: true, tools: {
      page: (chk?.url as string | null) ?? null, target: (k.target_url as string | null) ?? null, aiConnected: cfg.has("ANTHROPIC_API_KEY"), aiPrice: aiEstimate(r),
      compare: cmp ? { at: cmp.compared_at as string, result: cmp.result as NonNullable<KeywordTools["compare"]>["result"] } : null,
      analysis: an ? { id: an.id as string, status: an.status as string, error: an.error as string | null, at: an.created_at as string, model: an.model as string | null, cost: Number(an.cost), price: Number((an.facts as { shown_price?: number })?.shown_price ?? 0), result: an.result as NonNullable<KeywordTools["analysis"]>["result"] } : null,
    } };
  } catch (e) { return fail(e); }
}

export async function setTargetUrlAction(trackerId: string, keywordId: string, url: string): Promise<{ ok: true } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change this." };
    const clean = url.trim();
    if (clean && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(clean)) return { ok: false, error: "Enter a full page address that starts with https://." };
    const { error } = await ctx.admin.from("ort_keywords").update({ target_url: clean || null }).eq("id", keywordId).eq("tracker_id", trackerId).eq("client_id", ctx.client.id);
    if (error) return { ok: false, error: "Couldn't save the page. Try again." };
    revalidatePath(`/organic-rank-tracker/${trackerId}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function requestCompareAction(trackerId: string, keywordId: string, engine: string, device: string): Promise<{ ok: true } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can run this." };
    const got = await pagesFor(ctx.admin, trackerId, keywordId, engine, device);
    if (!got) return { ok: false, error: "That keyword no longer exists." };
    if (!got.yours) return { ok: false, error: "Which page should rank for this keyword? Save a page first." };
    if (got.top.length < 2) return { ok: false, error: "There is no stored results page to compare with yet. Run a check first." };
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_page_compare", payload: { tracker_id: trackerId, keyword_id: keywordId, engine, device }, idempotency_key: `ort-compare:${keywordId}:${Math.floor(Date.now() / 60_000)}`, max_attempts: 1, timeout_seconds: 120 }]);
    kick();
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function requestAnalysisAction(trackerId: string, keywordId: string, engine: string, device: string): Promise<{ ok: true; id: string; price: number } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can run this." };
    const cfg = await configForClient(ctx.client.id);
    if (!cfg.has("ANTHROPIC_API_KEY")) return { ok: false, error: "Connect AI in Integrations first." };
    const got = await pagesFor(ctx.admin, trackerId, keywordId, engine, device);
    if (!got) return { ok: false, error: "That keyword no longer exists." };
    if (!got.yours) return { ok: false, error: "Which page should rank for this keyword? Save a page first." };
    const { data: active } = await ctx.admin.from("ort_ai_analyses").select("id").eq("keyword_id", keywordId).in("status", ["queued", "running"]).limit(1).maybeSingle();
    const price = aiEstimate(await rates(ctx.admin));
    if (active) return { ok: true, id: active.id as string, price };
    const block = budgetBlock(await budgetOf(ctx.admin, ctx.client.id), price);
    if (block) return { ok: false, error: block };
    const { data: rows } = await ctx.admin.from("ort_keyword_series").select("series, first_position, best_position").eq("keyword_id", keywordId);
    const { data: kw } = await ctx.admin.from("ort_keywords").select("tags").eq("id", keywordId).maybeSingle();
    const facts = { engine, device, shown_price: price, page: got.yours, top10: got.items.slice(0, 10).map((i) => ({ position: i.rank_group, site: i.domain, url: i.url, title: i.title })), series: rows ?? [], tags: kw?.tags ?? [] };
    const { data: ins, error } = await ctx.admin.from("ort_ai_analyses").insert({ client_id: ctx.client.id, tracker_id: trackerId, keyword_id: keywordId, engine, device, facts, requested_by: ctx.user.id, status: "queued" }).select("id").maybeSingle();
    if (error || !ins) return { ok: false, error: "An analysis is already running for this keyword." };
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_ai_analysis", payload: { analysis_id: ins.id }, idempotency_key: `ort-ai:${ins.id}`, max_attempts: 1, timeout_seconds: 290 }]);
    kick();
    return { ok: true, id: ins.id as string, price };
  } catch (e) { return fail(e); }
}

export async function markRecAction(id: string, done: boolean): Promise<{ ok: true } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change this." };
    const { data: r } = await ctx.admin.from("ort_recommendations").select("id, facts, tracker_id").eq("id", id).eq("client_id", ctx.client.id).maybeSingle();
    if (!r) return { ok: false, error: "That recommendation no longer exists." };
    if (done) await ctx.admin.from("ort_recommendations").update({ status: "done", done_at: new Date().toISOString(), done_by: ctx.user.id, position_at_done: (r.facts as { position?: number | null }).position ?? null }).eq("id", id);
    else await ctx.admin.from("ort_recommendations").update({ status: "open", done_at: null, done_by: null, position_at_done: null }).eq("id", id);
    revalidatePath(`/organic-rank-tracker/${r.tracker_id}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export type AddOrigin = "trending" | "research" | "search_console" | "bing";
/**
 * Adds searches to a tracker in bulk. origin says where they came from (shown as a tag in the keyword list). With checkNow,
 * their rankings are checked straight away as part of the tracker's last run, so that run's list holds them too.
 */
export async function addTrendingAction(trackerId: string, keywords: string[], origin: AddOrigin, checkNow = false): Promise<{ ok: true; added: number; message: string } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can add keywords." };
    const { data: t } = await ctx.admin.from("ort_trackers").select("id, self_enabled").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    const words = [...new Set(keywords.map((k) => k.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))].slice(0, 2000);
    if (!words.length) return { ok: false, error: "Pick at least one keyword." };
    if (!t.self_enabled) await ctx.admin.from("ort_trackers").update({ self_enabled: true }).eq("id", t.id);
    // looked up 100 at a time: a long keyword list in one request address is refused ("Bad Request")
    const { data: have, error: he } = await pagedIn<{ id: string; keyword: string; removed_at: string | null }>(words, (c, a, b) => ctx.admin.from("ort_keywords").select("id, keyword, removed_at").eq("tracker_id", t.id).in("keyword", c).order("id").range(a, b), 100);
    if (he) return { ok: false, error: "Couldn't read the tracker's keywords. Try again." };
    const by = new Map(have.map((h) => [h.keyword, h]));
    const fresh = words.filter((w) => !by.has(w));
    const ids: string[] = [];
    for (let i = 0; i < fresh.length; i += 500) {
      const { data: ins, error } = await ctx.admin.from("ort_keywords").insert(fresh.slice(i, i + 500).map((keyword) => ({ client_id: ctx.client.id, tracker_id: t.id, keyword, self_tracked: true, origin, added_by: ctx.user.id }))).select("id");
      if (error) return { ok: false, error: `Couldn't add the keywords: ${error.message}` };
      ids.push(...(ins ?? []).map((r) => r.id as string));
    }
    const back = have.map((h) => h.id);
    for (let i = 0; i < back.length; i += 200) await ctx.admin.from("ort_keywords").update({ self_tracked: true, removed_at: null, hidden_at: null }).in("id", back.slice(i, i + 200));
    ids.push(...back);
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_keyword_metrics", payload: { tracker_id: t.id }, idempotency_key: `ort-metrics:${t.id}:${Date.now()}`, max_attempts: 2, timeout_seconds: 120 }]);
    let note = "They are checked on the next run and show \"first check pending\" until then.";
    if (checkNow) {
      try { const r = await addToLatestRun(ctx.admin, t.id, ids); if (r.message) note = r.message; }
      catch (e) { note = `Not checked now: ${e instanceof Error ? e.message : "try Check now in the keyword list"}.`; }
    }
    kick();
    revalidatePath(`/organic-rank-tracker/${trackerId}`); revalidatePath("/organic-rank-tracker");
    const n = fresh.length, re = back.length;
    return { ok: true, added: n, message: `${n.toLocaleString("en-US")} keyword${n === 1 ? "" : "s"} added${re ? `, ${re} already in the tracker` : ""}. ${note}` };
  } catch (e) { return fail(e); }
}

export async function refreshTrendingAction(trackerId: string): Promise<{ ok: true; message: string } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can run this." };
    const { data: t } = await ctx.admin.from("ort_trackers").select("id, trending_enabled, location_code").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    if (!t.trending_enabled) return { ok: false, error: "Trending searches are off for this tracker. Switch them on in the tracker form." };
    if (!t.location_code) return { ok: false, error: "Pick a place in the tracker form first." };
    const need = 10 * 0.011 + 0.09 + 50 * 0.00012;
    const block = budgetBlock(await budgetOf(ctx.admin, ctx.client.id), need);
    if (block) return { ok: false, error: block };
    await enqueue(ctx.admin, [
      { client_id: ctx.client.id, kind: "ort_trending_site", payload: { tracker_id: t.id }, idempotency_key: `ort-trend-site-now:${t.id}:${Date.now()}`, max_attempts: 2, timeout_seconds: 120 },
      { client_id: ctx.client.id, kind: "ort_trending_market", payload: { tracker_id: t.id }, idempotency_key: `ort-trend-market-now:${t.id}:${Date.now()}`, max_attempts: 2, timeout_seconds: 280 },
    ]);
    kick();
    return { ok: true, message: "Refreshing. The new searches appear here in a minute." };
  } catch (e) { return fail(e); }
}

/** Hides searches from the trending list of one tracker, or brings them back. Hidden searches stay hidden after each daily import. */
export async function hideSearchesAction(trackerId: string, keywords: string[], hide: boolean): Promise<{ ok: true; message: string } | Fail> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change this list." };
    const { data: t } = await ctx.admin.from("ort_trackers").select("id").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    const words = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].slice(0, 5000);
    if (!words.length) return { ok: false, error: "Pick at least one search." };
    for (let i = 0; i < words.length; i += 100) {
      const part = words.slice(i, i + 100);
      const { error } = hide
        ? await ctx.admin.from("ort_trending_hidden").upsert(part.map((keyword) => ({ client_id: ctx.client.id, tracker_id: t.id, keyword, hidden_by: ctx.user.id })), { onConflict: "tracker_id,keyword", ignoreDuplicates: true })
        : await ctx.admin.from("ort_trending_hidden").delete().eq("tracker_id", t.id).in("keyword", part);
      if (error) return { ok: false, error: `Couldn't save it: ${error.message}` };
    }
    revalidatePath(`/organic-rank-tracker/${trackerId}`);
    const n = words.length;
    return { ok: true, message: hide ? `${n.toLocaleString("en-US")} search${n === 1 ? "" : "es"} hidden. Use Show hidden to bring them back.` : `${n.toLocaleString("en-US")} search${n === 1 ? "" : "es"} back in the list.` };
  } catch (e) { return fail(e); }
}
