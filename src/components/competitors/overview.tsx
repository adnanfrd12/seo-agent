"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, ArrowUpDown, FileText, Gauge, Link2, MapPin, Search, Star, Video, type LucideIcon } from "lucide-react";
import { fmt, type Fmt } from "@/components/ga4x/fmt";
import { Info } from "@/components/ga4x/info";
import { cn } from "@/lib/utils";
import { SourceNote, type SourceProp } from "@/components/dashboard/source";
import type { SourceKind } from "@/lib/source-name";
import { useOvPrefs } from "./ov-prefs";

/* The Competitor overview in the reference layout: compact site tiles, sectioned cards, range toggles and end labels. */

export type OvSeries = { name: string; color: string; values: (number | null)[]; own?: boolean };

/** A part of the page the Overview settings can hide. */
export function OvShow({ scope, id, children }: { scope: string; id: string; children: React.ReactNode }) {
  const [p] = useOvPrefs(scope);
  return p.hide.includes(id) ? null : <div className="break-inside-avoid-page">{children}</div>;
}

/** Section heading with the accent bar ("Search visibility", "Rankings & opportunities", …). */
export function Section({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-3 mt-9 flex flex-wrap items-end justify-between gap-2">
      <div className="flex items-start gap-2.5">
        <span className="mt-1 h-6 w-1 shrink-0 rounded-full bg-accent" aria-hidden />
        <div>
          <h2 className="text-[19px] font-semibold tracking-tight">{title}</h2>
          {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

/** A card in the overview style: title, plain subtitle, optional controls on the right. */
export function Panel({ title, sub, info, head, children, className, source, kind }: { title: string; sub?: string; info?: string; head?: React.ReactNode; children: React.ReactNode; className?: string; source?: SourceProp; kind?: SourceKind }) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-border bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center text-[15.5px] font-semibold">{title}{info && <Info title={title} text={info} />}</h3>
          {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
        </div>
        {head}
      </div>
      {children}
      <SourceNote src={source} kind={kind} className="mt-auto pt-3" />
    </section>
  );
}

/** Segmented control (3M / 6M / 12M, Line / Bar, …). */
export function Seg<T extends string>({ value, set, options }: { value: T; set: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-surface-muted p-0.5 text-xs font-medium" role="tablist">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => set(k)}
          className={cn("rounded-md px-2.5 py-1 transition-colors", value === k ? "bg-accent text-accent-foreground shadow-sm" : "text-secondary hover:text-foreground")}>{l}</button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ site tiles */

function AreaSpark({ values, color, id }: { values: (number | null)[]; color: string; id: string }) {
  const v = values.map((x) => x ?? 0);
  if (v.filter(Boolean).length < 2) return <div className="h-12" />;
  const W = 200, H = 48, max = Math.max(...v, 1), min = Math.min(...v);
  const pts = v.map((x, i) => [(i / (v.length - 1)) * W, H - 4 - ((x - min) / (max - min || 1)) * (H - 10)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-12 w-full" aria-hidden>
      <defs><linearGradient id={`g-${id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.28} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient></defs>
      <path d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#g-${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export type Tile = { domain: string; name: string; color: string; own: boolean; visits: number | null; kw: number | null; spark: (number | null)[] };
export function SiteTiles({ tiles, scope }: { tiles: Tile[]; scope: string }) {
  const [p] = useOvPrefs(scope);
  const back = Number(p.compare);
  const delta = (v: (number | null)[]) => { const n = v.length - 1, cur = v[n], prev = v[n - back]; return cur == null || prev == null || !prev ? null : (cur - prev) / prev; };
  const label = back === 1 ? "vs previous month" : `vs ${back} months earlier`;
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
      {tiles.map((t) => (
        <div key={t.domain} className={cn("flex min-w-0 flex-col rounded-xl border bg-surface p-4 pb-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)]", t.own ? "border-2" : "border-border")}
          style={t.own ? { borderColor: t.color, background: `color-mix(in srgb, ${t.color} 5%, var(--surface))` } : undefined}>
          <div className="flex items-start gap-2">
            <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: t.color }} />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-[13.5px] font-semibold leading-snug" title={t.name}>{t.name}</p>
              <p className="truncate font-mono text-[10.5px] text-faint">{t.domain}</p>
            </div>
            {t.own && <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold" style={{ background: `color-mix(in srgb, ${t.color} 14%, transparent)`, color: t.color }}>Your site</span>}
          </div>
          <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-end gap-3">
            <div><p className="text-[22px] font-semibold leading-none tabular-nums">{fmt("k", t.visits)}</p><p className="mt-1 text-[11px] text-muted">Est. visits / month</p>
              {p.deltas && (() => { const d = delta(t.spark); return d == null ? null : <p className={cn("mt-1 text-[11px] font-semibold tabular-nums", d >= 0 ? "text-positive" : "text-negative")} title={`Estimated traffic ${label}`}>{d >= 0 ? "▲" : "▼"} {fmt("pct", Math.abs(d))} <span className="font-normal text-muted">{back === 1 ? "MoM" : `${back}M`}</span></p>; })()}</div>
            <span className="h-8 w-px bg-hairline" aria-hidden />
            <div><p className="text-[17px] font-semibold leading-none tabular-nums">{fmt("k", t.kw)}</p><p className="mt-1 text-[11px] text-muted">keywords</p></div>
          </div>
          <div className="mt-2"><AreaSpark values={t.spark} color={t.color} id={t.domain.replace(/\W/g, "")} /></div>
        </div>
      ))}
      <SourceNote kind="est" className="col-span-full mt-0" />
    </div>
  );
}

/* ------------------------------------------------------------------ trend chart */

const niceMax = (v: number) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };

/** Multi-site line (or bar) chart with 3M/6M/12M ranges, end-of-line value labels and a hover readout. */
export function TrendPanel({ title, sub, info, labels, series, yLabel, f = "k", bars = false, compact = false, scope, sourceKind }: { title: string; sub: string; info?: string; labels: string[]; series: OvSeries[]; yLabel: string; f?: Fmt; bars?: boolean; compact?: boolean; scope: string; sourceKind?: SourceKind }) {
  const [p, save] = useOvPrefs(scope);
  const [rangeSel, setRangeSel] = useState<"3" | "6" | "12" | null>(null);
  const [kindSel, setKindSel] = useState<"line" | "bar" | null>(null);
  const range = rangeSel ?? p.range, kind = bars ? kindSel ?? p.kind : "line";
  const setRange = (v: "3" | "6" | "12") => { setRangeSel(v); if (p.remember) save({ ...p, range: v }); };
  const setKind = (v: "line" | "bar") => { setKindSel(v); if (p.remember) save({ ...p, kind: v }); };
  const [hover, setHover] = useState<number | null>(null);
  const n = Math.min(Number(range), labels.length), from = labels.length - n;
  const L = labels.slice(from), S = series.map((s) => ({ ...s, v: s.values.slice(from) }));
  const W = compact ? 380 : 680, H = compact ? 280 : 300, l = compact ? 44 : 52, r = compact ? 46 : 64, t = 12, b = 30, iw = W - l - r, ih = H - t - b;
  const all = S.flatMap((s) => s.v.filter((x): x is number => x != null));
  const ymax = niceMax(Math.max(...all, 1) * 1.05);
  const x = (i: number) => l + (L.length > 1 ? (i / (L.length - 1)) * iw : iw / 2), y = (v: number) => t + ih - (v / ymax) * ih;
  // end labels, pushed apart so they don't overlap
  const ends = S.map((s) => { let i = s.v.length - 1; while (i >= 0 && s.v[i] == null) i--; return i < 0 ? null : { s, i, v: s.v[i] as number, y: y(s.v[i] as number) }; }).filter((e): e is NonNullable<typeof e> => !!e).sort((a, c) => a.y - c.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  // keep the stack inside the plot: shift up from the bottom when it overflows
  if (ends.length && ends[ends.length - 1].y > t + ih) { ends[ends.length - 1].y = t + ih; for (let k = ends.length - 2; k >= 0; k--) ends[k].y = Math.min(ends[k].y, ends[k + 1].y - 14); }
  const head = <div className="flex flex-wrap gap-2">{bars && <Seg value={kind} set={setKind} options={[["line", "Line"], ["bar", "Bar"]]} />}<Seg value={range} set={(v) => { setRange(v); setHover(null); }} options={[["3", "3M"], ["6", "6M"], ["12", "12M"]]} /></div>;
  const bw = iw / Math.max(L.length, 1), gw = Math.min(bw * 0.8, 70), sw = gw / Math.max(S.length, 1);
  return (
    <Panel title={title} sub={sub} info={info} head={head} kind={sourceKind}>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible text-[11px]" role="img" aria-label={title}
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => { if (!p.hover) return; const box = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W; setHover(Math.max(0, Math.min(L.length - 1, kind === "bar" ? Math.floor((px - l) / bw) : Math.round(((px - l) / iw) * (L.length - 1))))); }}>
          {[0, 1, 2, 3, 4].map((k) => { const v = (ymax * k) / 4; return <g key={k}><line x1={l} x2={W - r} y1={y(v)} y2={y(v)} stroke="var(--hairline)" /><text x={l - 8} y={y(v) + 4} textAnchor="end" fill="var(--muted)">{fmt(f, v)}</text></g>; })}
          <text transform={`translate(12 ${t + ih / 2}) rotate(-90)`} textAnchor="middle" fill="var(--muted)">{yLabel}</text>
          {L.map((lab, i) => (L.length <= (compact ? 6 : 12) || i % 2 === (L.length - 1) % 2) && <text key={lab + i} x={kind === "bar" ? l + bw * (i + 0.5) : x(i)} y={H - 8} textAnchor="middle" fill="var(--muted)">{lab.replace(/ \d\d$/, "")}</text>)}
          {kind === "line" ? (
            <>
              {hover != null && <line x1={x(hover)} x2={x(hover)} y1={t} y2={t + ih} stroke="var(--border-strong)" strokeDasharray="3 3" />}
              {S.map((s) => {
                const segs: string[] = []; let cur = "";
                s.v.forEach((v, i) => { if (v == null) { if (cur) segs.push(cur); cur = ""; } else cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
                if (cur) segs.push(cur);
                return <g key={s.name}>{segs.map((d, k) => <path key={k} d={d} fill="none" stroke={s.color} strokeWidth={s.own ? 3 : 2.25} strokeLinejoin="round" strokeLinecap="round" />)}
                  {hover != null && s.v[hover] != null && <circle cx={x(hover)} cy={y(s.v[hover] as number)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />}</g>;
              })}
              {p.endLabels && ends.map((e) => <g key={e.s.name}><circle cx={x(e.i)} cy={y(e.v)} r={4.5} fill="var(--surface)" stroke={e.s.color} strokeWidth={2.25} /><text x={x(e.i) + 9} y={e.y + 4} fill={e.s.color} fontWeight={700} fontSize={12}>{fmt(f, e.v)}</text></g>)}
            </>
          ) : S.map((s, si) => s.v.map((v, i) => v == null ? null : <rect key={`${s.name}${i}`} x={l + bw * i + (bw - gw) / 2 + si * sw} y={y(v)} width={Math.max(1, sw - 1.5)} height={t + ih - y(v)} rx={2} fill={s.color} opacity={hover == null || hover === i ? 1 : 0.45} />))}
        </svg>
        {hover != null && (
          <div className="pointer-events-none absolute top-2 z-10 min-w-[170px] rounded-lg border border-border bg-surface p-2.5 text-xs shadow-lg" style={{ left: `${Math.min(70, Math.max(2, (x(hover) / W) * 100 + 2))}%` }}>
            <p className="mb-1 font-semibold">{L[hover]}</p>
            {[...S].sort((a, c) => (c.v[hover] ?? -1) - (a.v[hover] ?? -1)).map((s) => <p key={s.name} className="flex justify-between gap-3"><span className="truncate"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: s.color }} />{s.name}</span><b className="tabular-nums">{s.v[hover] == null ? "–" : fmt(f, s.v[hover])}</b></p>)}
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-secondary">{S.map((s) => <span key={s.name} className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}</span>)}</div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ share of voice */

export function SovPanel({ parts, you, sub, info }: { parts: { label: string; value: number; color: string }[]; you: number; sub: string; info?: string }) {
  const tot = parts.reduce((a, p) => a + p.value, 0);
  let a = -Math.PI / 2;
  const R = 78, ri = 54, c = 90;
  const P = (rr: number, ang: number) => `${(c + rr * Math.cos(ang)).toFixed(2)},${(c + rr * Math.sin(ang)).toFixed(2)}`;
  return (
    <Panel title="Share of voice" sub={sub} info={info} className="flex flex-col" kind="est">
      <div className="mx-auto">
        <svg viewBox="0 0 180 180" width={190} height={190} role="img" aria-label={`Your share of voice ${fmt("pct", you)}`}>
          {tot ? parts.map((p) => {
            const fr = p.value / tot, a2 = a + fr * Math.PI * 2, large = fr > 0.5 ? 1 : 0, gap = fr > 0.02 ? 0.012 : 0;
            const el = fr >= 0.999 ? <circle key={p.label} cx={c} cy={c} r={(R + ri) / 2} fill="none" stroke={p.color} strokeWidth={R - ri} />
              : fr > 0 ? <path key={p.label} d={`M${P(R, a + gap)} A${R} ${R} 0 ${large} 1 ${P(R, a2 - gap)} L${P(ri, a2 - gap)} A${ri} ${ri} 0 ${large} 0 ${P(ri, a + gap)}Z`} fill={p.color}><title>{`${p.label}: ${fmt("pct", fr)}`}</title></path> : null;
            a = a2; return el;
          }) : <circle cx={c} cy={c} r={(R + ri) / 2} fill="none" stroke="var(--surface-muted)" strokeWidth={R - ri} />}
          <text x={c} y={c + 2} textAnchor="middle" fontSize={24} fontWeight={700} fill="var(--foreground)">{fmt("pct", you)}</text>
          <text x={c} y={c + 20} textAnchor="middle" fontSize={11} fill="var(--muted)">Your share</text>
        </svg>
      </div>
      <ul className="mt-3 space-y-1.5 text-[13px]">
        {parts.map((p) => <li key={p.label} className="flex justify-between gap-2"><span className="min-w-0 truncate"><span className="mr-2 inline-block size-2.5 rounded-full align-middle" style={{ background: p.color }} />{p.label}</span><span className="shrink-0 tabular-nums text-secondary">{fmt("pct", tot ? p.value / tot : 0)}</span></li>)}
      </ul>
      <p className="mt-auto pt-3 text-center text-[11px] italic text-faint">Estimated clicks, not measured website visits.</p>
    </Panel>
  );
}

/* ------------------------------------------------------------------ horizontal bars with a metric switch */

export function AuthorityPanel({ rows }: { rows: { name: string; color: string; rd: number | null; dr: number | null; bl: number | null }[] }) {
  const [k, setK] = useState<"rd" | "dr" | "bl">("rd");
  const val = (r: (typeof rows)[number]) => r[k] ?? 0, max = Math.max(...rows.map(val), 1);
  const f: Fmt = k === "dr" ? "int" : "k";
  return (
    <Panel title="Authority & links" sub="Referring domains build trust and support higher rankings." info="backlinks/summary: referring_domains, backlinks and rank (Domain Rank shown ÷10, 0-100)."
      head={<Seg value={k} set={setK} options={[["rd", "Referring domains"], ["dr", "Domain Rank"], ["bl", "Backlinks"]]} />}>
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.name} className="grid grid-cols-[minmax(90px,150px)_1fr] items-center gap-3 text-[13px]">
            <span className="truncate text-secondary" title={r.name}>{r.name}</span>
            <div className="flex items-center gap-2">
              <div className="h-5 rounded-[4px] transition-all" style={{ width: `${Math.max(1.5, (val(r) / max) * 86)}%`, background: r.color }} />
              <b className="tabular-nums">{r[k] == null ? "–" : fmt(f, r[k])}</b>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ comparison table */

export type CmpRow = { name: string; domain: string; color: string; own: boolean; visits: number | null; kw: number | null; rd: number | null; bl: number | null; dr: number | null; rating: number | null; reviews: number | null };
const COLS: [keyof CmpRow, string, Fmt][] = [["visits", "Est. visits", "int"], ["kw", "Keywords", "int"], ["rd", "Ref. domains", "int"], ["bl", "Backlinks", "int"], ["dr", "Domain Rank", "int"]];
export function ComparisonTable({ rows }: { rows: CmpRow[] }) {
  const [sort, setSort] = useState<keyof CmpRow>("visits");
  const [q, setQ] = useState("");
  const list = useMemo(() => rows.filter((r) => !q || `${r.name} ${r.domain}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => Number(b[sort] ?? -1) - Number(a[sort] ?? -1)), [rows, sort, q]);
  const best = (k: keyof CmpRow) => Math.max(...rows.map((r) => Number(r[k] ?? -Infinity)));
  return (
    <section className="min-w-0 rounded-xl border border-border bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline p-4">
        <p className="text-xs text-muted">Click a column to sort. The best value in each column is bold.</p>
        <label className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted"><Search className="size-3.5" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search competitors…" className="w-40 bg-transparent text-foreground outline-none placeholder:text-faint" /></label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-[11.5px] font-semibold text-muted">
            <th className="px-4 py-2.5">Business</th>
            {COLS.map(([k, l]) => <th key={k} className="px-3 py-2.5 text-right"><button type="button" onClick={() => setSort(k)} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort === k && "text-foreground")}>{l}<ArrowUpDown className="size-3" /></button></th>)}
            <th className="px-3 py-2.5 text-right"><button type="button" onClick={() => setSort("rating")} className={cn("inline-flex items-center gap-1 hover:text-foreground", sort === "rating" && "text-foreground")}>Google rating<ArrowUpDown className="size-3" /></button></th>
            <th className="px-4 py-2.5 text-center">Action</th>
          </tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.domain} className={cn("border-t border-hairline", r.own && "bg-[color-mix(in_srgb,var(--cat-1)_7%,transparent)]")}>
                <td className="px-4 py-2.5"><span className="inline-flex items-center gap-2 font-medium"><span className="size-2.5 rounded-full" style={{ background: r.color }} />{r.name}{r.own && <span className="text-[11px] font-normal text-muted">(you)</span>}</span></td>
                {COLS.map(([k, , f]) => { const v = r[k] as number | null; return <td key={k} className={cn("px-3 py-2.5 text-right tabular-nums", v != null && v === best(k) && "font-bold")}>{v == null ? <span className="text-faint">–</span> : fmt(f, v)}</td>; })}
                <td className="px-3 py-2.5 text-right tabular-nums">{r.rating == null ? <span className="text-faint">–</span> : <span><Star className="mr-1 inline size-3.5 -translate-y-px fill-[var(--warn)] text-[var(--warn)]" />{r.rating.toFixed(1)} <span className="text-muted">({fmt("int", r.reviews)})</span></span>}</td>
                <td className="px-4 py-2.5 text-center"><Link href={`/competitors#top-pages`} className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:border-accent hover:text-accent">View</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SourceNote className="mt-0 border-t border-hairline px-4 py-2" />
    </section>
  );
}

/* ------------------------------------------------------------------ quick wins */

const ICON: Record<string, LucideIcon> = { "Target a keyword gap": FileText, "Create a city page": MapPin, "Add a missing section": FileText, "Google Business Profile": MapPin, Reviews: Star, "Win a backlink": Link2, Speed: Gauge, "Social and video": Video };
const EFFORT: Record<string, string> = { Low: "var(--positive)", Medium: "var(--warn)", High: "var(--negative)" };
export function QuickWinsTable({ wins }: { wins: { key: string; type: string; title: string; page: string; effort: string; gain: number }[] }) {
  if (!wins.length) return <p className="rounded-xl border border-border bg-surface p-6 text-center text-sm text-muted">No quick wins right now.</p>;
  return (
    <section className="overflow-x-auto rounded-xl border border-border bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <table className="w-full text-[13px]">
        <thead><tr className="text-left text-[11.5px] font-semibold text-muted"><th className="px-4 py-2.5">Recommended action</th><th className="px-3 py-2.5">Target page</th><th className="px-3 py-2.5 text-right">Est. gain</th><th className="px-3 py-2.5">Effort</th><th className="px-4 py-2.5 text-center">Action</th></tr></thead>
        <tbody>
          {wins.map((w) => { const I = ICON[w.type] ?? FileText; return (
            <tr key={w.key} className="border-t border-hairline">
              <td className="px-4 py-2.5"><span className="flex items-center gap-2.5 font-medium"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><I className="size-3.5" /></span><span className="line-clamp-2">{w.title}</span></span></td>
              <td className="max-w-[260px] truncate px-3 py-2.5 font-mono text-[12px] text-secondary" title={w.page}>{w.page}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">+{fmt("int", w.gain)}<span className="text-[11px] text-muted"> /mo</span></td>
              <td className="px-3 py-2.5"><span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: EFFORT[w.effort], background: `color-mix(in srgb, ${EFFORT[w.effort] ?? "var(--muted)"} 14%, transparent)` }}>{w.effort}</span></td>
              <td className="px-4 py-2.5 text-center"><Link href="/competitors#quick-wins" className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:border-accent hover:text-accent">Review</Link></td>
            </tr>
          ); })}
        </tbody>
      </table>
      <SourceNote kind="calc" src="dfs" className="mt-0 border-t border-hairline px-4 py-2" />
    </section>
  );
}

export function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline">{children}<ArrowRight className="size-3.5" /></Link>;
}
