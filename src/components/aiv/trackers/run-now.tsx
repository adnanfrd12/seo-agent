"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { runTrackerAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { usd } from "@/lib/aiv/engines";
import { useToast } from "../dialog";
import { RunLine } from "./run-progress";

/** Run now on a tracker's own page: one run at once, without moving the schedule. While a run is going it shows its progress instead. */
export function RunNow({ trackerId, costPerRun, running, prompts, answers, checkPer, scheduleText }: { trackerId: string; costPerRun: number; running: { snapshotId: string; done: number; total: number } | null; prompts: number; answers?: number; checkPer?: number; scheduleText: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const go = () => start(async () => {
    const r = await runTrackerAction(trackerId).catch(() => null);
    toast(r ? (r.ok ? r.message : r.error) : "Could not start the run. Try again.");
    router.refresh();
  });
  return (
    <div className="aiv-card" style={{ marginBottom: 14, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 260px" }}><b>Schedule:</b> {scheduleText}. Run now starts one run at once and leaves the schedule as it is.
        {checkPer != null && answers ? <><br /><b>Sentiment:</b> on for every answer, about {usd(answers * checkPer)} of this run ({answers.toLocaleString("en-US")} answers × {usd(checkPer)}), already in the price. The same check finds the brands and their positions.</> : null}</span>
      {running
        ? <div style={{ flex: "1 1 320px" }}><RunLine snapshotId={running.snapshotId} canEdit start={{ done: running.done, total: running.total }} /></div>
        : <button type="button" className="aiv-btn pri sm" disabled={busy || !prompts} onClick={go}>{busy ? "Starting" : "Run now"} <small>{usd(costPerRun)}</small></button>}
    </div>
  );
}
