"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { retryFailedAction, saveCurveAction, saveOrtBudgetAction, saveThresholdsAction, selfTestAction } from "@/app/(dashboard)/organic-rank-tracker/runs/actions";
import { useToast } from "@/components/aiv/dialog";
import { StatCards } from "@/components/aiv/stat-cards";
import { usd } from "@/lib/aiv/engines";
import type { HealthLine, SelfTestLine } from "@/lib/ort/health";
import type { Thresholds } from "@/lib/ort/recs";
import "./ort.css";

export interface RunLine { id: string; tracker: string; started: string; by: string; engines: string; total: number; done: number; failed: number; suspicious: number; tookSeconds: number | null; estimated: number; cost: number; status: string; error: string | null }
const WHEN = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const STATUS: Record<string, string> = { queued: "Queued", running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled", blocked_by_budget: "Blocked by the budget", stopped_by_budget: "Stopped by the budget" };

export function RunsClient(p: {
  canEdit: boolean; budget: number | null; spent: number; left: number | null; projected: number; cards: { checks: number; research: number; trending: number; ai: number };
  connections: { name: string; use: string; on: boolean }[]; health: HealthLine[]; runs: RunLine[]; imports: { id: string; day: string; tracker: string; source: string; read: number; added: number; status: string }[];
  rates: { key: string; provider: string; unit: string; price: number; checked: string }[]; curve: { values: number[]; source: string }; thresholds: { values: Thresholds; source: string };
}) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [budget, setBudget] = useState(p.budget == null ? "" : String(p.budget));
  const [health, setHealth] = useState(p.health);
  const [test, setTest] = useState<SelfTestLine[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [curve, setCurve] = useState(p.curve.values.join(", "));
  const [th, setTh] = useState({ ...p.thresholds.values });
  const pct = p.budget ? Math.min(100, (p.spent / p.budget) * 100) : 0;
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="aiv-rh"><div><h1>Runs and connections</h1><div className="aiv-meta">Spend, connections, the budget, system health and every run. All money is in US dollars.</div></div></div>
      <StatCards perRow={6} items={[
        { key: "s", label: "Spent this month", value: usd(p.spent), helper: "AI Visibility and Organic Rank Tracker together", source: "Cost ledger", color: "var(--a-c1, #4f46e5)" },
        { key: "l", label: "Budget left", value: p.left == null ? "No limit" : usd(p.left), helper: p.budget == null ? "No monthly budget set" : `of ${usd(p.budget)}`, source: "Cost ledger", color: "#0a8f4e" },
        { key: "c", label: "Self-tracked checks", value: usd(p.cards.checks), helper: "Ranking checks this month", source: "DataForSEO", color: "var(--a-c4, #f59e0b)" },
        { key: "r", label: "Keyword research", value: usd(p.cards.research), helper: "Research and monthly searches", source: "DataForSEO", color: "var(--a-c5, #0ea5e9)" },
        { key: "t", label: "Trending and page compares", value: usd(p.cards.trending), helper: "Google Trends this month", source: "DataForSEO", color: "var(--a-c6, #ec4899)" },
        { key: "a", label: "AI analyses", value: usd(p.cards.ai), helper: "Analyse with AI this month", source: "Anthropic", color: "#7c3aed" },
      ]} />
      <div className="aiv-card" style={{ padding: 14 }}>
        <div className="aiv-ct">On track for {usd(p.projected)} this month</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}>
          <label className="aiv-fl" style={{ margin: 0 }}>Monthly budget (US dollars)</label>
          <input className="aiv-in" style={{ width: 120 }} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))} aria-label="Monthly budget in dollars" disabled={!p.canEdit} placeholder="No limit" />
          <button type="button" className="aiv-btn" disabled={!p.canEdit || busy} onClick={() => start(async () => { const r = await saveOrtBudgetAction(budget === "" ? null : Number(budget)); toast(r.ok ? r.message : r.error); if (r.ok) router.refresh(); })}>Save</button>
        </div>
        <div style={{ height: 8, background: "var(--a-line, #e5e7eb)", borderRadius: 8 }}><div style={{ width: `${pct}%`, height: 8, background: pct > 90 ? "#c62828" : "var(--a-c1, #4f46e5)", borderRadius: 8 }} /></div>
        <p className="aiv-hp">{usd(p.spent)} spent{p.budget != null ? ` of ${usd(p.budget)}` : ""}. This budget is shared with AI Visibility.</p>
      </div>
      <div className="aiv-card" style={{ padding: 14 }}>
        <div className="aiv-ct">Connections</div>
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))" }}>
          {p.connections.map((c) => <div key={c.name} className="aiv-card" style={{ padding: 10 }}><b>{c.name}</b> <span className={`aiv-tg${c.on ? " ok" : ""}`}>{c.on ? "Connected" : "Not connected"}</span><div className="aiv-hp" style={{ margin: "4px 0 6px" }}>{c.use}</div>{!c.on && <Link className="aiv-btn sm" href="/settings/organization/integrations">Connect</Link>}</div>)}
        </div>
      </div>
      <div className="aiv-card" style={{ padding: 14 }}>
        <div className="aiv-ct">System health <span className="sp"><button type="button" className="aiv-btn sm" disabled={busy || !p.canEdit} onClick={() => start(async () => { const r = await selfTestAction(); if (r.ok) { setTest(r.lines); setHealth(r.health); toast(r.lines.every((l) => l.ok) ? "Self-test passed." : "Some checks need attention."); } else toast(r.error); })}>{busy ? "Testing" : "Run a self-test"} <small>Free</small></button></span></div>
        <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "grid", gap: 6 }}>
          {health.map((h) => <li key={h.key} style={{ display: "flex", gap: 10, alignItems: "baseline" }}><span className={`aiv-tg${h.ok ? " ok" : " bad"}`} style={{ minWidth: 120, textAlign: "center" }}>{h.label}</span><span>{h.text}</span></li>)}
        </ul>
        {test && <><div className="ort-lbl" style={{ marginTop: 12 }}>Self-test result</div><ul style={{ margin: 0, paddingLeft: 18 }}>{test.map((t) => <li key={t.name} style={{ color: t.ok ? undefined : "#c62828" }}><b>{t.ok ? "Passed" : "Needs attention"}:</b> {t.name}. <span className="mute">{t.detail}</span></li>)}</ul></>}
      </div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Run history</div>
        <div className="ort-scroll"><table>
          <thead><tr><th>Started</th><th>Tracker</th><th>Started by</th><th>Search engines</th><th className="n">Checks</th><th className="n">Failed</th><th className="n">Suspicious</th><th className="n">Took</th><th className="n">Cost</th><th>Status</th></tr></thead>
          <tbody>{p.runs.map((r) => (
            <Fragment key={r.id}>
              <tr style={{ cursor: "pointer" }} onClick={() => setOpen(open === r.id ? null : r.id)}><td>{WHEN(r.started)}</td><td>{r.tracker}</td><td>{r.by}</td><td>{r.engines}</td><td className="n">{r.done} of {r.total}</td><td className="n">{r.failed}</td><td className="n">{r.suspicious}</td><td className="n">{r.tookSeconds != null ? `${r.tookSeconds}s` : "-"}</td><td className="n">{usd(r.cost)}</td><td>{STATUS[r.status] ?? r.status}</td></tr>
              {open === r.id && <tr><td colSpan={10} style={{ whiteSpace: "normal", background: "var(--a-soft, #f6f7f9)" }}>Estimated {usd(r.estimated)}, real {usd(r.cost)}. {r.error && <>Note: {r.error} </>}
                {r.failed > 0 && p.canEdit && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => start(async () => { const x = await retryFailedAction(r.id); toast(x.ok ? x.message : x.error); if (x.ok) router.refresh(); })}>Retry the {r.failed} failed checks</button>}</td></tr>}
            </Fragment>))}
            {!p.runs.length && <tr><td colSpan={10} className="mute" style={{ padding: 16 }}>No runs yet.</td></tr>}</tbody></table></div>
      </div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Import history</div>
        <div className="ort-scroll"><table><thead><tr><th>Day</th><th>Tracker</th><th>Source</th><th className="n">Searches read</th><th className="n">New searches added</th><th>Status</th></tr></thead>
          <tbody>{p.imports.map((i) => <tr key={i.id}><td>{i.day}</td><td>{i.tracker}</td><td>{i.source === "gsc" ? "Search Console" : i.source === "bing" ? "Bing Webmaster" : "Analytics"}</td><td className="n">{i.read}</td><td className="n">{i.added}</td><td>{i.status === "done" ? "Done" : "Failed"}</td></tr>)}
            {!p.imports.length && <tr><td colSpan={6} className="mute" style={{ padding: 16 }}>No imports yet.</td></tr>}</tbody></table></div>
      </div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Prices this software uses</div>
        <div className="ort-scroll"><table><thead><tr><th>Item</th><th>Provider</th><th>Unit</th><th className="n">Price (US dollars)</th><th>Last checked</th></tr></thead>
          <tbody>{p.rates.map((r) => <tr key={r.key}><td>{r.key.replace(/_/g, " ")}</td><td>{r.provider}</td><td>{r.unit}</td><td className="n">{r.price < 0.01 ? r.price.toFixed(5) : r.price.toFixed(3)}</td><td>{r.checked}</td></tr>)}</tbody></table></div>
      </div>
      <div className="aiv-card" style={{ padding: 14, display: "grid", gap: 12 }}>
        <div className="aiv-ct">Click curve</div>
        <p className="aiv-hp" style={{ margin: 0 }}>The share of clicks each place from 1 to 20 gets, in percent. Source: {p.curve.source}.</p>
        <textarea className="aiv-in" style={{ width: "100%", minHeight: 56 }} value={curve} onChange={(e) => setCurve(e.target.value)} disabled={!p.canEdit} aria-label="Click curve, 20 numbers" />
        <div><button type="button" className="aiv-btn" disabled={!p.canEdit || busy} onClick={() => start(async () => { const r = await saveCurveAction(curve); toast(r.ok ? "Click curve saved." : r.error); if (r.ok) router.refresh(); })}>Save click curve</button></div>
        <div className="aiv-ct">Recommendation thresholds</div>
        <p className="aiv-hp" style={{ margin: 0 }}>Source: {p.thresholds.source}.</p>
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))" }}>
          {([["min_impressions", "Least impressions for a click-rate tip"], ["click_rate_factor", "Click rate below this share of the curve"], ["drop_places", "Places lost to count as dropped"], ["priority_high", "High priority from (clicks a month)"], ["priority_medium", "Medium priority from (clicks a month)"]] as const).map(([k, l]) => (
            <label key={k} className="aiv-fl">{l}<input className="aiv-in" style={{ width: "100%" }} inputMode="decimal" value={th[k]} disabled={!p.canEdit} onChange={(e) => setTh((x) => ({ ...x, [k]: Number(e.target.value.replace(/[^0-9.]/g, "")) }))} /></label>))}
        </div>
        <div><button type="button" className="aiv-btn" disabled={!p.canEdit || busy} onClick={() => start(async () => { const r = await saveThresholdsAction(th); toast(r.ok ? "Thresholds saved." : r.error); if (r.ok) router.refresh(); })}>Save thresholds</button></div>
      </div>
    </div>
  );
}
