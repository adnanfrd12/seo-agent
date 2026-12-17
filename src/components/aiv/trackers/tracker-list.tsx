"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteTrackerAction, duplicateTrackerAction, runTrackerAction, toggleTrackerAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { usd } from "@/lib/aiv/engines";
import { DataTable, type Column } from "../data-table";
import { Dialog, useToast } from "../dialog";
import { Info } from "../info";
import { EmptyState, Tag } from "../ui";
import { RunLine } from "./run-progress";

export interface ListTracker {
  id: string; name: string; prompts: number; engines: number; enginesTotal: number; days: number | null; status: "active" | "paused";
  /** "Monthly on the 31st at 09:00 (or the month's last day)", "Once, manual"; `scheduled` is false for Once */
  scheduleText?: string; scheduled?: boolean; runsPerMonth?: number | null;
  last: string | null; next: string | null; costPerRun: number; costPerMonth: number | null; running: { snapshotId: string; done: number; total: number } | null;
  latest: { label: "Complete" | "Partial" | "Failed"; share: number; visibility: number | null } | null;
}

const rerun = (r: ListTracker) => r.scheduleText ?? (r.days ? `Every ${r.days === 1 ? "day" : `${r.days} days`}` : "Once, manual");
const scheduled = (r: ListTracker) => r.scheduled ?? !!r.days;

/** Trackers list (brief section 8.2): click Active or Paused to switch; actions open the report, run, edit, duplicate, delete. */
export function TrackerList({ rows, canEdit }: { rows: ListTracker[]; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [del, setDel] = useState<ListTracker | null>(null);

  const act = (f: () => Promise<{ ok: boolean; error?: string; message?: string }>) => start(async () => {
    const r = await f();
    toast(r.ok ? (r.message ?? "Done.") : (r.error ?? "Something went wrong."));
    if (r.ok) router.refresh();
  });

  const columns: Column<ListTracker>[] = [
    { key: "name", label: "Tracker", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <Link className="aiv-lk" href={`/ai-visibility?tracker=${r.id}`}>{r.name}</Link> },
    { key: "prompts", label: "Prompts", num: true, value: (r) => r.prompts },
    { key: "engines", label: "Engines", num: true, value: (r) => r.engines, cell: (r) => `${r.engines} of ${r.enginesTotal}` },
    { key: "rerun", label: "Schedule", value: (r) => r.runsPerMonth ?? (r.days ? 30 / r.days : 0), cell: (r) => rerun(r) },
    { key: "last", label: "Last run", value: (r) => r.last, cell: (r) => r.last ?? <span className="mute">-</span> },
    { key: "ls", label: "Latest result", value: (r) => r.latest?.label ?? "", cell: (r) => (r.latest ? <Tag tone={r.latest.label === "Complete" ? "ok" : "warn"}>{r.latest.label === "Complete" ? "Complete" : `${r.latest.label}, ${r.latest.share}%`}</Tag> : <span className="mute">-</span>) },
    { key: "vs", label: "Visibility", num: true, value: (r) => r.latest?.visibility ?? null, cell: (r) => (r.latest?.visibility != null ? `${r.latest.visibility.toFixed(1)}%` : <span className="mute">-</span>) },
    { key: "next", label: "Next run", value: (r) => r.next, cell: (r) => (r.status === "paused" ? <span className="mute">-</span> : scheduled(r) ? (r.next ?? "next tick") : "Manual") },
    { key: "cost", label: "Cost / run", info: "credit", num: true, value: (r) => r.costPerRun, cell: (r) => usd(r.costPerRun) },
    { key: "month", label: "Per month", info: "credit", num: true, value: (r) => (r.status === "active" ? r.costPerMonth : null), cell: (r) => (r.status === "active" && r.costPerMonth != null ? usd(r.costPerMonth) : <span className="mute">-</span>) },
    {
      key: "status", label: "Status", value: (r) => r.status,
      cell: (r) => r.running ? <RunLine snapshotId={r.running.snapshotId} canEdit={canEdit} start={r.running} /> : (
        <button type="button" className={`aiv-tg${r.status === "active" ? " ok" : ""}`} disabled={!canEdit || busy} title={`${r.status === "active" ? "Pause" : "Resume"} this tracker`}
          onClick={() => act(() => toggleTrackerAction(r.id))}>
          {r.status === "active" ? "Active" : "Paused"}
        </button>
      ),
    },
    {
      key: "act", label: "", value: () => "",
      cell: (r) => (
        <span style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
          <Link className="aiv-btn sm" href={`/ai-visibility?tracker=${r.id}`}>Open report</Link>
          {canEdit && <>
            <button type="button" className="aiv-btn sm" disabled={busy || !!r.running || !r.prompts} onClick={() => act(() => runTrackerAction(r.id))}>Run now <small>{usd(r.costPerRun)}</small></button>
            <Link className="aiv-btn sm" href={`/ai-visibility/trackers/${r.id}`}>Edit</Link>
            <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => duplicateTrackerAction(r.id))}>Duplicate</button>
            <button type="button" className="aiv-btn sm" disabled={busy || !!r.running} onClick={() => setDel(r)}>Delete</button>
          </>}
        </span>
      ),
    },
  ];

  return (
    <>
      <div className="aiv-rh">
        <div><h1>Reports</h1><div className="aiv-meta">Pick a tracker to open its report. A tracker is a saved set of prompts, engines and a rerun schedule for a brand <Info term="tracker" /></div></div>
        {canEdit && <Link className="aiv-btn pri" href="/ai-visibility/trackers/new">New tracker</Link>}
      </div>
      <div className="aiv-card flush" style={{ marginTop: 12 }}>
        {rows.length ? (
          <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} searchPlaceholder="Search reports" csvName="trackers" />
        ) : (
          <EmptyState title="No trackers yet" action={canEdit ? <Link className="aiv-btn pri" href="/ai-visibility/trackers/new">New tracker</Link> : undefined}>
            A tracker asks AI engines your prompts on a schedule and records where your brand shows up.
          </EmptyState>
        )}
      </div>
      <p className="aiv-hp">Click Active or Paused to switch a tracker on or off. A paused tracker keeps its data and stops costing money.</p>
      <Dialog open={!!del} onClose={() => setDel(null)} title="Delete this tracker?"
        actions={<>
          <button type="button" className="aiv-btn" onClick={() => setDel(null)}>Cancel</button>
          <button type="button" className="aiv-btn pri" disabled={busy} onClick={() => { const d = del!; setDel(null); act(() => deleteTrackerAction(d.id)); }}>Delete tracker</button>
        </>}>
        <p>&ldquo;{del?.name}&rdquo; stops running and leaves this list. Its past runs stay in the report.</p>
      </Dialog>
    </>
  );
}
