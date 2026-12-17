import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { configForClient, type OrgConfig } from "@/lib/org/config";
import { pagedRows } from "@/lib/db/paged";
import { ENGINE } from "./engines";
import { canonicalUrl, nearBrand, probedDomain, registrableDomain, urlsInText } from "./extract";
import { classifyFailure, failsAtOnce, plainFailure, type FailKind } from "./errors";
import { judgeAnswer, JUDGE_MODEL, JUDGE_RATE } from "./judge";
import { budgetBlock, budgetOf, perAnswerCost, priceCall, ratesFor, recordUsage } from "./pricing";
import { AccountProblem, answer, engineConnected, Incomplete, NotAvailable, RateLimited } from "./providers";
import { Blocked, type Handler, type Job, type Outcome } from "./queue";
import { nextSlot, scheduleOf } from "./schedule";
import { scoreAnswer } from "./scoring";
import { pageScan, enqueueCitedPageReads } from "./pages";
import { marketMentions } from "./market";
import { botImport, enqueueBotImports } from "./bots";
import { reputationStep, enqueueWeeklyReputation } from "./reputation";
import { ORT_HANDLERS } from "@/lib/ort/handlers";
import { tickOrt } from "@/lib/ort/runs";

/**
 * The job engine (brief section 6A). Everything slow or paid is a row in aiv_jobs; short worker calls claim due
 * jobs (for update skip locked), run them a few at a time and store each result on its own. A worker claims new work
 * only while at least CLAIM_MARGIN_MS remain before its deadline, so a paid call never outlives the function that pays
 * for it. A cut-off call is still harmless: the next tick puts its running jobs back in the queue.
 */
export type { Job } from "./queue";
const BACKOFF = [15, 30, 60];
const log = (o: Record<string, unknown>) => console.log(`[aiv-job] ${JSON.stringify(o)}`);
/** A worker starts no new job with less than this left: the slowest answer (120 s) plus its brand check and the writes. */
export const CLAIM_MARGIN_MS = 150_000;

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

/** The active prompts of a tracker, every one of them (the database returns at most 1,000 rows per request). */
export async function activePromptIds(admin: SupabaseClient, trackerId: string, only?: string[]): Promise<string[]> {
  const { data, error } = await pagedRows<{ id: string }>((from, to) => {
    let q = admin.from("aiv_prompts").select("id").eq("tracker_id", trackerId).eq("status", "active").is("deleted_at", null);
    if (only?.length) q = q.in("id", only);
    return q.order("id").range(from, to);
  });
  if (error) throw new Error("Couldn't read the tracker's prompts. Try again.");
  return data.map((p) => p.id);
}

/**
 * Opens a snapshot for a tracker and queues one answer job per active prompt per runnable engine (idempotent).
 * It never moves the schedule: only the tick's scheduled runs do (enqueueDue), so a manual run leaves the next slot where it was.
 */
export async function openSnapshot(admin: SupabaseClient, trackerId: string, trigger: "schedule" | "manual", userId: string | null, onlyPromptIds?: string[]) {
  const { data: t, error } = await admin.from("aiv_trackers").select("id, client_id, brand_id, engines, status, deleted_at, aiv_brands!inner(is_active, deleted_at)").eq("id", trackerId).maybeSingle();
  if (error || !t || t.deleted_at) throw new Error("That tracker no longer exists.");
  const cfg = await configForClient(t.client_id);
  const { ok, skipped } = await runnableEngines(admin, cfg, (t.engines as string[]) ?? []);
  const prompts = await activePromptIds(admin, trackerId, onlyPromptIds);
  if (!prompts.length) throw new Error("This tracker has no active prompts.");
  if (!ok.length) throw new Error(`No engine on this tracker can run: ${skipped.map((s) => `${ENGINE[s.engine]?.name ?? s.engine} ${s.reason}`).join(", ") || "none ticked"}.`);

  const per = await perAnswerCost(admin, t.client_id, ok);
  const estimate = ok.reduce((s, e) => s + per[e] * prompts.length, 0);
  const batch = randomUUID();
  const { data: snap, error: se } = await admin.from("aiv_snapshots").insert({
    client_id: t.client_id, brand_id: t.brand_id, tracker_id: t.id, batch_id: batch, trigger, total: prompts.length * ok.length, estimate, started_by: userId,
  }).select("id").single();
  if (se || !snap) throw new Error("Couldn't start the run. Try again.");
  const rows = prompts.flatMap((p) => ok.map((e) => answerJob({ client_id: t.client_id, brand_id: t.brand_id, tracker_id: t.id }, snap.id as string, batch, p, e)));
  for (let i = 0; i < rows.length; i += 500) {
    const { error: je } = await admin.from("aiv_jobs").upsert(rows.slice(i, i + 500), { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (je) throw new Error("Couldn't queue the answers. Try again.");
  }
  await admin.from("aiv_trackers").update({ last_run_at: new Date().toISOString() }).eq("id", t.id);
  return { snapshotId: snap.id as string, batchId: batch, answers: rows.length, estimate, skipped, engines: ok, prompts: prompts.length };
}

/** One answer job of a run. `extra` keeps a rerun's job apart from the first one (its own idempotency key). */
export function answerJob(t: { client_id: string; brand_id: string; tracker_id: string }, snapshotId: string, batch: string, promptId: string, engine: string, extra?: { key: string; payload?: Record<string, unknown> }) {
  return {
    client_id: t.client_id, brand_id: t.brand_id, kind: "tracker_answer", tracker_id: t.tracker_id, snapshot_id: snapshotId, engine,
    payload: { prompt_id: promptId, batch_id: batch, ...(extra?.payload ?? {}) }, idempotency_key: `answer:${promptId}:${engine}:${batch}${extra ? `:${extra.key}` : ""}`,
    // Google AI Overview and AI Mode get 5 tries: DataForSEO's "Internal SE Server Error" (40101) comes and goes
    timeout_seconds: 150, max_attempts: engine === "aio" || engine === "aim" ? 5 : 3,
  };
}

/** Writes one line to a run's log (the same log the sweep writes to), keeping the last 30. */
async function runNote(admin: SupabaseClient, snapshotId: string, text: string) {
  const { data } = await admin.from("aiv_snapshots").select("sweep_log").eq("id", snapshotId).maybeSingle();
  const lines = ([...((data?.sweep_log as { at: string; text: string }[]) ?? []), { at: new Date().toISOString(), text }]).slice(-30);
  await admin.from("aiv_snapshots").update({ sweep_log: lines }).eq("id", snapshotId);
}

/**
 * Trackers whose next slot has passed (tracker and brand active): one scheduled snapshot each. The next slot counts from
 * the slot in the tracker's time zone, never from when the run started. A tracker that still has a run open is skipped
 * (no second run beside it, so the same prompts are never paid twice): its slot moves on and the open run's log says so.
 */
export async function enqueueDue(admin: SupabaseClient, limit = 20) {
  const { data } = await admin.from("aiv_trackers").select("id, client_id, next_run_at, rerun_every_days, schedule_kind, schedule_weekday, schedule_day_of_month, run_hour, schedule_tz, clients!inner(archived_at, timezone), aiv_brands!inner(is_active, deleted_at)")
    .eq("status", "active").is("deleted_at", null).not("next_run_at", "is", null).lte("next_run_at", new Date().toISOString())
    .eq("aiv_brands.is_active", true).is("aiv_brands.deleted_at", null).is("clients.archived_at", null).limit(limit);
  let opened = 0;
  for (const t of data ?? []) {
    const now = new Date();
    const slot = new Date(t.next_run_at as string);
    const tz = ((t as { clients?: { timezone?: string | null } }).clients?.timezone) || "UTC";
    const sched = scheduleOf(t, tz);
    const next = nextSlot(sched, now, slot);
    const { data: open } = await admin.from("aiv_snapshots").select("id").eq("tracker_id", t.id).is("finished_at", null).limit(1).maybeSingle();
    if (open) {
      await admin.from("aiv_trackers").update({ next_run_at: next?.toISOString() ?? null, last_scheduled_at: slot.toISOString() }).eq("id", t.id);
      await runNote(admin, open.id as string, `Skipped the scheduled run of ${slot.toISOString().slice(0, 16).replace("T", " ")} UTC: this run was still open.`).catch(() => undefined);
      log({ tracker: t.id, outcome: "schedule_skipped", reason: "a run was still open", snapshot: open.id });
      continue;
    }
    try {
      await openSnapshot(admin, t.id, "schedule", null);
      opened++;
      await admin.from("aiv_trackers").update({ next_run_at: next?.toISOString() ?? null, last_scheduled_at: slot.toISOString() }).eq("id", t.id);
    } catch (e) {
      // nothing can run (no prompts, nothing connected): try again tomorrow instead of every minute
      await admin.from("aiv_trackers").update({ next_run_at: new Date(Date.now() + 864e5).toISOString() }).eq("id", t.id);
      log({ tracker: t.id, outcome: "not_opened", reason: e instanceof Error ? e.message : "error" });
    }
  }
  return opened;
}

/* ------------------------------------------------------------------ the answer job */

/** The brand rows of one scored answer, ready to insert. */
function brandRows(clientId: string, runId: string, scored: ReturnType<typeof scoreAnswer>) {
  return scored.named.map((n) => ({ client_id: clientId, run_id: runId, brand_name: n.name, domain: n.domain, position: n.position, mention_count: n.mentions, is_own: n.isOwn, sentiment: scored.toneOf(n) }));
}

async function runAnswer(admin: SupabaseClient, job: Job, run?: { deadline: number }): Promise<Outcome> {
  const promptId = String(job.payload.prompt_id);
  const batch = String(job.payload.batch_id);
  const engineKey = job.engine!;
  // a rerun of "all prompts" replaces the stored answer once, then never asks again (a requeued copy of the same job finds the new one)
  const replaceAfter = typeof job.payload.replace_after === "string" ? job.payload.replace_after : null;
  const { data: existing } = await admin.from("aiv_runs").select("id, run_at").eq("prompt_id", promptId).eq("engine", engineKey).eq("batch_id", batch).maybeSingle();
  if (existing && (!replaceAfter || String(existing.run_at) >= replaceAfter)) return { cost: 0 };   // already stored: never redo a stored result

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
  const rates = await ratesFor(admin, [res.model, JUDGE_MODEL]);
  const priced = priceCall({ engine: engineKey, usage: res.usage, vendorCost: res.vendorCost, searchCalls: res.searchCalls, rate: rates.get(res.model) ?? null });

  const variants = [...new Set([...(t.brand_variants as string[] ?? []), ...(b.brand_variants as string[] ?? [])])].filter(Boolean);
  const own = { name: b.brand_name as string, variants, domain: b.domain as string | null };
  const notShown = !!res.notShown;
  // the brand check: a cheap model lists candidate names and tone; exact matching decides order and counts (scoring.ts).
  // It must finish inside this worker: with little time left it is left to the re-judge step, which never hides the answer.
  let judged: Awaited<ReturnType<typeof judgeAnswer>> | null = null;
  let judgeError: string | null = null;
  if (!notShown) {
    const left = (run?.deadline ?? Date.now() + 90_000) - Date.now() - 15_000;
    if (left < 10_000) judgeError = "The brand check was left for later: the worker was out of time.";
    else {
      try { judged = await judgeAnswer(cfg, { prompt: p.text, answer: res.text, ownBrand: own.name, timeoutMs: left }); }
      catch (e) { judgeError = e instanceof Error ? e.message.slice(0, 200) : "extraction failed"; }
    }
  }
  const known = ((b.known_competitors as { name: string; domain?: string }[]) ?? []).filter((c) => c?.name);
  const scored = scoreAnswer({ text: notShown ? "" : res.text, own, known, judged: notShown ? { brands: [] } : judged ? { brands: judged.out.brands } : null, judgeError });
  const me = scored.named.find((n) => n.isOwn) ?? null;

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

  const row = {
    client_id: job.client_id, brand_id: b.id, tracker_id: t.id, prompt_id: p.id, snapshot_id: job.snapshot_id, engine: engineKey, model: res.model,
    capture_mode: ENGINE[engineKey].capture, batch_id: batch, answer: res.text, ...scored.fields, outcome: notShown ? "not_shown" : "answered",
    owned_citation: cites.some((c) => c.is_owned), searched: res.searchQueries.length > 0 || res.searchCalls > 0, cost: priced.cost, run_at: new Date().toISOString(),
  };
  const replacing = !!existing;
  const { data: saved, error: re } = await admin.from("aiv_runs").upsert(row, { onConflict: "prompt_id,engine,batch_id", ignoreDuplicates: !replacing }).select("id").maybeSingle();
  if (re) throw new Error(`Couldn't store the answer: ${re.message}`);
  if (!saved) return { cost: 0 };
  const runId = saved.id as string;
  if (replacing) await Promise.all(["aiv_run_brands", "aiv_run_citations", "aiv_run_fanouts"].map((tb) => admin.from(tb).delete().eq("run_id", runId)));

  await Promise.all([
    // brand rows only once the brand check ran: without it their places cannot be trusted (the re-judge step adds them)
    judged && scored.named.length ? admin.from("aiv_run_brands").insert(brandRows(job.client_id, runId, scored)) : null,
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
  if (judged) await upsertCompetitors(admin, job.client_id, b.id, scored.named.filter((n) => !n.isOwn));
  return { cost: priced.cost + judgeCost };
}

/**
 * The re-judge step (runs inside the tick, at most `limit` answers per tick): answers stored while the brand check failed
 * (older rows marked "brand extraction: ..." and newer rows with extract_error) are judged again from the stored answer text.
 * The row and its brand rows are rewritten and the error is cleared. An answer gets 3 tries, so a broken key cannot cost money every minute.
 */
export async function rejudgeBacklog(admin: SupabaseClient, deadline: number, limit = 20): Promise<{ fixed: number; failed: number }> {
  const out = { fixed: 0, failed: 0 };
  if (deadline - Date.now() < 75_000) return out;
  const { data: rows, error } = await admin.from("aiv_runs")
    .select("id, client_id, brand_id, tracker_id, prompt_id, engine, answer, extract_tries")
    .or('error.like."brand extraction:*",extract_error.not.is.null').eq("outcome", "answered").lt("extract_tries", 3).not("answer", "is", null)
    .order("run_at", { ascending: false }).limit(limit);
  if (error || !rows?.length) return out;
  const one = async (r: (typeof rows)[number]) => {
    const [{ data: p }, { data: t }, { data: b }] = await Promise.all([
      admin.from("aiv_prompts").select("text").eq("id", r.prompt_id).maybeSingle(),
      admin.from("aiv_trackers").select("brand_variants").eq("id", r.tracker_id).maybeSingle(),
      admin.from("aiv_brands").select("id, brand_name, brand_variants, domain, known_competitors").eq("id", r.brand_id).maybeSingle(),
    ]);
    if (!b) return;
    const variants = [...new Set([...((t?.brand_variants as string[]) ?? []), ...((b.brand_variants as string[]) ?? [])])].filter(Boolean);
    const own = { name: b.brand_name as string, variants, domain: b.domain as string | null };
    const known = ((b.known_competitors as { name: string; domain?: string }[]) ?? []).filter((c) => c?.name);
    const left = deadline - Date.now() - 20_000;
    if (left < 10_000) return;
    let judged: Awaited<ReturnType<typeof judgeAnswer>> | null = null;
    let judgeError: string | null = null;
    try { judged = await judgeAnswer(await configForClient(r.client_id), { prompt: p?.text ?? "", answer: String(r.answer ?? ""), ownBrand: own.name, timeoutMs: Math.min(45_000, left) }); }
    catch (e) { judgeError = e instanceof Error ? e.message.slice(0, 200) : "extraction failed"; }
    const scored = scoreAnswer({ text: String(r.answer ?? ""), own, known, judged: judged ? { brands: judged.out.brands } : null, judgeError });
    await admin.from("aiv_runs").update({ ...scored.fields, extract_tries: Number(r.extract_tries ?? 0) + 1 }).eq("id", r.id);
    if (!judged) { out.failed++; return; }
    await admin.from("aiv_run_brands").delete().eq("run_id", r.id);
    if (scored.named.length) await admin.from("aiv_run_brands").insert(brandRows(r.client_id, r.id, scored));
    if (judged.usage.input || judged.usage.output) {
      const rates = await ratesFor(admin, [judged.model]);
      const jp = priceCall({ usage: judged.usage, vendorCost: null, searchCalls: 0, rate: rates.get(judged.model) ?? JUDGE_RATE });
      await recordUsage(admin, { clientId: r.client_id, brandId: b.id, provider: "anthropic", model: judged.model, engine: r.engine, purpose: "extract", runId: r.id, usage: judged.usage, cost: jp.cost, mode: jp.mode });
    }
    await upsertCompetitors(admin, r.client_id, b.id, scored.named.filter((n) => !n.isOwn));
    out.fixed++;
  };
  // two rounds of 10 at most, each only while there is time for it
  for (let i = 0; i < rows.length; i += 10) {
    if (deadline - Date.now() < 60_000) break;
    await Promise.all(rows.slice(i, i + 10).map((r) => one(r).catch((e) => { out.failed++; log({ outcome: "rejudge_failed", run: r.id, reason: e instanceof Error ? e.message : String(e) }); })));
  }
  if (out.fixed || out.failed) log({ outcome: "rejudged", ...out });
  return out;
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

async function finish(admin: SupabaseClient, job: Job, patch: Record<string, unknown>) {
  await admin.from("aiv_jobs").update({ fail_kind: null, ...patch, locked_at: null, locked_by: null }).eq("id", job.id).eq("status", "running");
}

async function runOne(admin: SupabaseClient, job: Job, deadline: number) {
  const t0 = Date.now();
  const handler = HANDLERS[job.kind];
  const name = ENGINE[job.engine ?? ""]?.name ?? "The engine";
  try {
    if (!handler) throw new Blocked(`No handler for ${job.kind} yet.`);
    const out = await handler(admin, job, { deadline });
    await finish(admin, job, { status: "done", cost: out.cost, finished_at: new Date().toISOString(), last_error: null });
    log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "done", cost: out.cost });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    const now = new Date().toISOString();
    if (e instanceof Blocked || e instanceof Incomplete) {
      // paused, removed, over budget, or an answer that was cut off or declined: a retry cannot help
      await finish(admin, job, { status: "failed", finished_at: now, last_error: msg, fail_kind: e instanceof Incomplete ? "OTHER" : null });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", reason: msg });
      return;
    }
    const kind: FailKind = e instanceof AccountProblem ? e.kind : classifyFailure(e, { rateLimited: e instanceof RateLimited, notAvailable: e instanceof NotAvailable });
    if (failsAtOnce(kind)) {
      // no credit, a refused key or a model that does not exist: trying again cannot help, so it fails now with a reason a person can act on
      const plain = plainFailure(kind, name, job.engine, msg);
      await finish(admin, job, { status: "failed", finished_at: now, last_error: plain, fail_kind: kind });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", fail_kind: kind, reason: msg });
    } else if (kind === "RATE_LIMITED") {
      // the provider asked us to slow down: back in the queue without using an attempt, but never for ever (10 waits or 60 minutes)
      const rl = (job.payload as { rl?: { n: number; first: string } })?.rl;
      const n = (rl?.n ?? 0) + 1, first = rl?.first ?? now;
      if (n > RATE_WAITS || Date.now() - Date.parse(first) > RATE_MINUTES * 60_000) {
        const why = `${plainFailure("RATE_LIMITED", name, job.engine, msg)} It kept asking for ${RATE_MINUTES} minutes.`;
        await finish(admin, job, { status: "failed", finished_at: now, last_error: why, fail_kind: "RATE_LIMITED" });
        log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "failed", reason: why });
      } else {
        const wait = e instanceof RateLimited ? e.retryAfterSeconds : 60;
        await finish(admin, job, { status: "queued", payload: { ...(job.payload as object), rl: { n, first } }, attempts: Math.max(0, job.attempts - 1), run_after: new Date(Date.now() + wait * 1000).toISOString(), last_error: msg });
        log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "rate_limited", waits: n });
      }
    } else if (job.attempts >= job.max_attempts) {
      await finish(admin, job, { status: "dead", finished_at: now, last_error: plainFailure("OTHER", name, job.engine, msg), fail_kind: "OTHER" });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "dead", reason: msg });
    } else {
      const wait = BACKOFF[Math.min(job.attempts - 1, BACKOFF.length - 1)] ?? 60;
      await finish(admin, job, { status: "queued", run_after: new Date(Date.now() + wait * 1000).toISOString(), last_error: msg });
      log({ id: job.id, kind: job.kind, engine: job.engine, ms: Date.now() - t0, outcome: "retry", wait });
    }
  }
}

/** The cost of a run: one SQL sum (aiv_snapshot_cost), or every job row read page by page when that function is missing. */
export async function snapshotCost(admin: SupabaseClient, id: string): Promise<number> {
  const { data, error } = await admin.rpc("aiv_snapshot_cost", { p_snapshot: id });
  if (!error && data != null) return Number(data);
  const { data: rows } = await pagedRows<{ cost: number | null }>((from, to) => admin.from("aiv_jobs").select("id, cost").eq("snapshot_id", id).order("id").range(from, to));
  return rows.reduce((s, j) => s + Number(j.cost ?? 0), 0);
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
    const cost = await snapshotCost(admin, id);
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

/** Answer slots one worker call keeps busy. The per-engine limits in aiv_claim_jobs bound what runs at once across all workers. */
export const WORKER_SLOTS = 10;

/** True while any job waits in the queue or comes due within a minute (a retry pause, or one held back by an engine's limit). */
async function anyQueued(admin: SupabaseClient): Promise<boolean> {
  const { count } = await admin.from("aiv_jobs").select("id", { count: "exact", head: true })
    .eq("status", "queued").lte("run_after", new Date(Date.now() + 60_000).toISOString());
  return (count ?? 0) > 0;
}

/**
 * One worker call. Each slot claims one job, runs it and claims the next, so a fast answer never waits for a slow one in the same
 * batch. A slot that finds nothing to claim stops, except the first, which waits for jobs held back by a retry pause or an engine's
 * limit while any are queued. Claiming stops CLAIM_MARGIN_MS before the deadline, so every claimed job can finish.
 */
export async function runWorker(admin: SupabaseClient, budgetMs: number, opts: { concurrency?: number; snapshotId?: string; deadline?: number } = {}) {
  const worker = `w-${randomUUID().slice(0, 8)}`;
  // with an absolute deadline (the routes and the tick pass the end of their own function) a job is claimed only when the
  // slowest answer can still finish;
  const deadline = opts.deadline ?? Date.now() + budgetMs;
  // without one (older callers such as the organic tracker's kicks) the same margin applies inside the budget, capped at 60% of it
  const stopAt = opts.deadline ? opts.deadline - CLAIM_MARGIN_MS : deadline - Math.min(CLAIM_MARGIN_MS, budgetMs * 0.6);
  const touched = new Set<string>();
  let ran = 0;
  let failedClaim = false;
  const slot = async (lead: boolean) => {
    while (Date.now() < stopAt && !failedClaim) {
      const { data, error } = await admin.rpc("aiv_claim_jobs", { p_worker: worker, p_limit: 1 });
      if (error) { failedClaim = true; log({ worker, outcome: "claim_failed", reason: error.message }); return; }
      const job = ((data ?? []) as Job[])[0];
      if (!job) {
        if (!lead || !(await anyQueued(admin))) return;
        const wait = Math.min(5_000, stopAt - Date.now());
        if (wait <= 0) return;
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      await runOne(admin, job, deadline);
      ran++;
      if (job.snapshot_id) touched.add(job.snapshot_id);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? WORKER_SLOTS) }, (_, i) => slot(i === 0)));
  if (opts.snapshotId) touched.add(opts.snapshotId);
  await closeSnapshots(admin, [...touched]);
  await admin.from("ort_heartbeat").update({ last_worker_at: new Date().toISOString() }).eq("id", 1).then(() => undefined, () => undefined);
  return { ran, worker };
}

/**
 * Takes the one-tick-at-a-time lease for 300 seconds (as long as a tick may run) and returns the lease time this tick holds,
 * or null when another tick holds it. Releasing compares that time, so a tick only ever releases its own lease.
 */
async function takeLease(admin: SupabaseClient): Promise<{ held: boolean; mine: string | null }> {
  const lease = await admin.rpc("runs_take_lease", { p_seconds: 300 });
  if (lease.error) return { held: true, mine: null }; // the lease functions are missing: run as before rather than never
  if (lease.data !== true) return { held: false, mine: null };
  const { data } = await admin.from("ort_heartbeat").select("lease_until").eq("id", 1).maybeSingle();
  return { held: true, mine: (data?.lease_until as string | null) ?? null };
}
async function releaseLease(admin: SupabaseClient, mine: string | null) {
  if (!mine) return;
  await admin.from("ort_heartbeat").update({ lease_until: null }).eq("id", 1).eq("lease_until", mine).then(() => undefined, () => undefined);
}

/**
 * The tick (every minute from Supabase Cron): enqueue due trackers, requeue stuck jobs, drain the queue, re-judge a few answers whose
 * brand check failed, then sweep. `deadline` is when the calling function must be done (ms since epoch).
 */
export async function tick(admin: SupabaseClient, deadline: number) {
  // older callers passed a budget in ms; anything below a year of ms is a budget, not a time
  if (deadline < 1e11) deadline = Date.now() + deadline;
  const lease = await takeLease(admin);
  if (!lease.held) return { skipped: "another tick is running" };
  let released = false;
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
    // paused: workers claim no jobs, but the sweep below still runs so time limits and Stop run keep working.
    // 30 seconds stay for the closing steps. The worker starts at once; the re-judge step and the sweep run beside it
    // under the lease, then the lease is released while the worker goes on, so the next minute's tick can start its own
    // worker and the queue never waits for this one's slowest answer.
    const work = paused ? Promise.resolve({ ran: 0, worker: "" }) : runWorker(admin, 0, { deadline: deadline - 30_000 })
      .catch((e) => { log({ outcome: "worker_failed", reason: e instanceof Error ? e.message : String(e) }); return { ran: 0, worker: "" }; });
    const rejudged = paused ? null : await rejudgeBacklog(admin, Math.min(deadline - 30_000, Date.now() + 120_000))
      .catch((e) => { log({ outcome: "rejudge_failed", reason: e instanceof Error ? e.message : String(e) }); return null; });
    await closeSnapshots(admin, (open ?? []).map((s) => s.id as string));
    await admin.from("ort_heartbeat").update({ last_worker_at: new Date().toISOString() }).eq("id", 1);
    const { sweepRuns } = await import("@/lib/runs/sweep"); // lazy: the sweep imports this file's closing step
    const sweep = await sweepRuns(admin, 20_000).catch((e) => { log({ outcome: "sweep_failed", reason: e instanceof Error ? e.message : String(e) }); return null; });
    await releaseLease(admin, lease.mine);
    released = true;
    const w = await work;
    return { requeued, overdue, opened, scheduled, ort, ran: w.ran, rejudged, sweep, paused };
  } finally {
    if (!released) await releaseLease(admin, lease.mine);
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
  const { data } = await admin.from("aiv_jobs").update({ status: "queued", attempts: 0, run_after: new Date().toISOString(), last_error: null, fail_kind: null, finished_at: null })
    .eq("id", jobId).eq("client_id", clientId).in("status", ["dead", "failed"]).select("snapshot_id").maybeSingle();
  if (data?.snapshot_id) {
    const { reopenRun } = await import("@/lib/runs/sweep"); // lazy: the sweep imports this file
    await reopenRun(admin, "aiv", data.snapshot_id as string);
  }
  return !!data;
}
