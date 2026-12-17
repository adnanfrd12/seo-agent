import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { configForClient } from "@/lib/org/config";
import { pagedRows } from "@/lib/db/paged";
import { reopenRun } from "@/lib/runs/sweep";
import type { AivContext } from "./context";
import { ENGINE } from "./engines";
import { groupLine, kindOfStored, type FailKind } from "./errors";
import { activePromptIds, answerJob, closeSnapshots, runnableEngines } from "./jobs";
import { budgetBlock } from "./pricing";
import { enginesOfRun, planRerun, type PlanJob, type RerunMode, type RerunPlan } from "./rerun-plan";

/**
 * Rerun by engine and the failure groups of a run (the run panel on the report). A rerun works on the same run: the jobs
 * of the chosen engines go back in the queue (or are created for prompt and engine pairs that never had one), the run is
 * reopened with a fresh time limit, and a worker is started. The report updates in place as answers come back.
 */
type Q<T> = PromiseLike<{ data: T[] | null; error: unknown }>;
interface JobRow { id: string; client_id: string; kind: string; idempotency_key: string; engine: string | null; status: PlanJob["status"]; payload: Record<string, unknown> | null; last_error: string | null; fail_kind: string | null }

async function runJobs(admin: SupabaseClient, snapshotId: string): Promise<JobRow[]> {
  const { data } = await pagedRows<JobRow>((from, to) => admin.from("aiv_jobs").select("id, client_id, kind, idempotency_key, engine, status, payload, last_error, fail_kind")
    .eq("snapshot_id", snapshotId).eq("kind", "tracker_answer").order("id").range(from, to) as unknown as Q<JobRow>, 500_000);
  return data;
}
async function runAnswers(admin: SupabaseClient, snapshotId: string): Promise<{ prompt_id: string; engine: string; outcome: string }[]> {
  const { data } = await pagedRows<{ prompt_id: string; engine: string; outcome: string }>((from, to) => admin.from("aiv_runs").select("id, prompt_id, engine, outcome")
    .eq("snapshot_id", snapshotId).order("id").range(from, to) as unknown as Q<{ prompt_id: string; engine: string; outcome: string }>, 500_000);
  return data;
}
const promptOf = (j: { payload: Record<string, unknown> | null }) => String(j.payload?.prompt_id ?? "");

export interface PanelEngine { key: string; name: string; color: string; price: number; runnable: boolean; reason: string | null; inRun: boolean; prompts: number; waiting: number; answered: number; notShown: number; failedOrMissing: number }
export interface FailGroup { engine: string; engineName: string; kind: FailKind; count: number; line: string }
export interface RunPanelData {
  snapshotId: string; trackerId: string; trackerName: string; open: boolean; startedAt: string; finishedAt: string | null; finishedIso: string | null;
  total: number; done: number; answered: number; notShown: number; failed: number; waiting: number; prompts: number;
  engines: PanelEngine[]; lastEngines: string[]; groups: FailGroup[];
}

/** The newest run of a tracker (or of the brand when no tracker is picked) with its counts per engine and its failures grouped by engine and reason. */
export async function loadRunPanel(ctx: AivContext, trackerId: string | null, trackers: { id: string; name: string }[]): Promise<RunPanelData | null> {
  const { admin, brand, client } = ctx;
  let sq = admin.from("aiv_snapshots").select("id, tracker_id, total, started_at, finished_at").eq("brand_id", brand.id).order("started_at", { ascending: false }).limit(1);
  if (trackerId) sq = sq.eq("tracker_id", trackerId);
  const { data: sn } = await sq;
  const snap = sn?.[0];
  if (!snap) return null;
  const { data: t } = await admin.from("aiv_trackers").select("id, engines").eq("id", snap.tracker_id).maybeSingle();
  const trackerEngines = ((t?.engines as string[]) ?? []).filter((e) => ENGINE[e]);
  const [jobs, answers, run] = await Promise.all([
    runJobs(admin, snap.id), runAnswers(admin, snap.id),
    runnableEngines(admin, ctx.cfg, trackerEngines),
  ]);
  const prompts = new Set(jobs.map(promptOf).filter(Boolean));
  const ans = new Map<string, string>(answers.map((a) => [`${a.prompt_id}:${a.engine}`, a.outcome]));
  const skippedWhy = new Map(run.skipped.map((s) => [s.engine, s.reason]));
  const keys = [...new Set([...trackerEngines, ...jobs.map((j) => j.engine ?? "").filter((e) => ENGINE[e])])];
  const engines: PanelEngine[] = keys.map((k) => {
    const js = jobs.filter((j) => j.engine === k);
    const waiting = js.filter((j) => j.status === "queued" || j.status === "running").length;
    const mine = [...ans].filter(([key]) => key.endsWith(`:${k}`));
    const answered = mine.filter(([, o]) => o === "answered").length, notShown = mine.filter(([, o]) => o === "not_shown").length;
    return {
      key: k, name: ENGINE[k].name, color: ENGINE[k].color, price: ctx.engines.find((e) => e.key === k)?.price ?? ENGINE[k].pricePerAnswer,
      runnable: run.ok.includes(k), reason: skippedWhy.get(k) ?? (trackerEngines.includes(k) ? null : "no longer ticked on the tracker"),
      inRun: js.length > 0, prompts: prompts.size, waiting, answered, notShown, failedOrMissing: Math.max(0, prompts.size - answered - notShown - waiting),
    };
  });
  // failures grouped by engine and class; a person's own Stop is not a failure
  const by = new Map<string, { engine: string; kind: FailKind; count: number; reasons: Map<string, number> }>();
  for (const j of jobs) {
    if ((j.status !== "failed" && j.status !== "dead") || !j.engine) continue;
    if (/^Stopped by /.test(j.last_error ?? "")) continue;
    const kind = kindOfStored(j.last_error, j.fail_kind);
    const key = `${j.engine}|${kind}`;
    const g = by.get(key) ?? { engine: j.engine, kind, count: 0, reasons: new Map() };
    g.count++; const r = (j.last_error ?? "No reason was stored.").slice(0, 300); g.reasons.set(r, (g.reasons.get(r) ?? 0) + 1); by.set(key, g);
  }
  const groups: FailGroup[] = [...by.values()].sort((a, b) => b.count - a.count).map((g) => {
    const sample = [...g.reasons.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const name = ENGINE[g.engine]?.name ?? g.engine;
    return { engine: g.engine, engineName: name, kind: g.kind, count: g.count, line: groupLine(g.kind, name, g.engine, g.count, sample) };
  });
  const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-US", { timeZone: client.timezone || "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : null);
  const failed = jobs.filter((j) => j.status === "failed" || j.status === "dead").length;
  const waiting = jobs.filter((j) => j.status === "queued" || j.status === "running").length;
  return {
    snapshotId: snap.id, trackerId: snap.tracker_id, trackerName: trackers.find((x) => x.id === snap.tracker_id)?.name ?? "Tracker", open: !snap.finished_at,
    startedAt: fmt(snap.started_at) ?? "", finishedAt: fmt(snap.finished_at), finishedIso: snap.finished_at ?? null, total: jobs.length || snap.total || 0, done: jobs.filter((j) => j.status === "done").length,
    answered: answers.filter((a) => a.outcome === "answered").length, notShown: answers.filter((a) => a.outcome === "not_shown").length, failed, waiting, prompts: prompts.size,
    engines, lastEngines: enginesOfRun(keys, jobs.map((j) => ({ engine: j.engine ?? "" }))), groups,
  };
}

export interface RerunPreview { ok: true; answers: number; cost: number; perEngine: { engine: string; name: string; answers: number }[]; skipped: { engine: string; reason: string }[]; plan: RerunPlan; snapshot: { id: string; tracker_id: string; batch_id: string; client_id: string; brand_id: string; finished_at: string | null } }

/** What a rerun would ask again and what it costs; nothing is changed. */
export async function previewRerun(ctx: AivContext, snapshotId: string, wanted: string[], mode: RerunMode): Promise<RerunPreview | { ok: false; error: string }> {
  const { admin, client } = ctx;
  const { data: snap } = await admin.from("aiv_snapshots").select("id, tracker_id, batch_id, client_id, brand_id, finished_at").eq("id", snapshotId).eq("client_id", client.id).maybeSingle();
  if (!snap) return { ok: false, error: "That run no longer exists." };
  const { data: t } = await admin.from("aiv_trackers").select("id, engines, deleted_at").eq("id", snap.tracker_id).maybeSingle();
  if (!t || t.deleted_at) return { ok: false, error: "That tracker no longer exists." };
  const trackerEngines = ((t.engines as string[]) ?? []).filter((e) => ENGINE[e]);
  const jobs = await runJobs(admin, snapshotId);
  const pick = [...new Set(wanted.filter((e) => ENGINE[e]))];
  if (!pick.length) return { ok: false, error: "Pick at least one engine." };
  const cfg = await configForClient(client.id);
  const run = await runnableEngines(admin, cfg, pick);
  const skipped = [...run.skipped.map((s) => ({ engine: s.engine, reason: s.reason }))];
  const inRun = new Set(jobs.map((j) => j.engine));
  const engines = run.ok.filter((e) => { if (trackerEngines.includes(e) || inRun.has(e)) return true; skipped.push({ engine: e, reason: "not on this tracker" }); return false; });
  if (!engines.length) return { ok: false, error: `None of the picked engines can run: ${skipped.map((s) => `${ENGINE[s.engine]?.name ?? s.engine} ${s.reason}`).join(", ")}.` };
  // the run's own prompts that are still active (a prompt removed since then is not asked again)
  const active = new Set(await activePromptIds(admin, snap.tracker_id));
  const ofRun = [...new Set(jobs.map(promptOf).filter(Boolean))];
  const prompts = (ofRun.length ? ofRun : [...active]).filter((p) => active.has(p));
  if (!prompts.length) return { ok: false, error: "This run has no active prompts left to ask." };
  const answered = new Set((await runAnswers(admin, snapshotId)).map((a) => `${a.prompt_id}:${a.engine}`));
  const plan = planRerun({ prompts, engines, jobs: jobs.filter((j) => j.engine).map((j) => ({ id: j.id, prompt_id: promptOf(j), engine: j.engine!, status: j.status })), answered, mode });
  const engineOfJob = new Map(jobs.map((j) => [j.id, j.engine ?? ""]));
  const count = new Map<string, number>();
  for (const r of plan.requeue) { const e = engineOfJob.get(r.id) ?? ""; count.set(e, (count.get(e) ?? 0) + 1); }
  for (const c of plan.create) count.set(c.engine, (count.get(c.engine) ?? 0) + 1);
  const perEngine = engines.map((e) => ({ engine: e, name: ENGINE[e].name, answers: count.get(e) ?? 0 }));
  const cost = perEngine.reduce((s, x) => s + x.answers * (ctx.engines.find((e) => e.key === x.engine)?.price ?? ENGINE[x.engine].pricePerAnswer), 0);
  return { ok: true, answers: plan.requeue.length + plan.create.length, cost, perEngine, skipped, plan, snapshot: snap as RerunPreview["snapshot"] };
}

/** Applies a rerun: requeue or create the jobs, reopen the same run, and say what was done. The caller starts the worker. */
export async function applyRerun(ctx: AivContext, snapshotId: string, wanted: string[], mode: RerunMode): Promise<{ ok: true; message: string; answers: number } | { ok: false; error: string }> {
  const { admin } = ctx;
  const pv = await previewRerun(ctx, snapshotId, wanted, mode);
  if (!pv.ok) return pv;
  if (!pv.answers) return { ok: false, error: mode === "failed" ? "Nothing to rerun: every answer on these engines is in or still waiting." : "Nothing to rerun: every answer on these engines is still waiting." };
  const { data: other } = await admin.from("aiv_snapshots").select("id").eq("tracker_id", pv.snapshot.tracker_id).is("finished_at", null).neq("id", snapshotId).limit(1).maybeSingle();
  if (other) return { ok: false, error: "Another run of this tracker is going. Wait for it to finish, then rerun." };
  const block = budgetBlock(ctx.budget, pv.cost);
  if (block) return { ok: false, error: block };

  const now = new Date().toISOString();
  const jobs = new Map((await runJobs(admin, snapshotId)).map((j) => [j.id, j]));
  const back = pv.plan.requeue.map((r) => {
    const j = jobs.get(r.id)!;
    const { rl: _rl, replace_after: _ra, ...payload } = (j.payload ?? {}) as Record<string, unknown>;
    void _rl; void _ra;
    return {
      id: j.id, client_id: j.client_id, kind: j.kind, idempotency_key: j.idempotency_key,
      payload: { ...payload, ...(r.replace ? { replace_after: now } : {}) },
      status: "queued", attempts: 0, run_after: now, last_error: null, fail_kind: null, finished_at: null, locked_at: null, locked_by: null,
    };
  });
  for (let i = 0; i < back.length; i += 500) {
    const { error } = await admin.from("aiv_jobs").upsert(back.slice(i, i + 500), { onConflict: "id" });
    if (error) return { ok: false, error: "Couldn't queue the answers again. Try again." };
  }
  const s = pv.snapshot;
  const fresh = pv.plan.create.map((c) => answerJob({ client_id: s.client_id, brand_id: s.brand_id, tracker_id: s.tracker_id }, s.id, s.batch_id, c.prompt_id, c.engine));
  for (let i = 0; i < fresh.length; i += 500) {
    const { error } = await admin.from("aiv_jobs").upsert(fresh.slice(i, i + 500), { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (error) return { ok: false, error: "Couldn't queue the answers. Try again." };
  }
  const { count } = await admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", snapshotId).eq("kind", "tracker_answer");
  await reopenRun(admin, "aiv", snapshotId, { total: count ?? undefined });
  await closeSnapshots(admin, [snapshotId]); // refreshes the counts on the reopened run (it stays open: jobs are waiting)
  const names = pv.perEngine.filter((x) => x.answers).map((x) => x.name).join(", ");
  const skipped = pv.skipped.length ? ` Not rerun: ${pv.skipped.map((x) => `${ENGINE[x.engine]?.name ?? x.engine} (${x.reason})`).join(", ")}.` : "";
  return { ok: true, answers: pv.answers, message: `Rerun started on the same run: ${pv.answers.toLocaleString("en-US")} answer${pv.answers === 1 ? "" : "s"} on ${names}, about $${pv.cost.toFixed(pv.cost < 0.1 ? 4 : 2)}.${skipped}` };
}
