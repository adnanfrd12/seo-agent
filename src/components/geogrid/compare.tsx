"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Download, Printer, Sparkles, TrendingUp, X } from "lucide-react";
import { delta, takeaways, type ScanView } from "@/lib/geogrid/shared";
import { cn } from "@/lib/utils";
import { MapGrid } from "./map-grid";
import { scansCsv } from "./scan-csv";
import { SourceNote } from "@/components/dashboard/source";

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const f2 = (n: number | null) => (n == null ? "—" : n.toFixed(2));
const pct = (n: number | null) => (n == null ? "—" : `${n.toFixed(1)}%`);
const rk = (r: number | null) => (r == null ? "20+" : String(r));

type View = "side" | "delta" | "trend";

/**
 * The comparison report (also what Export opens): selected scans oldest first, side by side, the rank change at
 * every point (Rank Delta Matrix) and the AGR / top-3 coverage timeline, with the headline numbers on a dark band.
 */
export function CompareDialog({ onClose, scans, initialView = "side" }: { onClose: () => void; scans: ScanView[]; initialView?: View }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<View>(initialView);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const list = [...scans].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt));
  if (!list.length) return null;
  const first = list[0], last = list[list.length - 1];
  const kws = [...new Set(list.map((s) => s.keyword.toLowerCase()))];
  const agrChange = first.agr != null && last.agr != null ? last.agr - first.agr : null;
  const improved = agrChange != null && agrChange <= 0;
  const top3Gain = first.solv != null && last.solv != null ? last.solv - first.solv : null;
  const d = delta(first.ranks, last.ranks);
  const notes = takeaways(list);

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      aria-label="Scan comparison"
      className="app-dialog m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-[110rem] overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl backdrop:bg-slate-900/70 backdrop:backdrop-blur-sm print:max-h-none print:shadow-none">
      <div className="flex max-h-[92dvh] flex-col">
        {/* header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-accent-soft px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-accent">Scan comparison</span>
              <span className="font-mono text-xs text-muted">Comparing {list.length} scan{list.length === 1 ? "" : "s"} ({dayLabel(first.scannedAt)} → {dayLabel(last.scannedAt)})</span>
            </div>
            <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{last.business} — {kws.length === 1 ? last.keyword : `${kws.length} keywords`}</h2>
            {kws.length > 1 && <p className="mt-0.5 text-xs text-warn">These scans are of different keywords: compare scans of one keyword for a fair picture.</p>}
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <div className="inline-flex rounded-xl bg-surface-muted p-1" role="tablist" aria-label="Comparison view">
              {([["side", "Side-by-Side"], ["delta", "Rank Delta Matrix"], ["trend", "AGR Trend"]] as const).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={view === k} type="button" onClick={() => setView(k)}
                  className={cn("rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", view === k ? "bg-surface text-accent shadow-sm" : "text-secondary hover:text-foreground")}>{l}</button>
              ))}
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-foreground"><X className="size-5" /></button>
          </div>
        </div>

        {/* headline band */}
        <dl className="grid grid-cols-2 gap-4 border-b border-accent/15 bg-accent-soft/60 px-6 py-4 text-foreground sm:grid-cols-4">
          <div><dt className="text-sm text-secondary">Baseline AGR ({dayLabel(first.scannedAt)})</dt><dd className="font-mono text-xl font-bold">{f2(first.agr)}</dd></div>
          <div><dt className="text-sm text-secondary">Latest AGR ({dayLabel(last.scannedAt)})</dt><dd className="font-mono text-xl font-bold">{f2(last.agr)}</dd></div>
          <div><dt className="text-sm text-secondary">AGR Change</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span className={cn("font-mono text-xl font-bold", improved ? "text-positive" : "text-negative")}>{agrChange == null ? "—" : agrChange > 0 ? `+${agrChange.toFixed(2)}` : agrChange.toFixed(2)}</span>
              {agrChange != null && <span className={cn("rounded px-1.5 py-0.5 text-xs font-semibold", agrChange === 0 ? "bg-surface-muted text-secondary" : improved ? "bg-positive/20 text-positive" : "bg-negative/20 text-negative")}>{agrChange === 0 ? "= Unchanged" : improved ? "↑ Rank Improved" : "↓ Rank Dropped"}</span>}
            </dd></div>
          <div><dt className="text-sm text-secondary">Top 3 Map Pack Gain</dt>
            <dd className="flex items-center gap-1.5"><span className={cn("font-mono text-xl font-bold", (top3Gain ?? 0) >= 0 ? "text-positive" : "text-negative")}>{top3Gain == null ? "—" : top3Gain >= 0 ? `+${top3Gain.toFixed(1)}%` : `${top3Gain.toFixed(1)}%`}</span><Sparkles className="size-4 text-accent" aria-hidden /></dd></div>
        </dl>

        {/* body */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-surface-sunken p-6 print:overflow-visible">
          {view === "side" && (
            <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              {list.map((s) => (
                <article key={s.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                  <div className="mb-4 flex items-start justify-between gap-2 border-b border-hairline pb-4">
                    <div className="min-w-0"><p className="text-lg font-bold">{dayLabel(s.scannedAt)}</p><p className="text-sm text-muted">{s.size}x{s.size} Grid{kws.length > 1 ? ` · ${s.keyword}` : ""}</p></div>
                    <div className="text-right"><p className="text-sm text-muted">Average Grid Rank</p><p className="font-mono text-xl font-bold text-accent">AGR {f2(s.agr)}</p></div>
                  </div>
                  <MapGrid ranks={s.ranks} center={s.center} radiusMiles={s.radiusMiles} className="rounded-xl" />
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div className="rounded-xl bg-surface-sunken px-3 py-2"><dt className="text-xs text-muted">Share of Voice</dt><dd className="font-mono font-bold">{pct(s.sov)}</dd></div>
                    <div className="rounded-xl bg-surface-sunken px-3 py-2"><dt className="text-xs text-muted">Top 3 Coverage</dt><dd className="font-mono font-bold">{pct(s.solv)}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
          )}

          {view === "delta" && (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <section className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="text-lg font-bold">Geo-Grid Difference Matrix ({dayLabel(first.scannedAt)} vs {dayLabel(last.scannedAt)})</h3>
                <p className="mb-4 text-sm text-muted">Shows exact rank position changes for each grid coordinate point over time.</p>
                {d ? (
                  <>
                    <div className="grid gap-1.5 rounded-xl border border-hairline bg-surface-sunken p-3 sm:gap-2 sm:p-4" style={{ gridTemplateColumns: `repeat(${d.length}, minmax(0, 1fr))` }}>
                      {d.flatMap((row, i) => row.map((c, j) => {
                        const up = c.change > 0, down = c.change < 0;
                        return (
                          <div key={`${i}-${j}`} title={`Row ${i + 1}, Col ${j + 1}: ${rk(c.was)} → ${rk(c.now)} (Delta: ${up ? "+" : ""}${c.change})`}
                            className={cn("flex aspect-square min-w-0 flex-col items-center justify-center rounded-lg border leading-tight [container-type:inline-size]",
                              up ? "border-positive bg-positive text-white" : down ? "border-negative bg-negative text-white" : "border-slate-300 bg-slate-200 text-slate-600 dark:border-border dark:bg-surface-muted dark:text-secondary")}>
                            <span className="text-[28cqw] font-extrabold">{up ? `+${c.change}` : down ? c.change : "="}</span>
                            <span className="text-[17cqw] opacity-90">{rk(c.was)}→{rk(c.now)}</span>
                          </div>
                        );
                      }))}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
                      <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded bg-positive" />Rank Improved (+)</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded bg-negative" />Rank Dropped (-)</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded bg-slate-300" />Unchanged (=)</span>
                    </div>
                  </>
                ) : <p className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm text-warn">The first and latest scans use different grid sizes ({first.size}x{first.size} and {last.size}x{last.size}), so their points can&apos;t be matched one by one. Compare scans of the same size.</p>}
                <SourceNote src={[...new Set(scans.map((s) => (s.source === "lbm" ? "lbm" : "dfs")))]} />
              </section>
              <Takeaways first={first} last={last} notes={notes} />
            </div>
          )}

          {view === "trend" && (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
              <section className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="text-lg font-bold">AGR &amp; Top-3 Coverage Timeline</h3>
                <p className="mb-4 text-sm text-muted">Tracking metric improvements across selected historical scan dates.</p>
                <TrendSvg scans={list} />
                <SourceNote src={[...new Set(scans.map((s) => (s.source === "lbm" ? "lbm" : "dfs")))]} />
              </section>
              <Takeaways first={first} last={last} notes={notes} />
            </div>
          )}
        </div>

        {/* footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-6 py-3 print:hidden">
          <span className="font-mono text-sm text-muted">{list.length} Scan{list.length === 1 ? "" : "s"} Loaded for Comparison</span>
          <span className="flex gap-2">
            <button type="button" onClick={() => scansCsv(list, "geo-grid-comparison")} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"><Download className="size-4" /> CSV</button>
            <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"><Printer className="size-4" /> Print / PDF</button>
            <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-xl bg-accent px-6 text-sm font-bold text-accent-foreground hover:opacity-90">Done</button>
          </span>
        </div>
      </div>
    </dialog>
  );
}

function Takeaways({ first, last, notes }: { first: ScanView; last: ScanView; notes: string[] }) {
  const up = (last.solv ?? 0) >= (first.solv ?? 0), same = (last.solv ?? 0) === (first.solv ?? 0), better = (last.agr ?? 99) <= (first.agr ?? 99), still = last.agr === first.agr;
  return (
    <section className="h-fit rounded-2xl border border-border bg-surface p-6 shadow-sm">
      <h4 className="mb-4 flex items-center gap-2 text-lg font-bold"><Sparkles className="size-5 text-accent" aria-hidden /> SEO Progression Key Takeaways</h4>
      <ul className="space-y-3 text-sm">
        <li className={cn("flex gap-2.5 rounded-xl border p-3", up ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40" : "border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/40")}>
          <CheckCircle2 className={cn("mt-0.5 size-5 shrink-0", up ? "text-emerald-600" : "text-rose-600")} aria-hidden />
          <span><strong>{same ? "Map Pack Coverage Held:" : up ? "Inner Radius Expansion:" : "Map Pack Contraction:"}</strong> {same ? `Top 3 map pack rankings held at ${pct(last.solv)} of the grid.` : `Top 3 map pack rankings ${up ? "increased" : "decreased"} from ${pct(first.solv)} to ${pct(last.solv)}.`}</span>
        </li>
        <li className="flex gap-2.5 rounded-xl border border-accent/20 bg-accent-soft/60 p-3">
          <TrendingUp className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <span><strong>AGR Velocity:</strong> {still ? `Average grid rank stayed at ${f2(last.agr)}.` : `Average grid rank moved from ${f2(first.agr)} to ${f2(last.agr)}, ${better ? "showing steady organic momentum" : "losing ground: check reviews, posts and competitors in the weak areas"}.`}</span>
        </li>
        {notes.slice(2).map((n) => <li key={n} className="flex gap-2.5 rounded-xl border border-hairline bg-surface-sunken p-3 text-secondary"><span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />{n}</li>)}
      </ul>
      <SourceNote src={[...new Set([first, last].map((s) => (s.source === "lbm" ? "lbm" : "dfs")))]} kind="calc" />
    </section>
  );
}

/** Smooth lines over the scan dates: AGR (left axis, reversed: 1 at the top) and top-3 coverage (right axis, %). */
function TrendSvg({ scans }: { scans: ScanView[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 900, H = 340, L = 44, R = 50, T = 16, B = 34;
  const n = scans.length;
  const x = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const maxAgr = Math.max(10, Math.ceil(Math.max(...scans.map((s) => s.agr ?? 0))));
  const yA = (v: number) => T + ((v - 1) / (maxAgr - 1)) * (H - T - B);
  const yP = (v: number) => T + (1 - v / 100) * (H - T - B);
  // monotone-ish smooth path (Catmull-Rom to Bezier)
  const smooth = (pts: [number, number][]) => pts.length < 2 ? "" : pts.reduce((acc, p, i) => {
    if (i === 0) return `M${p[0]},${p[1]}`;
    const p0 = pts[i - 2] ?? pts[i - 1], p1 = pts[i - 1], p3 = pts[i + 1] ?? p;
    const c1 = [p1[0] + (p[0] - p0[0]) / 6, p1[1] + (p[1] - p0[1]) / 6], c2 = [p[0] - (p3[0] - p1[0]) / 6, p[1] - (p3[1] - p1[1]) / 6];
    return `${acc} C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  }, "");
  const agrPts = scans.flatMap((s, i) => (s.agr == null ? [] : [[x(i), yA(s.agr)] as [number, number]]));
  const covPts = scans.flatMap((s, i) => (s.solv == null ? [] : [[x(i), yP(s.solv)] as [number, number]]));
  const aTicks = [1, ...Array.from({ length: Math.floor((maxAgr - 1) / 3) }, (_, k) => 1 + (k + 1) * 3)].filter((v) => v <= maxAgr);
  const h = hover != null ? scans[hover] : null;
  return (
    <div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`AGR from ${f2(scans[0].agr)} to ${f2(scans[n - 1].agr)} over ${n} scans`} onMouseLeave={() => setHover(null)}>
          {[0, 25, 50, 75, 100].map((v) => <line key={v} x1={L} x2={W - R} y1={yP(v)} y2={yP(v)} stroke="var(--hairline)" strokeDasharray="3 3" />)}
          {scans.map((_, i) => <line key={i} x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke="var(--hairline)" strokeDasharray="3 3" />)}
          <line x1={L} x2={L} y1={T} y2={H - B} stroke="var(--accent)" />
          <line x1={W - R} x2={W - R} y1={T} y2={H - B} stroke="var(--positive)" />
          {aTicks.map((v) => <text key={v} x={L - 8} y={yA(v) + 4} fontSize="12" textAnchor="end" fill="var(--accent)">{v}</text>)}
          {[0, 25, 50, 75, 100].map((v) => <text key={v} x={W - R + 8} y={yP(v) + 4} fontSize="12" fill="var(--positive)">{v}</text>)}
          {scans.map((s, i) => <text key={s.id} x={x(i)} y={H - B + 20} fontSize="12" textAnchor="middle" fill="var(--muted)">{new Date(s.scannedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</text>)}
          <path d={smooth(covPts)} fill="none" stroke="var(--positive)" strokeWidth="3" />
          <path d={smooth(agrPts)} fill="none" stroke="var(--accent)" strokeWidth="3" />
          {covPts.map(([a, b], i) => <circle key={`c${i}`} cx={a} cy={b} r="5" fill="#fff" stroke="var(--positive)" strokeWidth="3" />)}
          {agrPts.map(([a, b], i) => <circle key={`a${i}`} cx={a} cy={b} r="5" fill="#fff" stroke="var(--accent)" strokeWidth="3" />)}
          {scans.map((s, i) => <rect key={`h${s.id}`} x={x(i) - (W - L - R) / Math.max(1, n - 1) / 2} y={T} width={(W - L - R) / Math.max(1, n - 1)} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />)}
        </svg>
        {h && hover != null && (
          <div className="pointer-events-none absolute top-2 rounded-xl border border-border bg-foreground px-3 py-2 text-xs text-surface shadow-lg" style={{ left: `${(x(hover) / W) * 100}%`, transform: hover > n / 2 ? "translateX(-105%)" : "translateX(5%)" }}>
            <p className="font-semibold">{dayLabel(h.scannedAt)}</p>
            <p >AGR (Rank): {f2(h.agr)}</p>
            <p >Top 3 Pack %: {pct(h.solv)}</p>
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap justify-center gap-5 text-sm">
        <span className="inline-flex items-center gap-1.5" style={{ color: "var(--accent)" }}><span className="h-0.5 w-5" style={{ background: "var(--accent)" }} />AGR (Rank) · lower is better</span>
        <span className="inline-flex items-center gap-1.5" style={{ color: "var(--positive)" }}><span className="h-0.5 w-5" style={{ background: "var(--positive)" }} />Top 3 Pack %</span>
      </div>
      <table className="mt-4 w-full text-xs">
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
