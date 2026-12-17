import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Shared pieces of the job engine, kept apart from jobs.ts so job handlers in other files can use them. */
export type Job = {
  id: string; client_id: string; brand_id: string | null; kind: string; payload: Record<string, unknown>;
  tracker_id: string | null; snapshot_id: string | null; engine: string | null; attempts: number; max_attempts: number;
};
export type Outcome = { cost: number };
/** `run.deadline`: the time (ms since epoch) by which the worker that runs the job must be done; handlers keep their paid calls inside it. */
export type Handler = (admin: SupabaseClient, job: Job, run?: { deadline: number }) => Promise<Outcome>;

/** Ends a job as failed with no retry (budget reached, paused, disconnected, nothing to do). */
export class Blocked extends Error {}

export interface NewJob {
  client_id: string; brand_id?: string | null; kind: string; payload?: Record<string, unknown>;
  engine?: string | null; idempotency_key: string; max_attempts?: number; timeout_seconds?: number; run_after?: string;
}

/** Queues jobs; a job whose idempotency key already exists is left as it is (so a double click never doubles work). */
export async function enqueue(admin: SupabaseClient, jobs: NewJob[]): Promise<number> {
  if (!jobs.length) return 0;
  let added = 0;
  for (let i = 0; i < jobs.length; i += 200) {
    const part = jobs.slice(i, i + 200).map((j) => ({ payload: {}, ...j }));
    const { data, error } = await admin.from("aiv_jobs").upsert(part, { onConflict: "idempotency_key", ignoreDuplicates: true }).select("id");
    if (error) throw new Error(`Couldn't queue the work: ${error.message}`);
    added += data?.length ?? 0;
  }
  return added;
}
