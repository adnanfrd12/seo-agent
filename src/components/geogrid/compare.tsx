"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Download, Lightbulb, Printer } from "lucide-react";
import { Dialog, DialogFooter, dialogBtn } from "@/components/dashboard/dialog";
import { delta, takeaways, type ScanView } from "@/lib/geogrid/shared";
import { cn } from "@/lib/utils";
import { MapGrid } from "./map-grid";
import { scansCsv } from "./scan-csv";

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const f2 = (n: number | null) => (n == null ? "—" : n.toFixed(2));
const pct = (n: number | null) => (n == null ? "—" : `${n.toFixed(1)}%`);

type View = "side" | "delta" | "trend";

/** Compare 2+ scans, oldest first: side by side, the rank change at every point, and the AGR / top-3 timeline. */
export function CompareDialog({ open, onClose, scans }: { open: boolean; onClose: () => void; scans: ScanView[] }) {
  const [view, setView] = useState<View>("side");
  const list = [...scans].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt));
  if (!list.length) return null;
  const first = list[0], last = list[list.length - 1];
  const kws = [...new Set(list.map((s) => s.keyword.toLowerCase()))];
  const agrChange = first.agr != null && last.agr != null ? last.agr - first.agr : null;
  const top3Gain = first.solv != null && last.solv != null ? last.solv - first.solv : null;
  const d = delta(first.ranks, last.ranks);
  const notes = takeaways(list);

  return (
    <Dialog open={open} onClose={onClose} size="xl"
      title={<span className="flex flex-col gap-1"><span className="w-fit rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-accent">Scan comparison</span>
        <span>{last.business} — {kws.length === 1 ? last.keyword : `${kws.length} keywords`}</span></span>}
      description={`Comparing ${list.length} scans (${dayLabel(first.scannedAt)} → ${dayLabel(last.scannedAt)})${kws.length > 1 ? " · different keywords: compare scans of one keyword for a fair picture" : ""}`}>
      <div className="mt-4 border-y border-border bg-surface-sunken px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <dl className="grid flex-1 grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted">Baseline AGR ({dayLabel(first.scannedAt)})</dt><dd className="text-lg font-semibold tabular-nums">{f2(first.agr)}</dd></div>
            <div><dt className="text-xs text-muted">Latest AGR ({dayLabel(last.scannedAt)})</dt><dd className="text-lg font-semibold tabular-nums">{f2(last.agr)}</dd></div>
            <div><dt className="text-xs text-muted">AGR change</dt>
              <dd className="flex items-center gap-2 text-lg font-semibold tabular-nums">
                <span className={agrChange == null ? "" : agrChange < 0 ? "text-positive" : agrChange > 0 ? "text-negative" : ""}>{agrChange == null ? "—" : `${agrChange > 0 ? "+" : ""}${agrChange.toFixed(2)}`}</span>
                {agrChange != null && agrChange !== 0 && <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", agrChange < 0 ? "bg-positive/10 text-positive" : "bg-negative/10 text-negative")}>{agrChange < 0 ? "↑ Rank improved" : "↓ Rank dropped"}</span>}
              </dd></div>
            <div><dt className="text-xs text-muted">Top-3 map pack gain</dt><dd className={cn("text-lg font-semibold tabular-nums", top3Gain != null && (top3Gain > 0 ? "text-positive" : top3Gain < 0 ? "text-negative" : ""))}>{top3Gain == null ? "—" : `${top3Gain > 0 ? "+" : ""}${top3Gain.toFixed(1)}%`}</dd></div>
          </dl>
          <div className="inline-flex overflow-hidden rounded-lg border border-border-strong bg-surface" role="tablist" aria-label="Comparison view">
            {([["side", "Side-by-side"], ["delta", "Rank Delta Matrix"], ["trend", "AGR Trend"]] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={view === k} type="button" onClick={() => setView(k)}
                className={cn("px-3 py-1.5 text-[13px] font-medium", view === k ? "bg-foreground text-surface" : "text-secondary hover:bg-surface-muted hover:text-foreground")}>{l}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="px-5 py-4">
        {view === "side" && (
          <div className={cn("grid gap-4", list.length === 2 ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3")}>
            {list.map((s) => (
              <article key={s.id} className="rounded-xl border border-border bg-surface p-3">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="font-semibold">{dayLabel(s.scannedAt)}</p><p className="truncate text-xs text-muted">{s.size}×{s.size} grid{s.keyword.toLowerCase() !== last.keyword.toLowerCase() || kws.length > 1 ? ` · ${s.keyword}` : ""}</p></div>
                  <div className="text-right"><p className="text-[11px] text-muted">Average grid rank</p><p className="font-mono text-lg font-semibold text-accent">AGR {f2(s.agr)}</p></div>
                </div>
                <MapGrid ranks={s.ranks} center={s.center} radiusMiles={s.radiusMiles} />
                <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md bg-surface-sunken px-2 py-1.5"><dt className="text-muted">Share of voice</dt><dd className="font-semibold tabular-nums">{pct(s.sov)}</dd></div>
                  <div className="rounded-md bg-surface-sunken px-2 py-1.5"><dt className="text-muted">Top-3 coverage</dt><dd className="font-semibold tabular-nums">{pct(s.solv)}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        )}

        {view === "delta" && (
          d ? (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
              <div>
                <h3 className="text-sm font-semibold">Geo-grid difference matrix ({dayLabel(first.scannedAt)} vs {dayLabel(last.scannedAt)})</h3>
                <p className="mb-2 text-xs text-muted">The rank change at every grid point between the first and the latest scan.</p>
                <MapGrid ranks={last.ranks} center={last.center} radiusMiles={last.radiusMiles}
                  overlay={(i, j) => {
                    const c = d[i][j];
                    const txt = (r: number | null) => (r == null ? "20+" : String(r));
                    return c.change === 0
                      ? { text: c.now == null ? "20+" : "=", cls: "bg-surface text-muted ring-border" }
                      : { text: `${txt(c.was)}→${txt(c.now)}`, cls: c.change > 0 ? "bg-positive text-white" : "bg-negative text-white" };
                  }} />
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
                  <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-positive" />Rank improved</span>
                  <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-negative" />Rank dropped</span>
                  <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full border border-border bg-surface" />Unchanged (=)</span>
                </div>
              </div>
              <Takeaways notes={notes} />
            </div>
          ) : (
            <div className="space-y-4">
              <p className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm text-warn">The first and latest scans use different grid sizes ({first.size}×{first.size} and {last.size}×{last.size}), so their points can&apos;t be matched one by one. Compare scans of the same size.</p>
              <Takeaways notes={notes} />
            </div>
          )
        )}

        {view === "trend" && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
            <div className="rounded-xl border border-border p-4">
              <h3 className="text-sm font-semibold">AGR &amp; top-3 coverage timeline</h3>
              <p className="mb-3 text-xs text-muted">Lower AGR is better; higher top-3 coverage is better.</p>
              <TrendSvg scans={list} />
            </div>
            <Takeaways notes={notes} />
          </div>
        )}
      </div>

      <DialogFooter className="justify-between">
        <span className="text-xs text-muted">{list.length} scans loaded for comparison</span>
        <span className="flex gap-2">
          <button type="button" className={dialogBtn.secondary} onClick={() => scansCsv(list, "geo-grid-comparison")}><Download className="size-4" /> CSV</button>
          <button type="button" className={dialogBtn.secondary} onClick={() => window.print()}><Printer className="size-4" /> Print / PDF</button>
          <button type="button" className={dialogBtn.primary} onClick={onClose}>Done</button>
        </span>
      </DialogFooter>
    </Dialog>
  );
}

function Takeaways({ notes }: { notes: string[] }) {
  return (
    <section className="h-fit rounded-xl border border-accent/20 bg-accent-soft/40 p-4">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="size-4 text-accent" aria-hidden /> Key takeaways</h3>
      <ul className="space-y-1.5 text-sm text-secondary">
        {notes.map((n) => <li key={n} className="flex gap-2"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />{n}</li>)}
      </ul>
    </section>
  );
}

/** Two lines over the scan dates: AGR (left axis, 1 at the top) and top-3 coverage (right axis, %). */
function TrendSvg({ scans }: { scans: ScanView[] }) {
  const W = 640, H = 300, L = 40, R = 44, T = 16, B = 40;
  const t = scans.map((s) => Date.parse(s.scannedAt));
  const t0 = Math.min(...t), t1 = Math.max(...t);
  const x = (v: number) => L + (t1 === t0 ? (W - L - R) / 2 : ((v - t0) / (t1 - t0)) * (W - L - R));
  const maxAgr = Math.max(5, Math.ceil(Math.max(...scans.map((s) => s.agr ?? 0)) + 1));
  const yA = (v: number) => T + ((v - 1) / (maxAgr - 1)) * (H - T - B);
  const yP = (v: number) => T + (1 - v / 100) * (H - T - B);
  const line = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join(" ");
  const agrPts = scans.flatMap((s, i) => (s.agr == null ? [] : [[x(t[i]), yA(s.agr)] as [number, number]]));
  const covPts = scans.flatMap((s, i) => (s.solv == null ? [] : [[x(t[i]), yP(s.solv)] as [number, number]]));
  const ticks = Array.from({ length: 5 }, (_, i) => 1 + ((maxAgr - 1) * i) / 4);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`AGR from ${scans[0].agr ?? "—"} to ${scans[scans.length - 1].agr ?? "—"} over ${scans.length} scans`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={yA(v)} y2={yA(v)} stroke="var(--hairline)" strokeDasharray="3 4" />
            <text x={L - 6} y={yA(v) + 3} fontSize="10" textAnchor="end" fill="var(--muted)">{v.toFixed(v % 1 ? 1 : 0)}</text>
            <text x={W - R + 6} y={yA(v) + 3} fontSize="10" fill="var(--muted)">{Math.round(100 - ((v - 1) / (maxAgr - 1)) * 100)}%</text>
          </g>
        ))}
        {scans.map((s, i) => <text key={s.id} x={x(t[i])} y={H - B + 18} fontSize="10" textAnchor="middle" fill="var(--muted)">{new Date(s.scannedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</text>)}
        <path d={line(covPts)} fill="none" stroke="var(--positive)" strokeWidth="2" strokeDasharray="5 4" />
        <path d={line(agrPts)} fill="none" stroke="var(--accent)" strokeWidth="2.5" />
        {covPts.map(([a, b], i) => <circle key={`c${i}`} cx={a} cy={b} r="4" fill="var(--surface)" stroke="var(--positive)" strokeWidth="2" />)}
        {agrPts.map(([a, b], i) => <circle key={`a${i}`} cx={a} cy={b} r="4.5" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2.5" />)}
      </svg>
      <div className="mt-1 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 bg-accent" />AGR (left)</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-5 border-t-2 border-dashed border-positive" />Top-3 coverage (right)</span>
      </div>
      <table className="mt-3 w-full text-xs">
        <thead><tr className="text-left text-muted"><th className="py-1 font-medium">Scan</th><th className="py-1 text-right font-medium">AGR</th><th className="py-1 text-right font-medium">Top-3</th><th className="py-1 text-right font-medium">Share of voice</th><th className="py-1 text-right font-medium">Found</th></tr></thead>
        <tbody>{scans.map((s, i) => {
          const prev = scans[i - 1];
          const better = prev && s.agr != null && prev.agr != null && s.agr !== prev.agr ? s.agr < prev.agr : null;
          return (
            <tr key={s.id} className="border-t border-hairline">
              <td className="py-1">{dayLabel(s.scannedAt)}</td>
              <td className="py-1 text-right tabular-nums">{f2(s.agr)} {better != null && (better ? <ArrowUp className="inline size-3 text-positive" aria-label="better" /> : <ArrowDown className="inline size-3 text-negative" aria-label="worse" />)}</td>
              <td className="py-1 text-right tabular-nums">{pct(s.solv)}</td><td className="py-1 text-right tabular-nums">{pct(s.sov)}</td><td className="py-1 text-right tabular-nums">{s.found}/{s.searched}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}
