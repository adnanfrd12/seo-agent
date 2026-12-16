"use client";

import { useTransition } from "react";
import Link from "next/link";
import { retryFailedAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { usd } from "@/lib/aiv/engines";
import { useToast } from "../dialog";

export interface RunBannerData {
  snapshotId: string; total: number; answers: number; failed: number; open: boolean;
  /** one line per engine that failed: its name, how many, and the main reason */
  reasons: { engine: string; count: number; reason: string }[];
  retryPrice: number;
}

/** Under the report header when the latest run did not collect everything: how much was collected, what failed and why, and Retry failed with its price. */
export function RunBanner({ d, canEdit }: { d: RunBannerData; canEdit: boolean }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  if (d.failed <= 0 || d.open) return null;
  const share = d.total ? Math.round((d.answers / d.total) * 100) : 0;
  const failedRun = d.answers < d.total / 2;
  const retry = () => start(async () => { const r = await retryFailedAction(d.snapshotId); toast(r.ok ? r.message : r.error); });
  return (
    <div className="aiv-card" role="status" style={{ marginTop: 14, borderLeft: `4px solid ${failedRun ? "var(--aiv-neg, #dc2626)" : "var(--aiv-warn, #d97706)"}` }}>
      <b>{failedRun ? "The latest run mostly failed" : "The latest run is partial"}.</b>{" "}
      {share}% of the expected answers were collected ({d.answers.toLocaleString("en-US")} of {d.total.toLocaleString("en-US")}); {d.failed.toLocaleString("en-US")} failed.
      <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
        {d.reasons.map((r) => <li key={r.engine}><b>{r.engine}</b> ({r.count.toLocaleString("en-US")}): {r.reason}</li>)}
      </ul>
      <div style={{ marginTop: 8, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {canEdit && <button type="button" className="aiv-btn pri sm" disabled={pending} onClick={retry}>{pending ? "Queuing..." : "Retry failed"}{d.retryPrice ? <span className="sub"> about {usd(d.retryPrice)}</span> : null}</button>}
        <Link className="aiv-btn sm" href="/ai-visibility/runs#history">Open the run log</Link>
      </div>
    </div>
  );
}
