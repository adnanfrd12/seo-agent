"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Printer, Save, Trash2 } from "lucide-react";
import { deleteReportAction, saveReportAction } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote } from "@/components/dashboard/source";
import type { Detail, ResultInfo } from "@/lib/rank-tracker/load";
import { LISTS, periods, pickRuns, type List } from "@/lib/rank-tracker/shared";
import { isProgress } from "./progress";
import { cn } from "@/lib/utils";
import { gridPng, LineChart } from "./charts";
import { DotLegend, PointMap } from "./point-map";
import { Delta, downloadCsv, RankPill, useDates } from "./ui";

interface Cfg { from: string; to: string; kind: "month" | "week"; anchorDay: number; list: List; keywordIds: string[]; picks: Record<string, string>; labels: Record<string, string> }
const DONE = ["complete", "partial"];
const day = (iso: string) => iso.slice(0, 10);

/**
 * Progressive report: one completed run per month (or week), chosen automatically as the run nearest the anchor
 * day, and editable. Every column shows the real date the chosen scan ran, so a month never claims a scan it didn't have.
 */
export function ReportView({ d, canEdit }: { d: Detail; canEdit: boolean }) {
  const { fmtDate } = useDates();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = useMemo(() => d.runs.filter((r) => DONE.includes(r.status)), [d.runs]);
  const today = new Date().toISOString().slice(0, 10);
  const first = done.length ? day(done[done.length - 1].at) : today;
  const fresh = (): Cfg => ({ from: first, to: today, kind: "month", anchorDay: Number(first.slice(8, 10)) || 1, list: "maps", keywordIds: d.keywords.filter((k) => k.tracking).map((k) => k.id), picks: {}, labels: {} });
  const [reportId, setReportId] = useState<string | null>(null);
  const [name, setName] = useState("Progressive report");
  const [cfg, setCfg] = useState<Cfg>(fresh);
  const set = (p: Partial<Cfg>) => setCfg((c) => ({ ...c, ...p }));

  const ps = useMemo(() => periods(cfg.from, cfg.to, cfg.kind), [cfg.from, cfg.to, cfg.kind]);
  const chosen = useMemo(() => pickRuns(ps, done.map((r) => ({ id: r.id, at: r.at })), cfg.anchorDay, cfg.picks), [ps, done, cfg.anchorDay, cfg.picks]);
  const cols = ps.filter((p) => chosen[p.key]).map((p) => ({ p, run: done.find((r) => r.id === chosen[p.key])! }));
  const empty = ps.filter((p) => !chosen[p.key]);
  const kws = d.keywords.filter((k) => cfg.keywordIds.includes(k.id));
  const res = (runId: string, kwId: string) => d.results.find((r) => r.runId === runId && r.keywordId === kwId && r.list === cfg.list) as ResultInfo | undefined;
  const label = (key: string, fallback: string) => cfg.labels[key] || fallback;
  const listLabel = LISTS.find((l) => l.id === cfg.list)!.label;

  const load = (id: string) => {
    if (!id) { setReportId(null); setName("Progressive report"); setCfg(fresh()); return; }
    const r = d.reports.find((x) => x.id === id);
    if (!r) return;
    setReportId(r.id); setName(r.name); setCfg({ ...fresh(), ...(r.config as Partial<Cfg>) });
  };
  const save = () => start(async () => {
    const r = await saveReportAction(d.scan.id, { id: reportId, name, config: cfg as unknown as Record<string, unknown> });
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) { setReportId(r.id); router.refresh(); }
  });
  const remove = () => { if (!reportId || !confirm(`Delete the saved report "${name}"? The scans and their results are not affected.`)) return; start(async () => { const r = await deleteReportAction(reportId); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { load(""); router.refresh(); } }); };

  const csv = () => downloadCsv(`${name}-${d.scan.name}`, [
    ["Keyword", "Metric", ...cols.map(({ p, run }) => `${label(p.key, p.label)} (scan ${day(run.at)})`)],
    ...kws.flatMap((k) => (["agr", "atgr", "solv", "top3", "top10"] as const).map((m) => [k.keyword, { agr: "Avg rank where found (AGR)", atgr: "Avg rank all points (ATGR)", solv: "SoLV %", top3: "Points in top 3", top10: "Points in top 10" }[m], ...cols.map(({ run }) => { const x = res(run.id, k.id); return x ? x[m] : ""; })])),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={`/rank-tracker/${d.scan.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><ArrowLeft className="size-4" />Back to scan</Link>
        <select value={reportId ?? ""} onChange={(e) => load(e.target.value)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Saved reports"><option value="">New report</option>{d.reports.filter((r) => !isProgress(r.config)).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" onClick={csv} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><Download className="size-4" />CSV</button>
          <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><Printer className="size-4" />Print / PDF</button>
          {canEdit && reportId && <button type="button" onClick={remove} disabled={pending} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium text-negative hover:bg-surface-muted"><Trash2 className="size-4" />Delete</button>}
          {canEdit && <button type="button" onClick={save} disabled={pending} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-surface disabled:opacity-50"><Save className="size-4" />{pending ? "Saving…" : reportId ? "Save changes" : "Save report"}</button>}
        </div>
      </div>
      {msg && <p className={cn("text-sm print:hidden", msg.ok ? "text-positive" : "text-negative")}>{msg.text}</p>}

      <div className="grid gap-3 rounded-xl border border-border bg-surface-sunken p-3 text-sm md:grid-cols-3 xl:grid-cols-6 print:hidden">
        <label className="space-y-1"><span className="text-xs text-muted">Report name</span><input value={name} onChange={(e) => setName(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-surface px-2" /></label>
        <label className="space-y-1"><span className="text-xs text-muted">From</span><input type="date" value={cfg.from} onChange={(e) => set({ from: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-surface px-2" /></label>
        <label className="space-y-1"><span className="text-xs text-muted">To</span><input type="date" value={cfg.to} onChange={(e) => set({ to: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-surface px-2" /></label>
        <label className="space-y-1"><span className="text-xs text-muted">One scan per</span><select value={cfg.kind} onChange={(e) => set({ kind: e.target.value as Cfg["kind"], picks: {}, labels: {} })} className="h-9 w-full rounded-lg border border-border bg-surface px-2"><option value="month">Month</option><option value="week">Week</option></select></label>
        {cfg.kind === "month" && <label className="space-y-1"><span className="text-xs text-muted">Prefer the scan nearest day</span><input type="number" min={1} max={28} value={cfg.anchorDay} onChange={(e) => set({ anchorDay: Math.max(1, Math.min(28, Number(e.target.value) || 1)) })} className="h-9 w-full rounded-lg border border-border bg-surface px-2" /></label>}
        <label className="space-y-1"><span className="text-xs text-muted">Result set</span><select value={cfg.list} onChange={(e) => set({ list: e.target.value as List })} className="h-9 w-full rounded-lg border border-border bg-surface px-2">{LISTS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
        <div className="space-y-1 md:col-span-3 xl:col-span-6"><span className="text-xs text-muted">Keywords</span>
          <div className="flex flex-wrap gap-1.5">{d.keywords.map((k) => <label key={k.id} className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs", cfg.keywordIds.includes(k.id) ? "border-foreground bg-surface" : "border-border")}><input type="checkbox" checked={cfg.keywordIds.includes(k.id)} onChange={(e) => set({ keywordIds: e.target.checked ? [...cfg.keywordIds, k.id] : cfg.keywordIds.filter((x) => x !== k.id) })} className="accent-foreground" />{k.keyword}</label>)}</div>
        </div>
        {ps.length > 0 && <div className="space-y-1 md:col-span-3 xl:col-span-6"><span className="text-xs text-muted">Scan used for each period (picked automatically; change it or rename the column)</span>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {ps.map((p) => {
              const inside = done.filter((r) => day(r.at) >= p.from && day(r.at) <= p.to);
              return (
                <div key={p.key} className="flex items-center gap-1.5 rounded-lg border border-border bg-surface p-1.5">
                  <input value={cfg.labels[p.key] ?? ""} placeholder={p.label} onChange={(e) => set({ labels: { ...cfg.labels, [p.key]: e.target.value } })} className="h-8 w-28 rounded-md border border-border px-1.5 text-xs" aria-label={`Label for ${p.label}`} />
                  <select value={chosen[p.key] ?? ""} onChange={(e) => { const picks = { ...cfg.picks }; if (e.target.value) picks[p.key] = e.target.value; else delete picks[p.key]; set({ picks }); }} className="h-8 min-w-0 flex-1 rounded-md border border-border px-1 text-xs" aria-label={`Scan for ${p.label}`}>
                    <option value="">{inside.length ? "Auto" : "No scan in this period"}</option>
                    {(inside.length ? inside : done).map((r) => <option key={r.id} value={r.id}>{fmtDate(r.at)}{inside.includes(r) ? "" : " (outside the period)"}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </div>}
      </div>

      <div>
        <h1 className="text-lg font-semibold">{name}</h1>
        <p className="text-xs text-secondary">{d.scan.business?.name} · {d.scan.name} · {listLabel} · {cfg.from} to {cfg.to} · {d.scan.grid_size}×{d.scan.grid_size} grid</p>
        {empty.length > 0 && <p className="mt-1 text-xs text-warn">No completed scan in: {empty.map((p) => label(p.key, p.label)).join(", ")}. Those periods are left out rather than filled with another month&apos;s data.</p>}
      </div>

      {!cols.length ? <p className="text-sm text-muted">No completed scans in this range yet.</p> : kws.map((k) => {
        const xs = cols.map(({ run }) => res(run.id, k.id));
        return (
          <section key={k.id} className="break-inside-avoid rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <h2 className="text-sm font-semibold">“{k.keyword}”</h2>
              {xs[0] && xs[xs.length - 1] && cols.length > 1 && <p className="text-xs text-secondary">AGR {xs[0].agr?.toFixed(1) ?? "—"} → {xs[xs.length - 1]!.agr?.toFixed(1) ?? "—"} <Delta now={xs[xs.length - 1]!.agr} was={xs[0].agr} /> · SoLV {xs[0].solv?.toFixed(0) ?? 0}% → {xs[xs.length - 1]!.solv?.toFixed(0) ?? 0}%</p>}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {cols.map(({ p, run }, i) => {
                const x = xs[i];
                return (
                  <div key={p.key} className="space-y-1">
                    <p className="text-xs font-semibold">{label(p.key, p.label)}</p>
                    <p className="text-[10px] text-muted">Scanned {fmtDate(run.at)}{run.status === "partial" && " · partial"}</p>
                    {x ? <button type="button" title="Download PNG" onClick={() => gridPng(`${k.keyword} · ${label(p.key, p.label)}`, `${d.scan.business?.name ?? ""} · scanned ${fmtDate(run.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`, run.config.points, x.ranks, `${k.keyword}-${day(run.at)}`)} className="block w-full"><PointMap points={run.config.points} ranks={x.ranks} labels={run.config.points.length <= 81} className="rounded-md" /></button>
                      : <p className="grid aspect-square place-items-center rounded-md bg-surface-sunken text-center text-[11px] text-muted">Not in this scan</p>}
                    {x && <p className="flex items-center gap-1 text-[11px]"><RankPill value={x.agr} /> <span className="text-muted">SoLV {x.solv?.toFixed(0) ?? 0}%</span></p>}
                  </div>
                );
              })}
            </div>
            {cols.length > 1 && <div className="mt-3"><LineChart series={[{ name: "AGR", color: "#2563eb", values: xs.map((x) => x?.agr ?? null) }, { name: "ATGR", color: "#94a3b8", values: xs.map((x) => x?.atgr ?? null) }]} labels={cols.map(({ p }) => label(p.key, p.label))} invert height={160} /></div>}
          </section>
        );
      })}
      <DotLegend />
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}
