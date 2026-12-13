"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Search, X } from "lucide-react";
import { bucketKey, bucketLabel, type ChartGroupBy } from "@/components/charts/chart-group";
import { cn } from "@/lib/utils";

type Day = { date: string; [k: string]: unknown };
type Totals = Record<string, unknown> | null | undefined;
export interface BingPerfProps {
  start: string; end: string; compare: boolean;
  current: Totals; previous: Totals;
  daily: Day[]; dailyPrev: Day[];
  queries: { query: string; clicks: number; impressions: number; ctr: number | null; position: number | null }[];
  pages: { page: string; clicks: number; impressions: number; ctr: number | null; position: number | null }[];
  pageQueries: { page: string; query: string; clicks: number; impressions: number; position: number | null }[];
}

// Bing Webmaster Tools' own tile colours
const M = [
  { k: "clicks", label: "Total clicks", color: "#6b4fbb" },
  { k: "impressions", label: "Total impressions", color: "#2f6fd6" },
  { k: "ctr", label: "Avg. CTR", color: "#8a6a10" },
  { k: "position", label: "Avg. position", color: "#0f7b6c" },
] as const;
type MK = (typeof M)[number]["k"];
type Row = { key: string; clicks: number; impressions: number; ctr: number | null; position: number | null };
type Dim = "query" | "page";
type SortKey = "key" | MK;

const nf = new Intl.NumberFormat("en-US");
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));
const fmt = (k: MK, v: number | null, compact = false) => (v == null || !Number.isFinite(v) ? "—"
  : k === "ctr" ? `${(v * 100).toFixed(2)}%` : k === "position" ? v.toFixed(1) : compact && v >= 10_000 ? short.format(v) : nf.format(v));
const STEP = 15;

/**
 * Bing search performance laid out like Bing Webmaster Tools: clicks / impressions / CTR tiles that switch their lines
 * on the chart, then Keywords and Pages tables. Clicking a keyword shows the pages Bing served for it (and a page its
 * keywords), so two pages competing for one keyword stand out. Bing reports keywords and pages per week.
 */
export function BingPerformance(p: BingPerfProps) {
  const [on, setOn] = useState<Record<MK, boolean>>({ clicks: true, impressions: true, ctr: true, position: false });
  const [group, setGroup] = useState<ChartGroupBy>("day");
  const [dim, setDim] = useState<Dim>("query");
  const [filter, setFilter] = useState<{ query: string | null; page: string | null }>({ query: null, page: null });
  const [q, setQ] = useState("");
  const [minC, setMinC] = useState(""), [maxC, setMaxC] = useState(""), [minI, setMinI] = useState(""), [maxI, setMaxI] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "clicks", dir: -1 });
  const [limit, setLimit] = useState(STEP);
  const filtered = Boolean(filter.query || filter.page);

  // tiles: the site's totals, or the filtered keyword / page from the weekly page x keyword report
  const { current, previous, pageQueries } = p;
  const tiles = useMemo(() => {
    if (!filtered) {
      const c = current ?? {}, pr = previous ?? {};
      return Object.fromEntries(M.map((m) => [m.k, { cur: n(c[m.k]), prev: n(pr[m.k]) }])) as Record<MK, { cur: number | null; prev: number | null }>;
    }
    const xs = pageQueries.filter((r) => (!filter.query || r.query === filter.query) && (!filter.page || r.page === filter.page));
    const c = xs.reduce((a, r) => a + Number(r.clicks), 0), i = xs.reduce((a, r) => a + Number(r.impressions), 0);
    const pw = xs.filter((r) => r.position != null).reduce((a, r) => a + Number(r.impressions), 0);
    const pos = pw ? xs.reduce((a, r) => a + (r.position != null ? Number(r.position) * Number(r.impressions) : 0), 0) / pw : null;
    return { clicks: { cur: c, prev: null }, impressions: { cur: i, prev: null }, ctr: { cur: i ? c / i : null, prev: null }, position: { cur: pos, prev: null } };
  }, [filtered, filter, current, previous, pageQueries]);

  const chart = useMemo(() => {
    const by = new Map<string, { date: string; clicks: number; impressions: number; pclicks: number; pimpressions: number }>();
    for (let t = Date.parse(`${p.start}T00:00:00Z`); t <= Date.parse(`${p.end}T00:00:00Z`); t += 86_400_000) {
      const k = bucketKey(new Date(t).toISOString().slice(0, 10), group, p.start);
      if (!by.has(k)) by.set(k, { date: k, clicks: 0, impressions: 0, pclicks: 0, pimpressions: 0 });
    }
    for (const d of p.daily) { const b = by.get(bucketKey(d.date, group, p.start)); if (b) { b.clicks += Number(d.clicks ?? 0); b.impressions += Number(d.impressions ?? 0); } }
    for (const d of p.compare ? p.dailyPrev : []) { const b = by.get(bucketKey(d.date, group, p.start)); if (b) { b.pclicks += Number(d.clicks ?? 0); b.pimpressions += Number(d.impressions ?? 0); } }
    return [...by.values()].map((b) => ({ ...b, ctr: b.impressions ? b.clicks / b.impressions : null, pctr: p.compare && b.pimpressions ? b.pclicks / b.pimpressions : null }));
  }, [p.daily, p.dailyPrev, p.compare, group, p.start, p.end]);

  const rows: Row[] = useMemo(() => {
    // a keyword filter lists the pages Bing served for it; a page filter lists its keywords
    if (filter.query || filter.page) {
      const xs = p.pageQueries.filter((r) => (!filter.query || r.query === filter.query) && (!filter.page || r.page === filter.page));
      const by = new Map<string, { c: number; i: number; pw: number; ps: number }>();
      for (const r of xs) {
        const k = dim === "page" ? r.page : r.query, b = by.get(k) ?? { c: 0, i: 0, pw: 0, ps: 0 };
        b.c += Number(r.clicks); b.i += Number(r.impressions);
        if (r.position != null) { b.pw += Number(r.impressions); b.ps += Number(r.position) * Number(r.impressions); }
        by.set(k, b);
      }
      return [...by].map(([key, b]) => ({ key, clicks: b.c, impressions: b.i, ctr: b.i ? b.c / b.i : null, position: b.pw ? b.ps / b.pw : null }));
    }
    return dim === "query"
      ? p.queries.map((r) => ({ key: r.query, clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: n(r.ctr), position: n(r.position) }))
      : p.pages.map((r) => ({ key: r.page, clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: n(r.ctr), position: n(r.position) }));
  }, [dim, filter, p.queries, p.pages, p.pageQueries]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const inR = (v: number, lo: string, hi: string) => (lo === "" || v >= Number(lo)) && (hi === "" || v <= Number(hi));
    return rows.filter((r) => (!s || r.key.toLowerCase().includes(s)) && inR(r.clicks, minC, maxC) && inR(r.impressions, minI, maxI))
      .sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const d = typeof x === "string" ? x.localeCompare(String(y)) : (x ?? -Infinity) - ((y as number | null) ?? -Infinity);
        return d * sort.dir || b.clicks - a.clicks || b.impressions - a.impressions;
      });
  }, [rows, q, minC, maxC, minI, maxI, sort]);

  const pick = (r: Row) => {
    if (dim === "query") { setFilter((f) => ({ ...f, query: r.key })); setDim("page"); }
    else { setFilter((f) => ({ ...f, page: r.key })); setDim("query"); }
    setLimit(STEP); setQ("");
  };
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "key" || key === "position" ? 1 : -1 }));
  const cols = M.filter((m) => on[m.k]);
  const seg = (a: boolean) => cn("rounded-md px-3 py-1 text-xs font-medium", a ? "bg-surface-muted text-foreground shadow-sm" : "text-secondary hover:text-foreground");
  const inp = "h-8 w-20 rounded-md border border-border bg-surface px-2 text-xs outline-none focus:border-accent";
  const axis = (k: MK) => ({ yAxisId: k, hide: true, reversed: k === "position", domain: k === "position" ? [1, "auto"] as [number, "auto"] : [0, "auto"] as [number, "auto"] });

  return (
    <section aria-label="Bing search performance" className="mb-6 rounded-[10px] border border-border bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Search performance</h2>
        <div role="group" aria-label="Group by" className="inline-flex rounded-lg border border-border p-0.5">
          {(["day", "week", "month"] as const).map((g) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={seg(group === g)}>{g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}</button>)}
        </div>
      </div>

      {filtered && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          {filter.query && <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-1">Keyword: <b className="font-medium">{filter.query}</b><button type="button" aria-label="Remove the keyword filter" onClick={() => setFilter((f) => ({ ...f, query: null }))}><X className="size-3" /></button></span>}
          {filter.page && <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-muted px-2.5 py-1">Page: <b className="truncate font-medium">{filter.page}</b><button type="button" aria-label="Remove the page filter" onClick={() => setFilter((f) => ({ ...f, page: null }))}><X className="size-3" /></button></span>}
          <button type="button" onClick={() => setFilter({ query: null, page: null })} className="font-medium text-accent hover:underline">Reset filters</button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {M.map((m) => {
          const t = tiles[m.k], ch = p.compare && t.cur != null && t.prev ? (m.k === "position" ? t.prev - t.cur : t.cur / t.prev - 1) : null;
          return (
            <button key={m.k} type="button" aria-pressed={on[m.k]} onClick={() => setOn((o) => ({ ...o, [m.k]: !o[m.k] }))}
              className={cn("rounded-xl p-3 text-left text-white transition-opacity", !on[m.k] && "opacity-45")} style={{ background: `linear-gradient(135deg, ${m.color}, ${m.color}cc)` }}>
              <span className="flex items-center gap-1.5 text-xs font-medium"><span className="grid size-4 place-items-center rounded border border-white/80">{on[m.k] && <Check className="size-3" />}</span>{m.label}</span>
              <span className="mt-1 block text-2xl font-semibold tabular-nums">{fmt(m.k, t.cur, true)}</span>
              {p.compare && !filtered && <span className="block text-[11px] text-white/85">vs {fmt(m.k, t.prev, true)}{ch != null ? ` · ${ch >= 0 ? "+" : ""}${m.k === "position" ? ch.toFixed(1) : `${(ch * 100).toFixed(1)}%`}` : ""}</span>}
            </button>
          );
        })}
      </div>

      <div className="mt-4 h-64">
        {cols.length === 0 ? <p className="grid h-full place-items-center text-sm text-muted">Pick a tile to draw its line.</p> : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chart} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid stroke="var(--hairline)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d: string) => bucketLabel(d, group === "week" ? "day" : group)} tick={{ fontSize: 11, fill: "var(--muted)" }} tickLine={false} axisLine={false} minTickGap={24} />
              {cols.filter((m) => m.k !== "position").map((m) => <YAxis key={m.k} {...axis(m.k)} />)}
              <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--foreground)" }}
                labelFormatter={(d) => bucketLabel(String(d), group)}
                formatter={(v, name) => { const m = M.find((x) => x.k === String(name).replace(/^p/, "")); return [m ? fmt(m.k, v == null ? null : Number(v)) : String(v), `${String(name).startsWith("p") ? "Previous " : ""}${m?.label.replace(/^Total |^Avg\. /, "") ?? name}`]; }} />
              {cols.filter((m) => m.k !== "position").map((m) => <Line key={m.k} yAxisId={m.k} dataKey={m.k} name={m.k} stroke={m.color} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />)}
              {p.compare && cols.filter((m) => m.k !== "position").map((m) => <Line key={`p${m.k}`} yAxisId={m.k} dataKey={`p${m.k}`} name={`p${m.k}`} stroke={m.color} strokeDasharray="4 3" strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />)}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
      <p className="mt-1 text-[11px] text-muted">
        {filtered ? "The chart shows the whole site: Bing reports keywords and pages per week, not per day. The tiles add up the filtered weeks." : "Bing reports average position per keyword, so it has no daily line."}
        {p.compare && !filtered ? " Dashed lines: previous period." : ""}
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-b border-border">
        {([["query", "Keywords"], ["page", "Pages"]] as const).map(([d, label]) => (
          <button key={d} type="button" aria-pressed={dim === d} onClick={() => { setDim(d); setLimit(STEP); }}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", dim === d ? "border-accent text-accent" : "border-transparent text-secondary hover:text-foreground")}>{label}</button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(STEP); }} placeholder={dim === "query" ? "Search keywords…" : "Search pages…"} aria-label="Search"
            className="h-9 w-full rounded-lg border border-border bg-surface pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" />
        </label>
        <span className="flex items-center gap-1 text-xs text-secondary">Clicks <input className={inp} inputMode="numeric" placeholder="From" value={minC} onChange={(e) => setMinC(e.target.value.replace(/\D/g, ""))} /> – <input className={inp} inputMode="numeric" placeholder="To" value={maxC} onChange={(e) => setMaxC(e.target.value.replace(/\D/g, ""))} /></span>
        <span className="flex items-center gap-1 text-xs text-secondary">Impressions <input className={inp} inputMode="numeric" placeholder="From" value={minI} onChange={(e) => setMinI(e.target.value.replace(/\D/g, ""))} /> – <input className={inp} inputMode="numeric" placeholder="To" value={maxI} onChange={(e) => setMaxI(e.target.value.replace(/\D/g, ""))} /></span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-surface-muted/60 text-xs text-muted">
            <tr>
              {([["key", dim === "query" ? "Keyword" : "Page"], ...cols.map((m) => [m.k, m.label.replace(/^Total |^Avg\. /, "")])] as [SortKey, string][]).map(([k, label], i) => (
                <th key={k} className={cn("px-3 py-2.5 font-medium", i ? "text-right" : "text-left")} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button type="button" onClick={() => sortBy(k)} className={cn("inline-flex items-center gap-1 capitalize hover:text-foreground", i && "flex-row-reverse")}>
                    {label}{sort.key === k ? (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-40" />}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, limit).map((r) => (
              <tr key={r.key} className="border-t border-hairline hover:bg-surface-muted/40">
                <td className="max-w-[28rem] px-3 py-2">
                  {(dim === "query" ? !filter.query : !filter.page)
                    ? <button type="button" onClick={() => pick(r)} title={dim === "query" ? "Show the pages Bing served for this keyword" : "Show this page's keywords"} className="break-all text-left font-medium text-accent hover:underline">{r.key}</button>
                    : <span className="break-all font-medium">{r.key}</span>}
                </td>
                {cols.map((m) => <td key={m.k} className="px-3 py-2 text-right tabular-nums">{fmt(m.k, r[m.k])}</td>)}
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={cols.length + 1} className="px-3 py-8 text-center text-sm text-muted">{rows.length ? "Nothing matches these filters." : "Bing reported nothing for this period."}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-secondary">{shown.length ? `${nf.format(Math.min(limit, shown.length))} of ${nf.format(shown.length)}` : ""}</span>
        {limit < shown.length && (
          <span className="flex gap-2">
            <button type="button" onClick={() => setLimit((x) => x + 100)} className="h-8 rounded-lg border border-border px-3 font-medium text-secondary hover:bg-surface-muted">Load 100 more</button>
            <button type="button" onClick={() => setLimit(shown.length)} className="h-8 rounded-lg border border-border px-3 font-medium text-secondary hover:bg-surface-muted">Load all</button>
          </span>
        )}
      </div>
    </section>
  );
}
