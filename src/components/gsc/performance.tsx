"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Check, ExternalLink, Filter, Loader2, Search, X } from "lucide-react";
import { gscPerformance } from "@/app/(dashboard)/search-console/performance-actions";
import { bucketKey, bucketLabel, type ChartGroupBy } from "@/components/charts/chart-group";
import { appearanceLabel } from "@/lib/gsc-performance/labels";
import type { DimRow, PerfData, PerfDim, PerfFilters, PerfPeriod, Sums } from "@/lib/gsc-performance/types";
import { cn } from "@/lib/utils";

/**
 * Search Console's Performance report on the overview: the four metric tiles in Search Console's own colours, the
 * chart of the picked ones, and every query / page / country / device / search appearance / day of the period in
 * one table that can be searched, filtered by ranges and sorted over all its rows. Clicking a row filters the whole
 * section to it (a query opens its pages, which is how cannibalization shows), like Search Console does.
 */

// Search Console's own metric colours (asked for by name: people recognise them)
const METRICS = [
  { k: "clicks", label: "Total clicks", short: "Clicks", color: "#4285f4", lower: false },
  { k: "impressions", label: "Total impressions", short: "Impressions", color: "#5e35b1", lower: false },
  { k: "ctr", label: "Average CTR", short: "CTR", color: "#00897b", lower: false },
  { k: "position", label: "Average position", short: "Position", color: "#e8710a", lower: true },
] as const;
type MetricKey = (typeof METRICS)[number]["k"];

const TABS: { dim: PerfDim; label: string }[] = [
  { dim: "query", label: "Queries" }, { dim: "page", label: "Pages" }, { dim: "country", label: "Countries" },
  { dim: "device", label: "Devices" }, { dim: "appearance", label: "Search appearance" }, { dim: "date", label: "Dates" },
];
const KEY_LABEL: Record<PerfDim, string> = { query: "Top queries", page: "Top pages", country: "Country", device: "Device", appearance: "Search appearance", date: "Date" };

const nf = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
const of = (m: MetricKey, s: Sums | null | undefined): number | null => {
  if (!s) return null;
  const [c, i, x] = s;
  if (m === "clicks") return c;
  if (m === "impressions") return i;
  if (m === "ctr") return i ? c / i : null;
  return i ? x / i : null;
};
const show = (m: MetricKey, v: number | null, big = false) => {
  if (v == null) return "—";
  if (m === "ctr") return `${(v * 100).toFixed(v >= 0.1 ? 1 : 2)}%`;
  if (m === "position") return v.toFixed(1);
  return big && v >= 10_000 ? compact.format(v) : nf.format(Math.round(v));
};
/** Change against the comparison period: relative for counts and CTR, absolute places for position (positive = moved up). */
const diff = (m: MetricKey, cur: number | null, prev: number | null): number | null => {
  if (cur == null || prev == null) return null;
  if (m === "position") return prev - cur;
  return prev ? (cur - prev) / prev : null;
};
const showDiff = (m: MetricKey, d: number | null) => (d == null ? "—" : m === "position" ? `${d > 0 ? "+" : ""}${d.toFixed(1)}` : `${d > 0 ? "+" : ""}${(d * 100).toFixed(1)}%`);

// alpha-3 (what Search Console returns) to alpha-2 (what Intl names)
const A3: Record<string, string> = {
  usa: "US", gbr: "GB", can: "CA", aus: "AU", ind: "IN", pak: "PK", deu: "DE", fra: "FR", esp: "ES", ita: "IT", mex: "MX", bra: "BR", nld: "NL", irl: "IE",
  nzl: "NZ", phl: "PH", zaf: "ZA", are: "AE", sau: "SA", sgp: "SG", jpn: "JP", chn: "CN", kor: "KR", rus: "RU", tur: "TR", pol: "PL", swe: "SE", nor: "NO",
  dnk: "DK", fin: "FI", che: "CH", aut: "AT", bel: "BE", prt: "PT", grc: "GR", isr: "IL", egy: "EG", nga: "NG", ken: "KE", bgd: "BD", idn: "ID", mys: "MY",
  tha: "TH", vnm: "VN", arg: "AR", col: "CO", chl: "CL", per: "PE", ukr: "UA", rou: "RO", hun: "HU", cze: "CZ", svk: "SK", bgr: "BG", srb: "RS", hrv: "HR",
  svn: "SI", ltu: "LT", lva: "LV", est: "EE", blr: "BY", kaz: "KZ", uzb: "UZ", aze: "AZ", geo: "GE", arm: "AM", irn: "IR", irq: "IQ", jor: "JO", lbn: "LB",
  kwt: "KW", qat: "QA", omn: "OM", bhr: "BH", mar: "MA", dza: "DZ", tun: "TN", gha: "GH", eth: "ET", tza: "TZ", uga: "UG", lka: "LK", npl: "NP", twn: "TW",
  hkg: "HK", mac: "MO", ven: "VE", ecu: "EC", bol: "BO", pry: "PY", ury: "UY", cri: "CR", pan: "PA", gtm: "GT", slv: "SV", hnd: "HN", nic: "NI", dom: "DO",
  pri: "PR", jam: "JM", cub: "CU", tto: "TT", isl: "IS", lux: "LU", mlt: "MT", cyp: "CY", mda: "MD", alb: "AL", mkd: "MK", bih: "BA", mne: "ME", afg: "AF",
  mmr: "MM", khm: "KH", lao: "LA", mng: "MN", kgz: "KG", tjk: "TJ", tkm: "TM", yem: "YE", syr: "SY", pse: "PS", lby: "LY", sdn: "SD", cmr: "CM", civ: "CI",
  sen: "SN", ago: "AO", moz: "MZ", zwe: "ZW", zmb: "ZM", bwa: "BW", nam: "NA", mus: "MU", mdg: "MG", rwa: "RW", fji: "FJ", png: "PG",
};
let regionNames: Intl.DisplayNames | null = null;
const countryName = (code: string) => {
  if (!code || code === "zzz") return "Unknown region";
  const a2 = A3[code.toLowerCase()];
  try { regionNames ??= new Intl.DisplayNames(["en"], { type: "region" }); return (a2 && regionNames.of(a2)) || code.toUpperCase(); } catch { return code.toUpperCase(); }
};
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const keyLabel = (dim: PerfDim, k: string) =>
  dim === "country" ? countryName(k) : dim === "device" ? (k ? k[0].toUpperCase() + k.slice(1) : "Unknown") : dim === "appearance" ? appearanceLabel(k) : dim === "date" ? dayLabel(k) : k;
const shiftDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

type Row = { key: string; label: string; cur: Sums; prev: Sums | null; isNew: boolean };
type ColKey = `${MetricKey}` | `${MetricKey}_diff`;
type Range = { min: string; max: string };

export function GscPerformance({ initial, period, compare, initialFilters, rangeLabel, prevLabel }: {
  initial: PerfData; period: PerfPeriod; compare: boolean; initialFilters: PerfFilters; rangeLabel: string; prevLabel: string | null;
}) {
  const [on, setOn] = useState<MetricKey[]>(["clicks", "impressions"]);
  const [gran, setGran] = useState<ChartGroupBy>("day");
  const [dim, setDim] = useState<PerfDim>("query");
  const [filters, setFilters] = useState<PerfFilters>(initialFilters);
  const [data, setData] = useState<PerfData>(initial);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const cache = useRef(new Map<string, PerfData>([[JSON.stringify(["query", initialFilters]), initial]]));
  // the newest request wins (an older answer arriving late is ignored)
  const want = useRef("");

  const go = (nextDim: PerfDim, f: PerfFilters) => {
    setDim(nextDim); setFilters(f); resetTable();
    const key = JSON.stringify([nextDim, f]);
    want.current = key;
    const hit = cache.current.get(key);
    if (hit) { setData(hit); setFailed(false); return; }
    start(async () => {
      const r = await gscPerformance({ ...period, dim: nextDim, ...f }).catch(() => null);
      if (want.current !== key) return;
      if (r) { cache.current.set(key, r); setData(r); setFailed(false); } else setFailed(true);
    });
  };

  // ---- tiles and chart
  const tot = data.totals;
  const toggle = (k: MetricKey) => setOn((cur) => (cur.includes(k) ? (cur.length > 1 ? cur.filter((x) => x !== k) : cur) : METRICS.map((m) => m.k).filter((x) => x === k || cur.includes(x))));
  const chart = useMemo(() => {
    if (!tot || tot.daily.length === 0) return [];
    const last = tot.daily[tot.daily.length - 1][0];
    const shift = period.prevStart ? daysBetween(period.prevStart, period.start) : 0;
    const cur = new Map(tot.daily.map((d) => [d[0], d]));
    const prev = new Map(tot.daily_prev.map((d) => [shiftDays(d[0], shift), d]));
    const buckets: { date: string; cur: Sums; prev: Sums | null }[] = [];
    for (let d = period.start; d <= last; d = shiftDays(d, 1)) {
      const k = bucketKey(d, gran, period.start);
      let b = buckets[buckets.length - 1];
      if (!b || b.date !== k) { b = { date: k, cur: [0, 0, 0], prev: compare ? [0, 0, 0] : null }; buckets.push(b); }
      const c = cur.get(d), p = prev.get(d);
      if (c) { b.cur[0] += c[1]; b.cur[1] += c[2]; b.cur[2] += c[3]; }
      if (p && b.prev) { b.prev[0] += p[1]; b.prev[1] += p[2]; b.prev[2] += p[3]; }
    }
    return buckets.map((b) => {
      const row: Record<string, string | number | null> = { date: b.date };
      for (const m of METRICS) { row[m.k] = of(m.k, b.cur); row[`p_${m.k}`] = of(m.k, b.prev); }
      return row;
    });
  }, [tot, gran, period.start, period.prevStart, compare]);

  // ---- table
  const [search, setSearch] = useState("");
  const [ranges, setRanges] = useState<Partial<Record<ColKey, Range>>>({});
  const [sort, setSort] = useState<{ col: ColKey; dir: "asc" | "desc" }>({ col: "clicks", dir: "desc" });
  const [shown, setShown] = useState(15);
  const [openRange, setOpenRange] = useState<ColKey | null>(null);
  function resetTable() { setShown(15); setOpenRange(null); }

  const rows: Row[] = useMemo(() => (data.rows ?? []).map((r: DimRow) => {
    const prev: Sums | null = compare && r[4] != null ? [r[4], r[5] ?? 0, r[6] ?? 0] : null;
    return { key: r[0], label: keyLabel(dim, r[0]), cur: [r[1], r[2], r[3]], prev, isNew: compare && !(prev && prev[1] > 0) };
  }), [data.rows, dim, compare]);
  const cols: ColKey[] = METRICS.filter((m) => on.includes(m.k)).flatMap((m) => (compare ? [m.k, `${m.k}_diff` as ColKey] : [m.k]));
  const colValue = (r: Row, c: ColKey): number | null => {
    const m = c.replace("_diff", "") as MetricKey;
    const v = of(m, r.cur);
    if (!c.endsWith("_diff")) return v;
    return diff(m, v, of(m, r.prev));
  };
  // a range is typed the way it is shown: CTR and changes in %, position in places
  const inUnits = (c: ColKey, v: number) => ((c === "ctr" || (c.endsWith("_diff") && c !== "position_diff")) ? v * 100 : v);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const active = Object.entries(ranges).filter(([, r]) => r && (r.min !== "" || r.max !== "")) as [ColKey, Range][];
    const out = rows.filter((r) => {
      if (q && !r.label.toLowerCase().includes(q) && !r.key.toLowerCase().includes(q)) return false;
      for (const [c, rg] of active) {
        const v = colValue(r, c);
        if (v == null) return false;
        const u = inUnits(c, v);
        if (rg.min !== "" && u < Number(rg.min)) return false;
        if (rg.max !== "" && u > Number(rg.max)) return false;
      }
      return true;
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    if (sort.col) out.sort((a, b) => {
      const va = colValue(a, sort.col), vb = colValue(b, sort.col);
      if (va == null || vb == null) return va == null && vb == null ? 0 : va == null ? 1 : -1;
      return (va - vb) * dir;
    });
    return out;
  }, [rows, search, ranges, sort]);

  const clickRow = (r: Row) => {
    if (dim === "query") go("page", { ...filters, query: r.key });
    else if (dim === "page") go("query", { ...filters, page: r.key });
    else if (dim === "country") go("query", { ...filters, country: r.key });
    else if (dim === "device") go("query", { ...filters, device: r.key });
  };
  const clickable = dim === "query" || dim === "page" || dim === "country" || dim === "device";
  const chips = ([
    ["query", "Query"], ["page", "Page"], ["country", "Country"], ["device", "Device"],
  ] as const).filter(([k]) => filters[k]);
  const anyRange = Object.values(ranges).some((r) => r && (r.min !== "" || r.max !== ""));

  return (
    <section aria-label="Performance" className="mb-6 rounded-[10px] border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline px-4 py-3">
        <h2 className="text-[15px] font-semibold">Performance</h2>
        <span className="text-xs text-muted">Web search · {rangeLabel}{compare && prevLabel ? ` vs ${prevLabel}` : ""}</span>
        {chips.map(([k, label]) => (
          <span key={k} className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs">
            <span className="text-muted">{label}:</span>
            <span className="max-w-[260px] truncate font-medium" title={filters[k]!}>{k === "country" ? countryName(filters[k]!) : k === "device" ? keyLabel("device", filters[k]!) : filters[k]}</span>
            <button type="button" aria-label={`Remove the ${label.toLowerCase()} filter`} onClick={() => go(dim, { ...filters, [k]: null })} className="rounded-full p-0.5 hover:bg-surface-muted"><X className="size-3" /></button>
          </span>
        ))}
        {chips.length > 0 && <button type="button" onClick={() => go(dim, { query: null, page: null, country: null, device: null })} className="text-xs font-medium text-accent hover:underline">Reset filters</button>}
        {pending && <Loader2 className="size-4 animate-spin text-muted" aria-label="Loading" />}
      </div>

      {failed && <p role="alert" className="mx-4 mt-3 rounded-lg bg-negative-soft p-2.5 text-sm text-negative">Couldn&apos;t load this view. Please try again.</p>}

      {/* metric tiles */}
      <div className="flex flex-wrap gap-0 px-4 pt-4" role="group" aria-label="Metrics on the chart">
        {METRICS.map((m) => {
          const sel = on.includes(m.k);
          const v = of(m.k, tot?.cur), p = compare ? of(m.k, tot?.prev) : null;
          const d = compare ? diff(m.k, v, p) : null;
          const good = d == null ? null : d > 0;
          return (
            <button key={m.k} type="button" role="checkbox" aria-checked={sel} onClick={() => toggle(m.k)}
              className={cn("min-w-[150px] flex-1 px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent sm:flex-none", sel ? "text-white" : "bg-surface text-secondary hover:bg-surface-muted")}
              style={sel ? { background: m.color } : undefined}>
              <span className="flex items-center gap-1.5 text-xs">
                <span className={cn("grid size-3.5 place-items-center rounded-sm border", sel ? "border-white" : "border-border-strong")}>{sel && <Check className="size-3" />}</span>
                {m.label}
              </span>
              <span className="mt-1 block text-[26px] font-normal leading-tight tabular-nums">{show(m.k, v, true)}</span>
              {compare && (
                <span className={cn("mt-0.5 block text-xs tabular-nums", sel ? "text-white/85" : "text-muted")}>
                  vs {show(m.k, p, true)}{d != null && <span className={cn("ml-1 font-medium", sel ? "text-white" : good ? "text-positive" : "text-negative")}>{showDiff(m.k, d)}</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* chart */}
      <div className="px-4 pb-2 pt-3">
        <div className="mb-2 flex items-center justify-end gap-2 text-xs text-muted">
          {compare && <span className="mr-auto flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-dashed border-border-strong" aria-hidden /> dashed: {prevLabel ?? "previous period"}</span>}
          <div role="radiogroup" aria-label="Group the chart by" className="inline-flex gap-0.5 rounded-lg bg-surface-muted p-[3px]">
            {(["day", "week", "month"] as const).map((g) => (
              <button key={g} type="button" role="radio" aria-checked={gran === g} onClick={() => setGran(g)}
                className={cn("rounded-md px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent", gran === g ? "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-secondary hover:text-foreground")}>
                {g === "day" ? "Daily" : g === "week" ? "Weekly" : "Monthly"}
              </button>
            ))}
          </div>
        </div>
        {data.totals_unavailable ? (
          <p className="grid h-64 place-items-center text-center text-sm text-muted">Search Console doesn&apos;t give totals for a query and a page together by country or device. Remove one of those filters.</p>
        ) : chart.length === 0 ? (
          <p className="grid h-64 place-items-center text-sm text-muted">No data for this period.</p>
        ) : (
          <div className="h-64" role="img" aria-label={`Chart of ${on.join(", ")} over time`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--hairline)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(d: string) => (gran === "month" ? bucketLabel(d, "month") : new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit", timeZone: "UTC" }))}
                  tick={{ fill: "var(--faint)", fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={36} tickMargin={8} />
                {METRICS.filter((m) => on.includes(m.k)).map((m, i) => (
                  <YAxis key={m.k} yAxisId={m.k} orientation={i === 1 ? "right" : "left"} hide={i > 1} reversed={m.k === "position"}
                    domain={m.k === "position" ? ["auto", "auto"] : [0, "auto"]} width={44} tick={{ fill: m.color, fontSize: 11 }} tickLine={false} axisLine={false}
                    tickFormatter={(v: number) => (m.k === "ctr" ? `${(v * 100).toFixed(1)}%` : m.k === "position" ? v.toFixed(0) : compact.format(v))} />
                ))}
                <Tooltip cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }} wrapperStyle={{ zIndex: 20, outline: "none" }} contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--foreground)", boxShadow: "0 6px 18px rgba(0,0,0,.12)" }} labelStyle={{ fontWeight: 600, marginBottom: 4 }}
                  labelFormatter={(l) => bucketLabel(String(l), gran)}
                  formatter={(v, name) => {
                    const n = String(name), prev = n.startsWith("p_"), m = METRICS.find((x) => x.k === n.replace("p_", ""))!;
                    return [show(m.k, typeof v === "number" ? v : null), prev ? `${m.short} (${prevLabel ?? "previous"})` : m.short];
                  }} />
                {METRICS.filter((m) => on.includes(m.k)).map((m) => (
                  <Line key={m.k} yAxisId={m.k} type="linear" dataKey={m.k} stroke={m.color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                ))}
                {compare && METRICS.filter((m) => on.includes(m.k)).map((m) => (
                  <Line key={`p_${m.k}`} yAxisId={m.k} type="linear" dataKey={`p_${m.k}`} stroke={m.color} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={{ r: 3 }} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* breakdown table */}
      <div className="border-t border-hairline">
        <nav aria-label="Breakdown" className="flex overflow-x-auto border-b border-hairline px-2">
          {TABS.map((t) => (
            <button key={t.dim} type="button" onClick={() => go(t.dim, filters)} aria-current={dim === t.dim ? "true" : undefined}
              className={cn("-mb-px shrink-0 border-b-2 px-4 py-2.5 text-xs font-medium uppercase tracking-wide outline-none focus-visible:ring-2 focus-visible:ring-accent",
                dim === t.dim ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground")}>
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <label className="relative">
            <span className="sr-only">Search {TABS.find((t) => t.dim === dim)?.label.toLowerCase()}</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" aria-hidden />
            <input value={search} onChange={(e) => { setSearch(e.target.value); setShown(15); }} placeholder="Search"
              className="h-8 w-56 rounded-lg border border-border-strong bg-surface pl-8 pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" />
          </label>
          {cols.map((c) => {
            const m = METRICS.find((x) => x.k === c.replace("_diff", ""))!;
            const rg = ranges[c];
            const activeR = rg && (rg.min !== "" || rg.max !== "");
            const unit = c === "ctr" || (c.endsWith("_diff") && c !== "position_diff") ? " (%)" : "";
            return (
              <div key={c} className="relative">
                <button type="button" onClick={() => setOpenRange(openRange === c ? null : c)} aria-expanded={openRange === c}
                  className={cn("inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium", activeR ? "border-accent bg-accent-soft text-foreground" : "border-border-strong text-secondary hover:bg-surface-muted")}>
                  <Filter className="size-3" aria-hidden /> {m.short}{c.endsWith("_diff") ? " change" : ""}
                  {activeR && <span className="text-muted">{rg!.min || "…"}–{rg!.max || "…"}</span>}
                </button>
                {openRange === c && (
                  <div className="absolute left-0 z-30 mt-1 w-56 rounded-lg border border-border bg-surface p-2.5 shadow-lg">
                    <p className="mb-1.5 text-xs font-medium">{m.short}{c.endsWith("_diff") ? " change" : ""}{unit}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {(["min", "max"] as const).map((b) => (
                        <label key={b} className="text-[11px] text-muted">{b === "min" ? "From" : "To"}
                          <input type="number" inputMode="decimal" value={rg?.[b] ?? ""} autoFocus={b === "min"}
                            onChange={(e) => { setRanges((r) => ({ ...r, [c]: { min: "", max: "", ...r[c], [b]: e.target.value } })); setShown(15); }}
                            className="mt-0.5 block h-7 w-full rounded-md border border-border-strong bg-surface px-2 text-sm text-foreground" />
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 flex justify-between">
                      <button type="button" onClick={() => setRanges((r) => ({ ...r, [c]: { min: "", max: "" } }))} className="text-xs text-muted hover:text-foreground">Clear</button>
                      <button type="button" onClick={() => setOpenRange(null)} className="text-xs font-medium text-accent">Done</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {(anyRange || search) && <button type="button" onClick={() => { setRanges({}); setSearch(""); setShown(15); }} className="text-xs font-medium text-accent hover:underline">Clear table filters</button>}
        </div>

        {data.rows_unavailable ? (
          <p className="px-4 pb-6 pt-2 text-sm text-muted">
            {dim === "appearance" ? "Search Console doesn't combine search appearance with a query, page, country or device filter. Remove the filters to see it."
              : `Search Console doesn't break a query and a page down by ${dim === "country" || dim === "device" ? dim : "country or device"} together. Remove one of those filters.`}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-hairline text-left text-xs text-muted">
                    <th className="px-4 py-2 font-medium">{KEY_LABEL[dim]}</th>
                    {cols.map((c) => {
                      const m = METRICS.find((x) => x.k === c.replace("_diff", ""))!;
                      const sorted = sort.col === c;
                      return (
                        <th key={c} className="px-3 py-2 text-right font-medium" aria-sort={sorted ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                          <button type="button" onClick={() => setSort({ col: c, dir: sorted && sort.dir === "desc" ? "asc" : "desc" })} className="inline-flex items-center gap-1 hover:text-foreground">
                            {sorted && <span aria-hidden>{sort.dir === "desc" ? "↓" : "↑"}</span>}
                            {c.endsWith("_diff") ? `${m.short} change` : m.short}
                            {compare && !c.endsWith("_diff") && <span className="font-normal text-faint">{" "}· {rangeLabel.replace(/,.*$/, "")}</span>}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {visible.slice(0, shown).map((r) => (
                    <tr key={r.key} onClick={clickable ? () => clickRow(r) : undefined}
                      className={cn("border-b border-hairline last:border-0", clickable && "cursor-pointer hover:bg-surface-muted")}>
                      <td className="max-w-[420px] px-4 py-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate" title={r.label}>{r.label}</span>
                          {compare && r.isNew && dim !== "date" && <span className="shrink-0 rounded bg-positive-soft px-1.5 py-0.5 text-[10px] font-semibold text-positive">New</span>}
                          {dim === "page" && /^https?:\/\//.test(r.key) && (
                            <a href={r.key} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} aria-label="Open the page" className="shrink-0 text-muted hover:text-foreground"><ExternalLink className="size-3.5" /></a>
                          )}
                        </span>
                      </td>
                      {cols.map((c) => {
                        const m = METRICS.find((x) => x.k === c.replace("_diff", ""))!;
                        if (c.endsWith("_diff")) {
                          const d = colValue(r, c);
                          // from nothing to something has no percentage: it's new
                          const fresh = d == null && m.k !== "position" && of(m.k, r.prev) === 0 && (of(m.k, r.cur) ?? 0) > 0;
                          return <td key={c} className={cn("px-3 py-2 text-right tabular-nums", fresh ? "text-positive" : d == null ? "text-muted" : d > 0 ? "text-positive" : d < 0 ? "text-negative" : "text-muted")}>{fresh ? "New" : showDiff(m.k, d)}</td>;
                        }
                        return (
                          <td key={c} className="px-3 py-2 text-right tabular-nums" style={{ color: m.color }}>
                            {show(m.k, of(m.k, r.cur))}
                            {compare && <span className="block text-[11px] text-muted">vs {show(m.k, of(m.k, r.prev))}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {visible.length === 0 && (
                    <tr><td colSpan={cols.length + 1} className="px-4 py-8 text-center text-sm text-muted">{rows.length ? "No rows match." : "No data for this period."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3 text-xs text-muted">
              <span>{nf.format(Math.min(shown, visible.length))} of {nf.format(visible.length)}{visible.length !== rows.length ? ` (filtered from ${nf.format(rows.length)})` : ""}</span>
              {shown < visible.length && (
                <>
                  <button type="button" onClick={() => setShown((n) => n + 100)} className="h-7 rounded-md border border-border-strong px-2.5 font-medium text-secondary hover:bg-surface-muted">Load 100 more</button>
                  <button type="button" onClick={() => setShown(visible.length)} className="h-7 rounded-md border border-border-strong px-2.5 font-medium text-secondary hover:bg-surface-muted">Load all</button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

