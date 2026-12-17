import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { closeSnapshots } from "@/lib/aiv/jobs";
import { closeRunIfDone, repairOrtRun } from "@/lib/ort/runs";
import { pump, settle } from "@/lib/rank-tracker/engine";

/**
 * The shared sweep (brief "Runs never stuck", Part 3). Called on every tick for every open run of the three trackers.
 * A run ends by itself: at its time limit, after a person stops it, or when every row is final. The sweep also repairs idle rows,
 * and when it keeps failing on a run it closes that run bare, so one broken close can never leave a run open for ever.
 */
export type Mod = "aiv" | "ort" | "gmb";
type Cause = "person" | "time_limit";

const num = (name: string, d: number) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : d; };
export const LIMITS = {
  RUN_MAX_MINUTES: num("RUN_MAX_MINUTES", 360), ROW_IDLE_MINUTES: num("ROW_IDLE_MINUTES", 3), RUN_QUIET_MINUTES: num("RUN_QUIET_MINUTES", 15),
  RUN_ALERT_MINUTES: num("RUN_ALERT_MINUTES", 30), END_WAIT_MINUTES: num("END_WAIT_MINUTES", 10),
};
export const REASON = {
  timeLimit: "The run ran out of time", stopped: (who: string) => `Stopped by ${who}`, beforeAnswer: "Stopped before the answer came back",
  notStarted: "The run did not start", noResult: "no result from DataForSEO",
};

interface OpenRun { id: string; startedAt: number; deadlineAt: number; endingCause: Cause | null; endingAt: number | null; endingBy: string | null; fails: number }
interface Counts { total: number; waiting: number; paidOut: number; lastFinalAt: number | null }
interface Adapter {
  mod: Mod; table: string;
  loadOpen(admin: SupabaseClient, limit: number): Promise<OpenRun[]>;
  counts(admin: SupabaseClient, id: string): Promise<Counts>;
  /** unpaid: rows with no paid call out. all: every waiting row, used when the run closes. Returns how many were ended. */
  endRows(admin: SupabaseClient, id: string, reason: string, mode: "unpaid" | "all"): Promise<number>;
  /** the module's own repair of rows with nothing working on them. Returns how many were touched. */
  repairIdle(admin: SupabaseClient, id: string): Promise<number>;
  close(admin: SupabaseClient, id: string, cause: Cause | "finished"): Promise<void>;
  bareClose(admin: SupabaseClient, id: string, cause: Cause | "finished"): Promise<void>;
}

const ms = (v: unknown, d: number) => (v ? new Date(v as string).getTime() : d);
const iso = (t = Date.now()) => new Date(t).toISOString();
const deadlineOf = (r: { started_at: string | null; created_at?: string | null; deadline_at: string | null }) =>
  r.deadline_at ? new Date(r.deadline_at).getTime() : ms(r.started_at ?? r.created_at, Date.now()) + LIMITS.RUN_MAX_MINUTES * 60_000;
const mapOpen = (r: Record<string, unknown>): OpenRun => ({
  id: r.id as string, startedAt: ms(r.started_at ?? r.created_at, Date.now()), deadlineAt: deadlineOf(r as never), endingCause: (r.ending_cause as Cause | null) ?? null,
  endingAt: r.ending_at ? ms(r.ending_at, 0) : null, endingBy: (r.ending_by as string | null) ?? null, fails: Number(r.sweep_fail_count ?? 0),
});
const COLS = "id, started_at, created_at, deadline_at, ending_cause, ending_at, ending_by, sweep_fail_count";

/* ----------------------------------------------------------------- AI Visibility */
const aiv: Adapter = {
  mod: "aiv", table: "aiv_snapshots",
  async loadOpen(admin, limit) {
    const { data } = await admin.from("aiv_snapshots").select(COLS.replace("created_at, ", "")).is("finished_at", null).order("last_swept_at", { ascending: true, nullsFirst: true }).limit(limit);
    return (data ?? []).map((r) => mapOpen(r as never));
  },
  async counts(admin, id) {
    const c = async (st: string[]) => (await admin.from("aiv_jobs").select("id", { count: "exact", head: true }).eq("snapshot_id", id).in("status", st)).count ?? 0;
    const [total, waiting, running, last] = await Promise.all([
      c(["queued", "running", "done", "failed", "dead"]), c(["queued", "running"]), c(["running"]),
      admin.from("aiv_jobs").select("finished_at").eq("snapshot_id", id).in("status", ["done", "failed", "dead"]).not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1),
    ]);
    return { total, waiting, paidOut: running, lastFinalAt: last.data?.[0]?.finished_at ? ms(last.data[0].finished_at, 0) : null };
  },
  async endRows(admin, id, reason, mode) {
    if (mode === "all") {
      // a paid answer that was stored but whose job never got to say so is kept as done, not ended as failed
      const { data: running } = await admin.from("aiv_jobs").select("id, engine, payload").eq("snapshot_id", id).eq("kind", "tracker_answer").eq("status", "running").limit(1000);
      const stored: string[] = [];
      for (const j of running ?? []) {
        const p = (j.payload ?? {}) as { prompt_id?: string; batch_id?: string };
        if (!p.prompt_id || !p.batch_id || !j.engine) continue;
        const { data: row } = await admin.from("aiv_runs").select("id").eq("prompt_id", p.prompt_id).eq("engine", j.engine).eq("batch_id", p.batch_id).maybeSingle();
        if (row) stored.push(j.id as string);
      }
      if (stored.length) await admin.from("aiv_jobs").update({ status: "done", last_error: null, finished_at: iso(), locked_at: null, locked_by: null }).in("id", stored).eq("status", "running");
    }
    const { data } = await admin.from("aiv_jobs").update({ status: "failed", last_error: reason, finished_at: iso() }).eq("snapshot_id", id).in("status", mode === "all" ? ["queued", "running"] : ["queued"]).select("id");
    return data?.length ?? 0;
  },
  // aiv_requeue_stuck (every tick) already puts cut-off jobs back, counting a try, and the queue ends a job that used its tries
  async repairIdle() { return 0; },
  async close(admin, id) { await closeSnapshots(admin, [id]); },
  async bareClose(admin, id) {
    const { data: prog } = await admin.rpc("aiv_snapshot_progress", { p_snapshot: id });
    const p = (Array.isArray(prog) ? prog[0] : prog) as { done: number; failed: number; dead: number } | null;
    await admin.from("aiv_snapshots").update({ answers: p?.done ?? 0, failed: (p?.failed ?? 0) + (p?.dead ?? 0), finished_at: iso() }).eq("id", id).is("finished_at", null);
  },
};

/* ----------------------------------------------------------------- Organic Rank Tracker */
const WAITING_ORT = ["pending", "posting", "posted", "suspicious"];
const ort: Adapter = {
  mod: "ort", table: "ort_runs",
  async loadOpen(admin, limit) {
    const { data } = await admin.from("ort_runs").select(COLS).in("status", ["queued", "running"]).order("last_swept_at", { ascending: true, nullsFirst: true }).limit(limit);
    return (data ?? []).map((r) => mapOpen(r as never));
  },
  async counts(admin, id) {
    const c = async (st: string[]) => (await admin.from("ort_checks").select("id", { count: "exact", head: true }).eq("run_id", id).in("status", st)).count ?? 0;
    const tenAgo = iso(Date.now() - 10 * 60_000);
    const [total, waiting, posted, posting, last] = await Promise.all([
      c(["pending", "posting", "posted", "suspicious", "ok", "failed", "carried"]), c(WAITING_ORT), c(["posted"]),
      admin.from("ort_checks").select("id", { count: "exact", head: true }).eq("run_id", id).eq("status", "posting").gt("updated_at", tenAgo),
      admin.from("ort_checks").select("updated_at").eq("run_id", id).in("status", ["ok", "failed", "carried"]).order("updated_at", { ascending: false }).limit(1),
    ]);
    return { total, waiting, paidOut: posted + (posting.count ?? 0), lastFinalAt: last.data?.[0]?.updated_at ? ms(last.data[0].updated_at, 0) : null };
  },
  async endRows(admin, id, reason, mode) {
    const tenAgo = iso(Date.now() - 10 * 60_000);
    const unpaid = await admin.from("ort_checks").update({ status: "failed", error: reason }).eq("run_id", id).in("status", ["pending", "suspicious"]).select("id");
    const stale = await admin.from("ort_checks").update({ status: "failed", error: reason }).eq("run_id", id).eq("status", "posting").lt("updated_at", tenAgo).select("id");
    let n = (unpaid.data?.length ?? 0) + (stale.data?.length ?? 0);
    if (mode === "all") {
      const rest = await admin.from("ort_checks").update({ status: "failed", error: reason === REASON.timeLimit ? REASON.noResult : reason }).eq("run_id", id).in("status", ["posting", "posted"]).select("id");
      n += rest.data?.length ?? 0;
    }
    return n;
  },
  // a check in "posting" is idle after 10 minutes and a posted check after 20: the module adopts, collects or buys the live fallback
  async repairIdle(admin, id) { return repairOrtRun(admin, id); },
  async close(admin, id, cause) {
    await closeRunIfDone(admin, id);
    if (cause === "person") await admin.from("ort_runs").update({ status: "cancelled" }).eq("id", id).not("finished_at", "is", null).eq("status", "failed");
  },
  async bareClose(admin, id, cause) {
    const rows: { status: string; cost: number | null }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await admin.from("ort_checks").select("status, cost").eq("run_id", id).range(from, from + 999);
      rows.push(...((data ?? []) as never[]));
      if (!data || data.length < 1000) break;
    }
    const failed = rows.filter((r) => r.status === "failed").length, okc = rows.filter((r) => r.status === "ok" || r.status === "carried").length;
    const cost = rows.reduce((a, r) => a + Number(r.cost ?? 0), 0);
    await admin.from("ort_runs").update({ status: cause === "person" ? "cancelled" : okc === 0 ? "failed" : "done", checks_done: okc, checks_failed: failed, cost, finished_at: iso() }).eq("id", id).in("status", ["queued", "running"]);
  },
};

/* ----------------------------------------------------------------- GMB Rank Tracker */
// 'posting' = claimed by one worker and being sent: it may already be paid for, so it counts as out, like 'posted'
const WAITING_GMB = ["pending", "posting", "posted"];
const gmb: Adapter = {
  mod: "gmb", table: "rt_runs",
  async loadOpen(admin, limit) {
    const { data } = await admin.from("rt_runs").select(COLS).in("status", ["queued", "running"]).order("last_swept_at", { ascending: true, nullsFirst: true }).limit(limit);
    return (data ?? []).map((r) => mapOpen(r as never));
  },
  async counts(admin, id) {
    const c = async (st: string[]) => (await admin.from("rt_tasks").select("id", { count: "exact", head: true }).eq("run_id", id).in("status", st)).count ?? 0;
    const [total, waiting, out, last] = await Promise.all([
      c([...WAITING_GMB, "done", "failed"]), c(WAITING_GMB), c(["posting", "posted"]),
      admin.from("rt_tasks").select("updated_at").eq("run_id", id).in("status", ["done", "failed"]).order("updated_at", { ascending: false }).limit(1),
    ]);
    return { total, waiting, paidOut: out, lastFinalAt: last.data?.[0]?.updated_at ? ms(last.data[0].updated_at, 0) : null };
  },
  async endRows(admin, id, reason, mode) {
    const { data } = await admin.from("rt_tasks").update({ status: "failed", error: reason }).eq("run_id", id).in("status", mode === "all" ? WAITING_GMB : ["pending"]).select("id");
    return data?.length ?? 0;
  },
  // the module's own advance posts waiting searches, repairs cut-off posts and collects the posted ones whose answer is ready
  async repairIdle(admin, id) {
    const idle = iso(Date.now() - LIMITS.ROW_IDLE_MINUTES * 60_000);
    const { count } = await admin.from("rt_tasks").select("id", { count: "exact", head: true }).eq("run_id", id).in("status", WAITING_GMB).lt("updated_at", idle);
    if (!count) return 0;
    await pump(admin, id, 15_000).catch(() => undefined);
    return count;
  },
  async close(admin, id, cause) {
    await settle(admin, id);
    if (cause === "person") await admin.from("rt_runs").update({ status: "cancelled" }).eq("id", id).in("status", ["complete", "partial", "failed"]);
  },
  async bareClose(admin, id, cause) {
    const c = async (st: string) => (await admin.from("rt_tasks").select("id", { count: "exact", head: true }).eq("run_id", id).eq("status", st)).count ?? 0;
    const [done, failed] = await Promise.all([c("done"), c("failed")]);
    // the same rule as a normal close: failed when more than half of the searches failed
    const outcome = done === 0 || failed > (done + failed) / 2 ? "failed" : failed > 0 ? "partial" : "complete";
    await admin.from("rt_runs").update({ status: cause === "person" ? "cancelled" : outcome, done, failed, finished_at: iso(), error: done === 0 ? "Every search failed." : outcome === "failed" ? `${failed} of ${done + failed} searches failed.` : null }).eq("id", id).in("status", ["queued", "running"]);
  },
};

export const ADAPTERS: Record<Mod, Adapter> = { aiv, ort, gmb };

/* ----------------------------------------------------------------- the sweep */
async function note(admin: SupabaseClient, a: Adapter, id: string, text: string) {
  console.log(JSON.stringify({ at: "run-sweep", module: a.mod, run: id, text }));
  const { data } = await admin.from(a.table).select("sweep_log").eq("id", id).maybeSingle();
  const log = ([...((data?.sweep_log as { at: string; text: string }[]) ?? []), { at: iso(), text }]).slice(-30);
  await admin.from(a.table).update({ sweep_log: log }).eq("id", id);
}

async function sweepRun(admin: SupabaseClient, a: Adapter, run: OpenRun, now: number): Promise<string | null> {
  const stamp: Record<string, unknown> = { last_swept_at: iso(now) };
  let did: string | null = null;
  let cause: Cause | null = run.endingCause;
  let endingAt = run.endingAt;
  // the time limit: mark it as ending and end every row that has no paid call out
  if (!cause && now >= run.deadlineAt) {
    const { data: m } = await admin.from(a.table).update({ ending_cause: "time_limit", ending_at: iso(now) }).eq("id", run.id).is("ending_cause", null).select("id");
    if (m?.length) { cause = "time_limit"; endingAt = now; const n = await a.endRows(admin, run.id, REASON.timeLimit, "unpaid"); did = `ended at the time limit, ${n} row${n === 1 ? "" : "s"} ended`; }
  }
  const c = await a.counts(admin, run.id);
  if (c.lastFinalAt) stamp.last_progress_at = iso(c.lastFinalAt);
  if (cause) {
    const waited = endingAt != null && now - endingAt > LIMITS.END_WAIT_MINUTES * 60_000;
    if (c.paidOut === 0 || waited) {
      const reason = cause === "person" ? REASON.beforeAnswer : REASON.timeLimit;
      const n = await a.endRows(admin, run.id, reason, "all");
      await a.close(admin, run.id, cause);
      await admin.from(a.table).update({ ended_how: cause }).eq("id", run.id).is("ended_how", null);
      did = `closed after ${cause === "person" ? "a stop" : "the time limit"}${n ? `, ${n} row${n === 1 ? "" : "s"} ended` : ""}`;
    }
  } else {
    const idle = await a.repairIdle(admin, run.id);
    if (idle) did = `put ${idle} row${idle === 1 ? "" : "s"} back to work`;
    const after = idle ? await a.counts(admin, run.id) : c;
    if (after.waiting === 0 && after.total > 0) {
      await a.close(admin, run.id, "finished");
      await admin.from(a.table).update({ ended_how: "finished" }).eq("id", run.id).is("ended_how", null);
      did = "closed, every row is final";
    }
  }
  stamp.sweep_fail_count = 0;
  await admin.from(a.table).update(stamp).eq("id", run.id);
  return did;
}

/** The sweep for all open runs of all three trackers: oldest-swept first, at most 200 a tick and 20 seconds of work. One bad run never blocks the others. */
export async function sweepRuns(admin: SupabaseClient, budgetMs = 20_000) {
  const until = Date.now() + budgetMs;
  const out = { swept: 0, changed: 0, failed: 0 };
  for (const a of Object.values(ADAPTERS)) {
    let runs: OpenRun[] = [];
    try { runs = await a.loadOpen(admin, 200); } catch (e) { console.error("run-sweep load", a.mod, e instanceof Error ? e.message : e); continue; }
    for (const run of runs) {
      if (Date.now() > until) return out;
      const now = Date.now();
      try {
        const did = await sweepRun(admin, a, run, now);
        out.swept++;
        if (did) { out.changed++; await note(admin, a, run.id, did); }
      } catch (e) {
        out.failed++;
        const msg = e instanceof Error ? e.message : String(e);
        console.error("run-sweep", a.mod, run.id, msg);
        const fails = run.fails + 1;
        await admin.from(a.table).update({ sweep_fail_count: fails, last_swept_at: iso() }).eq("id", run.id);
        // the bare close: it cannot fail for the same reason the normal close did
        if (fails >= 3 && (now >= run.deadlineAt || run.endingCause)) {
          try {
            await a.endRows(admin, run.id, REASON.timeLimit, "all");
            await a.bareClose(admin, run.id, run.endingCause ?? "time_limit");
            await admin.from(a.table).update({ ended_how: "error" }).eq("id", run.id);
            await note(admin, a, run.id, `bare close after ${fails} failed sweeps: ${msg.slice(0, 160)}`);
          } catch (e2) { console.error("run-sweep bare close", a.mod, run.id, e2 instanceof Error ? e2.message : e2); }
        }
      }
    }
  }
  return out;
}

/**
 * Reopens a closed or ending run for a retry. Every field the sweep reads is reset in the same update, so the sweep does not
 * end the reopened run at its old time limit or for its old stop: a fresh deadline, no ending cause, no failed sweeps.
 */
export async function reopenRun(admin: SupabaseClient, mod: Mod, runId: string, extra: Record<string, unknown> = {}) {
  const now = Date.now();
  return admin.from(ADAPTERS[mod].table).update({
    ...extra, finished_at: null, deadline_at: iso(now + LIMITS.RUN_MAX_MINUTES * 60_000), retried_at: iso(now),
    ending_cause: null, ending_at: null, ending_by: null, ended_how: null, sweep_fail_count: 0, last_swept_at: null,
  }).eq("id", runId);
}

/**
 * Stop run (Part 5 rule 1): one conditional update marks the run as ending, then every row with no paid call out is ended, with the person's name.
 * A press on a run that is already ending, or just closed, changes nothing. Rows already paid for are kept; the sweep closes the run when they are in.
 */
export async function stopRun(admin: SupabaseClient, mod: Mod, runId: string, who: { id: string | null; name: string }): Promise<{ ok: boolean; message: string; ended: number; waiting: number }> {
  const a = ADAPTERS[mod];
  const { data: m, error: e0 } = await admin.from(a.table).update({ ending_cause: "person", ending_at: iso(), ending_by: who.id }).eq("id", runId).is("ending_cause", null).select("id");
  if (e0) return { ok: false, message: "legacy", ended: 0, waiting: 0 }; // the migration is not applied yet: the caller uses its older stop
  if (!m?.length) {
    const { data: r } = await admin.from(a.table).select("ending_cause").eq("id", runId).maybeSingle();
    return { ok: false, message: r?.ending_cause ? "This run is already stopping." : "This run has just finished.", ended: 0, waiting: 0 };
  }
  const ended = await a.endRows(admin, runId, REASON.stopped(who.name), "unpaid");
  const c = await a.counts(admin, runId);
  if (c.paidOut === 0) {
    await a.endRows(admin, runId, REASON.beforeAnswer, "all");
    await a.close(admin, runId, "person");
    await admin.from(a.table).update({ ended_how: "person" }).eq("id", runId).is("ended_how", null);
  }
  await note(admin, a, runId, `stopped by ${who.name}, ${ended} row${ended === 1 ? "" : "s"} ended`);
  return { ok: true, message: "", ended, waiting: c.paidOut };
}
