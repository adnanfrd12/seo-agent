"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState, useTransition } from "react";
import { runTrackerAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { usd } from "@/lib/aiv/engines";
import { useToast } from "./dialog";
import { RunLine } from "./trackers/run-progress";

export interface OpsTracker { id: string; name: string; prompts: number; costPerRun: number; last: string | null; next: string | null; days: number | null; status: "active" | "paused"; running: { snapshotId: string; done: number; total: number } | null }

/**
 * The slim row at the very top of every tracker page (brief section 7): where you are on the left (and the
 * tracker picker on the report pages); on the right the last and next run, connected engines, dollars spent this
 * month and the Run tracker button with its cost. While a run is going it shows live progress instead.
 */
export function OpsBar({ screen, trackers, current, picker, connected, total, spent, budget, canRun }: {
  screen: string; trackers: OpsTracker[]; current?: string | null; picker?: boolean; connected: number; total: number; spent: number; budget: number | null; canRun: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const [busy, start] = useTransition();
  const t = trackers.find((x) => x.id === current) ?? trackers.find((x) => x.status === "active") ?? trackers[0] ?? null;
  // runs started here, and live numbers polled for any run (including ones already going when the page loaded)
  const [started, setStarted] = useState<Record<string, string>>({});
  const [live, setLive] = useState<Record<string, { done: number; total: number } | "done">>({});
  const runs: Record<string, { done: number; total: number; tracker: string }> = {};
  for (const x of trackers) if (x.running && live[x.running.snapshotId] !== "done") runs[x.running.snapshotId] = { done: x.running.done, total: x.running.total, tracker: x.id };
  for (const [sid, tid] of Object.entries(started)) if (live[sid] !== "done") runs[sid] = { done: 0, total: 0, tracker: tid };
  for (const sid of Object.keys(runs)) { const l = live[sid]; if (l && l !== "done") runs[sid] = { ...runs[sid], ...l }; }

  const finish = useCallback((sid: string, x: { done: number; failed: number; cost: number }) => {
    setLive((m) => ({ ...m, [sid]: "done" }));
    toast(`Run finished: ${(x.done - x.failed).toLocaleString("en-US")} answers${x.failed ? `, ${x.failed} failed` : ""}, ${usd(x.cost)} spent.`);
  }, [toast]);

  const active = Object.entries(runs)[0];
  const left = budget == null ? null : Math.max(0, budget - spent);

  const run = () => {
    if (!t) return;
    start(async () => {
      const r = await runTrackerAction(t.id);
      if (!r.ok) { toast(r.error); return; }
      setStarted((m) => ({ ...m, [r.snapshotId]: t.id }));
      toast(r.message);
      router.refresh();
    });
  };
  const pick = (id: string) => {
    const q = new URLSearchParams(params.toString());
    q.set("tracker", id);
    router.replace(`${path}?${q.toString()}`, { scroll: false });
  };

  return (
    <div className="aiv-ops">
      <span className="bc">AI Visibility / <b>{screen}</b></span>
      {picker && trackers.length > 1 && (
        <select className="aiv-dd" value={t?.id ?? ""} onChange={(e) => pick(e.target.value)} aria-label="Tracker">
          {trackers.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.prompts}</option>)}
        </select>
      )}
      <span className="r">
        {active ? (
          <RunLine key={active[0]} snapshotId={active[0]} canEdit={canRun} start={active[1]} onFinish={(x) => finish(active[0], x)} />
        ) : (
          <>
            <span className="m">Last run <b>{t?.last ?? "not yet"}</b></span>
            <span className="m">Next <b>{!t ? "none" : t.status === "paused" ? "paused" : t.days ? (t.next ?? "at the next tick") : "manual"}</b></span>
          </>
        )}
        <Link href="/ai-visibility/runs" className="aiv-btn sm" style={{ textDecoration: "none" }}>
          <span className={`aiv-dot${connected ? "" : " off"}`} />{connected} of {total} connected
        </Link>
        <span className="m">Spent this month <b className="tnum">{usd(spent)}</b>{budget != null && <> of {usd(budget)} · <b className="tnum">{usd(left)}</b> left</>}</span>
        {canRun && t && (
          <button type="button" className="aiv-btn sm pri" onClick={run} disabled={busy || !!active || !t.prompts}>
            {active ? "Running…" : busy ? "Starting…" : <>Run tracker <small>about {usd(t.costPerRun)}</small></>}
          </button>
        )}
      </span>
    </div>
  );
}
