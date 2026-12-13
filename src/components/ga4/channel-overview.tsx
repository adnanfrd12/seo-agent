"use client";

import { useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, ArrowUpDown, TrendingDown, TrendingUp } from "lucide-react";
import { bucketKey, bucketLabel, type ChartGroupBy } from "@/components/charts/chart-group";
import { cn } from "@/lib/utils";

/** [date, channel, sessions, key events] per day and channel, as get_ga4_channels returns them */
export type ChannelDay = [string, string, number, number];
export interface ChannelRow { channel: string; sessions: number | null; engaged_sessions: number | null; key_events: number | null; prev_sessions: number | null; prev_key_events: number | null }

// GA4's own channel colours, so the chart reads like Google Analytics
const COLORS: Record<string, string> = {
  "Direct": "#1a73e8", "Organic Search": "#1e8e3e", "Paid Search": "#e8710a", "Referral": "#9334e6", "Display": "#7b61ff",
  "Organic Social": "#d01884", "Paid Social": "#f538a0", "AI Assistant": "#9aa0a6", "Unassigned": "#5f6368", "Organic Video": "#d93025",
  "Paid Video": "#ea8600", "Email": "#12b5cb", "Affiliates": "#b06000", "Organic Shopping": "#188038", "Paid Shopping": "#f9ab00",
  "Cross-network": "#4285f4", "SMS": "#a142f4", "Mobile Push Notifications": "#e52592", "Paid Other": "#80868b", "(not set)": "#bdc1c6",
};
const EXTRA = ["#4285f4", "#34a853", "#fbbc04", "#ea4335", "#a142f4", "#24c1e0", "#f439a0", "#80868b"];
const colorOf = (c: string, i: number) => COLORS[c] ?? EXTRA[i % EXTRA.length];

const nf = new Intl.NumberFormat("en-US");
const pct = (n: number | null, d = 1) => (n == null || !Number.isFinite(n) ? "—" : `${(n * 100).toFixed(d)}%`);
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

type Metric = "sessions" | "key_events";
type SortKey = "channel" | "sessions" | "share" | "change" | "engaged_sessions" | "rate" | "key_events" | "key_rate";

/**
 * GA4 Overview top section: sessions (or key events) per channel over time as a stacked area chart, with a tooltip
 * listing every channel and the total, then the Channels table (share, change vs the previous period, engagement).
 */
export function Ga4ChannelOverview({ daily, rows, start, end, prevLabel }: {
  daily: ChannelDay[]; rows: ChannelRow[]; start: string; end: string; prevLabel: string;
}) {
  const [metric, setMetric] = useState<Metric>("sessions");
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  const [group, setGroup] = useState<ChartGroupBy>(days > 180 ? "month" : days > 60 ? "week" : "day");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "sessions", dir: -1 });

  // channels in table order (most sessions first), so colours and stacking match the legend
  const channels = useMemo(() => rows.filter((r) => (r.sessions ?? 0) > 0 || (r.key_events ?? 0) > 0).map((r) => r.channel), [rows]);
  const data = useMemo(() => {
    const idx = metric === "sessions" ? 2 : 3;
    const by = new Map<string, Record<string, number | string>>();
    // every day of the period gets a point (0 where GA4 had nothing), then days are summed into weeks / months
    for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) {
      const k = bucketKey(new Date(t).toISOString().slice(0, 10), group, start);
      if (!by.has(k)) by.set(k, Object.fromEntries([["date", k], ...channels.map((c) => [c, 0])]));
    }
    for (const row of daily) {
      const k = bucketKey(row[0], group, start), p = by.get(k);
      if (p && channels.includes(row[1])) p[row[1]] = Number(p[row[1]] ?? 0) + Number(row[idx] ?? 0);
    }
    return [...by.values()];
  }, [daily, channels, metric, group, start, end]);

  const totalSessions = rows.reduce((a, r) => a + (r.sessions ?? 0), 0);
  const totalKey = rows.reduce((a, r) => a + (r.key_events ?? 0), 0);
  const organic = rows.find((r) => r.channel === "Organic Search");
  const val = (r: ChannelRow, k: SortKey): number | string | null => {
    const se = r.sessions ?? 0;
    if (k === "channel") return r.channel;
    if (k === "share") return totalSessions ? se / totalSessions : null;
    if (k === "change") return r.prev_sessions ? se / r.prev_sessions - 1 : null;
    if (k === "rate") return se ? (r.engaged_sessions ?? 0) / se : null;
    if (k === "key_rate") return se ? (r.key_events ?? 0) / se : null;
    return r[k] ?? null;
  };
  const sorted = [...rows].filter((r) => (r.sessions ?? 0) > 0 || (r.key_events ?? 0) > 0).sort((a, b) => {
    const x = val(a, sort.key), y = val(b, sort.key);
    const d = typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : (x ?? -Infinity) - (y ?? -Infinity);
    return d * sort.dir || (b.sessions ?? 0) - (a.sessions ?? 0);
  });
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "channel" ? 1 : -1 }));
  const th = ({ k, children, left }: { k: SortKey; children: React.ReactNode; left?: boolean }) => (
    <th className={cn("px-3 py-2.5 font-medium", left ? "text-left" : "text-right")} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => sortBy(k)} className={cn("inline-flex items-center gap-1 hover:text-foreground", !left && "flex-row-reverse")}>
        {children}{sort.key === k ? (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-40" />}
      </button>
    </th>
  );
  const seg = (on: boolean) => cn("rounded-md px-3 py-1 text-xs font-medium", on ? "bg-surface-muted text-foreground shadow-sm" : "text-secondary hover:text-foreground");
  const empty = !channels.length;

  return (
    <section aria-label="Sessions and key events by channel" className="space-y-4">
      <div className="rounded-[10px] border border-border bg-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{metric === "sessions" ? "Sessions" : "Key events"} by channel</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Group by" className="inline-flex rounded-lg border border-border p-0.5">
              {(["day", "week", "month"] as const).map((g) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={seg(group === g)}>{g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}</button>)}
            </div>
            <div role="group" aria-label="Metric" className="inline-flex rounded-lg border border-border p-0.5">
              <button type="button" aria-pressed={metric === "sessions"} onClick={() => setMetric("sessions")} className={seg(metric === "sessions")}>Sessions</button>
              <button type="button" aria-pressed={metric === "key_events"} onClick={() => setMetric("key_events")} className={seg(metric === "key_events")}>Key events</button>
            </div>
          </div>
        </div>
        {empty ? <p className="py-10 text-center text-sm text-muted">No channel data for this period.</p>
          : metric === "key_events" && totalKey === 0 ? <p className="py-10 text-center text-sm text-muted">No key events in this period. Mark calls, form submits and other goals as key events in GA4 to see them here.</p> : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--hairline)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(d: string) => bucketLabel(d, group === "week" ? "day" : group)} tick={{ fontSize: 11, fill: "var(--muted)" }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
                <Tooltip content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const items = payload.filter((p) => Number(p.value) > 0).sort((a, b) => Number(b.value) - Number(a.value));
                  const sum = payload.reduce((a, p) => a + Number(p.value ?? 0), 0);
                  return (
                    <div className="rounded-lg border border-border bg-surface p-2.5 text-xs shadow-md">
                      <p className="mb-1 font-semibold">{group === "day" ? dayLabel(String(label)) : bucketLabel(String(label), group)}</p>
                      {items.map((p) => <p key={String(p.dataKey)} className="flex items-center justify-between gap-4"><span className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} />{String(p.dataKey)}</span><span className="tabular-nums">{nf.format(Number(p.value))}</span></p>)}
                      <p className="mt-1 flex justify-between gap-4 border-t border-hairline pt-1 font-semibold"><span>Total {metric === "sessions" ? "sessions" : "key events"}</span><span className="tabular-nums">{nf.format(sum)}</span></p>
                    </div>
                  );
                }} />
                {channels.map((c, i) => <Area key={c} type="monotone" dataKey={c} stackId="1" stroke={colorOf(c, i)} fill={colorOf(c, i)} fillOpacity={0.85} strokeWidth={1} isAnimationActive={false} />)}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        {!empty && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
            {channels.map((c, i) => <li key={c} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: colorOf(c, i) }} />{c}</li>)}
          </ul>
        )}
      </div>

      <div className="rounded-[10px] border border-border bg-surface">
        <div className="px-4 pt-4">
          <h2 className="text-sm font-semibold">Channels</h2>
          <p className="mt-0.5 text-xs text-muted">
            {organic ? `Organic search: ${pct(totalSessions ? (organic.sessions ?? 0) / totalSessions : null)} of sessions and ${pct(totalKey ? (organic.key_events ?? 0) / totalKey : null)} of key events · ` : ""}
            Change compares sessions with {prevLabel}.
          </p>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="border-y border-border bg-surface-muted/60 text-xs text-muted">
              <tr>
                {th({ k: "channel", left: true, children: "Channel" })}{th({ k: "sessions", children: "Sessions" })}{th({ k: "share", children: "Share" })}{th({ k: "change", children: "Change" })}
                {th({ k: "engaged_sessions", children: "Engaged sessions" })}{th({ k: "rate", children: "Engagement rate" })}{th({ k: "key_events", children: "Key events" })}{th({ k: "key_rate", children: "Session key event rate" })}
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const ch = val(r, "change") as number | null;
                return (
                  <tr key={r.channel} className="border-b border-hairline last:border-0">
                    <td className="px-3 py-2.5"><span className="flex items-center gap-2 font-medium"><span className="size-2.5 rounded-full" style={{ background: colorOf(r.channel, channels.indexOf(r.channel)) }} />{r.channel}</span></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{nf.format(r.sessions ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{pct(val(r, "share") as number | null)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {ch == null ? <span className="text-muted">{(r.sessions ?? 0) > 0 && !r.prev_sessions ? "New" : "—"}</span>
                        : <span className={cn("inline-flex items-center gap-1 font-medium", ch >= 0 ? "text-positive" : "text-negative")}>{ch >= 0 ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}{ch >= 0 ? "+" : ""}{(ch * 100).toFixed(1)}%</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{nf.format(r.engaged_sessions ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{pct(val(r, "rate") as number | null)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{nf.format(r.key_events ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{pct(val(r, "key_rate") as number | null)}</td>
                  </tr>
                );
              })}
              {!sorted.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-sm text-muted">No channel data for this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
