import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DfsError } from "@/lib/dataforseo/client";
import { budgetBlock, budgetOf, recordUsage } from "@/lib/aiv/pricing";
import { enqueueWeeklyEmails } from "./jobs-more";
import { Blocked, enqueue, type Job, type Outcome } from "@/lib/aiv/queue";
import { DEFAULT_RATES, estimateRun, type Estimate, type Priority, type Rates } from "./prices";
import { provider, type PostTask } from "./provider";
import { competitorPositions, echoMismatch, isSuspicious, pageHealth, readPage, top10Overlap, topDomains, type CompactItem } from "./reader";
import { insideWindow, nextRunAt, type ScheduleFields } from "./schedule";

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
  let kq = admin.from("ort_keywords").select("id").eq("tracker_id", t.id).eq("self_tracked", true).is("removed_at", null).is("paused_at", null).limit(20000);
  if (o.keywordIds?.length) kq = kq.in("id", o.keywordIds);
  const { data: kws } = await kq;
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

/** One serp_post job per search engine and batch of 100 pending checks of a run. */
async function queuePosts(admin: SupabaseClient, runId: string, t: Tracker, priority: Priority, attempt = 1, retrySlot?: number) {
  const { data: pend } = await admin.from("ort_checks").select("id, engine").eq("run_id", runId).eq("status", "pending").eq("attempt", attempt).limit(20000);
  const by = new Map<string, string[]>();
  for (const c of pend ?? []) by.set(c.engine, [...(by.get(c.engine) ?? []), c.id]);
  const jobs = [...by.entries()].flatMap(([engine, ids]) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 100) out.push({
      client_id: t.client_id, kind: priority === "live" ? "ort_serp_post" : "ort_serp_post", payload: { run_id: runId, engine, check_ids: ids.slice(i, i + 100), priority, attempt },
      idempotency_key: `ort-post:${runId}:${engine}:${attempt}:${i}${retrySlot == null ? "" : `:r${retrySlot}`}`, max_attempts: 3, timeout_seconds: 240,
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

/** How long a standard-queue task may wait before it is asked again as a live call. */
const LIVE_AFTER_MS = 7 * 60_000;

export async function serpPost(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const { run_id: runId, engine, check_ids: ids, priority } = job.payload as { run_id: string; engine: string; check_ids: string[]; priority: Priority };
  const { data: run } = await admin.from("ort_runs").select("id, status, tracker_id, trigger").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return { cost: 0 };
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
  const checks = (await loadChecks(admin, ids)).filter((c) => c.status === "pending");
  if (!checks.length) return { cost: 0 };
  await admin.from("ort_checks").update({ status: "posting" }).in("id", checks.map((c) => c.id)).eq("status", "pending");
  const p = provider();
  const tasks = checks.map((c) => taskOf(c, t!, priority));
  let cost = 0;
  try {
    if (priority === "live") {
      for (const task of tasks) {
        const c = checks.find((x) => x.id === task.tag)!;
        const live = await p.live(t!.client_id, engine, task);
        await admin.from("ort_checks").update({ provider_task_id: live.id, status: "posted", cost: live.fetched.cost }).eq("id", c.id);
        await collectOne(admin, c.id, live.fetched);
        cost += live.fetched.cost;
      }
    } else {
      const base = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.SITE_URL ?? null;
      const posted = await p.post(t!.client_id, engine, tasks, base ? `${base.replace(/\/$/, "")}/api/ort/pingback` : null);
      for (const r of posted) {
        if (r.id) await admin.from("ort_checks").update({ provider_task_id: r.id, status: "posted", cost: r.cost }).eq("id", r.tag);
        else await admin.from("ort_checks").update({ status: "pending", error: `${r.message} (${r.status})` }).eq("id", r.tag);
        cost += r.cost;
      }
    }
  } catch (e) {
    // nothing was accepted: back to pending so the retry orders them again
    await admin.from("ort_checks").update({ status: "pending" }).in("id", checks.map((c) => c.id)).eq("status", "posting");
    if (e instanceof DfsError && e.kind !== "rate_limit" && e.kind !== "other") {
      await admin.from("ort_checks").update({ status: "failed", error: e.message }).in("id", checks.map((c) => c.id));
      await closeRunIfDone(admin, runId);
      throw new Blocked(e.message);
    }
    throw e;
  }
  await ensurePoll(admin, runId, t!.client_id);
  return { cost };
}

/** The safety net under the pingback: a job that lists the ready tasks (free) and queues a collect job for each of the run's. */
async function ensurePoll(admin: SupabaseClient, runId: string, clientId: string, inSeconds = 45) {
  const slot = Math.floor(Date.now() / (inSeconds * 1000));
  await enqueue(admin, [{ client_id: clientId, kind: "ort_serp_poll", payload: { run_id: runId }, idempotency_key: `ort-poll:${runId}:${slot}`, run_after: new Date(Date.now() + inSeconds * 1000).toISOString(), max_attempts: 2, timeout_seconds: 120 }]);
}

export async function serpPoll(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const runId = String(job.payload.run_id);
  const { data: run } = await admin.from("ort_runs").select("id, status, client_id, tracker_id").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return { cost: 0 };
  const { data: posted } = await admin.from("ort_checks").select("id, engine, provider_task_id, status, updated_at").eq("run_id", runId).in("status", ["posted", "posting"]);
  if (posted?.length) {
    const p = provider();
    for (const engine of new Set(posted.map((c) => c.engine))) {
      const ready = new Set((await p.ready(run.client_id, engine).catch(() => [])).map((r) => r.id));
      const jobs = posted.filter((c) => c.engine === engine && c.provider_task_id && ready.has(c.provider_task_id)).map((c) => ({
        client_id: run.client_id, kind: "ort_serp_collect", payload: { run_id: runId, check_id: c.id, engine }, idempotency_key: `ort-collect:${c.provider_task_id}`, max_attempts: 3, timeout_seconds: 120,
      }));
      await enqueue(admin, jobs);
    }
    // The standard queue gives no time promise (one desktop task sat 18 minutes). A task still waiting after 7 minutes is asked again as a live
    // call, which answers in seconds, so a run is never left open for the queue. A few at a time keeps this job inside its time limit.
    const slow = posted.filter((c) => c.status === "posted" && c.provider_task_id && Date.now() - new Date(c.updated_at).getTime() > LIVE_AFTER_MS).slice(0, 8);
    if (slow.length) {
      const { data: tr } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
      const full = await loadChecks(admin, slow.map((c) => c.id));
      for (const c of full) {
        if (!tr || c.status !== "posted") continue;
        try {
          const live = await p.live(run.client_id, c.engine, taskOf(c, tr as Tracker, "live"));
          await collectOne(admin, c.id, live.fetched);
        } catch { /* it stays posted: the next poll asks again, and the original task may still arrive */ }
      }
    }
    // a check left in "posting" for over 10 minutes with no task id is ordered again
    const stale = posted.filter((c) => c.status === "posting" && !c.provider_task_id && Date.now() - new Date(c.updated_at).getTime() > 10 * 60_000).map((c) => c.id);
    if (stale.length) await admin.from("ort_checks").update({ status: "pending" }).in("id", stale);
  }
  // checks still waiting to be ordered with no order job left (it failed or was cut off): order them again, once per few minutes
  const { data: waiting } = await admin.from("ort_checks").select("id").eq("run_id", runId).eq("status", "pending").limit(1);
  if (waiting?.length) {
    const { count: open } = await admin.from("aiv_jobs").select("id", { head: true, count: "exact" }).eq("kind", "ort_serp_post").in("status", ["queued", "running"]).contains("payload", { run_id: runId });
    if (!open) {
      const { data: tr } = await admin.from("ort_trackers").select("*").eq("id", run.tracker_id).maybeSingle();
      if (tr) for (const attempt of [1, 2]) await queuePosts(admin, runId, tr as Tracker, (tr.priority ?? "standard") as Priority, attempt, Math.floor(Date.now() / 120_000));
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
  if (!c || !["posted"].includes(c.status) || !c.provider_task_id) return { cost: 0 };
  const got = await provider().get(c.client_id, engine, c.provider_task_id);
  if (got.status === 40401 || got.status === 40102 && !got.result) { await failCheck(admin, id, "DataForSEO had no result for this task."); return { cost: 0 }; }
  if (got.status !== 20000) throw new Error(`The result is not ready (${got.status}).`);
  return { cost: await collectOne(admin, id, got) };
}

async function failCheck(admin: SupabaseClient, id: string, error: string) {
  const { data } = await admin.from("ort_checks").update({ status: "failed", error }).eq("id", id).select("run_id").maybeSingle();
  if (data) await closeRunIfDone(admin, data.run_id);
}

/** The collect logic (brief 6 step 5): validate, read, apply the suspicious rule, store, write the ledger. Shared by pingback, poll and live. */
export async function collectOne(admin: SupabaseClient, checkId: string, got: Awaited<ReturnType<ReturnType<typeof provider>["get"]>>): Promise<number> {
  const [c] = await loadChecks(admin, [checkId]);
  if (!c || c.status === "ok" || c.status === "failed" || c.status === "carried") return 0;
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", c.tracker_id).maybeSingle();
  if (!t) return 0;
  const cost = got.cost || Number(c.cost) || 0;
  // the ledger row for a task is written once: a retried or repeated collect (or a re-read after a rejected answer) must never bill it again
  if (c.provider_task_id) {
    const { count: seen } = await admin.from("aiv_usage").select("id", { head: true, count: "exact" }).eq("provider_task_id", c.provider_task_id).eq("purpose", "ort_rank_check");
    if (!seen) {
    await recordUsage(admin, { clientId: c.client_id, brandId: null, provider: "dataforseo", model: `serp_${c.engine}`, engine: null, purpose: "ort_rank_check", runId: null, jobId: null, usage: { input: 0, output: 0, cached: 0 }, cost, mode: "vendor", module: "ort", providerTaskId: c.provider_task_id }).catch(() => {});
    }
  }
  await admin.from("ort_checks").update({ cost }).eq("id", c.id);

  const mismatch = echoMismatch({ keyword: c.keyword, location_code: t.location_code, language_code: t.language_code, device: c.device }, got.echo);
  if (mismatch) { await failCheck(admin, c.id, mismatch); return cost; }
  const read = readPage(got.result, { domain: t.domain, mode: t.match_mode });
  const { data: prev } = await admin.from("ort_checks").select("id, checked_at, position, url").eq("keyword_id", c.keyword_id).eq("engine", c.engine).eq("device", c.device).eq("status", "ok").neq("id", c.id).order("checked_at", { ascending: false }).limit(1).maybeSingle();
  const health = pageHealth(read, t.depth, !!prev, false);
  if (!health.ok) { await failCheck(admin, c.id, health.reason ?? "The page could not be read."); return cost; }

  const prevItems = prev ? ((await admin.from("ort_serps").select("items").eq("check_id", prev.id).maybeSingle()).data?.items as CompactItem[] | undefined) : undefined;
  const prevTop = prevItems ? topDomains(prevItems, 10) : null;
  const suspicious = isSuspicious(prevTop, read.items);
  const checkUrl = got.result?.check_url ?? null;
  const common = { position: read.position, absolute_position: read.absolute, url: read.url, title: read.title, organic_count: read.organicCount, depth_read: t.depth, restored: read.restoredCount > 0, restored_count: read.restoredCount, spell_corrected: read.spellCorrected, check_url: checkUrl };
  const saveSerp = () => admin.from("ort_serps").upsert({ client_id: c.client_id, check_id: c.id, tracker_id: c.tracker_id, items: read.items }, { onConflict: "check_id" });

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

/** Closes a run when every check has a final status (ok, failed, carried). "No jobs left" is never the test. */
export async function closeRunIfDone(admin: SupabaseClient, runId: string): Promise<boolean> {
  const { data: run } = await admin.from("ort_runs").select("id, status, tracker_id, client_id, checks_total").eq("id", runId).maybeSingle();
  if (!run || !["queued", "running"].includes(run.status)) return false;
  const { data: prog } = await admin.rpc("ort_run_progress", { p_run: runId });
  const p = (Array.isArray(prog) ? prog[0] : prog) as { total: number; pending: number; final: number; failed: number; suspicious: number } | null;
  if (!p) return false;
  await admin.from("ort_runs").update({ checks_done: p.final - p.failed, checks_failed: p.failed, checks_suspicious: p.suspicious }).eq("id", runId);
  if (p.pending > 0) return false;
  const { data: costs } = await admin.from("ort_checks").select("cost").eq("run_id", runId);
  const cost = (costs ?? []).reduce((s, r) => s + Number(r.cost ?? 0), 0);
  const allFailed = p.total > 0 && p.failed === p.total;
  await admin.from("ort_runs").update({ status: allFailed ? "failed" : "done", finished_at: new Date().toISOString(), cost, needs_attention: p.total > 0 && p.failed / p.total > 0.2, checks_done: p.final - p.failed, checks_failed: p.failed, checks_suspicious: p.suspicious }).eq("id", runId).in("status", ["queued", "running"]);
  await admin.from("ort_trackers").update({ last_run_at: new Date().toISOString() }).eq("id", run.tracker_id);
  await enqueue(admin, [{ client_id: run.client_id, kind: "ort_recommendations", payload: { tracker_id: run.tracker_id, run_id: runId }, idempotency_key: `ort-recs:${runId}`, max_attempts: 2, timeout_seconds: 120 },
    { client_id: run.client_id, kind: "ort_report_email", payload: { tracker_id: run.tracker_id, kind: "top10", run_id: runId }, idempotency_key: `email:top10:${runId}`, max_attempts: 2, timeout_seconds: 120, run_after: new Date(Date.now() + 20_000).toISOString() }]);
  return true;
}

export async function noop(): Promise<Outcome> { return { cost: 0 }; }

/** The ORT part of the tick: due trackers, runs open over 6 hours, heartbeat. Runs on every tick, so it must be cheap when idle. */
export async function tickOrt(admin: SupabaseClient) {
  const now = new Date();
  await admin.from("ort_heartbeat").update({ last_tick_at: now.toISOString() }).eq("id", 1);
  const { data: due } = await admin.from("ort_trackers").select("*").eq("status", "active").eq("self_enabled", true).is("deleted_at", null).not("next_run_at", "is", null).lte("next_run_at", now.toISOString()).limit(50);
  let started = 0;
  for (const t of due ?? []) {
    if (!insideWindow(t as ScheduleFields, now)) continue;
    try { await startRun(admin, t.id, { trigger: "schedule" }); started++; }
    catch { await admin.from("ort_trackers").update({ next_run_at: nextRunAt({ ...t, last_scheduled_at: t.next_run_at } as ScheduleFields, now)?.toISOString() ?? null, last_scheduled_at: t.next_run_at }).eq("id", t.id); }
  }
  // a run still open 6 hours after it started is closed by force: its unfinished checks failed
  const cutoff = new Date(now.getTime() - 6 * 3600_000).toISOString();
  const { data: stale } = await admin.from("ort_runs").select("id").in("status", ["queued", "running"]).lt("started_at", cutoff).limit(20);
  for (const r of stale ?? []) {
    await admin.from("ort_checks").update({ status: "failed", error: "no result from DataForSEO" }).eq("run_id", r.id).in("status", ["pending", "posting", "posted", "suspicious"]);
    await closeRunIfDone(admin, r.id);
  }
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
  return { due: due?.length ?? 0, started, forced: stale?.length ?? 0 };
}
