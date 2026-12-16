"use server";

import { after } from "next/server";
import { z } from "zod";
import { revalidatePath } from "@/lib/revalidate";
import { aivContext, SetupError, type AivContext } from "@/lib/aiv/context";
import { stopRun } from "@/lib/runs/sweep";
import { closeSnapshots, openSnapshot, runWorker } from "@/lib/aiv/jobs";
import { budgetBlock } from "@/lib/aiv/pricing";
import { costOf } from "@/lib/aiv/trackers";
import { ENGINE, usd } from "@/lib/aiv/engines";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
type R<T = object> = ({ ok: true } & T) | Fail;
const PATH = "/ai-visibility/trackers";
const uuid = z.string().uuid();

async function editor(): Promise<AivContext | Fail> {
  try {
    const ctx = await aivContext();
    if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change or run trackers." };
    return ctx;
  } catch (e) {
    return fail(e);
  }
}
function fail(e: unknown): Fail {
  if (e instanceof SetupError) return { ok: false, error: e.message };
  const msg = e instanceof Error ? e.message : String(e);
  if (/aiv_[a-z_]+.*(does not exist|schema cache)/.test(msg)) return { ok: false, error: "AI Visibility storage isn't set up yet: apply the aiv migrations in Supabase." };
  if (e instanceof Error && /^(That tracker|This tracker|No engine|Couldn't)/.test(e.message)) return { ok: false, error: e.message };
  console.error("aiv-trackers", e);
  return { ok: false, error: "Something went wrong. Try again." };
}
const isFail = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as Fail).ok === false;

/** Drains the queue for this run in the background of the request, so the run starts at once (the clock picks up the rest). */
function kick(snapshotId: string) {
  after(async () => {
    const admin = createAdminClient();
    await runWorker(admin, 250_000, { snapshotId }).catch((e) => console.error("aiv-kick", e instanceof Error ? e.message : e));
  });
}

/* ------------------------------------------------------------------ save */

const Input = z.object({
  id: uuid.nullable(),
  name: z.string().trim().max(120),
  names: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
  prompts: z.array(z.string().trim().min(1).max(500)).max(2000),
  country: z.string().trim().min(2).max(2),
  location: z.string().trim().max(120),
  language: z.string().trim().min(2).max(8),
  engines: z.array(z.string()).max(20),
  days: z.number().int().min(1).max(30).nullable(),
  runNow: z.boolean(),
});
export type TrackerInput = z.infer<typeof Input>;

const dedupe = (l: string[]) => { const s = new Set<string>(); return l.filter((t) => { const k = t.toLowerCase(); if (s.has(k)) return false; s.add(k); return true; }); };

export async function saveTrackerAction(raw: TrackerInput): Promise<R<{ id: string; message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const p = Input.safeParse(raw);
  if (!p.success) return { ok: false, error: "Check the form: a name, at least one brand name and valid choices are needed." };
  const v = p.data;
  const prompts = dedupe(v.prompts);
  if (!prompts.length) return { ok: false, error: "Add at least one prompt." };
  if (prompts.length > ctx.brand.active_prompts_limit) return { ok: false, error: `This plan allows ${ctx.brand.active_prompts_limit} prompts per tracker; this one has ${prompts.length}.` };
  const engines = [...new Set(v.engines)].filter((k) => ENGINE[k]);
  if (!engines.length) return { ok: false, error: "Tick at least one engine." };
  const { admin, client, brand, user } = ctx;
  try {
    const row = {
      client_id: client.id, brand_id: brand.id, name: v.name || null, brand_variants: dedupe(v.names), country: v.country.toUpperCase(), location: v.location || null,
      language: v.language.toLowerCase(), engines, rerun_every_days: v.days,
    };
    let id = v.id;
    if (id) {
      const { data: had } = await admin.from("aiv_trackers").select("id, rerun_every_days, next_run_at").eq("id", id).eq("brand_id", brand.id).is("deleted_at", null).maybeSingle();
      if (!had) return { ok: false, error: "That tracker no longer exists." };
      // a changed interval counts from now; Once clears the schedule
      const next = v.days == null ? null : had.rerun_every_days === v.days && had.next_run_at ? had.next_run_at : new Date(Date.now() + v.days * 864e5).toISOString();
      const { error } = await admin.from("aiv_trackers").update({ ...row, next_run_at: next }).eq("id", id);
      if (error) throw error;
    } else {
      const next = v.days == null || v.runNow ? null : new Date(Date.now() + v.days * 864e5).toISOString();
      const { data, error } = await admin.from("aiv_trackers").insert({ ...row, next_run_at: next, created_by: user?.id ?? null }).select("id").single();
      if (error || !data) throw error ?? new Error("Couldn't save the tracker.");
      id = data.id as string;
    }
    await syncPrompts(ctx, id!, prompts);

    let message = v.id ? "Tracker saved." : "Tracker created.";
    if (v.runNow) {
      const r = await startRun(ctx, id!);
      message += isFail(r) ? ` It did not start: ${r.error}` : ` ${r.message}`;
    }
    revalidatePath(PATH);
    return { ok: true, id: id!, message };
  } catch (e) {
    return fail(e);
  }
}

/** Makes the tracker's active prompts exactly `texts`: new lines are added (or restored), removed lines are archived. */
async function syncPrompts(ctx: AivContext, trackerId: string, texts: string[]) {
  const { admin, client, brand, user } = ctx;
  const { data: have } = await admin.from("aiv_prompts").select("id, text, status, deleted_at").eq("tracker_id", trackerId).limit(10000);
  const want = new Map(texts.map((t) => [t.toLowerCase(), t]));
  const live = (have ?? []).filter((p) => !p.deleted_at);
  const gone = live.filter((p) => !want.has(p.text.toLowerCase())).map((p) => p.id);
  const liveKeys = new Set(live.map((p) => p.text.toLowerCase()));
  const restore: string[] = [];
  const add: string[] = [];
  for (const [k, t] of want) {
    if (liveKeys.has(k)) continue;
    const old = (have ?? []).find((p) => p.deleted_at && p.text.toLowerCase() === k);
    if (old && !restore.includes(old.id)) restore.push(old.id); else add.push(t);
  }
  const now = new Date().toISOString();
  if (gone.length) await admin.from("aiv_prompts").update({ deleted_at: now }).in("id", gone);
  // paused prompts that are listed again become active
  const paused = live.filter((p) => p.status !== "active" && want.has(p.text.toLowerCase())).map((p) => p.id);
  if (paused.length) await admin.from("aiv_prompts").update({ status: "active" }).in("id", paused);
  if (restore.length) await admin.from("aiv_prompts").update({ deleted_at: null, status: "active" }).in("id", restore);
  if (add.length) {
    // a prompt that matches a saved list item keeps the link (origin "list")
    const { data: items } = await admin.from("aiv_prompt_list_items").select("id, text, ai_volume, search_volume").eq("client_id", client.id).limit(10000);
    const byText = new Map((items ?? []).map((i) => [i.text.toLowerCase(), i]));
    const rows = add.map((t) => {
      const it = byText.get(t.toLowerCase());
      return { client_id: client.id, brand_id: brand.id, tracker_id: trackerId, text: t, source: it ? "list" : "manual", list_item_id: it?.id ?? null, ai_volume: it?.ai_volume ?? null, search_volume: it?.search_volume ?? null, added_by: user?.id ?? null };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("aiv_prompts").insert(rows.slice(i, i + 500));
      if (error) throw error;
    }
  }
}

/* ------------------------------------------------------------------ run */

async function startRun(ctx: AivContext, trackerId: string): Promise<R<{ message: string; snapshotId: string }>> {
  const { admin, brand, budget } = ctx;
  const { data: open } = await admin.from("aiv_snapshots").select("id").eq("tracker_id", trackerId).is("finished_at", null).limit(1).maybeSingle();
  if (open) return { ok: false, error: "A run of this tracker is already going. Wait for it to finish." };
  const { data: t } = await admin.from("aiv_trackers").select("engines, status").eq("id", trackerId).eq("brand_id", brand.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const { count } = await admin.from("aiv_prompts").select("id", { count: "exact", head: true }).eq("tracker_id", trackerId).eq("status", "active").is("deleted_at", null);
  const est = costOf(ctx, count ?? 0, (t.engines as string[]) ?? []);
  const block = budgetBlock(budget, est);
  if (block) return { ok: false, error: `Over budget: this run needs about ${usd(est)} and ${usd(budget.left)} is left this month.` };
  try {
    const s = await openSnapshot(admin, trackerId, "manual", ctx.user?.id ?? null);
    kick(s.snapshotId);
    const skipped = s.skipped.length ? ` Skipped: ${s.skipped.map((x) => `${ENGINE[x.engine]?.name ?? x.engine} (${x.reason})`).join(", ")}.` : "";
    return { ok: true, snapshotId: s.snapshotId, message: `Run started: ${s.answers.toLocaleString("en-US")} answers across ${s.engines.length} engines, about ${usd(s.estimate)}.${skipped}` };
  } catch (e) {
    return fail(e);
  }
}

export async function runTrackerAction(trackerId: string): Promise<R<{ message: string; snapshotId: string }>> {
  if (!uuid.safeParse(trackerId).success) return { ok: false, error: "Unknown tracker." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const r = await startRun(ctx, trackerId);
  revalidatePath(PATH);
  return r;
}

/** Live progress of open runs; restarts the worker when a run has queued answers and nothing is working on them. */
export async function progressAction(snapshotIds: string[]): Promise<R<{ runs: { snapshotId: string; done: number; total: number; failed: number; finished: boolean; cost: number; startedAt: string | null; stopped: number; lastProgressAt: string | null; explained: boolean; backgroundStopped: boolean }[] }>> {
  const ids = snapshotIds.filter((s) => uuid.safeParse(s).success).slice(0, 20);
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, error: "No client selected." };
  if (!ids.length) return { ok: true, runs: [] };
  const { admin, client } = ctx;
  const { data: snaps } = await admin.from("aiv_snapshots").select("id, total, finished_at, cost, started_at").eq("client_id", client.id).in("id", ids);
  const runs = [];
  const { data: hb } = await admin.from("ort_heartbeat").select("last_tick_at, tick_interval_seconds").eq("id", 1).maybeSingle();
  const backgroundStopped = !!hb?.last_tick_at && Date.now() - new Date(hb.last_tick_at).getTime() > 5 * (hb.tick_interval_seconds ?? 60) * 1000;
  for (const s of snaps ?? []) {
    const { data } = await admin.rpc("aiv_snapshot_progress", { p_snapshot: s.id });
    const [{ data: lastJob }, { count: later }] = await Promise.all([
      admin.from("aiv_jobs").select("finished_at").eq("snapshot_id", s.id).in("status", ["done", "dead", "failed"]).not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1),
      admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", s.id).eq("status", "queued").gt("run_after", new Date().toISOString()),
    ]);
    const p = (Array.isArray(data) ? data[0] : data) as { queued: number; running: number; done: number; failed: number; dead: number } | null;
    if (p && !s.finished_at && p.queued + p.running === 0) await closeSnapshots(admin, [s.id]);
    if (p && !s.finished_at && p.queued > 0 && p.running === 0 && ctx.canEdit) kick(s.id);
    const finished = !!s.finished_at || (!!p && p.queued + p.running === 0);
    runs.push({ snapshotId: s.id, done: (p?.done ?? 0) + (p?.failed ?? 0) + (p?.dead ?? 0), total: s.total ?? 0, failed: (p?.failed ?? 0) + (p?.dead ?? 0), finished, cost: Number(s.cost ?? 0), startedAt: s.started_at ?? null, stopped: 0, lastProgressAt: lastJob?.[0]?.finished_at ?? null, explained: (later ?? 0) > 0, backgroundStopped });
  }
  if (runs.some((r) => r.finished)) revalidatePath(PATH);
  return { ok: true, runs };
}

/**
 * Stops an open run. Answers still waiting in the queue are ended as failed with "Stopped by [name]" so nothing more is ordered;
 * answers already being paid for are kept when they come back, and the run closes by itself once they are in.
 */
export async function cancelRunAction(snapshotId: string): Promise<R<{ message: string }>> {
  if (!uuid.safeParse(snapshotId).success) return { ok: false, error: "Unknown run." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { admin, client } = ctx;
  try {
    const { data: snap } = await admin.from("aiv_snapshots").select("id, total, finished_at").eq("id", snapshotId).eq("client_id", client.id).maybeSingle();
    if (!snap) return { ok: false, error: "That run no longer exists." };
    if (snap.finished_at) return { ok: false, error: "This run has just finished." };
    const who = ctx.user?.email ? String(ctx.user.email).split("@")[0] : "a person";
    const st = await stopRun(admin, "aiv", snapshotId, { id: ctx.user?.id ?? null, name: who });
    if (st.message !== "legacy") {
      revalidatePath(PATH);
      if (!st.ok) return { ok: false, error: st.message };
      const { data: prog } = await admin.rpc("aiv_snapshot_progress", { p_snapshot: snapshotId });
      const q = (Array.isArray(prog) ? prog[0] : prog) as { done: number } | null;
      const kept = q?.done ?? 0;
      return { ok: true, message: `Run stopped. ${kept.toLocaleString("en-US")} answer${kept === 1 ? " was" : "s were"} kept, ${st.ended.toLocaleString("en-US")} stopped.${st.waiting ? ` ${st.waiting} already being paid for will be kept when they come back.` : ""}` };
    }
    const now = new Date().toISOString();
    const { data: ended } = await admin.from("aiv_jobs").update({ status: "dead", last_error: `Stopped by ${who}`, finished_at: now })
      .eq("snapshot_id", snapshotId).eq("status", "queued").select("id");
    const stopped = ended?.length ?? 0;
    await closeSnapshots(admin, [snapshotId]);
    const { data: after } = await admin.from("aiv_snapshots").select("answers, failed, cost, finished_at").eq("id", snapshotId).maybeSingle();
    const { data: prog } = await admin.rpc("aiv_snapshot_progress", { p_snapshot: snapshotId });
    const p = (Array.isArray(prog) ? prog[0] : prog) as { running: number; done: number; failed: number; dead: number } | null;
    const kept = p?.done ?? after?.answers ?? 0;
    revalidatePath(PATH);
    const waiting = p?.running ?? 0;
    return { ok: true, message: `Run stopped. ${kept.toLocaleString("en-US")} answer${kept === 1 ? " was" : "s were"} kept, ${stopped.toLocaleString("en-US")} stopped.${waiting ? ` ${waiting} already being paid for will be kept when they come back.` : ` Cost so far: ${usd(Number(after?.cost ?? 0))}.`}` };
  } catch (e) { return fail(e); }
}

/* ------------------------------------------------------------------ list actions */

export async function toggleTrackerAction(trackerId: string): Promise<R<{ message: string; status: "active" | "paused" }>> {
  if (!uuid.safeParse(trackerId).success) return { ok: false, error: "Unknown tracker." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { data: t } = await ctx.admin.from("aiv_trackers").select("status, rerun_every_days, next_run_at").eq("id", trackerId).eq("brand_id", ctx.brand.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const status = t.status === "active" ? "paused" : "active";
  // resuming a scheduled tracker whose run time passed while paused runs it at the next tick
  const patch: Record<string, unknown> = { status };
  if (status === "active" && t.rerun_every_days && !t.next_run_at) patch.next_run_at = new Date().toISOString();
  const { error } = await ctx.admin.from("aiv_trackers").update(patch).eq("id", trackerId);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, status, message: status === "paused" ? "Tracker paused. It keeps its data and stops costing money." : "Tracker resumed." };
}

export async function duplicateTrackerAction(trackerId: string): Promise<R<{ id: string; message: string }>> {
  if (!uuid.safeParse(trackerId).success) return { ok: false, error: "Unknown tracker." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { admin, brand, user, client } = ctx;
  const { data: t } = await admin.from("aiv_trackers").select("name, brand_variants, country, location, language, engines, rerun_every_days").eq("id", trackerId).eq("brand_id", brand.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  // a copy starts paused, so it never runs (or costs) before someone reviews it
  const { data: made, error } = await admin.from("aiv_trackers").insert({ ...t, name: `${t.name || "Tracker"} (copy)`, client_id: client.id, brand_id: brand.id, status: "paused", next_run_at: null, created_by: user?.id ?? null }).select("id").single();
  if (error || !made) return fail(error);
  const { data: ps } = await admin.from("aiv_prompts").select("text, keyword, topic_id, list_item_id, ai_volume, search_volume, source, source_detail").eq("tracker_id", trackerId).eq("status", "active").is("deleted_at", null).limit(5000);
  if (ps?.length) {
    const rows = ps.map((p) => ({ ...p, client_id: client.id, brand_id: brand.id, tracker_id: made.id, added_by: user?.id ?? null }));
    for (let i = 0; i < rows.length; i += 500) await admin.from("aiv_prompts").insert(rows.slice(i, i + 500));
  }
  revalidatePath(PATH);
  return { ok: true, id: made.id, message: "Copy created, paused. Review it, then click Paused to start it." };
}

/** Archives a tracker (its runs and report data stay); it can be restored from the database. */
export async function deleteTrackerAction(trackerId: string): Promise<R<{ message: string }>> {
  if (!uuid.safeParse(trackerId).success) return { ok: false, error: "Unknown tracker." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { data: open } = await ctx.admin.from("aiv_snapshots").select("id").eq("tracker_id", trackerId).is("finished_at", null).limit(1).maybeSingle();
  if (open) return { ok: false, error: "This tracker is running. Wait for the run to finish, then delete it." };
  const { error } = await ctx.admin.from("aiv_trackers").update({ deleted_at: new Date().toISOString(), status: "paused", next_run_at: null }).eq("id", trackerId).eq("brand_id", ctx.brand.id);
  if (error) return fail(error);
  revalidatePath(PATH);
  return { ok: true, message: "Tracker deleted. Its past runs stay in the report." };
}

/**
 * Retry failed: puts the answers that failed back in the queue of the same run, reopens it and starts a worker. Answers that a person stopped
 * are not brought back. The price is the failed answers times the price of one answer on their engine.
 */
export async function retryFailedAction(snapshotId: string): Promise<R<{ message: string }>> {
  if (!uuid.safeParse(snapshotId).success) return { ok: false, error: "Unknown run." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { admin, client } = ctx;
  try {
    const { data: snap } = await admin.from("aiv_snapshots").select("id").eq("id", snapshotId).eq("client_id", client.id).maybeSingle();
    if (!snap) return { ok: false, error: "That run no longer exists." };
    const { data: bad } = await admin.from("aiv_jobs").select("id, engine, last_error").eq("snapshot_id", snapshotId).eq("kind", "tracker_answer").in("status", ["dead", "failed"]).limit(5000);
    const ids = (bad ?? []).filter((j) => !/^Stopped by /.test(j.last_error ?? "")).map((j) => j.id as string);
    if (!ids.length) return { ok: false, error: "No failed answers to retry in this run." };
    const price = (bad ?? []).filter((j) => ids.includes(j.id as string)).reduce((s, j) => s + (ctx.engines.find((e) => e.key === j.engine)?.price ?? 0), 0);
    const block = budgetBlock(ctx.budget, price);
    if (block) return { ok: false, error: block };
    const now = new Date().toISOString();
    for (let i = 0; i < ids.length; i += 500) {
      await admin.from("aiv_jobs").update({ status: "queued", attempts: 0, run_after: now, last_error: null, finished_at: null }).in("id", ids.slice(i, i + 500));
    }
    await admin.from("aiv_snapshots").update({ finished_at: null }).eq("id", snapshotId);
    kick(snapshotId);
    revalidatePath(PATH);
    return { ok: true, message: `${ids.length.toLocaleString("en-US")} failed answer${ids.length === 1 ? "" : "s"} queued again, about ${usd(price)}.` };
  } catch (e) { return fail(e); }
}

const lastContinue = new Map<string, number>();

/**
 * Continue run: does now what the sweep would do at the next tick for this one run. Answers whose worker was cut off go back to the queue,
 * a worker is started, and the answer says what was done. At most once a minute for each run. It asks for no new approval, because it stays inside the tries each answer is allowed.
 */
export async function continueRunAction(snapshotId: string): Promise<R<{ message: string }>> {
  if (!uuid.safeParse(snapshotId).success) return { ok: false, error: "Unknown run." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  const { admin, client } = ctx;
  try {
    const { data: snap } = await admin.from("aiv_snapshots").select("id, finished_at").eq("id", snapshotId).eq("client_id", client.id).maybeSingle();
    if (!snap) return { ok: false, error: "That run no longer exists." };
    if (snap.finished_at) return { ok: false, error: "This run has just finished." };
    const last = lastContinue.get(snapshotId) ?? 0;
    if (Date.now() - last < 60_000) return { ok: false, error: "Continue run was used a moment ago. Try again in a minute." };
    lastContinue.set(snapshotId, Date.now());
    const back = Number((await admin.rpc("aiv_requeue_stuck", { p_margin_seconds: 0 })).data ?? 0);
    const { count: due } = await admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", snapshotId).eq("status", "queued").lte("run_after", new Date().toISOString());
    const { data: dfs } = await admin.from("aiv_jobs").select("created_at").eq("snapshot_id", snapshotId).in("kind", ["serp_post", "serp_collect"]).in("status", ["queued", "running"]).order("created_at").limit(1);
    const { count: out } = await admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", snapshotId).in("kind", ["serp_post", "serp_collect"]).in("status", ["queued", "running"]);
    await closeSnapshots(admin, [snapshotId]);
    kick(snapshotId);
    revalidatePath(PATH);
    const n = back + (due ?? 0);
    if (n > 0) return { ok: true, message: `${n.toLocaleString("en-US")} answer${n === 1 ? " was" : "s were"} put back to work.` };
    if ((out ?? 0) > 0 && dfs?.[0]) {
      const mins = Math.max(1, Math.round((Date.now() - new Date(dfs[0].created_at).getTime()) / 60_000));
      return { ok: true, message: `Nothing to restart. ${out} search${out === 1 ? " is" : "es are"} with DataForSEO, the oldest sent ${mins} minute${mins === 1 ? "" : "s"} ago.` };
    }
    return { ok: true, message: "Nothing to restart. Answers still waiting are in a provider's rate limit wait and will go on by themselves." };
  } catch (e) { return fail(e); }
}
