"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { saveBudgetAction, pauseClientAction, setSwitchAction, snapshotLogAction, testEnginesAction, testEstimateAction, type EngineLog, type EngineTest } from "@/app/(dashboard)/ai-visibility/runs/actions";
import { ENGINE, engineColor, engineName, usd } from "@/lib/aiv/engines";
import type { RunsData } from "@/lib/aiv/runs";
import { DataTable, type Column } from "../data-table";
import { useToast } from "../dialog";
import { Card, EmptyState, SourceLabel, StatRow, Tag } from "../ui";

type Conn = RunsData["connections"][number];
type Hist = RunsData["history"][number];

export function ConnectionsTable({ rows, platformAdmin, switches }: { rows: Conn[]; platformAdmin: boolean; switches: RunsData["switches"] }) {
  const toast = useToast();
  const [on, setOn] = useState(switches.engines);
  const [pending, start] = useTransition();
  const flip = (key: string, enabled: boolean) => start(async () => {
    const r = await setSwitchAction(`engine:${key}`, enabled);
    if (r.ok) setOn((s) => ({ ...s, [key]: enabled }));
    toast(r.message);
  });
  const cols: Column<Conn>[] = [
    { key: "n", label: "Source", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <span><span className="ed" style={{ background: r.kind === "engine" ? engineColor(r.key) : "#8b95a1" }} /> <b>{r.name}</b></span> },
    { key: "s", label: "Status", asc: true, value: (r) => (r.connected ? (on[r.key] === false ? 1 : 0) : 2), cell: (r) => (r.connected ? (on[r.key] === false ? <Tag tone="warn">Switched off</Tag> : <Tag tone="ok">Connected</Tag>) : <Tag>Not connected</Tag>) },
    { key: "f", label: "What it feeds", value: (r) => r.feeds, cell: (r) => <span>{r.feeds}{r.note && <span className="sub"> {r.note}</span>}</span> },
    { key: "p", label: "Unit cost", value: (r) => r.price },
    { key: "m", label: "Spend this month", num: true, value: (r) => r.spend, cell: (r) => (r.spend ? usd(r.spend) : r.kind === "engine" && !r.connected ? "-" : usd(0)) },
    { key: "l", label: "Last sync", value: (r) => r.lastSync ?? "", cell: (r) => r.lastSync ?? "-" },
    { key: "a", label: "", value: () => "", cell: (r) => (
      <span style={{ display: "inline-flex", gap: 8, justifyContent: "flex-end" }}>
        {platformAdmin && r.kind === "engine" && r.connected && <button type="button" className="aiv-btn sm" disabled={pending} onClick={() => flip(r.key, on[r.key] === false)}>{on[r.key] === false ? "Switch on" : "Switch off"}</button>}
        <Link className="aiv-btn sm" href="/integrations">{r.connected ? "Manage" : "Connect"}</Link>
      </span>) },
  ];
  return <div className="aiv-card flush"><DataTable rows={rows} columns={cols} rowKey={(r) => r.key} searchable={false} csvName="connections" pageSize={30} /></div>;
}

/** "Test engines": one fixed prompt to every connected engine; the price is shown first and each engine gets a Working or Failed row with its reason. */
export function EngineTest({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const [est, setEst] = useState<{ cost: number; engines: number } | null>(null);
  const [rows, setRows] = useState<EngineTest[] | null>(null);
  const [spent, setSpent] = useState(0);
  const [pending, start] = useTransition();
  useEffect(() => { testEstimateAction().then(setEst).catch(() => setEst(null)); }, []);
  const run = (engine?: string) => start(async () => {
    const r = await testEnginesAction({ confirmed: true, engine });
    toast(r.message);
    if (r.ok) { setSpent((s) => s + r.cost); setRows((old) => (engine && old ? old.map((x) => r.rows.find((y) => y.engine === x.engine) ?? x) : r.rows)); }
  });
  const cols: Column<EngineTest>[] = [
    { key: "n", label: "Engine", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <span><span className="ed" style={{ background: engineColor(r.engine) }} /> <b>{r.name}</b></span> },
    { key: "s", label: "Result", asc: true, value: (r) => (r.ok ? 0 : 1), cell: (r) => (r.ok ? <Tag tone="ok">Working</Tag> : <Tag tone="warn">Failed</Tag>) },
    { key: "t", label: "Time", num: true, value: (r) => r.seconds, cell: (r) => `${r.seconds} s` },
    { key: "m", label: "Model", value: (r) => r.model ?? "", cell: (r) => r.model ?? "-" },
    { key: "o", label: "Sources", num: true, value: (r) => r.sources },
    { key: "q", label: "Searches", num: true, value: (r) => r.searches },
    { key: "c", label: "Cost", num: true, value: (r) => r.cost, cell: (r) => usd(r.cost) },
    { key: "w", label: "Why", value: (r) => r.reason ?? "", cell: (r) => (r.reason ? <span>{r.reason}{r.detail && <span className="sub"> {r.detail}</span>}</span> : "-") },
    { key: "a", label: "", value: () => "", cell: (r) => (canEdit && !r.ok ? <button type="button" className="aiv-btn sm" disabled={pending} onClick={() => run(r.engine)}>Test again</button> : null) },
  ];
  return (
    <div className="aiv-card">
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        {canEdit && <button type="button" className="aiv-btn pri" disabled={pending || !est?.engines} onClick={() => run()}>{pending ? "Testing..." : "Test engines"}{est ? <span className="sub"> about {usd(est.cost)}</span> : null}</button>}
        <span className="aiv-hp" style={{ margin: 0 }}>Sends one short question to {est ? `${est.engines} connected engine${est.engines === 1 ? "" : "s"}` : "every connected engine"} and shows which ones answer. Price shown first.{spent > 0 && ` Spent on tests this visit: ${usd(spent)}.`}</span>
      </div>
      {rows && <div style={{ marginTop: 12 }}><DataTable rows={rows} columns={cols} rowKey={(r) => r.engine} searchable={false} csvName="engine-test" pageSize={20} /></div>}
    </div>
  );
}

export function HistoryTable({ rows }: { rows: Hist[] }) {
  const cols: Column<Hist>[] = [
    { key: "w", label: "When", fixed: true, value: (r) => r.started ?? "" },
    { key: "t", label: "Tracker", asc: true, value: (r) => r.tracker },
    { key: "g", label: "Trigger", asc: true, value: (r) => r.trigger },
    { key: "e", label: "Engines", num: true, value: (r) => r.engines },
    { key: "a", label: "Answers", num: true, value: (r) => r.answers, cell: (r) => `${r.answers} of ${r.total}` },
    { key: "f", label: "Failed", num: true, value: (r) => r.failed },
    { key: "c", label: "Cost", num: true, value: (r) => r.cost, cell: (r) => usd(r.cost) },
    { key: "d", label: "Duration", num: true, value: (r) => r.seconds ?? 0, cell: (r) => (r.seconds == null ? "-" : r.seconds >= 60 ? `${Math.floor(r.seconds / 60)} min ${r.seconds % 60} s` : `${r.seconds} s`) },
    { key: "s", label: "Status", value: (r) => r.status, cell: (r) => (r.status === "running" ? <Tag tone="warn">Running</Tag> : r.status === "partial" ? <Tag tone="warn">Partial</Tag> : <Tag tone="ok">Done</Tag>) },
  ];
  if (!rows.length) return <EmptyState title="No runs yet">Runs appear here after a tracker has been run, on schedule or by hand.</EmptyState>;
  return (
    <div className="aiv-card flush">
      <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} searchable={false} csvName="run-history" pageSize={15} detail={(r) => <EngineLogView id={r.id} />} />
    </div>
  );
}

/** Opened row: this run's per-engine log, read when the row opens. */
function EngineLogView({ id }: { id: string }) {
  const [rows, setRows] = useState<EngineLog[] | null>(null);
  useEffect(() => {
    let live = true;
    snapshotLogAction(id).then((r) => { if (live) setRows(r); });
    return () => { live = false; };
  }, [id]);
  if (!rows) return <p className="aiv-hp">Loading the per-engine log…</p>;
  if (!rows.length) return <p className="aiv-hp">No per-engine log was kept for this run.</p>;
  return (
    <table className="aiv-sub">
      <thead><tr><th>Engine</th><th>Answers</th><th>Failed</th><th>Cost</th><th>Last error</th></tr></thead>
      <tbody>{rows.map((e) => <tr key={e.engine}><td><span className="ed" style={{ background: engineColor(e.engine) }} /> {ENGINE[e.engine]?.name ?? engineName(e.engine)}</td><td>{e.done}</td><td>{e.failed}</td><td>{usd(e.cost)}</td><td>{e.lastError ?? "-"}</td></tr>)}</tbody>
    </table>
  );
}

export function SpendPanel({ d, canEdit, platformAdmin }: { d: RunsData; canEdit: boolean; platformAdmin: boolean }) {
  const toast = useToast();
  const [budget, setBudget] = useState(d.budget.budget == null ? "" : String(d.budget.budget));
  const [paused, setPaused] = useState(d.budget.paused);
  const [claiming, setClaiming] = useState(d.switches.claiming);
  const [pending, start] = useTransition();
  const pct = d.budget.budget ? Math.min(100, (d.budget.spent / d.budget.budget) * 100) : 0;
  const max = Math.max(...d.byEngine.map((x) => x.cost), ...d.byFeature.map((x) => x.cost), 0.0001);
  const bars = (lines: RunsData["byEngine"]) => lines.length ? (
    <div className="aiv-bl">{lines.map((x) => <div key={x.key}><div className="rw"><span>{x.label}</span><span>{usd(x.cost)} · {x.calls.toLocaleString("en-US")} calls</span></div><div className="tr"><i style={{ width: `${Math.max(1, (x.cost / max) * 100)}%`, background: engineColor(x.key) }} /></div></div>)}</div>
  ) : <p className="aiv-hp">Nothing spent yet this month.</p>;
  return (
    <>
      <StatRow items={[
        { label: "Spent this month", value: usd(d.budget.spent), color: "#2563eb", source: "Usage rows priced when written" },
        { label: "Monthly budget", value: d.budget.budget == null ? "Not set" : usd(d.budget.budget), color: "#7c4ddb" },
        { label: "Budget left", value: d.budget.left == null ? "-" : usd(d.budget.left), color: "#0e9f6e", helper: d.budget.budget ? `${pct.toFixed(0)}% used` : undefined },
        { label: "Models without a price", value: String(d.unpriced.length), color: d.unpriced.length ? "#dc4a4a" : "#8b95a1", helper: d.unpriced.length ? "Counted as $0, listed below" : "None" },
      ]} />
      <div className="aiv-g2">
        <Card title="Spend by engine" helper="This month, in dollars">{bars(d.byEngine)}<SourceLabel>Usage log</SourceLabel></Card>
        <Card title="Spend by feature" helper="This month, in dollars">{bars(d.byFeature)}<SourceLabel>Usage log</SourceLabel></Card>
      </div>
      <div className="aiv-g2 mt">
        <Card title="Budget" helper="A paid action that would pass it is blocked, with a plain message. A warning goes out at 80%.">
          {canEdit ? (
            <form style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); start(async () => { const n = budget.trim() === "" ? null : Number(budget); const r = await saveBudgetAction({ budget: Number.isFinite(n as number) ? n : null }); toast(r.message); }); }}>
              <span>$</span><input className="aiv-in" style={{ width: 120 }} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-label="Monthly budget in dollars" placeholder="No budget" />
              <button className="aiv-btn pri sm" type="submit" disabled={pending}>Save budget</button>
              <button className="aiv-btn sm" type="button" disabled={pending} onClick={() => start(async () => { const r = await pauseClientAction(!paused); if (r.ok) setPaused(!paused); toast(r.message); })}>{paused ? "Resume all runs" : "Pause all runs"}</button>
            </form>
          ) : <p className="aiv-hp">Only owners and admins can change the budget.</p>}
          {paused && <p className="aiv-note mt">All runs for this client are paused. Trackers keep their schedule but nothing is claimed.</p>}
        </Card>
        <Card title="Models running without a price" helper="Counted as $0 until a rate is added; never treated as free">
          {d.unpriced.length ? <table className="aiv-sub"><thead><tr><th>Model</th><th>Calls, last 30 days</th></tr></thead><tbody>{d.unpriced.map((m) => <tr key={m.model}><td>{m.model}</td><td>{m.calls}</td></tr>)}</tbody></table> : <p className="aiv-hp">Every model used in the last 30 days has a price.</p>}
        </Card>
      </div>
      {platformAdmin && (
        <Card title="Admin switches" helper="Apply to every client">
          <button className="aiv-btn sm" type="button" disabled={pending} onClick={() => start(async () => { const r = await setSwitchAction("claiming", !claiming); if (r.ok) setClaiming(!claiming); toast(r.message); })}>{claiming ? "Stop all runs for everyone" : "Allow runs again"}</button>
          <span className="aiv-hp" style={{ marginLeft: 10 }}>Engines are switched off and on in the connections table above.</span>
        </Card>
      )}
    </>
  );
}
