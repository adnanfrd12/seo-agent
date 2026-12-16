"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteTrackerAction, duplicateTrackerAction, toggleTrackerAction } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { DataTable, type Column } from "@/components/aiv/data-table";
import { Dialog, useToast } from "@/components/aiv/dialog";
import { EmptyState } from "@/components/aiv/ui";
import { StatCards } from "@/components/aiv/stat-cards";
import { usd } from "@/lib/aiv/engines";
import type { TrackerRow } from "@/lib/ort/data";
import type { Rates } from "@/lib/ort/prices";
import { RunBox, type RunTracker } from "./run-box";
import { ListProgress } from "./run-progress";

export interface ListItem extends TrackerRow { run: RunTracker }

/** The first screen of the module (brief 8.3): stat cards and the "All trackers" table. A tracker opens its keyword list. */
export function TrackerList({ rows, rates, canEdit, spent, budget }: { rows: ListItem[]; rates: Rates; canEdit: boolean; spent: number; budget: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [del, setDel] = useState<ListItem | null>(null);
  const [run, setRun] = useState<ListItem | null>(null);
  const act = (f: () => Promise<{ ok: boolean; error?: string; message?: string }>) => start(async () => { const r = await f(); toast(r.ok ? (r.message ?? "Done.") : (r.error ?? "Something went wrong.")); if (r.ok) router.refresh(); });

  const columns: Column<ListItem>[] = [
    { key: "name", label: "Tracker", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <span><Link className="aiv-lk" href={`/organic-rank-tracker/${r.id}`}>{r.name}</Link><br /><small className="mute">{r.domain}</small></span> },
    { key: "kw", label: "Keywords", num: true, value: (r) => r.keywords, cell: (r) => r.keywords.toLocaleString("en-US") },
    { key: "src", label: "Sources", value: (r) => [r.sources.self && "Self", r.sources.gsc && "Search Console", r.sources.bing && "Bing"].filter(Boolean).join(", "), cell: (r) => [r.sources.self && "Checked by us", r.sources.gsc && "Search Console", r.sources.bing && "Bing"].filter(Boolean).join(", ") },
    { key: "pairs", label: "Search engines", value: (r) => r.pairs.length, cell: (r) => r.pairs.length ? r.pairs.map((p) => `${p.engine === "bing" ? "Bing" : "Google"} ${p.device === "mobile" ? "mobile" : "desktop"}`).join(", ") : <span className="mute">None</span> },
    { key: "place", label: "Search from", value: (r) => r.placeName ?? "", cell: (r) => r.placeName ?? <span className="mute">Any</span> },
    { key: "sched", label: "Schedule", value: (r) => r.scheduleLabel },
    { key: "last", label: "Last run", value: (r) => r.lastRun, cell: (r) => r.lastRun ?? <span className="mute">-</span> },
    { key: "next", label: "Next run", value: (r) => r.nextRun, cell: (r) => (r.status === "paused" ? <span className="mute">Paused</span> : r.nextRun ?? <span className="mute">Only when you run it</span>) },
    { key: "cost", label: "Cost a run", num: true, value: (r) => r.costPerRun, cell: (r) => usd(r.costPerRun) },
    { key: "month", label: "Cost a month", num: true, value: (r) => r.costPerMonth, cell: (r) => (r.status === "active" && r.costPerMonth != null ? usd(r.costPerMonth) : <span className="mute">-</span>) },
    { key: "status", label: "Status", value: (r) => r.status, cell: (r) => (
      r.running ? <ListProgress trackerId={r.id} canEdit={canEdit} /> :
      <button type="button" className={`aiv-tg${r.status === "active" ? " ok" : ""}`} disabled={!canEdit || busy} title={`${r.status === "active" ? "Pause" : "Resume"} this tracker`} onClick={() => act(() => toggleTrackerAction(r.id))}>
        {r.status === "active" ? "Active" : "Paused"}
      </button>) },
    { key: "act", label: "", value: () => "", cell: (r) => (
      <span style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <Link className="aiv-btn sm" href={`/organic-rank-tracker/${r.id}`}>Open</Link>
        {canEdit && <>
          {r.sources.self && <button type="button" className="aiv-btn sm" disabled={busy || !!r.running || !r.selfTracked} onClick={() => setRun(r)}>Run now <small>{usd(r.costPerRun)}</small></button>}
          <Link className="aiv-btn sm" href={`/organic-rank-tracker/${r.id}/edit`}>Edit</Link>
          <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => duplicateTrackerAction(r.id))}>Duplicate</button>
          <button type="button" className="aiv-btn sm" disabled={busy || !!r.running} onClick={() => setDel(r)}>Delete</button>
        </>}
      </span>) },
  ];
  const kwTotal = rows.reduce((s, r) => s + r.keywords, 0);
  const month = rows.filter((r) => r.status === "active").reduce((s, r) => s + (r.costPerMonth ?? 0), 0);
  return (
    <>
      <div className="aiv-rh">
        <div><h1>Organic Rank Tracker</h1><div className="aiv-meta">These are your keywords and these are their rankings. Open a tracker to see every keyword.</div></div>
        {canEdit && <Link className="aiv-btn pri" href="/organic-rank-tracker/new">New tracker</Link>}
      </div>
      <div style={{ marginTop: 12 }}>
        <StatCards perRow={4} items={[
          { key: "t", label: "Trackers", value: rows.length, helper: `${rows.filter((r) => r.status === "active").length} active`, source: "Organic Rank Tracker", color: "var(--a-c1, #4f46e5)" },
          { key: "k", label: "Keywords", value: kwTotal.toLocaleString("en-US"), helper: "In every tracker, from every source", source: "Organic Rank Tracker", color: "var(--a-c2, #0ea5e9)" },
          { key: "s", label: "Spent this month", value: usd(spent), helper: budget != null ? `Budget ${usd(budget)}` : "No monthly budget set", source: "Cost ledger", color: "var(--a-c3, #10b981)" },
          { key: "m", label: "Expected a month", value: usd(month), helper: "Active trackers on their schedules", source: "Price table", color: "var(--a-c4, #f59e0b)" },
        ]} />
      </div>
      <div style={{ marginTop: 12 }}>
        {rows.length ? (
          <DataTable title="All trackers" rows={rows} columns={columns} rowKey={(r) => r.id} searchPlaceholder="Search trackers" csvName="organic-trackers" />
        ) : (
          <div className="aiv-card flush"><EmptyState title="No trackers yet" action={canEdit ? <Link className="aiv-btn pri" href="/organic-rank-tracker/new">New tracker</Link> : undefined}>
            A tracker follows one website: the keywords you type in and the searches Google Search Console and Bing already report.
          </EmptyState></div>
        )}
      </div>
      <p className="aiv-hp">Click Active or Paused to switch a tracker on or off. A paused tracker keeps its data and stops costing money.</p>
      {run && <RunBox tracker={run.run} rates={rates} open onClose={() => setRun(null)} />}
      <Dialog open={!!del} onClose={() => setDel(null)} title="Delete this tracker?"
        actions={<><button type="button" className="aiv-btn" onClick={() => setDel(null)}>Cancel</button>
          <button type="button" className="aiv-btn pri" disabled={busy} onClick={() => { const d = del!; setDel(null); act(() => deleteTrackerAction(d.id)); }}>Delete tracker</button></>}>
        <p>&ldquo;{del?.name}&rdquo; stops running and leaves this list. Its history is kept for 30 days.</p>
      </Dialog>
    </>
  );
}
