/**
 * The one state of an open run (brief "Runs never stuck", Part 6 rule 5): the same words for every tracker.
 * Pure, so the three modules and the tests use the same rules. States are checked in order; the first that fits wins.
 */
export type RunStateKey = "ending" | "stopped" | "finishing" | "starting" | "running" | "provider" | "stuck";

export interface RunStateInput {
  total: number; done: number;
  /** ms since epoch */
  now: number; startedAt: number; retriedAt?: number | null;
  /** when the newest row became final, null when none has */
  lastProgressAt: number | null;
  /** a person stopped it, or its time limit passed, and it waits for rows already paid for */
  ending?: "person" | "time_limit" | null;
  /** the clock has not ticked for 5 intervals, or an admin paused background work */
  backgroundStopped?: boolean;
  /** rows that have a wait explaining them: a rate limit wait still ahead, a DataForSEO task inside its waiting time */
  explainedWaiting?: boolean;
  /** rows already paid for that have not come back (only meaningful while ending) */
  paidOut?: number;
  quietMinutes?: number;
  noun?: string;
}

export interface RunState { key: RunStateKey; tone: "accent" | "warn"; label: string; quiet: boolean }

export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"}`;
}

export function runState(i: RunStateInput): RunState {
  const noun = i.noun ?? "answers";
  const count = `${i.done.toLocaleString("en-US")} of ${i.total.toLocaleString("en-US")} ${noun} done`;
  const since = Math.max(i.startedAt, i.retriedAt ?? 0, i.lastProgressAt ?? 0);
  const quiet = i.now - since > (i.quietMinutes ?? 15) * 60_000;
  const last = i.lastProgressAt != null ? `last result ${ageText(i.now - i.lastProgressAt)} ago` : null;
  if (i.ending) {
    const why = i.ending === "person" ? "Stopping" : "Closing at the time limit";
    return { key: "ending", tone: "warn", quiet, label: `${why} · waiting for ${(i.paidOut ?? 0).toLocaleString("en-US")} ${noun} already paid for` };
  }
  if (i.backgroundStopped) return { key: "stopped", tone: "warn", quiet, label: `Background work has stopped · ${count}` };
  const waiting = Math.max(0, i.total - i.done);
  if (waiting === 0 && !quiet) return { key: "finishing", tone: "accent", quiet, label: `Finishing · ${count}` };
  if (i.done === 0 && !quiet) return { key: "starting", tone: "accent", quiet, label: `Starting · ${count}` };
  if (!quiet) return { key: "running", tone: "accent", quiet, label: `Running · ${count}${last ? ` · ${last}` : ""}` };
  if (waiting > 0 && i.explainedWaiting) return { key: "provider", tone: "accent", quiet, label: `Waiting for a provider · ${count}` };
  return { key: "stuck", tone: "warn", quiet, label: `Not moving · ${count}${last ? ` · ${last}` : ` · started ${ageText(i.now - i.startedAt)} ago`}` };
}
