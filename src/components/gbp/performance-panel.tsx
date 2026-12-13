"use client";

import { useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Info } from "lucide-react";
import { bucketKey } from "@/components/charts/chart-group";
import { cn } from "@/lib/utils";

/** [date, calls, bookings, directions, website clicks, messages] for one day, summed over the shown locations */
export type GbpPerfDay = [string, number, number, number, number, number];

const TABS = [
  { k: "overview", label: "Overview", idx: [1, 2, 3, 4, 5], title: "Business Profile interactions", color: "#1a73e8" },
  { k: "calls", label: "Calls", idx: [1], title: "Calls made from your Business Profile", color: "#1a73e8" },
  { k: "bookings", label: "Bookings", idx: [2], title: "Bookings made from your Business Profile", color: "#1a73e8" },
  { k: "directions", label: "Directions", idx: [3], title: "Direction requests from your Business Profile", color: "#1a73e8" },
  { k: "website", label: "Website clicks", idx: [4], title: "Website clicks made from your Business Profile", color: "#1a73e8" },
  { k: "all", label: "All in one chart", idx: [], title: "Every interaction type side by side", color: "" },
] as const;
type TabK = (typeof TABS)[number]["k"];
const LINES = [
  { idx: 1, label: "Calls", color: "#1a73e8" }, { idx: 2, label: "Bookings", color: "#9334e6" }, { idx: 3, label: "Directions", color: "#1e8e3e" },
  { idx: 4, label: "Website clicks", color: "#e8710a" }, { idx: 5, label: "Messages", color: "#d01884" },
] as const;

const nf = new Intl.NumberFormat("en-US");
const monthLabel = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const dayLabel = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Business Profile performance as Google shows it: interactions, calls, bookings, directions and website clicks,
 * one point per month (one per day when the period is a single month), with the total and the change against the
 * period before. "All in one chart" draws every interaction type as its own line.
 */
export function GbpPerformancePanel({ daily, prevDaily, start, end, compare, prevLabel }: {
  daily: GbpPerfDay[]; prevDaily: GbpPerfDay[]; start: string; end: string; compare: boolean; prevLabel: string;
}) {
  const [tab, setTab] = useState<TabK>("overview");
  const [tip, setTip] = useState(false);
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  const monthly = days > 31;
  const t = TABS.find((x) => x.k === tab)!;
  const sumOf = (d: GbpPerfDay, idx: readonly number[]) => idx.reduce((a, i) => a + Number(d[i] ?? 0), 0);

  const data = useMemo(() => {
    const by = new Map<string, Record<string, number | string | null>>();
    for (let x = Date.parse(`${start}T00:00:00Z`); x <= Date.parse(`${end}T00:00:00Z`); x += 86_400_000) {
      const k = monthly ? bucketKey(new Date(x).toISOString().slice(0, 10), "month", start) : new Date(x).toISOString().slice(0, 10);
      if (!by.has(k)) by.set(k, { date: k, value: null, ...Object.fromEntries(LINES.map((l) => [`l${l.idx}`, null])) });
    }
    for (const d of daily) {
      const k = monthly ? bucketKey(d[0], "month", start) : d[0], b = by.get(k);
      if (!b) continue;
      b.value = Number(b.value ?? 0) + sumOf(d, t.idx);
      for (const l of LINES) b[`l${l.idx}`] = Number(b[`l${l.idx}`] ?? 0) + Number(d[l.idx] ?? 0);
    }
    return [...by.values()];
  }, [daily, monthly, start, end, t.idx]);

  const total = (rows: GbpPerfDay[], idx: readonly number[]) => rows.reduce((a, d) => a + sumOf(d, idx), 0);
  const idxs = tab === "all" ? [1, 2, 3, 4, 5] : [...t.idx];
  const cur = total(daily, idxs), prev = compare && prevDaily.length ? total(prevDaily, idxs) : null;
  const change = prev ? cur / prev - 1 : null;

  return (
    <section aria-label="Business Profile performance" className="rounded-[10px] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Performance</h2>
        <span className="text-xs text-muted">{monthly ? "Per month" : "Per day"} · pick a single month in the date bar to see it day by day</span>
      </div>
      <div role="tablist" aria-label="Interaction type" className="mt-3 flex flex-wrap gap-1 border-b border-border">
        {TABS.map((x) => (
          <button key={x.k} type="button" role="tab" aria-selected={tab === x.k} onClick={() => setTab(x.k)}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", tab === x.k ? "border-[#1a73e8] text-[#1a73e8]" : "border-transparent text-secondary hover:text-foreground")}>{x.label}</button>
        ))}
      </div>

      <div className="mt-4">
        <p className="text-[34px] font-normal leading-none tabular-nums">{nf.format(cur)}</p>
        <p className="mt-1.5 flex items-center gap-1.5 text-sm text-secondary">
          {t.title}
          {tab === "overview" && (
            <span className="relative">
              <button type="button" aria-label="What are Business Profile interactions?" aria-expanded={tip} onClick={() => setTip((v) => !v)} onBlur={() => setTip(false)} className="text-muted hover:text-foreground"><Info className="size-4" /></button>
              {tip && (
                <span role="tooltip" className="absolute left-1/2 top-6 z-20 w-72 -translate-x-1/2 rounded-lg border border-border bg-surface p-3 text-xs text-secondary shadow-lg">
                  Interactions are the times people took an action on your Business Profile: calls, bookings, direction requests, website clicks and messages. One person can make several interactions.
                </span>
              )}
            </span>
          )}
        </p>
        {change != null && <p className={cn("mt-1 text-sm font-medium", change >= 0 ? "text-positive" : "text-negative")}>{change >= 0 ? "↗ +" : "↘ "}{(change * 100).toFixed(1)}% <span className="font-normal text-muted">(vs {prevLabel}, {nf.format(prev!)})</span></p>}
      </div>

      <div className="mt-4 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--hairline)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={(d: string) => (monthly ? monthLabel(d) : dayLabel(d))} tick={{ fontSize: 11, fill: "var(--muted)" }} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
            <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--foreground)" }}
              labelFormatter={(d) => (monthly ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : dayLabel(String(d)))}
              formatter={(v, name) => [v == null ? "—" : nf.format(Number(v)), name === "value" ? t.label === "Overview" ? "Interactions" : t.label : LINES.find((l) => `l${l.idx}` === name)?.label ?? String(name)]} />
            {tab === "all"
              ? LINES.map((l) => <Line key={l.idx} type="linear" dataKey={`l${l.idx}`} stroke={l.color} strokeWidth={2} dot={{ r: monthly ? 4 : 2, fill: "var(--surface)", strokeWidth: 2 }} isAnimationActive={false} />)
              : <Area type="linear" dataKey="value" stroke={t.color} strokeWidth={2} fill={t.color} fillOpacity={0.08} dot={{ r: monthly ? 5 : 3, fill: "var(--surface)", stroke: t.color, strokeWidth: 2 }} activeDot={{ r: 6, fill: t.color }} isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {tab === "all" && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
          {LINES.map((l) => <li key={l.idx} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: l.color }} />{l.label} · {nf.format(total(daily, [l.idx]))}</li>)}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-muted">Source: Google Business Profile. Google reports a few days late, so the latest {monthly ? "month" : "days"} can still change.</p>
    </section>
  );
}
