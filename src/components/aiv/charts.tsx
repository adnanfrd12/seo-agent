"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, LabelList } from "recharts";

/**
 * Chart theme of the module (reference.html): four light gridlines, small faint axis labels, the brand's line
 * thicker than the others, a dashed hover line, and the shared tooltip card. Colours always come from the engine
 * or series config; never chosen per chart.
 */
const AXIS = { fontSize: 11, fill: "var(--faint)" } as const;
const fmtv = (v: number, u = "") => `${Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v).toLocaleString("en-US")}${u}`;

export interface Series { key: string; label: string; color: string; me?: boolean }

export function LineFig({ data, series, x = "date", unit = "", height = 240, label, prefix = "" }: {
  data: Record<string, number | string | null>[]; series: Series[]; x?: string; unit?: string; height?: number; label: string; prefix?: string;
}) {
  if (!data.length) return <div className="aiv-state" style={{ height }}><b>No data in this period</b><span>Runs in this period will draw this chart.</span></div>;
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey={x} tick={AXIS} tickLine={false} axisLine={false} minTickGap={40} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={40} tickCount={5}
            domain={unit === "%" ? [0, (m: number) => Math.min(100, Math.ceil(m * 1.15))] : [0, "auto"]} tickFormatter={(v) => fmtv(v, unit)} />
          <Tooltip cursor={{ stroke: "var(--faint)", strokeDasharray: "3 3" }} isAnimationActive={false}
            content={({ active, payload, label: l }) => active && payload?.length ? (
              <div className="aiv-tip">
                <b>{String(l)}</b>
                {series.map((s) => {
                  const v = payload.find((p) => p.dataKey === s.key)?.value;
                  return <div key={s.key}><i style={{ background: s.color }} /><span>{s.label}</span><b style={{ margin: 0 }}>{typeof v === "number" ? `${prefix}${fmtv(v, unit)}` : "—"}</b></div>;
                })}
              </div>
            ) : null} />
          {[...series].reverse().map((s) => (
            <Line key={s.key} dataKey={s.key} stroke={s.color} strokeWidth={s.me ? 2.4 : 1.5} dot={false} isAnimationActive={false}
              activeDot={{ r: 3, fill: s.color, stroke: "none" }} connectNulls name={s.label} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Competition map: x = visibility %, y = average position (#1 at the top), bubble size = mentions. */
/** Grouped bars, one group per period (a month), one bar per series: reads with a single period as well as with many. */
export function BarsFig({ data, series, x = "date", unit = "", height = 240, label, prefix = "", empty = "No run" }: {
  data: Record<string, number | string | null>[]; series: Series[]; x?: string; unit?: string; height?: number; label: string; prefix?: string; empty?: string;
}) {
  if (!data.length) return <div className="aiv-state" style={{ height }}><b>No data in this period</b><span>Runs in this period will draw this chart.</span></div>;
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey={x} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={40} tickCount={5}
            domain={unit === "%" ? [0, (m: number) => Math.max(1, Math.min(100, Math.ceil(m * 1.15)))] : [0, "auto"]} tickFormatter={(v) => fmtv(v, unit)} />
          <Tooltip cursor={{ fill: "var(--border)", opacity: 0.35 }} isAnimationActive={false}
            content={({ active, payload, label: l }) => active && payload?.length ? (
              <div className="aiv-tip">
                <b>{String(l)}</b>
                {series.map((s) => {
                  const v = payload.find((p) => p.dataKey === s.key)?.value;
                  return <div key={s.key}><i style={{ background: s.color }} /><span>{s.label}</span><b style={{ margin: 0 }}>{typeof v === "number" ? `${prefix}${fmtv(v, unit)}` : empty}</b></div>;
                })}
              </div>
            ) : null} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} name={s.label} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BubbleFig({ points, height = 300, label }: {
  points: { name: string; vis: number; pos: number; mentions: number; color: string; me?: boolean }[]; height?: number; label: string;
}) {
  if (!points.length) return <div className="aiv-state" style={{ height }}><b>No brands yet</b><span>Brands appear after the first run.</span></div>;
  const maxPos = Math.max(6, ...points.map((p) => p.pos)) + 0.4;
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 12, right: 16, bottom: 4, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis type="number" dataKey="vis" domain={[0, (m: number) => Math.max(75, Math.ceil(m / 25) * 25)]} tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}%`} />
          <YAxis type="number" dataKey="pos" reversed domain={[1, Math.ceil(maxPos)]} tick={AXIS} tickLine={false} axisLine={false} width={40} tickFormatter={(v) => `#${v}`} allowDecimals={false} />
          <ZAxis type="number" dataKey="mentions" range={[60, 900]} />
          <Tooltip isAnimationActive={false} cursor={false}
            content={({ active, payload }) => {
              const p = active ? payload?.[0]?.payload as (typeof points)[number] | undefined : undefined;
              return p ? <div className="aiv-tip"><b>{p.name}</b>Visibility {p.vis.toFixed(1)}% · average position #{p.pos.toFixed(1)} · {Math.round(p.mentions).toLocaleString("en-US")} mentions</div> : null;
            }} />
          {points.map((p) => (
            <Scatter key={p.name} data={[p]} fill={p.color} fillOpacity={p.me ? 0.92 : 0.55} isAnimationActive={false}>
              <LabelList dataKey="name" position="bottom" offset={10} style={{ fontSize: 11, fill: "var(--secondary)" }} />
            </Scatter>
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Tiny trend line for table rows and cards. */
export function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const mn = Math.min(...values), mx = Math.max(...values);
  const pts = values.map((v, i) => `${((i * 100) / (values.length - 1)).toFixed(1)},${(20 - ((v - mn) / (mx - mn || 1)) * 18).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden style={{ display: "block", width: "100%", height: 22, marginTop: 4 }}>
      <polyline fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" points={pts} />
    </svg>
  );
}
