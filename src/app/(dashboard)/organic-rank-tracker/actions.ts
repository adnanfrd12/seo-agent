"use server";

import { pagedIn } from "@/lib/db/paged";
import { after } from "next/server";
import { z } from "zod";
import { enqueue } from "@/lib/aiv/queue";
import { runWorker } from "@/lib/aiv/jobs";
import { revalidatePath } from "@/lib/revalidate";
import { ortContext, OrtSetupError, type OrtContext } from "@/lib/ort/data";
import { kindKey } from "@/lib/ort/places";
import { addToLatestRun, advanceRun, cancelRun, runCost, startRun } from "@/lib/ort/runs";
import { LIVE_AFTER_MS, LIVE_GIVE_UP_MS } from "@/lib/ort/collect-rules";
import { stopRun } from "@/lib/runs/sweep";
import { nextRunAt, validTimeZone, type ScheduleFields } from "@/lib/ort/schedule";
import { Blocked } from "@/lib/aiv/queue";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
type R<T = object> = ({ ok: true } & T) | Fail;
const PATH = "/organic-rank-tracker";
const uuid = z.string().uuid();

async function editor(): Promise<OrtContext | Fail> {
  try {
    const ctx = await ortContext();
    if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change or run trackers." };
    return ctx;
  } catch (e) { return fail(e); }
}
function fail(e: unknown): Fail {
  if (e instanceof OrtSetupError || e instanceof Blocked) return { ok: false, error: e.message };
  console.error("ort-action", e);
  return { ok: false, error: e instanceof Error && /^(That|This|Choose|Couldn't|No )/.test(e.message) ? e.message : "Something went wrong. Try again." };
}
const isFail = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as Fail).ok === false;

/** Drains the queue in the background of the request so a run starts at once; the clock picks up whatever is left. */
function kick() { after(async () => { await runWorker(createAdminClient(), 250_000).catch((e) => console.error("ort-kick", e instanceof Error ? e.message : e)); }); }

/* ---------------------------------------------------------------- places */
export async function searchPlacesAction(q: string, countryOnly = false): Promise<R<{ places: { code: number; name: string; kind: string; kindKey: string; country: string | null }[]; loading?: boolean }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const term = q.trim();
  if (term.length < 2) return { ok: true, places: [] };
  const { count } = await ctx.admin.from("ort_locations").select("location_code", { head: true, count: "exact" });
  if (!count) {
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_maintenance", payload: { what: "places" }, idempotency_key: `ort-places:${new Date().toISOString().slice(0, 10)}`, max_attempts: 2, timeout_seconds: 280 }]);
    kick();
    return { ok: true, places: [], loading: true };
  }
  let query = ctx.admin.from("ort_locations").select("location_code, location_name, location_type, country_iso_code").ilike("location_name", `%${term.replace(/[%_]/g, "")}%`).limit(60);
  if (countryOnly) query = query.eq("location_type", "Country");
  const { data } = await query;
  const rank = (n: string) => (n.toLowerCase().startsWith(term.toLowerCase()) ? 0 : 1);
  const order: Record<string, number> = { country: 0, state: 1, city: 2, postal: 3 };
  const places = (data ?? []).map((l) => ({ code: l.location_code as number, name: l.location_name as string, kind: l.location_type as string, kindKey: kindKey(l.location_type as string), country: l.country_iso_code as string | null }))
    .sort((a, b) => rank(a.name) - rank(b.name) || order[a.kindKey] - order[b.kindKey] || a.name.length - b.name.length).slice(0, 20);
  return { ok: true, places };
}

/* ---------------------------------------------------------------- save a tracker */
const Engine = z.object({ engine: z.enum(["google", "bing"]), device: z.enum(["desktop", "mobile"]) });
const Input = z.object({
  id: uuid.nullable(),
  name: z.string().trim().min(1, "Give the tracker a name.").max(120),
  domain: z.string().trim().min(3, "Enter the website to track.").max(253),
  matchMode: z.enum(["domain", "subdomains"]),
  keywords: z.array(z.string().trim().min(1).max(200)).max(5000),
  selfEnabled: z.boolean(), gscEnabled: z.boolean(), bingEnabled: z.boolean(),
  gscResourceId: uuid.nullable(), bingResourceId: uuid.nullable(), gscTop: z.number().int(), bingTop: z.number().int(),
  engines: z.array(Engine).max(4),
  locationCode: z.number().int().nullable(),
  languageCode: z.string().trim().min(2).max(8),
  depth: z.union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)]),
  priority: z.enum(["standard", "priority", "live"]),
  resolvePoisoned: z.boolean(), recheckPoisoned: z.boolean(),
  everyDays: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7), z.literal(14), z.literal(30)]),
  weekday: z.number().int().min(0).max(6).nullable(), monthDay: z.number().int().min(1).max(31).nullable(),
  windowStart: z.string().regex(/^\d\d:\d\d$/).nullable(), windowEnd: z.string().regex(/^\d\d:\d\d$/).nullable(),
  timezone: z.string().min(1).max(64).refine(validTimeZone, "Choose a time zone from the list, such as America/New_York."),
  competitors: z.boolean(), ga: z.boolean(), trending: z.boolean(), emailWeekly: z.boolean(), emailTop10: z.boolean(),
  emailRecipients: z.array(z.string().email()).max(10),
  runNow: z.boolean(),
});
export type TrackerInput = z.infer<typeof Input>;

const normKw = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const cleanDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");

export async function saveTrackerAction(raw: TrackerInput): Promise<R<{ id: string; message: string; runId?: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const parsed = Input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const v = parsed.data;
  const domain = cleanDomain(v.domain);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return { ok: false, error: "Enter a website like example.com." };
  if (!v.selfEnabled && !v.gscEnabled && !v.bingEnabled) return { ok: false, error: "Switch on at least one keyword source." };
  if (v.selfEnabled && !v.engines.length) return { ok: false, error: "Tick at least one search engine." };
  if (v.everyDays === 7 || v.everyDays === 14) { if (v.weekday == null) return { ok: false, error: "Choose the weekday." }; }
  if (v.everyDays === 30 && v.monthDay == null) return { ok: false, error: "Choose the day of the month." };

  let place: { location_name: string; location_type: string; country_iso_code: string | null } | null = null;
  if (v.locationCode == null) {
    if (v.selfEnabled) return { ok: false, error: "Choose the place to search from: type a city, state, ZIP code or country and pick it from the list." };
  } else {
    const { data } = await ctx.admin.from("ort_locations").select("location_name, location_type, country_iso_code").eq("location_code", v.locationCode).maybeSingle();
    if (!data) return { ok: false, error: "Choose the place to search from: type a city, state, ZIP code or country and pick it from the list." };
    place = data;
  }
  const { data: lang } = await ctx.admin.from("ort_languages").select("language_name").eq("language_code", v.languageCode).maybeSingle();

  const existing = v.id ? (await ctx.admin.from("ort_trackers").select("*").eq("id", v.id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle()).data : null;
  if (v.id && !existing) return { ok: false, error: "That tracker no longer exists." };
  if (existing?.settings_locked_at) {
    // after the first run these settings are part of every stored ranking: changing them would break the history
    const COPY = "Make a copy of this tracker to change this.";
    if (v.locationCode !== existing.location_code) return { ok: false, error: `The place is locked after the first run. ${COPY}` };
    if (v.depth !== Number(existing.depth)) return { ok: false, error: `How deep to read is locked after the first run. ${COPY}` };
    if (v.languageCode !== existing.language_code) return { ok: false, error: `The language is locked after the first run. ${COPY}` };
    const had = ((existing.engines ?? []) as { engine: string; device: string }[]);
    if (existing.self_enabled && v.selfEnabled && had.some((h) => !v.engines.some((e) => e.engine === h.engine && e.device === h.device))) return { ok: false, error: `A search engine and device cannot be removed after the first run. ${COPY}` };
  }

  const sched: ScheduleFields = {
    id: v.id ?? "new", schedule_every_days: v.selfEnabled ? v.everyDays : 0, schedule_weekday: v.weekday, schedule_month_day: v.monthDay, window_start: v.windowStart, window_end: v.windowEnd, timezone: v.timezone,
    weekdays: null, last_scheduled_at: existing?.last_scheduled_at ?? null,
  };
  const unchanged = existing && existing.schedule_every_days === sched.schedule_every_days && existing.schedule_weekday === sched.schedule_weekday && existing.schedule_month_day === sched.schedule_month_day && existing.timezone === sched.timezone;
  const fields = {
    client_id: ctx.client.id, name: v.name, domain, match_mode: v.matchMode, self_enabled: v.selfEnabled, gsc_enabled: v.gscEnabled, gsc_resource_id: v.gscEnabled ? v.gscResourceId : null, gsc_top: v.gscTop,
    bing_enabled: v.bingEnabled, bing_resource_id: v.bingEnabled ? v.bingResourceId : null, bing_top: v.bingTop, engines: v.engines, location_code: v.locationCode,
    location_name: place?.location_name ?? null, location_type: place ? kindKey(place.location_type) : null, location_country_code: place?.country_iso_code ?? null,
    language_code: v.languageCode, language_name: lang?.language_name ?? "English", depth: v.depth, priority: v.priority, resolve_poisoned: v.resolvePoisoned, recheck_poisoned: v.recheckPoisoned,
    schedule_every_days: sched.schedule_every_days, schedule_weekday: v.weekday, schedule_month_day: v.monthDay, window_start: v.windowStart, window_end: v.windowEnd, timezone: v.timezone,
    competitors_enabled: v.competitors, ga_enabled: v.ga, trending_enabled: v.trending, email_weekly: v.emailWeekly, email_top10: v.emailTop10, email_recipients: v.emailRecipients,
    // saving without changing the schedule never moves next_run_at; changing it recalculates from today
    next_run_at: unchanged ? existing.next_run_at : (nextRunAt(sched, new Date())?.toISOString() ?? null),
    created_by: existing?.created_by ?? ctx.user.id,
  };
  let id = v.id;
  if (id) {
    const { error } = await ctx.admin.from("ort_trackers").update(fields).eq("id", id);
    if (error) return fail(error);
  } else {
    const { data, error } = await ctx.admin.from("ort_trackers").insert(fields).select("id").single();
    if (error || !data) { console.error(error); return { ok: false, error: error?.message?.includes("ort_trackers_") ? "Check the schedule and the sources." : "Couldn't save the tracker. Try again." }; }
    id = data.id;
  }
  if (v.keywords.length) {
    await upsertKeywords(ctx, id!, v.keywords, "direct", null, v.selfEnabled);
    // monthly searches for the typed keywords (cached per keyword, place and language: only the missing ones are bought)
    if (v.locationCode != null) { await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_keyword_metrics", payload: { tracker_id: id! }, idempotency_key: `ort-metrics:${id}:${Date.now()}`, max_attempts: 2, timeout_seconds: 120 }]); kick(); }
  }
  let runId: string | undefined;
  if (v.runNow && v.selfEnabled) {
    try { const r = await startRun(ctx.admin, id!, { trigger: "manual", userId: ctx.user.id }); runId = r.runId; if (r.status === "blocked_by_budget") return { ok: true, id: id!, runId, message: `Saved. ${r.message}` }; kick(); }
    catch (e) { const f = fail(e); return { ok: true, id: id!, message: `Saved. The first run did not start: ${f.error}` }; }
  }
  // an import that was just switched on reads the searches now, so the list does not stay empty until the daily sync at 04:00 UTC
  if (v.gscEnabled || v.bingEnabled) {
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_import_merge", payload: { tracker_id: id!, auto: false }, idempotency_key: `ort-merge-save:${id}:${Math.floor(Date.now() / 3_600_000)}`, max_attempts: 2, timeout_seconds: 120 }]);
    kick();
  }
  revalidatePath(PATH);
  return { ok: true, id: id!, runId, message: v.id ? "Tracker saved." : v.runNow ? "Tracker created. The first run has started." : "Tracker created." };
}

async function upsertKeywords(ctx: OrtContext, trackerId: string, words: string[], origin: string, detail: string | null, self: boolean) {
  const clean = [...new Set(words.map(normKw).filter(Boolean))];
  // looked up 100 at a time: a long keyword list in one request address is refused, which would make every keyword look new
  const { data: have, error: haveErr } = await pagedIn<{ id: string; keyword: string; removed_at: string | null }>(clean, (c, a, b) => ctx.admin.from("ort_keywords").select("id, keyword, removed_at").eq("tracker_id", trackerId).in("keyword", c).order("id").range(a, b), 100);
  if (haveErr) throw new Error(`Couldn't read the tracker's keywords: ${(haveErr as { message?: string }).message ?? "unknown"}`);
  const by = new Map((have ?? []).map((k) => [k.keyword as string, k]));
  const fresh = clean.filter((k) => !by.has(k)).map((keyword) => ({ client_id: ctx.client.id, tracker_id: trackerId, keyword, self_tracked: self, origin, origin_detail: detail, added_by: ctx.user.id }));
  for (let i = 0; i < fresh.length; i += 500) {
    const { error } = await ctx.admin.from("ort_keywords").insert(fresh.slice(i, i + 500));
    if (error) throw new Error(`Couldn't add the keywords: ${error.message}`);
  }
  const revive = (have ?? []).filter((k) => k.removed_at).map((k) => k.id as string);
  for (let i = 0; i < revive.length; i += 200) await ctx.admin.from("ort_keywords").update({ removed_at: null, paused_at: null, self_tracked: self }).in("id", revive.slice(i, i + 200));
  const tracked = (have ?? []).filter((k) => !k.removed_at).map((k) => k.id as string);
  if (self) for (let i = 0; i < tracked.length; i += 200) await ctx.admin.from("ort_keywords").update({ self_tracked: true }).in("id", tracked.slice(i, i + 200));
  return { added: fresh.length + revive.length, existing: tracked.length };
}

/* ---------------------------------------------------------------- run, pause, delete */
export async function runTrackerAction(trackerId: string, pairs?: { engine: string; device: string }[]): Promise<R<{ message: string; runId: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  if (!uuid.safeParse(trackerId).success) return { ok: false, error: "That tracker no longer exists." };
  try {
    const { data: t } = await ctx.admin.from("ort_trackers").select("id").eq("id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    const r = await startRun(ctx.admin, trackerId, { trigger: "manual", userId: ctx.user.id, pairs: pairs as never });
    if (r.status === "blocked_by_budget") return { ok: false, error: r.message ?? "The monthly budget is reached." };
    kick(); revalidatePath(PATH);
    return { ok: true, runId: r.runId, message: r.reused ? "A run is already going. Showing its progress." : `Run started: ${r.checks} checks.` };
  } catch (e) { return fail(e); }
}

export async function checkNowAction(trackerId: string, keywordIds: string[]): Promise<R<{ message: string; runId: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    const { data: t } = await ctx.admin.from("ort_trackers").select("id").eq("id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    const r = await startRun(ctx.admin, trackerId, { trigger: "recheck", userId: ctx.user.id, keywordIds });
    if (r.status === "blocked_by_budget") return { ok: false, error: r.message ?? "The monthly budget is reached." };
    kick(); revalidatePath(PATH);
    return { ok: true, runId: r.runId, message: `Checking ${keywordIds.length} keyword${keywordIds.length === 1 ? "" : "s"} now.` };
  } catch (e) { return fail(e); }
}

export async function toggleTrackerAction(id: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { data: t } = await ctx.admin.from("ort_trackers").select("status").eq("id", id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const status = t.status === "active" ? "paused" : "active";
  await ctx.admin.from("ort_trackers").update({ status }).eq("id", id);
  revalidatePath(PATH);
  return { ok: true, message: status === "paused" ? "Tracker paused. It keeps its data and stops costing money." : "Tracker resumed." };
}
export async function deleteTrackerAction(id: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { error } = await ctx.admin.from("ort_trackers").update({ deleted_at: new Date().toISOString(), status: "paused" }).eq("id", id).eq("client_id", ctx.client.id);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: "Tracker deleted. Its history is kept for 30 days." };
}
export async function duplicateTrackerAction(id: string): Promise<R<{ message: string; id: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { data: t } = await ctx.admin.from("ort_trackers").select("*").eq("id", id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const { id: _i, created_at: _c, updated_at: _u, settings_locked_at: _s, first_run_at: _f, last_run_at: _l, last_scheduled_at: _ls, next_run_at: _n, ...rest } = t;
  void [_i, _c, _u, _s, _f, _l, _ls, _n];
  const { data, error } = await ctx.admin.from("ort_trackers").insert({ ...rest, name: `${t.name} (copy)`, status: "paused", created_by: ctx.user.id }).select("id").single();
  if (error || !data) return { ok: false, error: "Couldn't duplicate the tracker." };
  const { data: kws } = await ctx.admin.from("ort_keywords").select("keyword, self_tracked, tags, target_url").eq("tracker_id", id).is("removed_at", null).limit(20000);
  const rows = (kws ?? []).map((k) => ({ client_id: ctx.client.id, tracker_id: data.id, keyword: k.keyword, self_tracked: k.self_tracked, tags: k.tags, target_url: k.target_url, origin: "direct", added_by: ctx.user.id }));
  for (let i = 0; i < rows.length; i += 500) await ctx.admin.from("ort_keywords").insert(rows.slice(i, i + 500));
  revalidatePath(PATH);
  return { ok: true, id: data.id, message: "Duplicated. The copy is paused: pick its place, then resume it." };
}

/* ---------------------------------------------------------------- keywords: add, pause, resume, remove, tags */
async function ownTracker(ctx: OrtContext, id: string) {
  const { data } = await ctx.admin.from("ort_trackers").select("id, self_enabled, depth, priority, resolve_poisoned, recheck_poisoned, engines").eq("id", id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  return data;
}
export async function addKeywordsAction(trackerId: string, words: string[], tags: string[] = [], checkNow = false): Promise<R<{ added: number; existing: number; message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
  const list = words.map((w) => w.trim()).filter(Boolean).slice(0, 5000);
  if (!list.length) return { ok: false, error: "Type at least one keyword." };
  const r = await upsertKeywords(ctx, trackerId, list, "direct", null, t.self_enabled);
  // in chunks of 100: a long keyword list in one request address is refused ("Bad Request")
  if (tags.length) { const norm = list.map(normKw); for (let i = 0; i < norm.length; i += 100) await ctx.admin.from("ort_keywords").update({ tags }).eq("tracker_id", trackerId).in("keyword", norm.slice(i, i + 100)); }
  await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_keyword_metrics", payload: { tracker_id: trackerId }, idempotency_key: `ort-metrics:${trackerId}:${Date.now()}`, max_attempts: 2, timeout_seconds: 120 }]);
  let note = "Their first check happens in the next run.";
  if (checkNow && t.self_enabled) {
    try {
      const { data: got } = await pagedIn<{ id: string }>([...new Set(list.map(normKw))], (c, a, b) => ctx.admin.from("ort_keywords").select("id").eq("tracker_id", trackerId).in("keyword", c).order("id").range(a, b), 100);
      const res = await addToLatestRun(ctx.admin, trackerId, got.map((k) => k.id));
      if (res.message) note = res.message;
    } catch (e) { note = `Not checked now: ${e instanceof Error ? e.message : "use Check now"}.`; }
  }
  kick(); revalidatePath(PATH);
  return { ok: true, ...r, message: `${r.added} added${r.existing ? `, ${r.existing} already tracked` : ""}. ${note}` };
}
export async function keywordsActionBulk(trackerId: string, ids: string[], op: "pause" | "resume" | "remove" | "tag", tag?: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
  if (!ids.length) return { ok: false, error: "Tick at least one keyword." };
  const now = new Date().toISOString();
  // 100 ids per request: a long id list in one request address is refused ("Bad Request")
  const uniq = [...new Set(ids)];
  for (let i = 0; i < uniq.length; i += 100) {
    const part = uniq.slice(i, i + 100);
    let error: { message: string } | null = null;
    if (op === "pause") ({ error } = await ctx.admin.from("ort_keywords").update({ paused_at: now, paused_by: ctx.user.id }).eq("tracker_id", trackerId).in("id", part));
    else if (op === "resume") ({ error } = await ctx.admin.from("ort_keywords").update({ paused_at: null, paused_by: null }).eq("tracker_id", trackerId).in("id", part));
    else if (op === "remove") ({ error } = await ctx.admin.from("ort_keywords").update({ removed_at: now }).eq("tracker_id", trackerId).in("id", part));
    else if (op === "tag" && tag) {
      const { data, error: re } = await ctx.admin.from("ort_keywords").select("id, tags").eq("tracker_id", trackerId).in("id", part);
      error = re;
      const need = (data ?? []).filter((k) => !((k.tags as string[] | null) ?? []).includes(tag));
      await Promise.all(need.map((k) => ctx.admin.from("ort_keywords").update({ tags: [...((k.tags as string[] | null) ?? []), tag] }).eq("id", k.id)));
    }
    if (error) return { ok: false, error: `Stopped after ${i.toLocaleString("en-US")} keywords: ${error.message}` };
  }
  revalidatePath(PATH);
  const n = uniq.length.toLocaleString("en-US");
  return { ok: true, message: { pause: `${n} paused. A paused keyword costs nothing.`, resume: `${n} resumed.`, remove: `${n} removed. Their history is kept for 30 days.`, tag: `Tag added to ${n}.` }[op] };
}

/** competitors cost nothing (read from pages already paid for), so a tracker can follow up to 10 */
const MAX_COMPETITORS = 10;
/* ---------------------------------------------------------------- competitors */
export async function setCompetitorsAction(trackerId: string, on: boolean): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
  await ctx.admin.from("ort_trackers").update({ competitors_enabled: on }).eq("id", trackerId);
  revalidatePath(PATH);
  return { ok: true, message: on ? "Competitors are on. $0.00 extra." : "Competitors are off." };
}
export async function addCompetitorAction(trackerId: string, domainRaw: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
  const domain = cleanDomain(domainRaw);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return { ok: false, error: "Enter a website like example.com." };
  const { count } = await ctx.admin.from("ort_competitors").select("id", { head: true, count: "exact" }).eq("tracker_id", trackerId).eq("status", "tracked");
  if ((count ?? 0) >= MAX_COMPETITORS) return { ok: false, error: `A tracker can follow at most ${MAX_COMPETITORS} competitors.` };
  const { data: used } = await ctx.admin.from("ort_competitors").select("colour_index").eq("tracker_id", trackerId).eq("status", "tracked");
  const colour = Array.from({ length: MAX_COMPETITORS }, (_, i) => i).find((c) => !(used ?? []).some((u) => u.colour_index === c)) ?? 0;
  const { error } = await ctx.admin.from("ort_competitors").upsert({ client_id: ctx.client.id, tracker_id: trackerId, domain, colour_index: colour, status: "tracked" }, { onConflict: "tracker_id,domain" });
  if (error) return fail(error);
  await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_competitor_backfill", payload: { tracker_id: trackerId, domain }, idempotency_key: `ort-backfill:${trackerId}:${domain}`, max_attempts: 2, timeout_seconds: 120 }]);
  kick(); revalidatePath(PATH);
  return { ok: true, message: `${domain} added. $0.00 extra: its places are read from pages already paid for.` };
}
export async function removeCompetitorAction(trackerId: string, competitorId: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
  await ctx.admin.from("ort_competitors").update({ status: "ignored" }).eq("id", competitorId).eq("tracker_id", trackerId);
  revalidatePath(PATH);
  return { ok: true, message: "Competitor removed." };
}

/** Cancels the open run of a tracker after the owner confirmed the warning. */
export async function cancelRunAction(trackerId: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    const t = await ownTracker(ctx, trackerId); if (!t) return { ok: false, error: "That tracker no longer exists." };
    const { data: run } = await ctx.admin.from("ort_runs").select("id").eq("tracker_id", trackerId).eq("client_id", ctx.client.id).in("status", ["queued", "running"]).neq("trigger", "recheck").order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (!run) return { ok: false, error: "This tracker has no run in progress." };
    const who = ctx.user?.email ? String(ctx.user.email).split("@")[0] : "a person";
    const st = await stopRun(ctx.admin, "ort", run.id, { id: ctx.user?.id ?? null, name: who });
    if (st.message !== "legacy") {
      revalidatePath(PATH); revalidatePath(`${PATH}/${trackerId}`);
      if (!st.ok) return { ok: false, error: st.message };
      const [{ count: kept0 }, cost] = await Promise.all([
        ctx.admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", run.id).in("status", ["ok", "carried"]),
        runCost(ctx.admin, run.id),
      ]);
      const kept = kept0 ?? 0;
      return { ok: true, message: `Run stopped. ${kept} result${kept === 1 ? " was" : "s were"} kept, ${st.ended} check${st.ended === 1 ? " was" : "s were"} stopped.${st.waiting ? ` ${st.waiting} already sent to DataForSEO will be kept if they come back.` : ""} Cost so far: $${cost.toFixed(4)}.` };
    }
    const r = await cancelRun(ctx.admin, run.id);
    revalidatePath(PATH); revalidatePath(`${PATH}/${trackerId}`);
    if (!r) return { ok: false, error: "That run has already finished." };
    return { ok: true, message: `Run cancelled. ${r.kept} result${r.kept === 1 ? " was" : "s were"} kept, ${r.dropped} check${r.dropped === 1 ? " was" : "s were"} stopped. Cost so far: $${r.cost.toFixed(4)}.` };
  } catch (e) { return fail(e); }
}

/* ---------------------------------------------------------------- run progress (polled by the operations bar) */
export interface RunProgressRow {
  id: string; status: string; done: number; total: number; failed: number; cost: number; estimated: number; startedAt: string | null;
  /** for the shared run state: newest final check, a stop or time limit in progress, checks paid for and still out, the clock, waits DataForSEO explains */
  lastProgressAt: string | null; retriedAt: string | null; ending: "person" | "time_limit" | null; paidOut: number; backgroundStopped: boolean; explained: boolean;
}
export async function progressAction(trackerId: string): Promise<R<{ run: RunProgressRow | null }>> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const { data: r } = await ctx.admin.from("ort_runs").select("id, status, started_at, retried_at, checks_total, checks_done, checks_failed, cost, estimated_cost, ending_cause").eq("tracker_id", trackerId).eq("client_id", ctx.client.id).order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (!r) return { ok: true, run: null };
    const base = { id: r.id, status: r.status, estimated: Number(r.estimated_cost), startedAt: r.started_at, retriedAt: r.retried_at ?? null, ending: (r.ending_cause ?? null) as RunProgressRow["ending"] };
    if (r.status === "running" || r.status === "queued") {
      const explainFrom = new Date(Date.now() - (LIVE_AFTER_MS + LIVE_GIVE_UP_MS)).toISOString();
      const [{ data: p }, cost, { data: last }, { count: paidOut }, { count: waitingOnDfs }, { data: hb }] = await Promise.all([
        ctx.admin.rpc("ort_run_progress", { p_run: r.id }),
        runCost(ctx.admin, r.id),
        ctx.admin.from("ort_checks").select("updated_at").eq("run_id", r.id).in("status", ["ok", "failed", "carried"]).order("updated_at", { ascending: false }).limit(1),
        ctx.admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", r.id).eq("status", "posted"),
        ctx.admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", r.id).eq("status", "posted").gt("posted_at", explainFrom),
        ctx.admin.from("ort_heartbeat").select("last_tick_at, tick_interval_seconds, background_paused").eq("id", 1).maybeSingle(),
      ]);
      const row = (Array.isArray(p) ? p[0] : p) as { total: number; final: number; failed: number } | null;
      const age = hb?.last_tick_at ? Date.now() - new Date(hb.last_tick_at).getTime() : null;
      const stopped = !!hb?.background_paused || (age != null && age > 5 * (hb?.tick_interval_seconds ?? 60) * 1000);
      return { ok: true, run: { ...base, done: row ? row.final : r.checks_done, total: row?.total ?? r.checks_total, failed: row?.failed ?? r.checks_failed, cost,
        lastProgressAt: last?.[0]?.updated_at ?? null, paidOut: paidOut ?? 0, backgroundStopped: stopped, explained: (waitingOnDfs ?? 0) > 0 } };
    }
    return { ok: true, run: { ...base, done: r.checks_done + r.checks_failed, total: r.checks_total, failed: r.checks_failed, cost: Number(r.cost), lastProgressAt: null, paidOut: 0, backgroundStopped: false, explained: false } };
  } catch (e) { return fail(e); }
}

/** "Continue run" on a run that is not moving: its paid checks are asked for now, waiting ones are ordered again, and a worker starts. Once a minute. */
const lastContinue = new Map<string, number>();
export async function continueRunAction(trackerId: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    const { data: run } = await ctx.admin.from("ort_runs").select("id, client_id, tracker_id, ending_cause").eq("tracker_id", trackerId).eq("client_id", ctx.client.id).in("status", ["queued", "running"]).order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (!run) return { ok: false, error: "This run has just finished." };
    if (Date.now() - (lastContinue.get(run.id) ?? 0) < 60_000) return { ok: false, error: "Continue run was used a moment ago. Try again in a minute." };
    lastContinue.set(run.id, Date.now());
    const moved = await advanceRun(ctx.admin, run.id, { budgetMs: 20_000, liveMax: 0 });
    await enqueue(ctx.admin, [{ client_id: run.client_id, kind: "ort_serp_poll", payload: { run_id: run.id }, idempotency_key: `ort-poll:${run.id}:continue:${Math.floor(Date.now() / 60_000)}`, max_attempts: 2, timeout_seconds: 180 }]);
    kick(); revalidatePath(PATH);
    const { count: out } = await ctx.admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", run.id).eq("status", "posted");
    if (moved > 0) return { ok: true, message: `${moved.toLocaleString("en-US")} check${moved === 1 ? " was" : "s were"} put back to work.` };
    return { ok: true, message: out ? `Nothing to restart. ${out} search${out === 1 ? " is" : "es are"} with DataForSEO. A search not back after 20 minutes is asked for again as a live call.` : "Nothing to restart. The run goes on by itself." };
  } catch (e) { return fail(e); }
}

/* ---------------------------------------------------------------- keyword detail (opened from the list) */
export interface WhoRanks { rows: { rank: number; domain: string; url: string; title: string; mine: boolean; competitor: boolean }[]; depth: number | null; checkedAt: string | null; checkUrl: string | null; spell: string | null; restored: number; poisonedAt: string | null; history: [string, number | null][]; secondLook: boolean }
export async function keywordDetailAction(trackerId: string, keywordId: string, engine: string, device: string): Promise<R<{ detail: WhoRanks }>> {
  try {
    const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
    const { data: t } = await ctx.admin.from("ort_trackers").select("id, domain, match_mode").eq("id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
    if (!t) return { ok: false, error: "That tracker no longer exists." };
    const [{ data: hist }, { data: last }, { data: comps }] = await Promise.all([
      ctx.admin.from("ort_official_checks").select("day, position").eq("keyword_id", keywordId).eq("engine", engine).eq("device", device).order("day").limit(400),
      ctx.admin.from("ort_checks").select("id, checked_at, depth_read, check_url, spell_corrected, restored_count, possibly_poisoned, second_look, status").eq("keyword_id", keywordId).eq("engine", engine).eq("device", device).in("status", ["ok", "carried"]).order("checked_at", { ascending: false }).limit(1).maybeSingle(),
      ctx.admin.from("ort_competitors").select("domain").eq("tracker_id", trackerId).eq("status", "tracked"),
    ]);
    const serp = last ? (await ctx.admin.from("ort_serps").select("items").eq("check_id", last.id).maybeSingle()).data : null;
    const { itemHost, matchesDomain } = await import("@/lib/ort/reader");
    const compDomains = (comps ?? []).map((c) => c.domain as string);
    const items = ((serp?.items as { rank_group: number; domain: string; url: string; title: string }[]) ?? []);
    return { ok: true, detail: {
      rows: items.map((i) => ({ rank: i.rank_group, domain: i.domain, url: i.url, title: i.title, mine: matchesDomain(itemHost(i), t.domain, t.match_mode), competitor: compDomains.some((d) => matchesDomain(itemHost(i), d, "subdomains")) })),
      depth: last?.depth_read ?? null, checkedAt: last?.checked_at ?? null, checkUrl: last?.check_url ?? null, spell: last?.spell_corrected ?? null, restored: last?.restored_count ?? 0,
      poisonedAt: last?.status === "carried" ? last.checked_at : null, secondLook: !!last?.second_look,
      history: (hist ?? []).map((h) => [h.day as string, h.position as number | null]),
    } };
  } catch (e) { return fail(e); }
}
