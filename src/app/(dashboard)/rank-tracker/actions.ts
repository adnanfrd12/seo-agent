"use server";

import { pagedIn, pagedRows } from "@/lib/db/paged";
import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import { BudgetError } from "@/lib/dataforseo/budget";
import { DfsError } from "@/lib/dataforseo/client";
import { localIdentity } from "@/lib/dataforseo/local";
import { autocomplete, placeDetails, PlacesError, resolveMapsUrl, textSearch, type Place, type Suggestion } from "@/lib/google/places";
import { LbmSyncError, syncLbmScans } from "@/lib/rank-tracker/lbm";
import { loadRunData, type RunData } from "@/lib/rank-tracker/load";
import { stopRun } from "@/lib/runs/sweep";
import { anchorOf, cancelRun, retryFailed, RunError, startRun, type Business, type RunConfig, type TopEntry } from "@/lib/rank-tracker/engine";
import {
  distanceM, GRID_SIZES, mainList, MAX_KEYWORDS, MAX_POINTS, NOT_FOUND, nextRun, normName, zoomFor,
  type GridPoint, type List, type Mode, type Priority, type Schedule, type Shape, type Unit,
} from "@/lib/rank-tracker/shared";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type Fail = { ok: false; error: string };
type R<T = object> = ({ ok: true } & T) | Fail;
const PATH = "/rank-tracker";

async function member() {
  const { user, client } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  return { user, client } as const;
}
async function editor() {
  const g = await member();
  if ("error" in g) return g;
  if (!["owner", "admin"].includes(g.client.role)) return { error: "Only owners and admins can change or run scans." } as const;
  return g;
}
function fail(e: unknown): Fail {
  if (e instanceof BudgetError || e instanceof DfsError || e instanceof RunError || e instanceof PlacesError || e instanceof LbmSyncError) return { ok: false, error: e.message };
  const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? "");
  if (/(source|external_id|synced_at).*(does not exist|schema cache)|rt_scans_external|rt_results_external/.test(msg)) return { ok: false, error: "Local Brand Manager import isn't set up yet: apply migration 20261206000043_rank_tracker_lbm.sql in Supabase." };
  if (/rt_[a-z_]+|relation .* does not exist/.test(msg)) return { ok: false, error: "Rank Tracker storage isn't set up yet: apply migration 20261205000042_rank_tracker.sql in Supabase." };
  console.error("rank-tracker", e);
  return { ok: false, error: "Something went wrong. Try again." };
}
const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const ids = (v: unknown) => (Array.isArray(v) ? v.filter(uuid).slice(0, 1000) as string[] : []);
/** run an update on ids in chunks: a long id list in one request address is refused */
async function inChunks(list: string[], fn: (chunk: string[]) => PromiseLike<{ error: unknown }>) {
  for (let i = 0; i < list.length; i += 200) { const { error } = await fn(list.slice(i, i + 200)); if (error) throw error; }
}
const cleanTags = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map((t) => String(t).trim().slice(0, 40)).filter(Boolean))].slice(0, 20) : []);

/* ------------------------------------------------------------------ business lookup (Google Places) */
export async function suggestAction(q: string, near?: { lat: number; lng: number } | null): Promise<R<{ items: Suggestion[] }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  try { return { ok: true, items: await autocomplete(g.client.id, String(q ?? ""), near ?? null) }; } catch (e) { return fail(e); }
}
export async function placeAction(input: { placeId?: string; url?: string; query?: string }): Promise<R<{ place: Place; more?: Place[] }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  try {
    if (input.placeId) return { ok: true, place: await placeDetails(g.client.id, String(input.placeId)) };
    if (input.url) return { ok: true, place: await resolveMapsUrl(g.client.id, String(input.url)) };
    const hits = await textSearch(g.client.id, String(input.query ?? ""));
    if (!hits.length) return { ok: false, error: "No business found. Try the name with the city." };
    return { ok: true, place: hits[0], more: hits.slice(1) };
  } catch (e) { return fail(e); }
}
/** The client's connected Business Profile location, as a starting business. */
export async function connectedBusinessAction(): Promise<R<{ place: Place | null }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  const me = await localIdentity(createAdminClient(), g.client.id).catch(() => null);
  if (!me || me.lat == null || me.lng == null) return { ok: true, place: null };
  if (me.placeId) { try { return { ok: true, place: await placeDetails(g.client.id, me.placeId) }; } catch { /* use the stored identity */ } }
  return { ok: true, place: { name: me.name, address: me.city, placeId: me.placeId, cid: me.cid, lat: me.lat, lng: me.lng, category: null, mapsUrl: null, phone: null, website: me.domain ? `https://${me.domain}` : null, rating: null, reviews: null } };
}

/* ------------------------------------------------------------------ scans */
export interface ScanInput {
  id?: string | null; name: string; business: Business; lat: number; lng: number; shape: Shape; size: number; unit: Unit; mode: Mode;
  radiusM: number; spacingM: number; polygon: [number, number][] | null; points: GridPoint[]; lists: List[]; language: string; device: "desktop" | "mobile";
  priority: Priority; zoom: number; schedule: Schedule; keywords: string; keywordTags: string[]; tags: string[]; groupId: string | null;
}

function validate(i: ScanInput): string | null {
  if (!i.business?.name?.trim()) return "Choose the business.";
  if (![i.lat, i.lng].every((v) => Number.isFinite(v)) || Math.abs(i.lat) > 85 || Math.abs(i.lng) > 180) return "The grid centre isn't valid.";
  if (!(GRID_SIZES as readonly number[]).includes(i.size)) return "Choose a grid size.";
  if (!["square", "circle", "area"].includes(i.shape) || !["m", "km", "mi"].includes(i.unit) || !["radius", "spacing"].includes(i.mode)) return "Check the grid settings.";
  if (!(i.radiusM > 0 && i.radiusM <= 200_000) || !(i.spacingM >= 0 && i.spacingM <= 100_000)) return "The radius must be between a few meters and 200 km.";
  if (!Array.isArray(i.points) || !i.points.length || i.points.length > MAX_POINTS + 100) return "The grid has no points.";
  if (!i.points.some((p) => p.on)) return "Turn at least one grid point on.";
  if (i.points.filter((p) => p.on).length > MAX_POINTS) return `At most ${MAX_POINTS} active points.`;
  if (!i.lists?.length || i.lists.some((l) => !["maps", "pack", "finder"].includes(l))) return "Choose at least one result list (Local Finder is recommended).";
  if (!i.name?.trim()) return "Name the scan.";
  return null;
}
const keywordList = (text: string) => [...new Map(String(text ?? "").split(/\r?\n|,/).map((k) => k.trim().replace(/\s+/g, " ").slice(0, 200)).filter((k) => k.length >= 2).map((k) => [k.toLowerCase(), k])).values()];

export async function saveScanAction(input: ScanInput, opts: { run?: boolean; confirmed?: boolean } = {}): Promise<R<{ id: string; message: string; confirm?: { estimate: number; searches: number }; runError?: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const err = validate(input);
  if (err) return { ok: false, error: err };
  const kws = keywordList(input.keywords);
  if (input.id && (await isLbm(input.id, g.client.id))) return { ok: false, error: "This report comes from Local Brand Manager: change its grid and keywords there, then Sync." };
  if (!input.id && !kws.length) return { ok: false, error: "Add at least one keyword." };
  if (kws.length > MAX_KEYWORDS) return { ok: false, error: `At most ${MAX_KEYWORDS} keywords per scan.` };
  const admin = createAdminClient();
  const b = input.business;
  const schedule: Schedule = {
    freq: input.schedule?.freq ?? "once", time: input.schedule?.time ?? "09:00", days: (input.schedule?.days ?? []).filter((d) => d >= 0 && d <= 6),
    dom: Math.min(28, Math.max(1, Number(input.schedule?.dom ?? 1))), every: Math.min(365, Math.max(1, Number(input.schedule?.every ?? 7))),
    start: input.schedule?.start || undefined, timezone: input.schedule?.timezone || "UTC", enabled: input.schedule?.enabled !== false,
  };
  const row = {
    client_id: g.client.id, name: input.name.trim().slice(0, 160), group_id: uuid(input.groupId) ? input.groupId : null,
    business: { name: b.name.slice(0, 200), address: b.address ?? null, place_id: b.place_id ?? null, cid: b.cid ?? null, category: b.category ?? null, maps_url: b.maps_url ?? null, phone: b.phone ?? null, website: b.website ?? null, rating: b.rating ?? null, reviews: b.reviews ?? null,
      lat: Number.isFinite(b.lat) ? Number(b.lat) : null, lng: Number.isFinite(b.lng) ? Number(b.lng) : null },
    center_lat: input.lat, center_lng: input.lng, shape: input.shape, grid_size: input.size, unit: input.unit, mode: input.mode,
    radius_m: Math.round(input.radiusM * 100) / 100, spacing_m: Math.round(input.spacingM * 100) / 100, polygon: input.shape === "area" ? input.polygon : null,
    points: input.points.map((p) => ({ lat: Number(p.lat.toFixed(7)), lng: Number(p.lng.toFixed(7)), on: !!p.on, row: p.row ?? null, col: p.col ?? null, custom: !!p.custom })),
    lists: [...new Set(input.lists.filter((l) => ["maps", "pack", "finder"].includes(l)))], language_code: /^[a-z]{2}(-[A-Z]{2})?$/.test(input.language) ? input.language : "en",
    device: input.device === "mobile" ? "mobile" : "desktop", priority: input.priority === "high" ? "high" : "normal",
    // worked out from the grid (every run works it out again from the points it searches)
    zoom: zoomFor(input.points, anchorOf(b, { lat: input.lat, lng: input.lng }), mainList(input.lists)),
    schedule, next_run_at: nextRun(schedule, new Date())?.toISOString() ?? null, tags: cleanTags(input.tags), updated_at: new Date().toISOString(),
  };
  try {
    let id = input.id && uuid(input.id) ? input.id : null;
    if (id) {
      const { data: cur } = await admin.from("rt_scans").select("config_version, points, center_lat, center_lng, grid_size, radius_m, shape").eq("id", id).eq("client_id", g.client.id).maybeSingle();
      if (!cur) return { ok: false, error: "Scan not found." };
      const changed = JSON.stringify(cur.points) !== JSON.stringify(row.points);
      const { error } = await admin.from("rt_scans").update({ ...row, config_version: cur.config_version + (changed ? 1 : 0) }).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await admin.from("rt_scans").insert({ ...row, created_by: g.user?.id ?? null }).select("id").single();
      if (error) throw error;
      id = data.id as string;
    }
    if (kws.length) {
      const r = await addKeywords(admin, id, g.client.id, kws, cleanTags(input.keywordTags));
      if ("error" in r) return { ok: false, error: r.error };
    }
    revalidatePath(PATH);
    if (!opts.run) return { ok: true, id, message: "Saved." };
    // the scan is saved: a run that can't start (budget, DataForSEO) is reported, never turned into a failed save
    let r: Awaited<ReturnType<typeof startRun>>;
    try { r = await startRun(admin, { scanId: id, clientId: g.client.id, trigger: "manual", userId: g.user?.id ?? null, confirmed: opts.confirmed }); }
    catch (e) { const f = fail(e); return { ok: true, id, message: "Saved.", runError: `Saved, but the run didn't start: ${f.error}` }; }
    if ("confirm" in r) return { ok: true, id, message: "Saved.", confirm: { estimate: r.estimate, searches: r.searches } };
    return { ok: true, id, message: `Saved and started: ${r.searches} searches, about $${r.estimate.toFixed(3)}.` };
  } catch (e) { return fail(e); }
}

export async function runAction(scanId: string, opts: { keywordIds?: string[]; lists?: List[]; confirmed?: boolean; ask?: boolean } = {}): Promise<R<{ message: string; runId?: string; confirm?: { estimate: number; searches: number } }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  if (!uuid(scanId)) return { ok: false, error: "Scan not found." };
  try {
    const r = await startRun(createAdminClient(), { scanId, clientId: g.client.id, keywordIds: ids(opts.keywordIds), lists: opts.lists ?? null, trigger: "manual", userId: g.user?.id ?? null, confirmed: opts.confirmed, ask: opts.ask });
    revalidatePath(PATH);
    if ("confirm" in r) return { ok: true, message: "", confirm: { estimate: r.estimate, searches: r.searches } };
    return { ok: true, runId: r.runId, message: `Started: ${r.searches} searches, about $${r.estimate.toFixed(3)}.` };
  } catch (e) { return fail(e); }
}

export async function bulkRunAction(scanIds: string[], confirmed = false): Promise<R<{ message: string; confirm?: { estimate: number; searches: number } }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  let started = 0, est = 0, searches = 0;
  const errors: string[] = [];
  for (const id of ids(scanIds)) {
    try {
      const r = await startRun(admin, { scanId: id, clientId: g.client.id, trigger: "manual", userId: g.user?.id ?? null, confirmed });
      if ("confirm" in r) { est += r.estimate; searches += r.searches; continue; }
      started++;
    } catch (e) { errors.push(fail(e).error); }
  }
  revalidatePath(PATH);
  if (!started && est) return { ok: true, message: "", confirm: { estimate: est, searches } };
  return { ok: true, message: `${started} scan${started === 1 ? "" : "s"} started.${errors.length ? ` ${[...new Set(errors)].join(" ")}` : ""}` };
}

export interface Progress { runId: string; scanId: string; status: string; total: number; done: number; failed: number; cost: number }
/**
 * Reports the progress of open runs (polled by the open pages). It only reads: the runs are moved on by the pingback
 * and the tick, so an open tab never posts searches (two tabs used to pay for the same searches twice).
 */
export async function progressAction(scanIds: string[]): Promise<R<{ runs: Progress[] }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const list = ids(scanIds);
  if (!list.length) return { ok: true, runs: [] };
  const { data: open } = await admin.from("rt_runs").select("id").eq("client_id", g.client.id).in("scan_id", list).in("status", ["queued", "running"]);
  if (!open?.length) return { ok: true, runs: [] };
  const { data: after } = await admin.from("rt_runs").select("id, scan_id, status, total, done, failed, cost").eq("client_id", g.client.id).in("id", open.map((r) => r.id));
  return { ok: true, runs: (after ?? []).map((r) => ({ runId: r.id, scanId: r.scan_id, status: r.status, total: r.total, done: r.done, failed: r.failed, cost: Number(r.cost) })) };
}

/** The run in progress, one keyword and list: each point's answer so far (the map fills in while the run collects). Reads only. */
export async function liveGridAction(runId: string, keywordId: string, list: List): Promise<R<{ tasks: { point_idx: number; status: string; rank: number | null }[] }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  if (!uuid(runId) || !uuid(keywordId)) return { ok: false, error: "Run not found." };
  const db = await createClient();
  const out: { point_idx: number; status: string; rank: number | null }[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from("rt_tasks").select("point_idx, status, rank").eq("run_id", runId).eq("keyword_id", keywordId).eq("list", list).order("point_idx").range(from, from + 999);
    if (error) return { ok: false, error: error.message };
    out.push(...((data ?? []) as typeof out));
    if ((data ?? []).length < 1000) break;
  }
  return { ok: true, tasks: out };
}

export async function cancelRunAction(runId: string): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const { data } = await admin.from("rt_runs").select("id").eq("id", runId).eq("client_id", g.client.id).maybeSingle();
  if (!data) return { ok: false, error: "Run not found." };
  try {
    const st = await stopRun(admin, "gmb", runId, { id: g.user?.id ?? null, name: g.user?.email ? String(g.user.email).split("@")[0] : "a person" });
    if (st.message !== "legacy") {
      revalidatePath(PATH);
      return st.ok ? { ok: true, message: `Stopped. Finished searches are kept, ${st.ended} waiting search${st.ended === 1 ? " was" : "es were"} stopped.${st.waiting ? ` ${st.waiting} already sent will be kept if they come back.` : ""}` } : { ok: false, error: st.message };
    }
    await cancelRun(admin, runId); revalidatePath(PATH); return { ok: true, message: "Cancelled. Finished searches are kept." };
  } catch (e) { return fail(e); }
}

/** "Retry errors" / "Retry this point": searches a finished run's failed points again and merges the answers in. */
export async function retryErrorsAction(runId: string, only: { keywordId?: string | null; list?: List | null; pointIdx?: number | null } = {}): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  if (!uuid(runId)) return { ok: false, error: "Run not found." };
  const admin = createAdminClient();
  const { data } = await admin.from("rt_runs").select("id").eq("id", runId).eq("client_id", g.client.id).maybeSingle();
  if (!data) return { ok: false, error: "Run not found." };
  try {
    const n = await retryFailed(admin, runId, {
      keywordId: uuid(only.keywordId) ? only.keywordId : null, list: only.list && ["maps", "pack", "finder"].includes(only.list) ? only.list : null,
      pointIdx: Number.isInteger(only.pointIdx) ? only.pointIdx : null,
    });
    revalidatePath(PATH);
    return { ok: true, message: n ? `Searching ${n} failed point${n === 1 ? "" : "s"} again; answers already stored are reused. The map updates when they finish.` : "Rebuilding this run from its stored answers (no new searches). The map updates in a moment." };
  } catch (e) { return fail(e); }
}

/**
 * Deletes one keyword's results of one run (every list), not the run's other keywords. Soft: Undo brings them back.
 * Needs migration 20261214000049 (rt_results.deleted_at).
 */
export async function deleteKeywordRunAction(runId: string, keywordId: string, undo = false): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  if (!uuid(runId) || !uuid(keywordId)) return { ok: false, error: "Run not found." };
  const admin = createAdminClient();
  const { data, error } = await admin.from("rt_results").update({ deleted_at: undo ? null : new Date().toISOString() })
    .eq("client_id", g.client.id).eq("run_id", runId).eq("keyword_id", keywordId).select("id");
  if (error) return /deleted_at/.test(error.message) ? { ok: false, error: "Deleting one keyword's run needs migration 20261214000049_rank_tracker_points.sql in Supabase." } : fail(error);
  if (!data?.length) return { ok: false, error: "Run not found." };
  revalidatePath(PATH);
  return { ok: true, message: undo ? "Restored." : "Deleted." };
}

/** Delete finished runs and everything they found (their searches and results). Running runs must be cancelled first. */
export async function deleteRunsAction(runIds: string[]): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const { data } = await admin.from("rt_runs").select("id, status").eq("client_id", g.client.id).in("id", ids(runIds));
  if (!data?.length) return { ok: false, error: "Run not found." };
  if (data.some((r) => r.status === "queued" || r.status === "running")) return { ok: false, error: "Cancel the run in progress before deleting it." };
  const { error } = await admin.from("rt_runs").delete().eq("client_id", g.client.id).in("id", data.map((r) => r.id));
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: `Deleted ${data.length} run${data.length === 1 ? "" : "s"}.` };
}

async function owned(admin: ReturnType<typeof createAdminClient>, clientId: string, scanIds: string[]) {
  const { data } = await admin.from("rt_scans").select("id").eq("client_id", clientId).in("id", scanIds);
  return (data ?? []).map((r) => r.id as string);
}

export async function updateScansAction(scanIds: string[], change: { name?: string; tags?: string[]; tagMode?: "add" | "remove" | "set"; groupId?: string | null; schedule?: Partial<Schedule> }): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const mine = await owned(admin, g.client.id, ids(scanIds));
  if (!mine.length) return { ok: false, error: "Nothing selected." };
  try {
    const { data: rows } = await admin.from("rt_scans").select("id, tags, schedule").in("id", mine);
    for (const r of rows ?? []) {
      const u: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (change.name !== undefined && mine.length === 1) { const n = change.name.trim().slice(0, 160); if (!n) return { ok: false, error: "Enter a name." }; u.name = n; }
      if (change.tags) {
        const t = cleanTags(change.tags), cur = (r.tags ?? []) as string[];
        u.tags = change.tagMode === "remove" ? cur.filter((x) => !t.includes(x)) : change.tagMode === "set" ? t : [...new Set([...cur, ...t])].slice(0, 20);
      }
      if (change.groupId !== undefined) u.group_id = uuid(change.groupId) ? change.groupId : null;
      if (change.schedule && !(await isLbm(r.id, g.client.id))) { // imported reports run on Local Brand Manager's schedule, never ours
        const sch = { ...(r.schedule as Schedule), ...change.schedule } as Schedule;
        u.schedule = sch; u.next_run_at = nextRun(sch, new Date())?.toISOString() ?? null;
      }
      await admin.from("rt_scans").update(u).eq("id", r.id);
    }
    revalidatePath(PATH);
    return { ok: true, message: "Updated." };
  } catch (e) { return fail(e); }
}

export async function duplicateScanAction(scanId: string): Promise<R<{ id: string; message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const { data: s } = await admin.from("rt_scans").select("*").eq("id", scanId).eq("client_id", g.client.id).maybeSingle();
  if (!s) return { ok: false, error: "Scan not found." };
  const { id: _id, created_at: _c, updated_at: _u, next_run_at: _n, config_version: _v, source: _s, external_id: _e, synced_at: _y, last_start_error: _le, last_start_error_at: _la, ...rest } = s;
  void _id; void _c; void _u; void _n; void _v; void _s; void _e; void _y; void _le; void _la;
  // a copy of an imported report is our own scan (it runs DataForSEO searches when run)
  const { data, error } = await admin.from("rt_scans").insert({ ...rest, name: `${s.name} (copy)`.slice(0, 160), schedule: { ...s.schedule, freq: "once" }, created_by: g.user?.id ?? null }).select("id").single();
  if (error) return fail(error);
  const { data: kws } = await pagedRows<{ keyword: string; tags: string[] | null; tracking: boolean }>((a, b) => admin.from("rt_keywords").select("keyword, tags, tracking").eq("scan_id", scanId).is("deleted_at", null).order("id").range(a, b));
  for (let i = 0; i < kws.length; i += 500) await admin.from("rt_keywords").insert(kws.slice(i, i + 500).map((k) => ({ ...k, scan_id: data.id, client_id: g.client.id })));
  revalidatePath(PATH);
  return { ok: true, id: data.id as string, message: "Duplicated (as a one-time scan)." };
}

export async function deleteScansAction(scanIds: string[]): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const mine = await owned(admin, g.client.id, ids(scanIds));
  if (!mine.length) return { ok: false, error: "Nothing selected." };
  const { error } = await admin.from("rt_scans").delete().in("id", mine);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: `Deleted ${mine.length} scan${mine.length === 1 ? "" : "s"} and their history.` };
}

export async function groupAction(input: { op: "create" | "rename" | "delete"; id?: string; name?: string }): Promise<R<{ id?: string; message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const name = String(input.name ?? "").trim().slice(0, 80);
  if (input.op !== "delete" && !name) return { ok: false, error: "Enter a group name." };
  if (input.op === "create") {
    const { data, error } = await admin.from("rt_groups").insert({ client_id: g.client.id, name }).select("id").single();
    if (error) return /duplicate/.test(error.message) ? { ok: false, error: "A group with that name exists." } : fail(error);
    revalidatePath(PATH); return { ok: true, id: data.id as string, message: "Group created." };
  }
  if (!uuid(input.id)) return { ok: false, error: "Group not found." };
  const q = input.op === "rename" ? admin.from("rt_groups").update({ name }) : admin.from("rt_groups").delete();
  const { error } = await q.eq("id", input.id!).eq("client_id", g.client.id);
  if (error) return fail(error);
  revalidatePath(PATH); return { ok: true, message: input.op === "rename" ? "Renamed." : "Group deleted (its scans are kept)." };
}

/* ------------------------------------------------------------------ keywords */
export async function addKeywordsAction(scanId: string, text: string, tags: string[] = []): Promise<R<{ message: string; keywordIds: string[] }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  if (!(await owned(admin, g.client.id, [scanId])).length) return { ok: false, error: "Scan not found." };
  if (await isLbm(scanId, g.client.id)) return { ok: false, error: "This report comes from Local Brand Manager: add search terms there, then Sync." };
  try {
    const r = await addKeywords(admin, scanId, g.client.id, keywordList(text), cleanTags(tags));
    if ("error" in r) return { ok: false, error: r.error };
    if (!r.ids.length) return { ok: false, error: "No new keywords (duplicates are skipped)." };
    revalidatePath(PATH);
    return { ok: true, message: `Added ${r.ids.length} keyword${r.ids.length === 1 ? "" : "s"}.`, keywordIds: r.ids };
  } catch (e) { return fail(e); }
}

/**
 * Adds keywords to a scan. A keyword deleted earlier comes back (with its tracking on) instead of being added twice:
 * deleted keywords are hidden, not removed, so their past runs keep their points.
 */
async function addKeywords(admin: ReturnType<typeof createAdminClient>, scanId: string, clientId: string, words: string[], tags: string[]): Promise<{ ids: string[] } | { error: string }> {
  const { data: cur, error: e0 } = await pagedRows<{ id: string; keyword: string; deleted_at: string | null }>((a, b) => admin.from("rt_keywords").select("id, keyword, deleted_at").eq("scan_id", scanId).order("id").range(a, b));
  if (e0) throw e0;
  const byText = new Map((cur ?? []).map((k) => [String(k.keyword).toLowerCase(), k as { id: string; keyword: string; deleted_at: string | null }]));
  const live = (cur ?? []).filter((k) => !k.deleted_at).length;
  const fresh = words.filter((w) => !byText.has(w.toLowerCase()));
  const back = words.map((w) => byText.get(w.toLowerCase())).filter((k): k is { id: string; keyword: string; deleted_at: string | null } => !!k?.deleted_at);
  if (live + fresh.length + back.length > MAX_KEYWORDS) return { error: `At most ${MAX_KEYWORDS} keywords per scan.` };
  const ids: string[] = [];
  if (back.length) {
    await inChunks(back.map((k) => k.id), (c) => admin.from("rt_keywords").update({ deleted_at: null, tracking: true }).in("id", c));
    ids.push(...back.map((k) => k.id));
  }
  if (fresh.length) {
    for (let i = 0; i < fresh.length; i += 500) {
      const { data: made, error } = await admin.from("rt_keywords").insert(fresh.slice(i, i + 500).map((k) => ({ scan_id: scanId, client_id: clientId, keyword: k, tags }))).select("id");
      if (error) throw error;
      ids.push(...(made ?? []).map((k) => k.id as string));
    }
  }
  return { ids };
}

export async function updateKeywordsAction(keywordIds: string[], change: { tracking?: boolean; tags?: string[]; tagMode?: "add" | "remove" | "set"; delete?: boolean; keyword?: string }): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const list = ids(keywordIds);
  const { data: rows } = await pagedIn<{ id: string; tags: string[] | null }>(list, (c, a, b) => admin.from("rt_keywords").select("id, tags").eq("client_id", g.client.id).in("id", c).is("deleted_at", null).order("id").range(a, b));
  if (!rows?.length) return { ok: false, error: "Nothing selected." };
  try {
    if (change.keyword !== undefined) {
      // rename one keyword; its past results keep the text they were searched with
      const text = String(change.keyword).replace(/\s+/g, " ").trim().slice(0, 200);
      if (!text) return { ok: false, error: "Type the keyword." };
      if (rows.length !== 1) return { ok: false, error: "Rename one keyword at a time." };
      const { error } = await admin.from("rt_keywords").update({ keyword: text }).eq("id", rows[0].id);
      if (error) return { ok: false, error: error.code === "23505" ? "This scan already has that keyword." : error.message };
      revalidatePath(PATH);
      return { ok: true, message: "Renamed. New runs search the new text; past runs keep the old one." };
    }
    if (change.delete) {
      // hidden, not removed: past runs keep this keyword's points and maps; adding the keyword again brings it back
      const at = new Date().toISOString();
      await inChunks(rows.map((r) => r.id), (c) => admin.from("rt_keywords").update({ deleted_at: at, tracking: false }).in("id", c));
    } else if (!change.tags && change.tracking !== undefined) {
      await inChunks(rows.map((r) => r.id), (c) => admin.from("rt_keywords").update({ tracking: change.tracking }).in("id", c));
    } else {
      for (const r of rows) {
        const u: Record<string, unknown> = {};
        if (change.tracking !== undefined) u.tracking = change.tracking;
        if (change.tags) {
          const t = cleanTags(change.tags), cur = (r.tags ?? []) as string[];
          u.tags = change.tagMode === "remove" ? cur.filter((x) => !t.includes(x)) : change.tagMode === "set" ? t : [...new Set([...cur, ...t])].slice(0, 20);
        }
        await admin.from("rt_keywords").update(u).eq("id", r.id);
      }
    }
    revalidatePath(PATH);
    return { ok: true, message: change.delete ? "Deleted." : "Updated." };
  } catch (e) { return fail(e); }
}

export async function runNoteAction(runId: string, note: string): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const { error } = await createAdminClient().from("rt_runs").update({ note: String(note ?? "").trim().slice(0, 500) || null }).eq("id", runId).eq("client_id", g.client.id);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: "Note saved." };
}

/* ------------------------------------------------------------------ point and competitor detail (stored results, free) */
export interface Spot {
  idx: number; lat: number; lng: number; rank: number | null; status: string; top: TopEntry[];
  /** what DataForSEO said and how the business was matched (after migration 49), for checking a point by hand */
  error: string | null; errorCode: number | null; attempts: number; updatedAt: string | null; checkUrl: string | null; matchedBy: string | null;
  rankAbsolute: number | null; dfsId: string | null; cost: number | null;
  /** a listing with the business's name or website but another Google ID (not counted): a possible duplicate listing */
  nearMiss: { title: string; rank: number; by: "name" | "website" } | null;
  /** how many listings DataForSEO returned at this point */
  resultsCount: number | null;
}

export async function spotAction(runId: string, keywordId: string, list: List, idx: number): Promise<R<{ spot: Spot | null }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  const db = await createClient();
  const base = "point_idx, lat, lng, rank, status, top, error, attempts, updated_at, dfs_id, cost";
  const q = (cols: string) => db.from("rt_tasks").select(cols).eq("run_id", runId).eq("keyword_id", keywordId).eq("list", list).eq("point_idx", idx).maybeSingle();
  let r = await q(`${base}, error_code, check_url, matched_by, rank_absolute, near_miss, results_count`);
  if (r.error) r = await q(`${base}, error_code, check_url, matched_by, rank_absolute`); // before migration 73
  if (r.error) r = await q(base); // before migration 49
  const x = r.data as Record<string, unknown> | null;
  if (!x) return { ok: true, spot: null };
  const n = (v: unknown) => (v == null ? null : Number(v));
  return { ok: true, spot: {
    idx: Number(x.point_idx), lat: Number(x.lat), lng: Number(x.lng), rank: n(x.rank), status: String(x.status), top: (x.top ?? []) as TopEntry[],
    error: (x.error as string) ?? null, errorCode: n(x.error_code), attempts: Number(x.attempts ?? 0), updatedAt: (x.updated_at as string) ?? null,
    checkUrl: (x.check_url as string) ?? null, matchedBy: (x.matched_by as string) ?? null, rankAbsolute: n(x.rank_absolute), dfsId: (x.dfs_id as string) ?? null, cost: n(x.cost),
    nearMiss: x.near_miss && typeof x.near_miss === "object" ? (x.near_miss as Spot["nearMiss"]) : null, resultsCount: n(x.results_count),
  } };
}

export interface Competitor {
  key: string; name: string; isYou: boolean; address: string | null; rating: number | null; reviews: number | null; category: string | null; phone: string | null;
  hours: string | null; domain: string | null; url: string | null; distanceM: number | null; points: number; agr: number | null; atgr: number; solv: number; best: number; ranks: (number | null)[];
}

/** The scan screen's older runs: every run's grid points and ranks per point (the first screen has only the latest). */
export async function runDataAction(scanId: string): Promise<R<{ data: RunData }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  if (!uuid(scanId)) return { ok: false, error: "Scan not found." };
  try {
    const data = await loadRunData(await createClient(), g.client.id, scanId);
    return data ? { ok: true, data } : { ok: false, error: "Couldn't load the older runs." };
  } catch (e) { return fail(e); }
}

export async function competitorsAction(runId: string, keywordId: string, list: List): Promise<R<{ rows: Competitor[]; searched: number }>> {
  const g = await member(); if ("error" in g) return { ok: false, error: g.error! };
  const db = await createClient();
  const [{ data: run }, { data: tasks }] = await Promise.all([
    db.from("rt_runs").select("config").eq("id", runId).maybeSingle(),
    db.from("rt_tasks").select("point_idx, status, top").eq("run_id", runId).eq("keyword_id", keywordId).eq("list", list).limit(1000),
  ]);
  if (!run) return { ok: false, error: "Run not found." };
  const cfg = run.config as RunConfig & { import?: { source: string; businesses?: Record<string, { name: string; avgRank: number | null; solv: number | null; rating: number | null; reviews: number | null }[]> } };
  // an SEO Utils snapshot gives each keyword's top businesses with their average rank and SoLV, not their rank at each point
  const imported = cfg.import?.source === "seo_utils" ? cfg.import.businesses?.[keywordId] : undefined;
  if (imported?.length) {
    const me0 = normName(cfg.business.name);
    return { ok: true, searched: cfg.points.length, rows: imported.map((b, i) => ({
      key: `su-${i}`, name: b.name, isYou: normName(b.name) === me0, address: null, rating: b.rating, reviews: b.reviews, category: null, phone: null, hours: null, domain: null, url: null,
      distanceM: null, points: b.solv != null ? Math.round((b.solv / 100) * cfg.points.length) : 0, agr: b.avgRank, atgr: b.avgRank ?? NOT_FOUND, solv: b.solv ?? 0, best: b.avgRank != null ? Math.max(1, Math.floor(b.avgRank)) : NOT_FOUND, ranks: [],
    })) };
  }
  const order = cfg.points.map((p) => p.idx);
  const done = (tasks ?? []).filter((t) => t.status === "done");
  const me = cfg.business;
  const seen = new Map<string, Competitor & { byIdx: Map<number, number> }>();
  for (const t of done) for (const e of (t.top ?? []) as TopEntry[]) {
    const key = e.cid ?? e.place_id ?? normName(e.title);
    let c = seen.get(key);
    if (!c) {
      // the business is recognised by its Google IDs only: a listing with the same name and another ID is someone else
      const isYou = (!!me.cid && e.cid === me.cid) || (!!me.place_id && e.place_id === me.place_id);
      c = { key, name: e.title, isYou, address: e.address, rating: e.rating, reviews: e.reviews, category: e.category, phone: e.phone, hours: e.hours, domain: e.domain, url: e.url,
        distanceM: e.lat != null && e.lng != null ? Math.round(distanceM(cfg.center, { lat: e.lat, lng: e.lng })) : null, points: 0, agr: null, atgr: 0, solv: 0, best: NOT_FOUND, ranks: [], byIdx: new Map() };
      seen.set(key, c);
    }
    c.byIdx.set(t.point_idx, Math.min(c.byIdx.get(t.point_idx) ?? NOT_FOUND, e.rank));
  }
  const searched = done.length;
  const doneIdx = new Set(done.map((t) => t.point_idx));
  const rows = [...seen.values()].map(({ byIdx, ...c }) => {
    const found = [...byIdx.values()];
    return {
      ...c, points: found.length, best: Math.min(...found),
      agr: found.length ? Math.round((found.reduce((a, b) => a + b, 0) / found.length) * 100) / 100 : null,
      atgr: searched ? Math.round(((found.reduce((a, b) => a + b, 0) + (searched - found.length) * NOT_FOUND) / searched) * 100) / 100 : NOT_FOUND,
      solv: searched ? Math.round((found.filter((r) => r <= 3).length / searched) * 10000) / 100 : 0,
      ranks: order.map((i) => (doneIdx.has(i) ? byIdx.get(i) ?? null : -1)),
    };
  }).sort((a, b) => a.atgr - b.atgr).slice(0, 200);
  return { ok: true, rows, searched };
}

/* ------------------------------------------------------------------ progressive reports */
export async function saveReportAction(scanId: string, input: { id?: string | null; name: string; config: Record<string, unknown> }): Promise<R<{ id: string; message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  if (!(await owned(admin, g.client.id, [scanId])).length) return { ok: false, error: "Scan not found." };
  const row = { scan_id: scanId, client_id: g.client.id, name: String(input.name ?? "").trim().slice(0, 120) || "Progressive report", config: input.config ?? {}, updated_at: new Date().toISOString() };
  const q = input.id && uuid(input.id)
    ? admin.from("rt_report_configs").update(row).eq("id", input.id).eq("client_id", g.client.id).select("id").single()
    : admin.from("rt_report_configs").insert({ ...row, created_by: g.user?.id ?? null }).select("id").single();
  const { data, error } = await q;
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, id: data.id as string, message: "Report saved." };
}
export async function deleteReportAction(id: string): Promise<R<{ message: string }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  const { error } = await createAdminClient().from("rt_report_configs").delete().eq("id", id).eq("client_id", g.client.id);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: "Report deleted." };
}

/* ------------------------------------------------------------------ Local Brand Manager import (read-only, free) */
async function isLbm(scanId: string, clientId: string) {
  const { data, error } = await createAdminClient().from("rt_scans").select("source").eq("id", scanId).eq("client_id", clientId).maybeSingle();
  return !error && (data as { source?: string } | null)?.source === "lbm";
}
/**
 * Imports the scans of the client's connected Local Brand Manager locations (or refreshes one imported report), one step
 * of about 45 seconds: `more` = call again to continue (a first import of a long history takes several steps).
 */
export async function syncLbmAction(scanId?: string): Promise<R<{ message: string; more: boolean; results: number; runs: number; scans: number }>> {
  const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
  if (scanId && !uuid(scanId)) return { ok: false, error: "Scan not found." };
  try {
    const r = await syncLbmScans(createAdminClient(), g.client.id, scanId);
    revalidatePath(PATH);
    const parts = [
      scanId ? null : `${r.scans} report${r.scans === 1 ? "" : "s"} from Local Brand Manager${r.newScans ? ` (${r.newScans} new)` : ""}`,
      r.results ? `${r.results} new scan result${r.results === 1 ? "" : "s"} in ${r.runs} new run${r.runs === 1 ? "" : "s"}` : "no new scans since the last sync",
    ].filter(Boolean);
    const base = { more: r.more, results: r.results, runs: r.runs, scans: r.scans };
    return { ok: true, ...base, message: r.scans ? `Synced: ${parts.join(", ")}.` : "Local Brand Manager has no rank scans for the connected locations yet." };
  } catch (e) { return fail(e); }
}
