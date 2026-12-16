import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { configForClient, type OrgConfig } from "@/lib/org/config";
import { ENGINE } from "./engines";
import { canonicalUrl, nearBrand, orderBrands, probedDomain, registrableDomain, urlsInText } from "./extract";
import { judgeAnswer, JUDGE_RATE } from "./judge";
import { budgetBlock, budgetOf, perAnswerCost, priceCall, ratesFor, recordUsage } from "./pricing";
import { answer, engineConnected, NotAvailable, RateLimited } from "./providers";
import { Blocked, type Handler, type Job, type Outcome } from "./queue";
import { pageScan, enqueueCitedPageReads } from "./pages";
import { marketMentions } from "./market";
import { botImport, enqueueBotImports } from "./bots";
import { reputationStep, enqueueWeeklyReputation } from "./reputation";
import { ORT_HANDLERS } from "@/lib/ort/handlers";
import { tickOrt } from "@/lib/ort/runs";

/**
 * The job engine (brief section 6A). Everything slow or paid is a row in aiv_jobs; short worker calls claim due
 * jobs (for update skip locked), run them a few at a time, store each result on its own and loop until about 70% of
 * the function's time is used. A cut-off call is harmless: the next tick puts its running jobs back in the queue.
 */
export type { Job } from "./queue";
const BACKOFF = [15, 30, 60];
const log = (o: Record<string, unknown>) => console.log(`[aiv-job] ${JSON.stringify(o)}`);

/* ------------------------------------------------------------------ enqueue */

export interface SnapshotPlan { prompts: number; engines: string[]; skipped: { engine: string; reason: string }[] }

/** The engines a tracker can run now: ticked on it, known, connected for the organization and not switched off. */
export async function runnableEngines(admin: SupabaseClient, cfg: OrgConfig, engines: string[]) {
  const { data: sw } = await admin.from("aiv_switches").select("key, enabled").like("key", "engine:%");
  const off = new Set((sw ?? []).filter((s) => !s.enabled).map((s) => String(s.key).slice(7)));
  const ok: string[] = [], skipped: { engine: string; reason: string }[] = [];
  for (const e of engines) {
    if (!ENGINE[e]) skipped.push({ engine: e, reason: "unknown engine" });
    else if (off.has(e)) skipped.push({ engine: e, reason: "switched off by an admin" });
    else if (ENGINE[e].capture === "app") skipped.push({ engine: e, reason: "needs app capture" });
    else if (!engineConnected(e, cfg)) skipped.push({ engine: e, reason: "not connected" });
    else ok.push(e);
  }
  return { ok, skipped };
}

/** Opens a snapshot for a tracker and queues one answer job per active prompt per runnable engine (idempotent). */
export async function openSnapshot(admin: SupabaseClient, trackerId: string, trigger: "schedule" | "manual", userId: string | null, onlyPromptIds?: string[]) {
  const { data: t, error } = await admin.from("aiv_trackers").select("id, client_id, brand_id, engines, status, rerun_every_days, deleted_at, aiv_brands!inner(is_active, deleted_at)").eq("id", trackerId).maybeSingle();
  if (error || !t || t.deleted_at) throw new Error("That tracker no longer exists.");
  const cfg = await configForClient(t.client_id);
  const { ok, skipped } = await runnableEngines(admin, cfg, (t.engines as string[]) ?? []);
  let q = admin.from("aiv_prompts").select("id").eq("tracker_id", trackerId).eq("status", "active").is("deleted_at", null);
  if (onlyPromptIds?.length) q = q.in("id", onlyPromptIds);
  const { data: prompts } = await q.limit(5000);
  if (!prompts?.length) throw new Error("This tracker has no active prompts.");
  if (!ok.length) throw new Error(`No engine on this tracker can run: ${skipped.map((s) => `${ENGINE[s.engine]?.name ?? s.engine} ${s.reason}`).join(", ") || "none ticked"}.`);

  const per = await perAnswerCost(admin, t.client_id, ok);
  const estimate = ok.reduce((s, e) => s + per[e] * prompts.length, 0);
  const batch = randomUUID();
  const { data: snap, error: se } = await admin.from("aiv_snapshots").insert({
    client_id: t.client_id, brand_id: t.brand_id, tracker_id: t.id, batch_id: batch, trigger, total: prompts.length * ok.length, estimate, started_by: userId,
  }).select("id").single();
  if (se || !snap) throw new Error("Couldn't start the run. Try again.");
  const rows = prompts.flatMap((p) => ok.map((e) => ({
    client_id: t.client_id, brand_id: t.brand_id, kind: "tracker_answer", tracker_id: t.id, snapshot_id: snap.id, engine: e,
    payload: { prompt_id: p.id, batch_id: batch }, idempotency_key: `answer:${p.id}:${e}:${batch}`,
    timeout_seconds: 150, max_attempts: 3,
  })));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: je } = await admin.from("aiv_jobs").upsert(rows.slice(i, i + 500), { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (je) throw new Error("Couldn't queue the answers. Try again.");
  }
  const now = new Date();
  const next = t.rerun_every_days ? new Date(now.getTime() + t.rerun_every_days * 864e5).toISOString() : null;
  await admin.from("aiv_trackers").update({ last_run_at: now.toISOString(), ...(trigger === "schedule" || t.rerun_every_days ? { next_run_at: next } : {}) }).eq("id", t.id);
  return { snapshotId: snap.id as string, batchId: batch, answers: rows.length, estimate, skipped, engines: ok, prompts: prompts.length };
}

/** Trackers whose next run time has passed (tracker and brand active): one scheduled snapshot each. */
export async function enqueueDue(admin: SupabaseClient, limit = 20) {
  const { data } = await admin.from("aiv_trackers").select("id, aiv_brands!inner(is_active, deleted_at), clients!inner(archived_at)")
    .eq("status", "active").is("deleted_at", null).not("next_run_at", "is", null).lte("next_run_at", new Date().toISOString())
    .eq("aiv_brands.is_active", true).is("aiv_brands.deleted_at", null).is("clients.archived_at", null).limit(limit);
  let opened = 0;
  for (const t of data ?? []) {
    try { await openSnapshot(admin, t.id, "schedule", null); opened++; }
    catch (e) {
      // nothing can run (no prompts, nothing connected): try again tomorrow instead of every minute
      await admin.from("aiv_trackers").update({ next_run_at: new Date(Date.now() + 864e5).toISOString() }).eq("id", t.id);
      log({ tracker: t.id, outcome: "not_opened", reason: e instanceof Error ? e.message : "error" });
    }
  }
  return opened;
}

/* ------------------------------------------------------------------ the answer job */

async function runAnswer(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const promptId = String(job.payload.prompt_id);
  const batch = String(job.payload.batch_id);
  const engineKey = job.engine!;
  const { data: existing } = await admin.from("aiv_runs").select("id").eq("prompt_id", promptId).eq("engine", engineKey).eq("batch_id", batch).maybeSingle();
  if (existing) return { cost: 0 };   // already stored: never redo a stored result

  const { data: p } = await admin.from("aiv_prompts").select("id, text, status, deleted_at, tracker_id, brand_id, client_id, runs_count").eq("id", promptId).maybeSingle();
  if (!p || p.deleted_at || p.status !== "active") throw new Blocked("The prompt was paused or removed.");
  const { data: t } = await admin.from("aiv_trackers").select("id, status, deleted_at, country, language, location, brand_variants").eq("id", p.tracker_id).maybeSingle();
  if (!t || t.deleted_at || t.status !== "active") throw new Blocked("The tracker was paused or removed.");
  const { data: b } = await admin.from("aiv_brands").select("id, brand_name, brand_variants, domain, is_active, deleted_at, known_competitors").eq("id", p.brand_id).maybeSingle();
  if (!b || b.deleted_at || !b.is_active) throw new Blocked("The brand was switched off.");
  const cfg = await configForClient(job.client_id);
  if (!engineConnected(engineKey, cfg)) throw new Blocked(`${ENGINE[engineKey]?.name ?? engineKey} is not connected.`);
  const { data: off } = await admin.from("aiv_switches").select("enabled").eq("key", `engine:${engineKey}`).maybeSingle();
  if (off && !off.enabled) throw new Blocked(`${ENGINE[engineKey]?.name ?? engineKey} is switched off by an admin.`);
  const budget = await budgetOf(admin, job.client_id);
  const block = budgetBlock(budget, ENGINE[engineKey]?.pricePerAnswer ?? 0);
  if (block) throw new Blocked("budget reached");

  const res = await answer(engineKey, { prompt: p.text, country: t.country, language: t.language, location: t.location }, cfg);
  const rates = await ratesFor(admin, [res.model, "claude-haiku-5-5"]);
  const priced = priceCall({ engine: engineKey, usage: res.usage, vendorCost: res.vendorCost, searchCalls: res.searchCalls, rate: rates.get(res.model) ?? null });

  // brands named (cheap model lists candidates; exact matching decides order and counts) and their tone
  const variants = [...new Set([...(t.brand_variants as string[] ?? []), ...(b.brand_variants as string[] ?? [])])].filter(Boolean);
  const own = { name: b.brand_name as string, variants, domain: b.domain as string | null };
  let judged: Awaited<ReturnType<typeof judgeAnswer>> | null = null;
  let judgeError: string | null = null;
  try { judged = await judgeAnswer(cfg, { prompt: p.text, answer: res.text, ownBrand: own.name }); }
  catch (e) { judgeError = e instanceof Error ? e.message.slice(0, 200) : "extraction failed"; }
  const known = ((b.known_competitors as { name: string; domain?: string }[]) ?? []).filter((c) => c?.name);
  const candidates = [...known, ...(judged?.out.brands ?? []).map((x) => ({ name: x.name, domain: x.domain }))];
  const named = orderBrands(res.text, own, candidates);
  const me = named.find((n) => n.isOwn) ?? null;
  const tone = new Map((judged?.out.brands ?? []).map((x) => [x.name.toLowerCase(), x]));
  const ownTone = me ? (tone.get(own.name.toLowerCase()) ?? [...tone.values()].find((x) => named.find((n) => n.isOwn && n.name.toLowerCase() === x.name.toLowerCase()))) : null;

  // citations: every source plus every URL written in the answer
  const ownDomain = own.domain ? registrableDomain(own.domain) : null;
  const all = [...res.sources.map((s) => ({ url: s.url, title: s.title })), ...urlsInText(res.text).map((url) => ({ url, title: null }))];
  const seen = new Set<string>();
  const cites = all.flatMap((s) => {
    const c = canonicalUrl(s.url); const d = registrableDomain(s.url);
    if (!c || !d || seen.has(c)) return [];
    seen.add(c);
    return [{ url: s.url, canonical_url: c, domain: d, title: s.title, position: seen.size, is_owned: !!ownDomain && d === ownDomain, near_brand_mention: me ? nearBrand(res.text, s.url, [own.name, ...variants]) : false }];
  });

  const run = {
    client_id: job.client_id, brand_id: b.id, tracker_id: t.id, prompt_id: p.id, snapshot_id: job.snapshot_id, engine: engineKey, model: res.model,
    capture_mode: ENGINE[engineKey].capture, batch_id: batch, answer: res.text, detected: !!me, mention_count: me?.mentions ?? 0,
    position: me?.position ?? null, in_top3: !!me && me.position <= 3, owned_citation: cites.some((c) => c.is_owned),
    sentiment: ownTone?.sentiment ?? null, sentiment_keywords: ownTone?.keywords ?? [], searched: res.searchQueries.length > 0 || res.searchCalls > 0,
    cost: priced.cost, error: judgeError ? `brand extraction: ${judgeError}` : null,
  };
  const { data: saved, error: re } = await admin.from("aiv_runs").upsert(run, { onConflict: "prompt_id,engine,batch_id", ignoreDuplicates: true }).select("id").maybeSingle();
  if (re) throw new Error(`Couldn't store the answer: ${re.message}`);
  if (!saved) return { cost: 0 };
  const runId = saved.id as string;

  await Promise.all([
    named.length ? admin.from("aiv_run_brands").insert(named.map((n) => ({ client_id: job.client_id, run_id: runId, brand_name: n.name, domain: n.domain, position: n.position, mention_count: n.mentions, is_own: n.isOwn, sentiment: tone.get(n.name.toLowerCase())?.sentiment ?? null }))) : null,
    cites.length ? admin.from("aiv_run_citations").insert(cites.map((c) => ({ ...c, client_id: job.client_id, run_id: runId }))) : null,
    res.searchQueries.length ? admin.from("aiv_run_fanouts").insert(res.searchQueries.map((q, i) => ({ client_id: job.client_id, run_id: runId, query: q, position: i + 1, probed_domain: probedDomain(q) }))) : null,
    recordUsage(admin, { clientId: job.client_id, brandId: b.id, provider: ENGINE[engineKey].capture === "serp" ? "dataforseo" : engineKey, model: res.model, engine: engineKey, purpose: "answer", runId, jobId: job.id, usage: res.usage, cost: priced.cost, mode: priced.mode }),
    admin.from("aiv_prompts").update({ runs_count: (p.runs_count ?? 0) + 1, last_run_at: new Date().toISOString() }).eq("id", p.id),
  ]);
  let judgeCost = 0;
  if (judged && (judged.usage.input || judged.usage.output)) {
    const jp = priceCall({ usage: judged.usage, vendorCost: null, searchCalls: 0, rate: rates.get(judged.model) ?? JUDGE_RATE });
    judgeCost = jp.cost;
    await recordUsage(admin, { clientId: job.client_id, brandId: b.id, provider: "anthropic", model: judged.model, engine: engineKey, purpose: "extract", runId, jobId: job.id, usage: judged.usage, cost: jp.cost, mode: jp.mode });
  }
  await upsertCompetitors(admin, job.client_id, b.id, named.filter((n) => !n.isOwn));
  return { cost: priced.cost + judgeCost };
}

/** Competitor discovery: every other brand named becomes (or refreshes) a competitor row. */
async function upsertCompetitors(admin: SupabaseClient, clientId: string, brandId: string, brands: { name: string; domain: string | null }[]) {
  if (!brands.length) return;
  const { data: have } = await admin.from("aiv_competitors").select("id, name, appearance_count").eq("brand_id", brandId);
  const byName = new Map((have ?? []).map((c) => [String(c.name).toLowerCase(), c]));
  const now = new Date().toISOString();
  for (const x of brands) {
    const hit = byName.get(x.name.toLowerCase());
    if (hit) await admin.from("aiv_competitors").update({ last_seen: now, appearance_count: (hit.appearance_count ?? 0) + 1, ...(x.domain ? { domain: x.domain } : {}) }).eq("id", hit.id);
    // the unique index is on lower(name); a parallel job that inserted it first makes this a harmless duplicate error
    else await admin.from("aiv_competitors").insert({ client_id: clientId, brand_id: brandId, name: x.name, domain: x.domain, first_seen: now, last_seen: now, appearance_count: 1 });
  }
}

const HANDLERS: Record<string, Handler> = {
  tracker_answer: runAnswer,
  page_fetch: pageScan,
  page_scan: pageScan,
  market_mentions: marketMentions,
  bot_import: botImport,
  reputation_step: reputationStep,
  ...ORT_HANDLERS,
};

/* ------------------------------------------------------------------ worker */

const RATE_WAITS = 10;
const RATE_MINUTES = 60;
/** How long a run may stay open before the tick ends it with what it has (RUN_MAX_MINUTES, default 6 hours). */
const RUN_MAX_MINUTES = Math.max(5, Number(process.env.RUN_MAX_MINUTES) || 360);

/** Provider errors that mean "the account has no credit or quota": never retried, and shown in plain words. */
function noCredit(msg: string): string | null {
  if (/credit balance is too low|prepayment credits are depleted|insufficient_quota|exceeded your current quota|billing/i.test(msg)) {
    const who = /anthropic|claude|invalid_request_error/i.test(msg) ? "Anthropic" : /gemini|generativelanguage|prepayment/i.test(msg) ? "Google (Gemini)" : /openai|chatgpt/i.test(msg) ? "OpenAI" : "The provider";
    return `${who} has no credit or quota left. Add credit with the provider, then use Retry failed.`;
  }
  return null;
}

async function finish(admin: SupabaseClient, job: Job, patch: Record<string, unknown>) {
  await admin.from("aiv_jobs").update({ ...patch, locked_at: null, locked_by: null }).eq("id", job.id).eq("status", "running");
}

async function runOne(admin: SupabaseClient, job: Job) {
  const t0 = Date.now();
  const handler = HANDLERS[job.kind];
  try {
    if (!handler) throw new Blocked(`No handler for ${job.kind} yet.`);
    const out = await handler(admin, job);
    await finish(admin, job, { status: "done", cost: out.cost, finished_at: new Date().toISOString(), last_error: null });
    log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "done", cost: out.cost });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const plain = noCredit(msg);
    if (plain) {
      // no credit or quota: trying again cannot help, so it fails now with a reason a person can act on
      await finish(admin, job, { status: "failed", finished_at: new Date().toISOString(), last_error: plain });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", reason: plain });
    } else if (e instanceof RateLimited) {
      // the provider asked us to slow down: back in the queue without using an attempt, but never for ever (10 waits or 60 minutes)
      const rl = (job.payload as { rl?: { n: number; first: string } })?.rl;
      const n = (rl?.n ?? 0) + 1, first = rl?.first ?? new Date().toISOString();
      if (n > RATE_WAITS || Date.now() - Date.parse(first) > RATE_MINUTES * 60_000) {
        const why = `The engine's rate limit was reached. ${ENGINE[job.engine ?? ""]?.name ?? "The engine"} kept asking us to slow down for ${RATE_MINUTES} minutes.`;
        await finish(admin, job, { status: "failed", finished_at: new Date().toISOString(), last_error: why });
        log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", reason: why });
      } else {
        await finish(admin, job, { status: "queued", payload: { ...(job.payload as object), rl: { n, first } }, attempts: Math.max(0, job.attempts - 1), run_after: new Date(Date.now() + e.retryAfterSeconds * 1000).toISOString(), last_error: msg });
        log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "rate_limited", waits: n });
      }
    } else if (e instanceof Blocked || e instanceof NotAvailable) {
      await finish(admin, job, { status: "failed", finished_at: new Date().toISOString(), last_error: msg });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", reason: msg });
    } else if (job.attempts >= job.max_attempts) {
      await finish(admin, job, { status: "dead", finished_at: new Date().toISOString(), last_error: msg });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "dead", reason: msg });
    } else {
      const wait = BACKOFF[Math.min(job.attempts - 1, BACKOFF.length - 1)] ?? 60;
      await finish(admin, job, { status: "queued", run_after: new Date(Date.now() + wait * 1000).toISOString(), last_error: msg });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "retry", wait });
    }
  }
}

/** Closes every snapshot whose jobs are all finished: totals, failures, cost and finish time. */
export async function closeSnapshots(admin: SupabaseClient, ids: string[]) {
  for (const id of new Set(ids)) {
    const { data: prog } = await admin.rpc("aiv_snapshot_progress", { p_snapshot: id });
    const p = (Array.isArray(prog) ? prog[0] : prog) as { queued: number; running: number; done: number; failed: number; dead: number } | null;
    if (!p || p.queued + p.running > 0) {
      if (p) await admin.from("aiv_snapshots").update({ answers: p.done, failed: p.failed + p.dead }).eq("id", id).is("finished_at", null);
      continue;
    }
    const { data: jobs } = await admin.from("aiv_jobs").select("cost").eq("snapshot_id", id);
    const cost = (jobs ?? []).reduce((s, j) => s + Number(j.cost ?? 0), 0);
    await admin.from("aiv_snapshots").update({ answers: p.done, failed: p.failed + p.dead, cost, finished_at: new Date().toISOString() }).eq("id", id).is("finished_at", null);
  }
}

/**
 * The time limit: a run still open after RUN_MAX_MINUTES is ended with what it has. Answers still waiting in the queue are
 * ended as failed ("The run ran out of time"); answers being asked right now are kept when they come back; the run then closes.
 */
export async function endOverdueRuns(admin: SupabaseClient) {
  const cut = new Date(Date.now() - RUN_MAX_MINUTES * 60_000).toISOString();
  const { data: old } = await admin.from("aiv_snapshots").select("id").is("finished_at", null).lt("started_at", cut).limit(50);
  const ids: string[] = [];
  for (const s of old ?? []) {
    // a run that was reopened ("Retry failed") is judged by its latest job activity, not by when it first started
    const { data: last } = await admin.from("aiv_jobs").select("updated_at").eq("snapshot_id", s.id).order("updated_at", { ascending: false }).limit(1);
    if (!last?.[0] || last[0].updated_at < cut) ids.push(s.id as string);
  }
  let ended = 0;
  for (const id of ids) {
    const { data } = await admin.from("aiv_jobs").update({ status: "dead", last_error: "The run ran out of time", finished_at: new Date().toISOString() }).eq("snapshot_id", id).eq("status", "queued").select("id");
    ended += data?.length ?? 0;
  }
  if (ids.length) await closeSnapshots(admin, ids);
  return { runs: ids.length, ended };
}

/**
 * A run that never started: still open 10 minutes after it was created and it has no job at all (the code that queues its answers failed).
 * It is closed as failed with a reason a person can read, so it cannot read "Running" for ever.
 */
export async function closeNeverStarted(admin: SupabaseClient) {
  const cut = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: old } = await admin.from("aiv_snapshots").select("id, total").is("finished_at", null).lt("started_at", cut).limit(50);
  let closed = 0;
  for (const s of old ?? []) {
    const { count } = await admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", s.id);
    if ((count ?? 0) > 0) continue;
    const { error } = await admin.from("aiv_snapshots").update({ answers: 0, failed: s.total ?? 0, finished_at: new Date().toISOString() }).eq("id", s.id).is("finished_at", null);
    if (!error) closed++;
  }
  return closed;
}

/** One worker call: claim, run a few at a time, loop until ~70% of the time budget is used. */
export async function runWorker(admin: SupabaseClient, budgetMs: number, opts: { concurrency?: number; snapshotId?: string } = {}) {
  const worker = `w-${randomUUID().slice(0, 8)}`;
  const stopAt = Date.now() + budgetMs * 0.7;
  const touched: string[] = [];
  let ran = 0;
  while (Date.now() < stopAt) {
    const { data, error } = await admin.rpc("aiv_claim_jobs", { p_worker: worker, p_limit: opts.concurrency ?? 6 });
    if (error) { log({ worker, outcome: "claim_failed", reason: error.message }); break; }
    const jobs = (data ?? []) as Job[];
    if (!jobs.length) break;
    await Promise.all(jobs.map((j) => runOne(admin, j)));
    ran += jobs.length;
    touched.push(...jobs.map((j) => j.snapshot_id).filter((x): x is string => !!x));
  }
  if (opts.snapshotId) touched.push(opts.snapshotId);
  await closeSnapshots(admin, touched);
  return { ran, worker };
}

/** The tick (every minute from Supabase Cron): enqueue due trackers, requeue stuck jobs, drain the queue. */
export async function tick(admin: SupabaseClient, budgetMs: number) {
  // one tick at a time: the lease is taken with one conditional update and expires on its own, so a tick that dies never locks the engine
  const lease = await admin.rpc("runs_take_lease", { p_seconds: 120 });
  if (!lease.error && lease.data === false) return { skipped: "another tick is running" };
  try {
    const { data: hb } = await admin.from("ort_heartbeat").select("background_paused").eq("id", 1).maybeSingle();
    const paused = !!hb?.background_paused;
    const requeued = Number((await admin.rpc("aiv_requeue_stuck", { p_margin_seconds: 300 })).data ?? 0);
    const overdue = await endOverdueRuns(admin).catch(() => ({ runs: 0, ended: 0 }));
    await closeNeverStarted(admin).catch(() => 0);
    const opened = await enqueueDue(admin);
    const scheduled = await scheduled_(admin);
    const ort = await tickOrt(admin).catch((e) => { log({ outcome: "ort_tick_failed", reason: e instanceof Error ? e.message : String(e) }); return null; });
    const { data: open } = await admin.from("aiv_snapshots").select("id").is("finished_at", null).limit(200);
    // paused: workers claim no jobs, but the sweep below still runs so time limits and Stop run keep working
    const w = paused ? { ran: 0 } : await runWorker(admin, budgetMs);
    await closeSnapshots(admin, (open ?? []).map((s) => s.id as string));
    await admin.from("ort_heartbeat").update({ last_worker_at: new Date().toISOString() }).eq("id", 1);
    const { sweepRuns } = await import("@/lib/runs/sweep"); // lazy: the sweep imports this file's closing step
    const sweep = await sweepRuns(admin, 20_000).catch((e) => { log({ outcome: "sweep_failed", reason: e instanceof Error ? e.message : String(e) }); return null; });
    return { requeued, overdue, opened, scheduled, ort, ran: w.ran, sweep, paused };
  } finally {
    if (!lease.error && lease.data === true) await admin.rpc("runs_release_lease").then(() => undefined, () => undefined);
  }
}

/**
 * The slower schedules, checked on every tick but acting only in their window (UTC): reading newly cited pages and
 * importing AI bot visits at night, the weekly deep reputation heartbeat on Monday 01:30 and its hourly watchdog.
 * Each enqueue is idempotent per day or per week, so running this every minute never doubles the work.
 */
async function scheduled_(admin: SupabaseClient) {
  const now = new Date(); const h = now.getUTCHours(), m = now.getUTCMinutes();
  const out: Record<string, number> = {};
  try {
    if (m < 2) out.watchdog = Number((await admin.rpc("aiv_reputation_watchdog")).data ?? 0);
    if (h === 2 && m < 5) out.pages = await enqueueCitedPageReads(admin);
    if (h === 3 && m < 5) out.bots = await enqueueBotImports(admin);
    if (now.getUTCDay() === 1 && h === 1 && m >= 30 && m < 35) out.reputation = await enqueueWeeklyReputation(admin);
  } catch (e) {
    log({ outcome: "schedule_failed", reason: e instanceof Error ? e.message : String(e) });
  }
  return out;
}

/** Puts a dead or failed job back in the queue (the Retry button on Runs and connections). */
export async function retryJob(admin: SupabaseClient, clientId: string, jobId: string) {
  const { data } = await admin.from("aiv_jobs").update({ status: "queued", attempts: 0, run_after: new Date().toISOString(), last_error: null, finished_at: null })
    .eq("id", jobId).eq("client_id", clientId).in("status", ["dead", "failed"]).select("snapshot_id").maybeSingle();
  if (data?.snapshot_id) await admin.from("aiv_snapshots").update({ finished_at: null }).eq("id", data.snapshot_id);
  return !!data;
}
