import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DfsError } from "@/lib/dataforseo/client";
import { budgetBlock, budgetOf } from "@/lib/aiv/pricing";
import { enqueueWeeklyEmails } from "./jobs-more";
import { Blocked, enqueue, type Job, type Outcome } from "@/lib/aiv/queue";
import { appUrl } from "@/lib/app-url";
import { pagedIn, pagedRows } from "@/lib/db/paged";
import { ADOPT_AFTER_MS, GET_AFTER_MS, GET_EVERY_MS, GET_MAX, getOutcome, LIVE_AFTER_MS, LIVE_GIVE_UP_MS, LIVE_MAX, POST_TRIES, postedAt, postOutcome, REPOST_AFTER_MS, runPool } from "./collect-rules";
import { checkPrice, DEFAULT_RATES, estimateRun, type Estimate, type Priority, type Rates } from "./prices";
import { provider, type Fetched, type Posted, type PostTask } from "./provider";
import { competitorPositions, echoMismatch, googleHadNoMore, isSuspicious, pageHealth, readPage, top10Overlap, topDomains, type CompactItem } from "./reader";
import { insideWindow, nextRunAt, type ScheduleFields } from "./schedule";
import { readFeatures } from "./features";
import type { SerpItem } from "./reader";

/**
 * The run pipeline (brief section 6): due, budget, post, collect, second look, close. Everything slow is a job in the shared
 * aiv_jobs queue (kinds ort_*). The idempotency key of a check is run + keyword + engine + device + attempt, so a job that
 * runs twice never orders a check twice, and the ledger row is unique on the provider task id.
 */
export interface Pair { engine: string; device: "desktop" | "mobile" }
type Tracker = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function loadRates(admin: SupabaseClient): Promise<Rates> {
  const { data } = await admin.from("ort_rates").select("key, price");
  const out: Rates = { ...DEFAULT_RATES };
  for (const r of data ?? []) out[r.key as string] = Number(r.price);
  return out;
}

export const trackerPairs = (t: Tracker): Pair[] => ((t.engines as { engine: string; device: "desktop" | "mobile" }[]) ?? []).map((e) => ({ engine: e.engine, device: e.device }));

/** The estimate of a run over some pairs and a keyword count. */
export async function estimate(admin: SupabaseClient, t: Tracker, pairs: Pair[], keywords: number): Promise<Estimate> {
  const rates = await loadRates(admin);
  return estimateRun(rates, { depth: t.depth, priority: t.priority as Priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, lines: pairs.map((p) => ({ engine: p.engine, device: p.device, keywords })) });
}

export interface StartOpts { trigger: "schedule" | "manual" | "recheck"; userId?: string | null; pairs?: Pair[]; keywordIds?: string[] }
export interface Started { runId: string; status: string; estimated: number; checks: number; reused: boolean; message?: string }

export async function startRun(admin: SupabaseClient, trackerId: string, o: StartOpts): Promise<Started> {
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", trackerId).is("deleted_at", null).maybeSingle();
  if (!t) throw new Blocked("That tracker no longer exists.");
  if (!t.self_enabled) throw new Blocked("This tracker does not check rankings itself. It only reads Search Console and Bing.");
  if (!t.location_code) throw new Blocked("Choose the place to search from first.");

  // one full run at a time: a second press returns the running one
  if (o.trigger !== "recheck") {
    const { data: open } = await admin.from("ort_runs").select("id, status, estimated_cost, checks_total").eq("tracker_id", t.id).in("status", ["queued", "running"]).neq("trigger", "recheck").limit(1).maybeSingle();
    if (open) return { runId: open.id, status: open.status, estimated: Number(open.estimated_cost), checks: open.checks_total, reused: true };
  }
  const all = trackerPairs(t);
  const pairs = (o.pairs?.length ? all.filter((a) => o.pairs!.some((b) => b.engine === a.engine && b.device === a.device)) : all);
  if (!pairs.length) throw new Blocked("No search engine is ticked for this run.");
  // paged: the API returns at most 1,000 rows a request, and a tracker can hold more keywords than that
  // picked keywords go out 200 ids at a time: thousands of ids in one request address are refused ("Bad Request")
  const kq = () => admin.from("ort_keywords").select("id").eq("tracker_id", t.id).eq("self_tracked", true).is("removed_at", null).is("paused_at", null);
  const { data: kws } = o.keywordIds?.length
    ? await pagedIn<{ id: string }>(o.keywordIds, (c, a, b) => kq().in("id", c).order("id").range(a, b))
    : await pagedRows<{ id: string }>((a, b) => kq().order("id").range(a, b), 200_000);
  if (!kws?.length) throw new Blocked("This tracker has no keywords to check yet.");

  const est = await estimate(admin, t, pairs, kws.length);
  const bud = await budgetOf(admin, t.client_id);
  const reserved = Number((await admin.rpc("ort_open_reservations", { p_client: t.client_id })).data ?? 0);
  const block = budgetBlock({ ...bud, left: bud.left == null ? null : Math.max(0, bud.left - reserved) }, est.total);

  const sched = o.trigger === "schedule";
  const now = new Date();
  const stamp = sched && t.next_run_at ? { last_scheduled_at: t.next_run_at, next_run_at: nextRunAt({ ...t, last_scheduled_at: t.next_run_at } as ScheduleFields, now)?.toISOString() ?? null } : null;
  const { data: run, error } = await admin.from("ort_runs").insert({
    client_id: t.client_id, tracker_id: t.id, trigger: o.trigger, engines: pairs, requested_by: o.userId ?? null,
    status: block ? "blocked_by_budget" : "queued", estimated_cost: est.total, checks_total: block ? 0 : kws.length * pairs.length, error: block,
    ...(block ? { finished_at: now.toISOString() } : {}),
  }).select("id").single();
  if (error || !run) throw new Error(`Couldn't start the run: ${error?.message ?? "unknown"}`);
  // for a scheduled run the same step moves the schedule, so the tick never makes a second run for the slot (blocked or not)
  if (stamp) await admin.from("ort_trackers").update(stamp).eq("id", t.id);
  if (block) return { runId: run.id, status: "blocked_by_budget", estimated: est.total, checks: 0, reused: false, message: block };

  if (!t.settings_locked_at) await admin.from("ort_trackers").update({ settings_locked_at: now.toISOString() }).eq("id", t.id);
  const rows = kws.flatMap((k) => pairs.map((p) => ({ client_id: t.client_id, run_id: run.id, tracker_id: t.id, keyword_id: k.id, engine: p.engine, device: p.device, status: "pending", attempt: 1 })));
  for (let i = 0; i < rows.length; i += 1000) {
    const { error: ce } = await admin.from("ort_checks").upsert(rows.slice(i, i + 1000), { onConflict: "run_id,keyword_id,engine,device,attempt", ignoreDuplicates: true });
    if (ce) throw new Error(`Couldn't create the checks: ${ce.message}`);
  }
  await queuePosts(admin, run.id, t, o.trigger === "recheck" && t.priority === "standard" ? "priority" : (t.priority as Priority));
  return { runId: run.id, status: "queued", estimated: est.total, checks: rows.length, reused: false };
}

/**
 * Checks newly added keywords as part of the tracker's latest run, so the run's list holds them too. A run still going takes
 * them in; a finished run is opened again for them (its counts, cost and close step update when they are in). Keywords the run
 * already holds are skipped. With no run yet, nothing is checked now: the first run takes every keyword.
 */
export async function addToLatestRun(admin: SupabaseClient, trackerId: string, keywordIds: string[]): Promise<{ runId: string | null; checks: number; message: string }> {
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", trackerId).is("deleted_at", null).maybeSingle();
  if (!t) throw new Blocked("That tracker no longer exists.");
  if (!t.self_enabled || !keywordIds.length) return { runId: null, checks: 0, message: "" };
  const { data: run } = await admin.from("ort_runs").select("id, status, engines, checks_total, ending_cause").eq("tracker_id", t.id).neq("trigger", "recheck")
    .in("status", ["queued", "running", "done", "failed"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!run) return { runId: null, checks: 0, message: "They are checked in the first run." };
  if (run.ending_cause) return { runId: null, checks: 0, message: "The last run is being stopped, so they are checked in the next run." };
  const pairs = ((run.engines as Pair[] | null)?.length ? (run.engines as Pair[]) : trackerPairs(t));
  // only keywords the tracker checks itself, not paused, that the run does not hold yet
  const { data: kws } = await pagedIn<{ id: string }>(keywordIds, (c, a, b) => admin.from("ort_keywords").select("id").eq("tracker_id", t.id).eq("self_tracked", true).is("removed_at", null).is("paused_at", null).in("id", c).order("id").range(a, b));
  const { data: held } = await pagedIn<{ id: string; keyword_id: string }>(kws.map((k) => k.id), (c, a, b) => admin.from("ort_checks").select("id, keyword_id").eq("run_id", run.id).in("keyword_id", c).order("id").range(a, b));
  const have = new Set(held.map((h) => h.keyword_id));
  const todo = kws.filter((k) => !have.has(k.id));
  if (!todo.length) return { runId: run.id, checks: 0, message: "The last run already holds them." };
  const est = await estimate(admin, t, pairs, todo.length);
  const block = budgetBlock(await budgetOf(admin, t.client_id), est.total);
  if (block) return { runId: null, checks: 0, message: `Not checked now: ${block}` };
  const rows = todo.flatMap((k) => pairs.map((p) => ({ client_id: t.client_id, run_id: run.id, tracker_id: t.id, keyword_id: k.id, engine: p.engine, device: p.device, status: "pending", attempt: 1 })));
  let added = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const { data: ins, error } = await admin.from("ort_checks").upsert(rows.slice(i, i + 1000), { onConflict: "run_id,keyword_id,engine,device,attempt", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(`Couldn't add the checks to the last run: ${error.message}`);
    added += ins?.length ?? 0;
  }
  if (!added) return { runId: run.id, checks: 0, message: "The last run already holds them." };
  const total = Number(run.checks_total ?? 0) + added;
  if (run.status === "done" || run.status === "failed") {
    // open the finished run again: running, with a fresh time limit; it closes again when the new checks are in
    const { reopenRun } = await import("@/lib/runs/sweep");   // loaded here: the sweep module imports this one
    await reopenRun(admin, "ort", run.id, { status: "running", checks_total: total, error: null });
  } else {
    await admin.from("ort_runs").update({ checks_total: total }).eq("id", run.id);
  }
  await queuePosts(admin, run.id, t, t.priority as Priority);
  const cost = est.total >= 0.1 ? `$${est.total.toFixed(2)}` : `$${est.total.toFixed(3)}`;
  return { runId: run.id, checks: added, message: `${added.toLocaleString("en-US")} check${added === 1 ? "" : "s"} added to the last run, about ${cost}.` };
}

/** One serp_post job per search engine and batch of 100 pending checks of a run. The key names the first check of the batch, so a later batch (a second look) never collides with an earlier one. */
async function queuePosts(admin: SupabaseClient, runId: string, t: Tracker, priority: Priority, attempt = 1, retrySlot?: number) {
  const { data: pend } = await pagedRows<{ id: string; engine: string }>((a, b) => admin.from("ort_checks").select("id, engine").eq("run_id", runId).eq("status", "pending").eq("attempt", attempt).order("id").range(a, b));
  const by = new Map<string, string[]>();
  for (const c of pend ?? []) by.set(c.engine, [...(by.get(c.engine) ?? []), c.id]);
  const jobs = [...by.entries()].flatMap(([engine, ids]) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 100) out.push({
      client_id: t.client_id, kind: "ort_serp_post", payload: { run_id: runId, engine, check_ids: ids.slice(i, i + 100), priority, attempt },
      idempotency_key: `ort-post:${runId}:${engine}:${attempt}:${ids[i]}${retrySlot == null ? "" : `:r${retrySlot}`}`, max_attempts: 3, timeout_seconds: 240,
    });
    return out;
  });
  await enqueue(admin, jobs);
}

const taskOf = (c: { id: string; keyword: string; device: "desktop" | "mobile" }, t: Tracker, priority: Priority): PostTask => ({
  tag: c.id, target: t!.domain, keyword: c.keyword, location_code: t.location_code, language_code: t.language_code, device: c.device, os: c.device === "mobile" ? "android" : "windows",
  depth: t.depth, priority, resolve_poisoned: !!t.resolve_poisoned,
});

async function loadChecks(admin: SupabaseClient, ids: string[]) {
  const { data } = await admin.from("ort_checks").select("*, ort_keywords!inner(keyword)").in("id", ids);
  return (data ?? []).map((c) => ({ ...c, keyword: (c.ort_keywords as unknown as { keyword: string }).keyword as string }));
}

/** Guard run before every paid job: tracker still active, DataForSEO connected, budget has room (own reservation not counted against it). */
async function guard(admin: SupabaseClient, t: Tracker | null, runId: string, need: number) {
  if (!t || t.deleted_at || t.status !== "active") throw new Blocked("The tracker is paused or removed.");
  const bud = await budgetOf(admin, t.client_id);
  const reserved = Number((await admin.rpc("ort_open_reservations", { p_client: t.client_id })).data ?? 0);
  const { data: me } = await admin.from("ort_runs").select("estimated_cost, cost").eq("id", runId).maybeSingle();
  const own = me ? Math.max(0, Number(me.estimated_cost) - Number(me.cost)) : 0;
  const left = bud.left == null ? null : Math.max(0, bud.left - Math.max(0, reserved - own));
  return budgetBlock({ ...bud, left }, need);
}

/**
 * The cost ledger: one row per provider task, written when the task is paid for (posted, or answered live). A live
 * fallback is its own row (`<task id>:live`). Rows already written are skipped, so a repeated step never bills twice.
 */
async function ledger(admin: SupabaseClient, rows: { clientId: string; engine: string; taskId: string; cost: number }[]) {
  const fresh = rows.filter((r) => r.taskId);
  if (!fresh.length) return;
  const { data: seen } = await admin.from("aiv_usage").select("provider_task_id").in("provider_task_id", fresh.map((r) => r.taskId));
  const have = new Set((seen ?? []).map((s) => s.provider_task_id as string));
  const add = fresh.filter((r) => !have.has(r.taskId)).map((r) => ({
    client_id: r.clientId, brand_id: null, provider: "dataforseo", model: `serp_${r.engine}`, engine: null, purpose: "ort_rank_check", run_id: null, job_id: null,
    tokens_in: 0, tokens_out: 0, tokens_cached: 0, cost: r.cost, pricing_mode: "vendor", module: "ort", provider_task_id: r.taskId,
  }));
  if (!add.length) return;
  const { error } = await admin.from("aiv_usage").insert(add);
  // a row another worker wrote at the same moment makes the batch fail on the unique task id: write them one by one
  if (error) for (const r of add) await admin.from("aiv_usage").insert(r).then(({ error: e }) => { if (e && !/duplicate|unique/i.test(e.message)) console.error("ort-ledger", e.message); });
}

/** The address DataForSEO calls when a task is ready. Never a local address: DataForSEO cannot reach it. */
export function pingbackBase(): string | null {
  const base = appUrl();
  if (!base || /\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(base)) return null;
  return `${base}/api/ort/pingback`;
}

/** How long a live job keeps starting new calls: a live call takes up to 90 seconds and the job's own limit is 240. */
const LIVE_START_MS = 120_000;
const SYSTEMIC = new Set(["auth", "payment", "config"]);

export async function serpPost(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const { run_id: runId, engine, check_ids: ids, priority, attempt } = job.payload as { run_id: string; engine: string; check_ids: string[]; priority: Priority; attempt?: number };
  const { data: run } = await admin.from("ort_runs").select("id, status, tracker_id, trigger, ending_cause").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status) || run.ending_cause) return { cost: 0 };
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
  const rates = await loadRates(admin);
  const need = estimateRun(rates, { depth: t?.depth ?? 20, priority, resolvePoisoned: !!t?.resolve_poisoned, recheck: false, lines: [{ engine, device: "desktop", keywords: ids.length }] }).total;
  const blocked = await guard(admin, t, runId, need);
  if (blocked) {
    await admin.from("ort_checks").update({ status: "failed", error: "budget reached" }).eq("run_id", runId).in("status", ["pending", "posting"]);
    await admin.from("ort_runs").update({ status: "stopped_by_budget", error: blocked }).eq("id", runId);
    throw new Blocked("budget reached");
  }
  await admin.from("ort_runs").update({ status: "running" }).eq("id", runId).eq("status", "queued");
  // claim: only the rows this job moved from pending to posting are ordered, so two jobs never order the same check
  const { data: claimed } = await admin.from("ort_checks").update({ status: "posting" }).in("id", ids).eq("status", "pending").select("id");
  const mine = new Set((claimed ?? []).map((c) => c.id as string));
  const checks = (await loadChecks(admin, [...mine])).filter((c) => mine.has(c.id));
  if (!checks.length) return { cost: 0 };
  const p = provider();
  let cost = 0;
  const backToPending = async (rows: string[], error?: string) => {
    if (rows.length) await admin.from("ort_checks").update({ status: "pending", ...(error ? { error } : {}) }).in("id", rows).eq("status", "posting");
  };

  if (priority === "live") {
    // four calls at a time; calls not started before the time limit go back to pending and a new job orders them
    const startBy = Date.now() + LIVE_START_MS;
    let stop: string | null = null;
    const left = await runPool(checks, 4, () => !stop && Date.now() < startBy, async (c) => {
      try {
        const live = await p.live(t!.client_id, engine, taskOf(c, t!, "live"));
        await admin.from("ort_checks").update({ provider_task_id: live.id, status: "posted", cost: live.fetched.cost, posted_at: new Date().toISOString(), error: null }).eq("id", c.id);
        await ledger(admin, [{ clientId: t!.client_id, engine, taskId: live.id, cost: live.fetched.cost }]);
        cost += live.fetched.cost;
        await collectClaimed(admin, c.id, live.fetched);
      } catch (e) {
        if (e instanceof DfsError && SYSTEMIC.has(e.kind)) { stop = e.message; await failCheck(admin, c.id, e.message); return; }
        if (e instanceof DfsError && e.kind === "bad_request") { await failCheck(admin, c.id, e.message); return; }
        await backToPending([c.id], e instanceof Error ? e.message : String(e));
      }
    });
    if (stop) {
      await admin.from("ort_checks").update({ status: "failed", error: stop }).in("id", left.map((c) => c.id)).in("status", ["posting", "pending"]);
      await closeRunIfDone(admin, runId);
      throw new Blocked(stop);
    }
    if (left.length) {
      await backToPending(left.map((c) => c.id));
      await queuePosts(admin, runId, t!, priority, attempt ?? 1, Math.floor(Date.now() / 10_000));
    }
    await ensurePoll(admin, runId, t!.client_id);
    return { cost };
  }

  let posted: Posted[];
  try {
    posted = await p.post(t!.client_id, engine, checks.map((c) => taskOf(c, t!, priority)), pingbackBase());
  } catch (e) {
    // nothing was accepted: back to pending so the retry orders them again
    await backToPending(checks.map((c) => c.id));
    if (e instanceof DfsError && e.kind !== "rate_limit" && e.kind !== "other") {
      await admin.from("ort_checks").update({ status: "failed", error: e.message }).in("id", checks.map((c) => c.id)).eq("status", "pending");
      await closeRunIfDone(admin, runId);
      throw new Blocked(e.message);
    }
    throw e;
  }
  const now = new Date().toISOString();
  const byId = new Map(checks.map((c) => [c.id, c]));
  let failed = 0;
  for (const r of posted) {
    const c = byId.get(r.tag);
    if (!c) continue;
    const what = postOutcome(r.status, !!r.id);
    if (what === "posted") {
      await admin.from("ort_checks").update({ provider_task_id: r.id, status: "posted", cost: r.cost, posted_at: now, error: null }).eq("id", c.id);
      cost += r.cost;
    } else if (what === "fail" || Number(c.post_tries ?? 0) + 1 >= POST_TRIES) {
      // DataForSEO refused the search itself (or it kept refusing it): fail it now with its own words, never post it again
      const error = `DataForSEO refused this search: ${r.message} (${r.status})`;
      if (c.attempt === 2) await failCheck(admin, c.id, error);   // a second look keeps the last good ranking
      else await admin.from("ort_checks").update({ status: "failed", error }).eq("id", c.id);
      failed++;
    } else {
      await admin.from("ort_checks").update({ status: "pending", error: `${r.message} (${r.status})`, post_tries: Number(c.post_tries ?? 0) + 1 }).eq("id", c.id).eq("status", "posting");
    }
  }
  await ledger(admin, posted.filter((r) => r.id && byId.has(r.tag)).map((r) => ({ clientId: t!.client_id, engine, taskId: r.id!, cost: r.cost })));
  // a check DataForSEO gave no answer for at all is put back
  await backToPending(checks.filter((c) => !posted.some((r) => r.tag === c.id)).map((c) => c.id));
  if (failed) await closeRunIfDone(admin, runId);
  await ensurePoll(admin, runId, t!.client_id);
  return { cost };
}

/** The safety net under the pingback: a job that asks for the run's posted tasks (free) until the run closes. */
async function ensurePoll(admin: SupabaseClient, runId: string, clientId: string, inSeconds = 45) {
  const slot = Math.floor(Date.now() / (inSeconds * 1000));
  await enqueue(admin, [{ client_id: clientId, kind: "ort_serp_poll", payload: { run_id: runId }, idempotency_key: `ort-poll:${runId}:${slot}`, run_after: new Date(Date.now() + inSeconds * 1000).toISOString(), max_attempts: 2, timeout_seconds: 180 }]);
}

type OpenCheck = { id: string; engine: string; provider_task_id: string | null; status: string; updated_at: string; posted_at: string | null; polled_at: string | null; live_at: string | null; client_id: string };

/**
 * Moves a run's paid checks on (repair brief, part A): free task_get for posted checks older than 2 minutes; tasks_ready
 * only as a backup (its errors logged); a check stuck in "posting" is looked up by its tag and adopted before it is ordered
 * again; a task still out after 20 minutes is bought once as a live call, a second ledger row. Returns the rows it moved.
 */
export async function advanceRun(admin: SupabaseClient, runId: string, o: { getMax?: number; liveMax?: number; budgetMs?: number; backup?: boolean } = {}): Promise<number> {
  const deadline = Date.now() + (o.budgetMs ?? 80_000);
  const { data: run } = await admin.from("ort_runs").select("id, client_id, tracker_id").eq("id", runId).maybeSingle();
  if (!run) return 0;
  const { data: rows } = await pagedRows<OpenCheck>((a, b) => admin.from("ort_checks").select("id, engine, provider_task_id, status, updated_at, posted_at, polled_at, live_at, client_id").eq("run_id", runId).in("status", ["posted", "posting"]).order("id").range(a, b), 20_000);
  const open = rows;
  if (!open.length) return 0;
  const p = provider();
  const now = Date.now();
  let moved = 0;
  const ageOf = (c: OpenCheck) => now - postedAt(c);
  const posted = open.filter((c) => c.status === "posted" && c.provider_task_id);

  // 1. free task_get, oldest-asked first
  const eligible = posted.filter((c) => ageOf(c) > GET_AFTER_MS && !c.live_at && (!c.polled_at || now - new Date(c.polled_at).getTime() > GET_EVERY_MS))
    .sort((a, b) => (a.polled_at ? new Date(a.polled_at).getTime() : 0) - (b.polled_at ? new Date(b.polled_at).getTime() : 0) || ageOf(b) - ageOf(a));
  const due = eligible.slice(0, o.getMax ?? GET_MAX);
  await runPool(due, 5, () => Date.now() < deadline, async (c) => {
    let got: Fetched;
    try { got = await p.get(run.client_id, c.engine, c.provider_task_id!); }
    catch (e) { console.error("ort-task-get", c.id, e instanceof Error ? e.message : e); return; }
    const what = getOutcome(got.status);
    if (what === "ready" || what === "empty") { await collectClaimed(admin, c.id, got); moved++; }
    else if (what === "fail") { await failCheck(admin, c.id, `DataForSEO: ${got.message ?? "the task has no result"} (${got.status})`); moved++; }
    else await admin.from("ort_checks").update({ polled_at: new Date().toISOString() }).eq("id", c.id).eq("status", "posted");
  });

  // 2. backup: tasks_ready, only when checks are stuck in posting or more are due than one poll asks for
  const stale = open.filter((c) => c.status === "posting" && !c.provider_task_id && now - new Date(c.updated_at).getTime() > ADOPT_AFTER_MS);
  const overflow = eligible.slice(due.length);
  const adopted = new Set<string>();
  if ((stale.length || overflow.length) && o.backup !== false) {
    const { data: tr } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
    const rates = await loadRates(admin);
    for (const engine of new Set([...stale, ...overflow].map((c) => c.engine))) {
      if (Date.now() > deadline) break;
      let ready: { id: string; tag: string | null }[];
      try { ready = await p.ready(run.client_id, engine); }
      catch (e) { console.error("ort-tasks-ready", engine, e instanceof Error ? e.message : e); continue; }
      const byTag = new Map(ready.filter((r) => r.tag).map((r) => [r.tag as string, r.id]));
      const ids = new Set(ready.map((r) => r.id));
      for (const c of stale.filter((x) => x.engine === engine)) {
        const taskId = byTag.get(c.id);
        if (!taskId) continue;
        // the task was created and paid for before the function died: adopt it, never order it again
        const { data: got } = await admin.from("ort_checks").update({ provider_task_id: taskId, status: "posted", posted_at: new Date().toISOString(), error: null }).eq("id", c.id).eq("status", "posting").is("provider_task_id", null).select("id");
        if (!got?.length) continue;
        adopted.add(c.id); moved++;
        const price = tr ? checkPrice(rates, { depth: tr.depth, priority: (tr.priority ?? "standard") as Priority, engine, resolvePoisoned: !!tr.resolve_poisoned }) : 0;
        await admin.from("ort_checks").update({ cost: price }).eq("id", c.id);
        await ledger(admin, [{ clientId: run.client_id, engine, taskId, cost: price }]);
        await enqueue(admin, [{ client_id: run.client_id, kind: "ort_serp_collect", payload: { run_id: runId, check_id: c.id, engine }, idempotency_key: `ort-collect:${taskId}`, max_attempts: 3, timeout_seconds: 120 }]);
      }
      const jobs = overflow.filter((c) => c.engine === engine && ids.has(c.provider_task_id!)).map((c) => ({
        client_id: run.client_id, kind: "ort_serp_collect", payload: { run_id: runId, check_id: c.id, engine }, idempotency_key: `ort-collect:${c.provider_task_id}`, max_attempts: 3, timeout_seconds: 120,
      }));
      await enqueue(admin, jobs);
    }
  }
  // a check in "posting" that no task carries after 25 minutes was never created: order it again
  const repost = stale.filter((c) => !adopted.has(c.id) && now - new Date(c.updated_at).getTime() > REPOST_AFTER_MS).map((c) => c.id);
  if (repost.length) { await admin.from("ort_checks").update({ status: "pending" }).in("id", repost).eq("status", "posting").is("provider_task_id", null); moved += repost.length; }

  // 3. a live fallback bought this long ago that still has no answer will not get one
  const gaveUp = posted.filter((c) => c.live_at && now - new Date(c.live_at).getTime() > LIVE_GIVE_UP_MS);
  for (const c of gaveUp) { await failCheck(admin, c.id, REASON_NO_RESULT); moved++; }

  // 4. live fallback after 20 minutes, claimed so two workers never buy it twice
  const slow = posted.filter((c) => !c.live_at && ageOf(c) > LIVE_AFTER_MS).slice(0, o.liveMax ?? LIVE_MAX);
  if (slow.length && Date.now() < deadline) {
    const { data: tr } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
    if (tr) {
      const full = await loadChecks(admin, slow.map((c) => c.id));
      await runPool(full, 4, () => Date.now() < deadline - 30_000, async (c) => {
        const { data: claim } = await admin.from("ort_checks").update({ live_at: new Date().toISOString() }).eq("id", c.id).eq("status", "posted").is("live_at", null).select("id");
        if (!claim?.length) return;
        try {
          const live = await p.live(run.client_id, c.engine, taskOf(c, tr as Tracker, "live"));
          const total = Number(c.cost ?? 0) + live.fetched.cost;
          await admin.from("ort_checks").update({ cost: total }).eq("id", c.id);
          await ledger(admin, [{ clientId: run.client_id, engine: c.engine, taskId: `${c.provider_task_id}:live`, cost: live.fetched.cost }]);
          await collectClaimed(admin, c.id, live.fetched);
          moved++;
        } catch (e) {
          if (e instanceof DfsError && (e.kind === "bad_request" || SYSTEMIC.has(e.kind))) { await failCheck(admin, c.id, e.message); moved++; return; }
          // nothing came back: free the claim, the next poll may try again (and the queued task may still arrive)
          await admin.from("ort_checks").update({ live_at: null }).eq("id", c.id).eq("status", "posted");
        }
      });
    }
  }
  return moved;
}

const REASON_NO_RESULT = "no result from DataForSEO";

/**
 * Idle-row repair for the shared sweep: a check in "posting" over 10 minutes or "posted" over 20 minutes has nothing
 * working on it. The run gets a poll job at once (it adopts, collects or buys the live fallback), and the free task_get
 * is asked for a few of them right here. Returns how many rows were idle.
 */
export async function repairOrtRun(admin: SupabaseClient, runId: string): Promise<number> {
  const tenAgo = new Date(Date.now() - ADOPT_AFTER_MS).toISOString(), twentyAgo = new Date(Date.now() - LIVE_AFTER_MS).toISOString();
  const [posting, posted] = await Promise.all([
    admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", runId).eq("status", "posting").lt("updated_at", tenAgo),
    admin.from("ort_checks").select("id", { head: true, count: "exact" }).eq("run_id", runId).eq("status", "posted").or(`posted_at.lt."${twentyAgo}",and(posted_at.is.null,updated_at.lt."${twentyAgo}")`),
  ]);
  const idle = (posting.count ?? 0) + (posted.count ?? 0);
  if (!idle) return 0;
  const { data: run } = await admin.from("ort_runs").select("client_id").eq("id", runId).maybeSingle();
  if (run) await enqueue(admin, [{ client_id: run.client_id, kind: "ort_serp_poll", payload: { run_id: runId }, idempotency_key: `ort-poll:${runId}:repair:${Math.floor(Date.now() / 300_000)}`, max_attempts: 2, timeout_seconds: 180 }]);
  await advanceRun(admin, runId, { getMax: 10, liveMax: 0, budgetMs: 6_000, backup: false });
  return idle;
}

export async function serpPoll(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const runId = String(job.payload.run_id);
  const { data: run } = await admin.from("ort_runs").select("id, status, client_id, tracker_id, ending_cause").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return { cost: 0 };
  await advanceRun(admin, runId);
  // checks still waiting to be ordered with no order job left (it failed or was cut off): order them again, once per few minutes
  if (!run.ending_cause) {
    const { data: waiting } = await admin.from("ort_checks").select("id").eq("run_id", runId).eq("status", "pending").limit(1);
    if (waiting?.length) {
      const { count: open } = await admin.from("aiv_jobs").select("id", { head: true, count: "exact" }).eq("kind", "ort_serp_post").in("status", ["queued", "running"]).contains("payload", { run_id: runId });
      if (!open) {
        const { data: tr } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
        if (tr) for (const attempt of [1, 2]) await queuePosts(admin, runId, tr as Tracker, attempt === 2 ? "priority" : ((tr.priority ?? "standard") as Priority), attempt, Math.floor(Date.now() / 120_000));
      }
    }
  }
  const { data: still } = await admin.from("ort_checks").select("id").eq("run_id", runId).in("status", ["pending", "posting", "posted", "suspicious"]).limit(1);
  if (still?.length) await ensurePoll(admin, runId, run.client_id);
  else await closeRunIfDone(admin, runId);
  return { cost: 0 };
}

export async function serpCollect(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const { check_id: id, engine } = job.payload as { check_id: string; engine: string };
  const { data: c } = await admin.from("ort_checks").select("id, status, provider_task_id, client_id").eq("id", id).maybeSingle();
  if (!c || c.status !== "posted" || !c.provider_task_id) return { cost: 0 };
  const got = await provider().get(c.client_id, engine, c.provider_task_id);
  const what = getOutcome(got.status);
  if (what === "fail") { await failCheck(admin, id, `DataForSEO: ${got.message ?? "the task has no result"} (${got.status})`); return { cost: 0 }; }
  if (what === "wait") return { cost: 0 }; // the poll asks again
  return { cost: await collectClaimed(admin, id, got) };
}

/**
 * Collects a check once: the row is claimed (collect_claimed_at) so a pingback, the poll and a live fallback arriving
 * together never read and store it twice. A claim older than 3 minutes belonged to a worker that died and is taken over.
 */
async function collectClaimed(admin: SupabaseClient, checkId: string, got: Fetched): Promise<number> {
  const stale = new Date(Date.now() - 3 * 60_000).toISOString();
  const { data: claim } = await admin.from("ort_checks").update({ collect_claimed_at: new Date().toISOString() }).eq("id", checkId).eq("status", "posted").or(`collect_claimed_at.is.null,collect_claimed_at.lt."${stale}"`).select("id");
  if (!claim?.length) return 0;
  try { return await collectOne(admin, checkId, got); }
  catch (e) { await admin.from("ort_checks").update({ collect_claimed_at: null }).eq("id", checkId).eq("status", "posted"); throw e; }
}

/**
 * Ends a check that has no usable answer. A second look (attempt 2) of a keyword that has an earlier good check is not
 * failed: it becomes carried, keeping the last good ranking (brief section 4, rule 2). A first check has nothing to carry.
 */
async function failCheck(admin: SupabaseClient, id: string, error: string) {
  const { data: c } = await admin.from("ort_checks").select("id, run_id, keyword_id, engine, device, attempt, status").eq("id", id).maybeSingle();
  if (!c || ["ok", "failed", "carried"].includes(c.status)) return;
  if (c.attempt === 2) {
    const { data: prev } = await admin.from("ort_checks").select("id, position, url").eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("status", "ok").neq("run_id", c.run_id).order("checked_at", { ascending: false }).limit(1).maybeSingle();
    if (prev) {
      const { data: first } = await admin.from("ort_checks").select("observed_position").eq("run_id", c.run_id).eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("attempt", 1).maybeSingle();
      await admin.from("ort_checks").update({ status: "carried", position: prev.position, url: prev.url, carried_from_check_id: prev.id, possibly_poisoned: true, second_look: true, observed_position: first?.observed_position ?? null, error: `The second look failed: ${error}` }).eq("id", id);
      await closeRunIfDone(admin, c.run_id);
      return;
    }
    // a first check's twin: both rows fail, and the keyword is tried again on the next run
    await admin.from("ort_checks").update({ status: "failed", error }).eq("run_id", c.run_id).eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("attempt", 1).in("status", ["suspicious", "posted", "pending", "posting"]);
  }
  await admin.from("ort_checks").update({ status: "failed", error }).eq("id", id);
  await closeRunIfDone(admin, c.run_id);
}

/** The collect logic (brief 6 step 5): validate, read, apply the suspicious rule, store, write the ledger. Shared by pingback, poll and live. */
export async function collectOne(admin: SupabaseClient, checkId: string, got: Fetched): Promise<number> {
  const [c] = await loadChecks(admin, [checkId]);
  if (!c || c.status === "ok" || c.status === "failed" || c.status === "carried") return 0;
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", c.tracker_id).maybeSingle();
  if (!t) return 0;
  // the price was stored when the task was paid for (post, or post plus a live fallback); an answer only brings a price of
  // its own when nothing was stored (the fake provider). The ledger row exists from the post; rows posted before that rule get theirs here.
  const cost = Number(c.cost) > 0 ? Number(c.cost) : got.cost || 0;
  if (c.provider_task_id) await ledger(admin, [{ clientId: c.client_id, engine: c.engine, taskId: c.provider_task_id, cost }]);
  if (cost !== Number(c.cost)) await admin.from("ort_checks").update({ cost }).eq("id", c.id);

  const mismatch = echoMismatch({ keyword: c.keyword, location_code: t.location_code, language_code: t.language_code, device: c.device }, got.echo);
  if (mismatch) { await failCheck(admin, c.id, mismatch); return cost; }
  const read = readPage(got.result, { domain: t.domain, mode: t.match_mode });
  const { data: prev } = await admin.from("ort_checks").select("id, checked_at, position, url").eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("status", "ok").neq("id", c.id).order("checked_at", { ascending: false }).limit(1).maybeSingle();
  const health = pageHealth(read, t.depth, !!prev, googleHadNoMore(got.result, t.depth), Number(got.result?.pages_count ?? 0) || 0);
  if (!health.ok) { await failCheck(admin, c.id, health.reason ?? "The page could not be read."); return cost; }

  const prevItems = prev ? ((await admin.from("ort_serps").select("items").eq("check_id", prev.id).maybeSingle()).data?.items as CompactItem[] | undefined) : undefined;
  const prevTop = prevItems ? topDomains(prevItems, 10) : null;
  const suspicious = isSuspicious(prevTop, read.items);
  const checkUrl = got.result?.check_url ?? null;
  const common = { position: read.position, absolute_position: read.absolute, url: read.url, title: read.title, organic_count: read.organicCount, depth_read: t.depth, restored: read.restoredCount > 0, restored_count: read.restoredCount, spell_corrected: read.spellCorrected, check_url: checkUrl };
  // the rest of the page (People also ask, AI overview, local pack...) comes from the same answer, at no extra cost
  const feats = readFeatures(got.result?.items as SerpItem[] | undefined, { domain: t.domain, mode: t.match_mode });
  const saveSerp = () => admin.from("ort_serps").upsert({ client_id: c.client_id, check_id: c.id, tracker_id: c.tracker_id, items: read.items, features: feats, feature_types: feats.map((f) => f.type) }, { onConflict: "check_id" });

  // first check with the fix off: attempt 1 waits for its twin, attempt 2 on the priority queue (brief section 4)
  if (!prev && !t.resolve_poisoned && c.attempt === 1) {
    await saveSerp();
    await admin.from("ort_checks").update({ ...common, status: "suspicious", observed_position: read.position }).eq("id", c.id);
    const { data: two } = await admin.from("ort_checks").upsert({ client_id: c.client_id, run_id: c.run_id, tracker_id: c.tracker_id, keyword_id: c.keyword_id, engine: c.engine, device: c.device, status: "pending", attempt: 2 }, { onConflict: "run_id,keyword_id,engine,device,attempt", ignoreDuplicates: true }).select("id");
    if (two?.length) await queuePosts(admin, c.run_id, t, "priority", 2);
    return cost;
  }
  if (!prev && c.attempt === 2) {
    const first = (await admin.from("ort_checks").select("id").eq("run_id", c.run_id).eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("attempt", 1).maybeSingle()).data;
    const firstItems = first ? ((await admin.from("ort_serps").select("items").eq("check_id", first.id).maybeSingle()).data?.items as CompactItem[] | undefined) : undefined;
    if (firstItems && top10Overlap(topDomains(firstItems, 10), read.items) < 0.5) {
      await admin.from("ort_checks").update({ status: "failed", error: "results not stable" }).in("id", [c.id, first!.id]);
      await closeRunIfDone(admin, c.run_id); return cost;
    }
  }

  if (suspicious) {
    if (t.recheck_poisoned && c.attempt === 1) {
      await saveSerp();
      await admin.from("ort_checks").update({ ...common, status: "suspicious", possibly_poisoned: true, observed_position: read.position, position: null }).eq("id", c.id);
      const { data: two } = await admin.from("ort_checks").upsert({ client_id: c.client_id, run_id: c.run_id, tracker_id: c.tracker_id, keyword_id: c.keyword_id, engine: c.engine, device: c.device, status: "pending", attempt: 2 }, { onConflict: "run_id,keyword_id,engine,device,attempt", ignoreDuplicates: true }).select("id");
      if (two?.length) await queuePosts(admin, c.run_id, t, "priority", 2);
      return cost;
    }
    // carried: keep the last good ranking, show what the page showed. Three carried in a row that agree become the new truth.
    const { data: earlier } = await admin.from("ort_checks").select("id").eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("status", "carried").order("checked_at", { ascending: false }).limit(2);
    let accepted = false;
    if ((earlier?.length ?? 0) >= 2) {
      const pages = await Promise.all([...(earlier ?? []).map((e) => e.id)].reverse().map(async (id) => ((await admin.from("ort_serps").select("items").eq("check_id", id).maybeSingle()).data?.items as CompactItem[] | undefined) ?? []));
      pages.push(read.items);
      accepted = pages.every((pg, i) => i === 0 || top10Overlap(topDomains(pages[i - 1], 10), pg) >= 0.5);
    }
    await saveSerp();
    if (accepted) await admin.from("ort_checks").update({ ...common, status: "ok", accepted_after_carried: true, second_look: c.attempt === 2 }).eq("id", c.id);
    else await admin.from("ort_checks").update({ ...common, status: "carried", position: prev?.position ?? null, url: prev?.url ?? read.url, possibly_poisoned: true, observed_position: read.position, carried_from_check_id: prev?.id ?? null, second_look: c.attempt === 2 }).eq("id", c.id);
    if (accepted) await afterGood(admin, c.id, c, read.position);
    await closeRunIfDone(admin, c.run_id);
    return cost;
  }

  await saveSerp();
  await admin.from("ort_checks").update({ ...common, status: "ok", second_look: c.attempt === 2 }).eq("id", c.id);
  if (t.competitors_enabled) {
    const { data: comps } = await admin.from("ort_competitors").select("id, domain").eq("tracker_id", t.id).eq("status", "tracked");
    const rows = competitorPositions(read.items, (comps ?? []) as { id: string; domain: string }[]).map((p) => ({ client_id: c.client_id, check_id: c.id, competitor_id: p.id, position: p.position, url: p.url }));
    if (rows.length) await admin.from("ort_competitor_positions").upsert(rows, { onConflict: "check_id,competitor_id" });
  }
  await afterGood(admin, c.id, c, read.position);
  await closeRunIfDone(admin, c.run_id);
  return cost;
}

/** Stops an open run at the owner's request. Checks with an answer are kept; the rest are closed as cancelled so nothing is read or billed later. */
export async function cancelRun(admin: SupabaseClient, runId: string): Promise<{ kept: number; dropped: number; cost: number } | null> {
  const { data: run } = await admin.from("ort_runs").select("id, status").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return null;
  const { data: open } = await admin.from("ort_checks").update({ status: "failed", error: "Cancelled by you." }).eq("run_id", runId).in("status", ["pending", "posting", "posted", "suspicious"]).select("id");
  const { data: rows } = await admin.from("ort_checks").select("status, cost").eq("run_id", runId);
  const cost = (rows ?? []).reduce((s, r) => s + Number(r.cost ?? 0), 0);
  const kept = (rows ?? []).filter((r) => r.status === "ok" || r.status === "carried").length;
  const failed = (rows ?? []).filter((r) => r.status === "failed").length - (open?.length ?? 0);
  await admin.from("ort_runs").update({ status: "cancelled", finished_at: new Date().toISOString(), cost, checks_done: kept, checks_failed: Math.max(0, failed), error: "Cancelled by you." }).eq("id", runId).in("status", ["queued", "running"]);
  return { kept, dropped: open?.length ?? 0, cost };
}

/** First, best and last position per keyword and series (carried checks never touch them). */
async function afterGood(admin: SupabaseClient, checkId: string, c: { client_id: string; keyword_id: string; engine: string; device: string }, pos: number | null) {
  const series = `${c.engine}:${c.device}`;
  const now = new Date().toISOString();
  const { data: s } = await admin.from("ort_keyword_series").select("*").eq("keyword_id", c.keyword_id).eq("series", series).maybeSingle();
  if (!s) { await admin.from("ort_keyword_series").insert({ client_id: c.client_id, keyword_id: c.keyword_id, series, first_position: pos, first_at: now, best_position: pos, best_at: pos == null ? null : now, last_position: pos, last_at: now }); return; }
  const better = pos != null && (s.best_position == null || pos < Number(s.best_position));
  await admin.from("ort_keyword_series").update({
    ...(s.first_position == null && pos != null ? { first_position: pos, first_at: now } : {}),
    ...(better ? { best_position: pos, best_at: now } : {}), last_position: pos, last_at: now,
  }).eq("id", s.id);
  void checkId;
}

/** What a run cost: the sum of its checks (post, plus any live fallback), read past the 1,000-row cap. */
export async function runCost(admin: SupabaseClient, runId: string): Promise<number> {
  const { data } = await pagedRows<{ cost: number | null }>((a, b) => admin.from("ort_checks").select("cost").eq("run_id", runId).order("id").range(a, b));
  return data.reduce((s, r) => s + Number(r.cost ?? 0), 0);
}

/** Closes a run when every check has a final status (ok, failed, carried). "No jobs left" is never the test. */
export async function closeRunIfDone(admin: SupabaseClient, runId: string): Promise<boolean> {
  const { data: run } = await admin.from("ort_runs").select("id, status, tracker_id, client_id, checks_total").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return false;
  const { data: prog } = await admin.rpc("ort_run_progress", { p_run: runId });
  const p = (Array.isArray(prog) ? prog[0] : prog) as { total: number; pending: number; final: number; failed: number; suspicious: number } | null;
  if (!p) return false;
  await admin.from("ort_runs").update({ checks_done: p.final - p.failed, checks_failed: p.failed, checks_suspicious: p.suspicious }).eq("id", runId);
  if (p.pending > 0) return false;
  const cost = await runCost(admin, runId);
  const allFailed = p.total > 0 && p.failed === p.total;
  await admin.from("ort_runs").update({ status: allFailed ? "failed" : "done", finished_at: new Date().toISOString(), cost, needs_attention: p.total > 0 && p.failed / p.total > 0.2, checks_done: p.final - p.failed, checks_failed: p.failed, checks_suspicious: p.suspicious }).eq("id", runId).in("status", ["queued", "running"]);
  await admin.from("ort_trackers").update({ last_run_at: new Date().toISOString() }).eq("id", run.tracker_id);
  await enqueue(admin, [{ client_id: run.client_id, kind: "ort_recommendations", payload: { tracker_id: run.tracker_id, run_id: runId }, idempotency_key: `ort-recs:${runId}`, max_attempts: 2, timeout_seconds: 120 },
    { client_id: run.client_id, kind: "ort_report_email", payload: { tracker_id: run.tracker_id, kind: "top10", run_id: runId }, idempotency_key: `email:top10:${runId}`, max_attempts: 2, timeout_seconds: 120, run_after: new Date(Date.now() + 20_000).toISOString() }]);
  return true;
}

export async function noop(): Promise<Outcome> { return { cost: 0 }; }

/** Moves a tracker's schedule to its next slot. A tracker whose schedule cannot be worked out is moved on in UTC, never left due. */
async function advanceSchedule(admin: SupabaseClient, t: Tracker, now: Date, error: string | null) {
  const f = { ...t, last_scheduled_at: t.next_run_at } as ScheduleFields;
  let next: Date | null;
  try { next = nextRunAt(f, now); } catch { next = nextRunAt({ ...f, timezone: "UTC" }, now); }
  await admin.from("ort_trackers").update({ next_run_at: next?.toISOString() ?? null, last_scheduled_at: t.next_run_at, schedule_error: error }).eq("id", t.id);
}

/** The ORT part of the tick: due trackers, late answers of closed runs, heartbeat. Runs on every tick, so it must be cheap when idle. */
export async function tickOrt(admin: SupabaseClient) {
  const now = new Date();
  await admin.from("ort_heartbeat").update({ last_tick_at: now.toISOString() }).eq("id", 1);
  const { data: due } = await admin.from("ort_trackers").select("*").eq("status", "active").eq("self_enabled", true).is("deleted_at", null).not("next_run_at", "is", null).lte("next_run_at", now.toISOString()).limit(50);
  let started = 0;
  // one tracker at a time, each in its own try: one bad tracker never stops the others
  for (const t of due ?? []) {
    try {
      if (!insideWindow(t as ScheduleFields, now)) continue;
      const r = await startRun(admin, t.id, { trigger: "schedule" });
      // the run before is still open: this slot counts as taken, so the schedule moves on and never fires twice in a day
      if (r.reused) await advanceSchedule(admin, t, now, null);
      else { started++; if (t.schedule_error) await admin.from("ort_trackers").update({ schedule_error: null }).eq("id", t.id); }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(JSON.stringify({ at: "ort-schedule", tracker: t.id, error: msg }));
      await advanceSchedule(admin, t, now, msg).catch((e2) => console.error("ort-schedule-advance", t.id, e2 instanceof Error ? e2.message : e2));
    }
  }
  // runs past their time limit are closed by the shared sweep (src/lib/runs/sweep.ts), which reads deadline_at
  const late = await lateCollect(admin).catch((e) => { console.error("ort-late-collect", e instanceof Error ? e.message : e); return 0; });
  // the daily housekeeping job (places, cleanup) and the daily import merge for trackers with an import source
  const day = now.toISOString().slice(0, 10);
  if (now.getUTCHours() === 4 && now.getUTCMinutes() < 5) {
    const { data: any1 } = await admin.from("ort_trackers").select("client_id").is("deleted_at", null).limit(1);
    if (any1?.[0]) await enqueue(admin, [{ client_id: any1[0].client_id, kind: "ort_maintenance", payload: { what: "daily" }, idempotency_key: `ort-daily:${day}`, max_attempts: 2, timeout_seconds: 280 }]);
    const { data: imp } = await admin.from("ort_trackers").select("id, client_id").eq("status", "active").is("deleted_at", null).or("gsc_enabled.eq.true,bing_enabled.eq.true").limit(500);
    await enqueue(admin, (imp ?? []).map((t) => ({ client_id: t.client_id, kind: "ort_import_merge", payload: { tracker_id: t.id, auto: now.getUTCDay() === 1 }, idempotency_key: `ort-merge:${t.id}:${day}`, max_attempts: 2, timeout_seconds: 120 })));
  }
  await enqueueWeeklyEmails(admin, now);
  if (now.getUTCDay() === 1 && now.getUTCHours() === 5 && now.getUTCMinutes() < 5) {
    const { data: tr } = await admin.from("ort_trackers").select("id, client_id").eq("status", "active").eq("trending_enabled", true).not("location_code", "is", null).is("deleted_at", null).limit(500);
    await enqueue(admin, (tr ?? []).map((t) => ({ client_id: t.client_id, kind: "ort_trending_market", payload: { tracker_id: t.id }, idempotency_key: `ort-trend-market:${t.id}:${day}`, max_attempts: 2, timeout_seconds: 280 })));
  }
  // runs that lost their poll job (a cut-off function) get a fresh one
  const { data: open } = await admin.from("ort_runs").select("id, client_id").in("status", ["queued", "running"]).limit(50);
  for (const r of open ?? []) await ensurePoll(admin, r.id, r.client_id, 30);
  return { due: due?.length ?? 0, started, late };
}

/**
 * Answers that came back after their run was stopped or ran out of time are already paid for: their pages are read
 * and stored as evidence (ort_serps, observed_position), but the check stays failed, so nothing reaches history.
 */
async function lateCollect(admin: SupabaseClient, budgetMs = 20_000): Promise<number> {
  const deadline = Date.now() + budgetMs;
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const { data: rows } = await admin.from("ort_checks").select("id, client_id, tracker_id, engine, provider_task_id, updated_at").eq("status", "failed").not("provider_task_id", "is", null).is("late_collected_at", null).gt("updated_at", since).order("updated_at").limit(20);
  if (!rows?.length) return 0;
  const { data: have } = await admin.from("ort_serps").select("check_id").in("check_id", rows.map((r) => r.id));
  const stored = new Set((have ?? []).map((h) => h.check_id as string));
  const mark = (id: string, extra: Record<string, unknown> = {}) => admin.from("ort_checks").update({ late_collected_at: new Date().toISOString(), ...extra }).eq("id", id);
  const { data: ts } = await admin.from("ort_trackers").select("id, domain, match_mode").in("id", [...new Set(rows.map((r) => r.tracker_id as string))]);
  const tBy = new Map((ts ?? []).map((t) => [t.id as string, t]));
  const p = provider();
  let n = 0;
  await runPool(rows, 4, () => Date.now() < deadline, async (r) => {
    const t = tBy.get(r.tracker_id as string);
    if (stored.has(r.id) || !t || String(r.provider_task_id).startsWith("live-")) { await mark(r.id); return; }
    const got = await p.get(r.client_id, r.engine, String(r.provider_task_id));
    const what = getOutcome(got.status);
    if (what === "wait" && Date.now() - new Date(r.updated_at).getTime() < 864e5) return;
    if (what === "ready") {
      const read = readPage(got.result, { domain: t.domain, mode: t.match_mode });
      const feats = readFeatures(got.result?.items as SerpItem[] | undefined, { domain: t.domain, mode: t.match_mode });
      await admin.from("ort_serps").upsert({ client_id: r.client_id, check_id: r.id, tracker_id: r.tracker_id, items: read.items, features: feats, feature_types: feats.map((f) => f.type) }, { onConflict: "check_id" });
      await mark(r.id, { observed_position: read.position, organic_count: read.organicCount, check_url: got.result?.check_url ?? null });
      n++;
    } else await mark(r.id);
  });
  return n;
}
