"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LayoutGrid, Loader2, Rows3, Search } from "lucide-react";
import { setActiveClient } from "@/app/(dashboard)/client-actions";
import { cn } from "@/lib/utils";
import {
  RANGES, SOURCES, SOURCE_IDS, change, fmtValue, sumBase,
  type Base, type ClientSeries, type CompareMode, type MetricDef, type SourceId,
} from "@/lib/portfolio/metrics";

type Gran = "day" | "week" | "month";
type Filter = "all" | "up" | "down" | "none";
type Sort = "name" | "value" | "change";

const seg = "rounded-md px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent";
const segOn = "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]";
const segOff = "text-secondary hover:text-foreground";
const field = "rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent";

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** Monday of the week of an ISO date. */
function weekOf(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

interface Point { label: string; cur: Base | null; prev: Base | null }

/** Days grouped into weeks or months (the comparison day under each day goes into the same bucket). */
function bucket(s: ClientSeries, g: Gran): Point[] {
  if (g === "day") return s.dates.map((d, i) => ({ label: fmtDay(d), cur: s.cur[i], prev: s.prev[i] }));
  const keys = new Map<string, number[]>();
  s.dates.forEach((d, i) => {
    const k = g === "week" ? weekOf(d) : d.slice(0, 7);
    keys.set(k, [...(keys.get(k) ?? []), i]);
  });
  return [...keys.entries()].map(([k, idx]) => ({
    label: g === "week" ? `Week of ${fmtDay(k)}` : fmtMonth(`${k}-01`),
    cur: sumBase(idx.map((i) => s.cur[i])),
    prev: sumBase(idx.map((i) => s.prev[i])),
  }));
}

/** A change, coloured by whether it is good (a falling position is good). */
function Delta({ v, lower, className }: { v: number | null; lower?: boolean; className?: string }) {
  if (v == null) return <span className={cn("text-xs text-faint", className)}>—</span>;
  const good = lower ? v < 0 : v > 0;
  const flat = Math.abs(v) < 0.005;
  return (
    <span className={cn("text-xs tabular-nums", flat ? "text-muted" : good ? "text-positive" : "text-negative", className)}>
      {flat ? "±0%" : `${v > 0 ? "▲" : "▼"} ${Math.abs(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`}
    </span>
  );
}

/** The period's line (solid) over the comparison period's (dotted), with a hover/focus readout per point. */
function Spark({ points, metric, height = 64, compareLabel }: { points: Point[]; metric: MetricDef; height?: number; compareLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 300, H = height, pad = 4;
  const cur = points.map((p) => (p.cur ? metric.of(p.cur) : null));
  const prev = points.map((p) => (p.prev ? metric.of(p.prev) : null));
  const vals = [...cur, ...prev].filter((v): v is number => v != null);
  if (!vals.length) return <div className="grid place-items-center text-xs text-muted" style={{ height: H }}>No data in this period</div>;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (!metric.lower) lo = Math.min(0, lo);
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => (points.length === 1 ? W / 2 : pad + (i / (points.length - 1)) * (W - 2 * pad));
  // position: 1 is best, drawn at the top
  const y = (v: number) => (metric.lower ? pad + ((v - lo) / (hi - lo)) * (H - 2 * pad) : H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad));
  const path = (arr: (number | null)[]) => arr.reduce((d, v, i) => (v == null ? d : `${d}${d && arr[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`), "");
  const h = hover;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block w-full" style={{ height: H }} role="img"
        aria-label={`${metric.label}, ${points.length} points`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round(((e.clientX - r.left) / r.width) * (points.length - 1));
          setHover(Math.max(0, Math.min(points.length - 1, i)));
        }}>
        <path d={path(prev)} fill="none" stroke="var(--series-prev)" strokeWidth={1.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        <path d={path(cur)} fill="none" stroke="var(--series)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {h != null && <line x1={x(h)} x2={x(h)} y1={0} y2={H} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        {h != null && cur[h] != null && <circle cx={x(h)} cy={y(cur[h]!)} r={3} fill="var(--series)" vectorEffect="non-scaling-stroke" />}
      </svg>
      {h != null && (
        <div role="tooltip" className={cn("pointer-events-none absolute top-0 z-10 w-max rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-md", h > points.length / 2 ? "right-0" : "left-0")}>
          <p className="font-medium">{points[h].label}</p>
          <p className="tabular-nums"><span className="text-muted">{metric.label}:</span> {fmtValue(cur[h], metric.fmt)}</p>
          <p className="tabular-nums text-muted">{compareLabel}: {fmtValue(prev[h], metric.fmt)}</p>
        </div>
      )}
    </div>
  );
}

interface Row { s: ClientSeries; points: Point[]; totals: { cur: Base | null; prev: Base | null } }

export function PortfolioView({ source, series, start, end, mode, rangeKey, activeClientId }: {
  source: SourceId; series: ClientSeries[]; start: string; end: string; mode: CompareMode; rangeKey: string; activeClientId: string;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const def = SOURCES[source];
  const [metricKey, setMetricKey] = useState(def.metrics[0].key);
  const metric = def.metrics.find((m) => m.key === metricKey) ?? def.metrics[0];
  const [gran, setGran] = useState<Gran>(rangeKey === "90" || rangeKey === "custom" ? "week" : "day");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("value");
  const [cs, setCs] = useState(start), [ce, setCe] = useState(end);
  const [opening, setOpening] = useState<string | null>(null);
  const [pending, start_] = useTransition();
  const compareLabel = mode === "year" ? "Year before" : "Previous period";

  const go = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v == null) q.delete(k); else q.set(k, v); }
    start_(() => router.push(`/all-clients?${q.toString()}`));
  };
  const open = (id: string, href: string) => {
    setOpening(id);
    start_(async () => {
      const r = id === activeClientId ? { ok: true } : await setActiveClient(id);
      if (r.ok) router.push(href); else setOpening(null);
    });
  };

  const rows: Row[] = useMemo(() => series.map((s) => ({ s, points: bucket(s, gran), totals: { cur: sumBase(s.cur), prev: sumBase(s.prev) } })), [series, gran]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const val = (r: Row) => (r.totals.cur ? metric.of(r.totals.cur) : null);
    const chg = (r: Row) => change(val(r), r.totals.prev ? metric.of(r.totals.prev) : null);
    const good = (r: Row) => { const c = chg(r); return c == null ? null : metric.lower ? -c : c; };
    return rows
      .filter((r) => !q || r.s.name.toLowerCase().includes(q))
      .filter((r) => filter === "all" ? true : filter === "none" ? !r.totals.cur : filter === "up" ? (good(r) ?? 0) > 0.005 : (good(r) ?? 0) < -0.005)
      .sort((a, b) => {
        if (sort === "name") return a.s.name.localeCompare(b.s.name);
        // clients without data last
        const ka = sort === "value" ? val(a) : good(a), kb = sort === "value" ? val(b) : good(b);
        if (ka == null || kb == null) return ka == null && kb == null ? a.s.name.localeCompare(b.s.name) : ka == null ? 1 : -1;
        return sort === "value" && metric.lower ? ka - kb : kb - ka;
      });
  }, [rows, query, filter, sort, metric]);
  const withData = rows.filter((r) => r.totals.cur).length;

  return (
    <div className="space-y-4">
      {/* source tabs */}
      <nav aria-label="Data source" className="flex flex-wrap gap-1 border-b border-border">
        {SOURCE_IDS.map((id) => {
          const q = new URLSearchParams(sp.toString()); q.set("src", id);
          return (
            <Link key={id} href={`/all-clients?${q.toString()}`} aria-current={id === source ? "page" : undefined}
              className={cn("-mb-px border-b-2 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent", id === source ? "border-accent font-medium text-foreground" : "border-transparent text-secondary hover:text-foreground")}>
              {SOURCES[id].label}
            </Link>
          );
        })}
      </nav>

      {/* period, comparison, grouping */}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-muted">
          <span className="block">Period</span>
          <select className={field} value={rangeKey} onChange={(e) => (e.target.value === "custom" ? go({ range: "custom", start: cs, end: ce }) : go({ range: e.target.value, start: null, end: null }))}>
            {RANGES.map((r) => <option key={r.key} value={r.key}>Last {r.label}</option>)}
            <option value="custom">Custom</option>
          </select>
        </label>
        {rangeKey === "custom" && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); go({ range: "custom", start: cs, end: ce }); }}>
            <label className="space-y-1 text-xs text-muted"><span className="block">From</span><input type="date" className={field} value={cs} max={ce} onChange={(e) => setCs(e.target.value)} /></label>
            <label className="space-y-1 text-xs text-muted"><span className="block">To</span><input type="date" className={field} value={ce} min={cs} onChange={(e) => setCe(e.target.value)} /></label>
            <button className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-muted">Apply</button>
          </form>
        )}
        <label className="space-y-1 text-xs text-muted">
          <span className="block">Compare with</span>
          <select className={field} value={mode} onChange={(e) => go({ compare: e.target.value === "year" ? "year" : null })}>
            <option value="previous">Previous period</option>
            <option value="year">Same period last year</option>
          </select>
        </label>
        <div className="space-y-1 text-xs text-muted">
          <span className="block">Group by</span>
          <div role="radiogroup" aria-label="Group by" className="inline-flex gap-0.5 rounded-lg bg-surface-muted p-[3px]">
            {(["day", "week", "month"] as const).map((g) => (
              <button key={g} type="button" role="radio" aria-checked={gran === g} onClick={() => setGran(g)} className={cn(seg, gran === g ? segOn : segOff)}>{g[0].toUpperCase() + g.slice(1)}</button>
            ))}
          </div>
        </div>
        {pending && <Loader2 className="mb-2 size-4 animate-spin text-muted" aria-label="Loading" />}
        <p className="mb-1.5 ml-auto text-xs text-muted">{fmtDay(start)} – {fmtDay(end)}, {end.slice(0, 4)} · dotted line: {compareLabel.toLowerCase()}</p>
      </div>

      {/* metric, search, filter, sort, view */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Chart metric" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-surface-muted p-[3px]">
          {def.metrics.map((m) => (
            <button key={m.key} type="button" role="radio" aria-checked={m.key === metric.key} onClick={() => setMetricKey(m.key)} className={cn(seg, m.key === metric.key ? segOn : segOff)}>{m.label}</button>
          ))}
        </div>
        <label className="relative ml-auto">
          <span className="sr-only">Search clients</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input className={cn(field, "w-48 pl-8")} placeholder="Search clients" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select className={field} aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">All clients</option>
          <option value="up">Improving</option>
          <option value="down">Declining</option>
          <option value="none">No data</option>
        </select>
        <select className={field} aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="value">Sort: {metric.label}</option>
          <option value="change">Sort: change</option>
          <option value="name">Sort: name</option>
        </select>
        <div role="radiogroup" aria-label="Layout" className="inline-flex gap-0.5 rounded-lg bg-surface-muted p-[3px]">
          <button type="button" role="radio" aria-checked={view === "grid"} aria-label="Grid" onClick={() => setView("grid")} className={cn(seg, view === "grid" ? segOn : segOff)}><LayoutGrid className="size-3.5" /></button>
          <button type="button" role="radio" aria-checked={view === "table"} aria-label="Table" onClick={() => setView("table")} className={cn(seg, view === "table" ? segOn : segOff)}><Rows3 className="size-3.5" /></button>
        </div>
      </div>
      <p className="text-xs text-muted">{withData} of {series.length} clients have {def.label} data in this period · showing {shown.length}</p>

      {shown.length === 0 ? (
        <p className="rounded-[10px] border border-border bg-surface p-6 text-center text-sm text-muted">No clients match.</p>
      ) : view === "grid" ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => (
            <li key={r.s.id} className="min-w-0 rounded-[10px] border border-border bg-surface">
              <button type="button" onClick={() => open(r.s.id, r.s.connected ? def.href : "/integrations")} disabled={pending}
                className="flex w-full min-w-0 items-center justify-between gap-2 rounded-t-[10px] border-b border-hairline px-4 py-2.5 text-left outline-none hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent">
                <span className="truncate text-sm font-semibold" title={r.s.name}>{r.s.name}</span>
                {opening === r.s.id ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted" /> : !r.s.connected && <span className="shrink-0 text-xs text-muted">Not connected</span>}
              </button>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-4 pt-3 sm:grid-cols-4">
                {def.metrics.map((m) => {
                  const c = r.totals.cur ? m.of(r.totals.cur) : null, p = r.totals.prev ? m.of(r.totals.prev) : null;
                  return (
                    <button key={m.key} type="button" onClick={() => setMetricKey(m.key)} title={`${compareLabel}: ${fmtValue(p, m.fmt)}`}
                      className={cn("min-w-0 rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent", m.key === metric.key && "bg-surface-muted")}>
                      <span className="block truncate text-[11px] text-muted">{m.label}</span>
                      <span className="block text-sm font-semibold tabular-nums">{fmtValue(c, m.fmt, true)}</span>
                      <Delta v={change(c, p)} lower={m.lower} />
                    </button>
                  );
                })}
              </div>
              <div className="px-4 pb-3 pt-2">
                {r.s.connected || r.totals.cur ? <Spark points={r.points} metric={metric} compareLabel={compareLabel} /> : <p className="py-5 text-center text-xs text-muted">{def.label} isn&apos;t connected for this client.</p>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-[10px] border border-border bg-surface">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="px-4 py-2 font-medium">Client</th>
                {def.metrics.map((m) => <th key={m.key} className="px-3 py-2 text-right font-medium">{m.label}</th>)}
                <th className="w-48 px-4 py-2 font-medium">{metric.label}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.s.id} className="border-b border-hairline last:border-0 hover:bg-surface-muted/50">
                  <td className="max-w-64 px-4 py-2">
                    <button type="button" onClick={() => open(r.s.id, r.s.connected ? def.href : "/integrations")} disabled={pending}
                      className="truncate text-left font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent" title={r.s.name}>{r.s.name}</button>
                    {!r.s.connected && <span className="block text-xs text-muted">Not connected</span>}
                  </td>
                  {def.metrics.map((m) => {
                    const c = r.totals.cur ? m.of(r.totals.cur) : null, p = r.totals.prev ? m.of(r.totals.prev) : null;
                    return (
                      <td key={m.key} className="px-3 py-2 text-right tabular-nums">
                        <span className="block">{fmtValue(c, m.fmt)}</span>
                        <Delta v={change(c, p)} lower={m.lower} />
                      </td>
                    );
                  })}
                  <td className="px-4 py-2">{r.totals.cur ? <Spark points={r.points} metric={metric} height={32} compareLabel={compareLabel} /> : <span className="text-xs text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
