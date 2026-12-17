/**
 * Which answers a rerun asks again, on the same run (pure, so the action and the tests share one rule).
 * "failed" mode: answers that failed or were never run (no job, or a job that ended without an answer).
 * "all" mode: every prompt on the chosen engines again; a stored answer is replaced when the new one comes back.
 * Answers still waiting or being asked are left alone in both modes, so nothing is paid for twice.
 */
export type RerunMode = "failed" | "all";
export interface PlanJob { id: string; prompt_id: string; engine: string; status: "queued" | "running" | "done" | "failed" | "dead" }
export interface RerunPlan {
  /** jobs put back in the queue, and whether each replaces a stored answer */
  requeue: { id: string; replace: boolean }[];
  /** prompt and engine pairs with no job yet */
  create: { prompt_id: string; engine: string }[];
  /** pairs left as they are: still waiting, or already answered in "failed" mode */
  kept: number;
}

export function planRerun(o: { prompts: string[]; engines: string[]; jobs: PlanJob[]; answered: Set<string>; mode: RerunMode }): RerunPlan {
  const byPair = new Map<string, PlanJob>();
  for (const j of o.jobs) {
    const k = `${j.prompt_id}:${j.engine}`;
    const had = byPair.get(k);
    // two jobs for one pair (an older rerun): the waiting or newest-looking one decides
    if (!had || j.status === "queued" || j.status === "running") byPair.set(k, j);
  }
  const plan: RerunPlan = { requeue: [], create: [], kept: 0 };
  for (const p of [...new Set(o.prompts)]) for (const e of [...new Set(o.engines)]) {
    const k = `${p}:${e}`;
    const j = byPair.get(k);
    if (!j) { plan.create.push({ prompt_id: p, engine: e }); continue; }
    if (j.status === "queued" || j.status === "running") { plan.kept++; continue; }
    const has = o.answered.has(k);
    if (o.mode === "failed") {
      if (j.status === "done" && has) plan.kept++;
      else plan.requeue.push({ id: j.id, replace: false });
    } else {
      plan.requeue.push({ id: j.id, replace: has });
    }
  }
  return plan;
}

/** "Same engines as last run": the engines the run asked, in the tracker's order. */
export function enginesOfRun(trackerEngines: string[], jobs: { engine: string }[]): string[] {
  const used = new Set(jobs.map((j) => j.engine));
  return trackerEngines.filter((e) => used.has(e));
}
