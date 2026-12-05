"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  Activity, ArrowDown, ArrowUp, CalendarClock, ChevronDown, Eye, FileText, Gauge, History as HistoryIcon, Import, Key, Layers, LayoutDashboard,
  ListOrdered, MapPin, Minus, Plus, Search, Settings, Swords, Tag, Target, Upload, Users, X,
} from "lucide-react";
import { addKeywordsAction, competitorsAction, snapshotAction, type Competitor, type Snapshot } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote } from "@/components/dashboard/source";
import type { ListData, ScanSummary } from "@/lib/rank-tracker/load";
import { dotColor, dotText, fmtDist, LISTS, type List, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { GMap, type MapDot } from "./gmap";
import { ScanList } from "./scan-list";
import { Chip, Delta, fmtDate, Menu, MenuItem, RankPill, RunProgress } from "./ui";

const DONE = ["complete", "partial"];
const avg = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const card = "rounded-2xl border border-border bg-surface";

/* ------------------------------------------------------------------ header actions: Import, Settings, New report */
export function HomeActions({ scans, canEdit }: { scans: { id: string; name: string }[]; canEdit: boolean }) {
  const [importing, setImporting] = useState(false);
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEdit && (
        <Menu label="Import" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted" trigger={<><Import className="size-4" />Import<ChevronDown className="size-3.5 text-muted" /></>}>
          {(close) => <>
            <MenuItem disabled={!scans.length} onClick={() => { close(); setImporting(true); }}><Upload className="size-3.5" />Keywords into a report (CSV / TXT)</MenuItem>
            <MenuItem onClick={() => { close(); router.push("/rank-tracker/new"); }}><Plus className="size-3.5" />A business from a Google Maps link</MenuItem>
          </>}
        </Menu>
      )}
      <Link href="/integrations" title="Google Maps and DataForSEO keys" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted"><Settings className="size-4" />Settings</Link>
      {canEdit && <Link href="/rank-tracker/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground shadow-sm hover:opacity-90"><Plus className="size-4" />New report</Link>}
      {importing && <ImportKeywords scans={scans} onClose={() => setImporting(false)} />}
    </div>
  );
}

function ImportKeywords({ scans, onClose }: { scans: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [scan, setScan] = useState(scans[0]?.id ?? "");
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const lines = [...new Set(text.split(/[\n,;]+/).map((l) => l.replace(/^"|"$/g, "").trim()).filter(Boolean))];
  const file = async (f: File | undefined) => { if (f) setText((await f.text()).replace(/\r/g, "")); };
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="Import keywords" className="w-full max-w-lg space-y-3 rounded-2xl bg-surface p-5 shadow-2xl">
        <div className="flex items-start gap-2"><div className="flex-1"><h2 className="text-base font-semibold">Import keywords</h2><p className="mt-0.5 text-[13px] text-secondary">One keyword per line (or comma separated). They are added to the report and searched in its next run; importing costs nothing.</p></div><button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-md text-secondary hover:bg-surface-muted"><X className="size-4" /></button></div>
        <label className="block space-y-1 text-sm"><span className="text-[12px] text-muted">Report</span><select value={scan} onChange={(e) => setScan(e.target.value)} className="h-9 w-full rounded-lg border border-border px-2">{scans.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} placeholder={"roof repair near me\nroofing contractor twinsburg"} className="w-full rounded-lg border border-border p-2 text-sm" />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 font-medium hover:bg-surface-muted"><Upload className="size-4" />Choose file<input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => file(e.target.files?.[0])} /></label>
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags (optional), comma separated" className="h-9 min-w-40 flex-1 rounded-lg border border-border px-2" />
        </div>
        {msg && <p className={cn("text-sm", msg.ok ? "text-positive" : "text-negative")}>{msg.text}</p>}
        <div className="flex items-center justify-end gap-2"><span className="mr-auto text-[12px] text-muted">{lines.length} keyword{lines.length === 1 ? "" : "s"}</span>
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-border px-4 text-sm font-medium">Cancel</button>
          <button type="button" disabled={!lines.length || !scan || pending} onClick={() => start(async () => { const r = await addKeywordsAction(scan, lines.join("\n"), tags.split(",").map((t) => t.trim()).filter(Boolean)); setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error }); if (r.ok) { setText(""); router.refresh(); } })} className="h-9 rounded-lg bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-40">{pending ? "Importing…" : "Import"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ small charts */
export function AreaTrend({ points, height = 168, width = 560 }: { points: { at: string; v: number }[]; height?: number; width?: number }) {
  const W = width, H = height, L = 30, R = 14, T = 16, B = 26;
  if (!points.length) return <div className="grid place-items-center text-sm text-muted" style={{ height }}>No finished runs in this period.</div>;
  const lo = 1, hi = Math.max(20, Math.ceil(Math.max(...points.map((p) => p.v)) / 5) * 5);
  const x = (i: number) => (points.length === 1 ? (L + W - R) / 2 : L + (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + ((v - lo) / (hi - lo)) * (H - T - B);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - B} L${x(0).toFixed(1)},${H - B} Z`;
  const ticks = [1, 5, 10, 15, 20].filter((t) => t <= hi);
  const lab = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const step = Math.max(1, Math.ceil(points.length / 7));
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full overflow-visible" role="img" aria-label="Average rank over the runs">
      <defs><linearGradient id="rt-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--hairline, #eee)" /><text x={L - 8} y={y(t) + 3.5} textAnchor="end" className="fill-[var(--muted)] text-[10px]">{t}</text></g>)}
      <path d={area} fill="url(#rt-area)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => <circle key={p.at} cx={x(i)} cy={y(p.v)} r={3.4} fill="var(--surface, #fff)" stroke="var(--accent)" strokeWidth={2}><title>{`${lab(p.at)}: ${p.v.toFixed(2)}`}</title></circle>)}
      {points.map((p, i) => (i % step === 0 || i === points.length - 1) && <text key={`l${p.at}`} x={x(i)} y={H - 8} textAnchor="middle" className="fill-[var(--muted)] text-[10px]">{lab(p.at)}</text>)}
      <g transform={`translate(${x(points.length - 1)},${y(last.v) - 16})`}><rect x={-17} y={-10} width={34} height={18} rx={5} fill="var(--accent)" /><text y={3} textAnchor="middle" className="fill-white text-[10.5px] font-semibold">{last.v.toFixed(1)}</text></g>
    </svg>
  );
}

function Donut({ parts, total }: { parts: { label: string; n: number; color: string }[]; total: number }) {
  const R = 46, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <svg viewBox="0 0 120 120" className="size-[100px] shrink-0 -rotate-90" role="img" aria-label="Points by rank">
        <circle cx="60" cy="60" r={R} fill="none" stroke="var(--surface-muted, #f3f3f3)" strokeWidth="16" />
        {total > 0 && parts.map((p) => { const len = (p.n / total) * C; const el = <circle key={p.label} cx="60" cy="60" r={R} fill="none" stroke={p.color} strokeWidth="16" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} />; off += len; return el; })}
        <g className="rotate-90" style={{ transformOrigin: "60px 60px" }}><text x="60" y="58" textAnchor="middle" className="fill-[var(--foreground)] text-[20px] font-semibold">{total}</text><text x="60" y="74" textAnchor="middle" className="fill-[var(--muted)] text-[10px]">points</text></g>
      </svg>
      <ul className="min-w-[150px] flex-1 space-y-1.5 text-[12px]">
        {parts.map((p) => <li key={p.label} className="flex items-center gap-2 whitespace-nowrap"><span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} /><span className="flex-1">{p.label}</span><span className="tabular-nums text-secondary">{total ? Math.round((p.n / total) * 100) : 0}% <span className="text-muted">({p.n})</span></span></li>)}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ KPI tile */
function Kpi({ icon: I, tone, value, label, delta, title }: { icon: typeof Gauge; tone: string; value: string; label: string; delta?: React.ReactNode; title?: string }) {
  return (
    <div className={cn(card, "flex items-center gap-3 p-3.5")} title={title}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", tone)}><I className="size-5" /></span>
      <div className="min-w-0"><p className="flex items-baseline gap-1.5 text-xl font-semibold tabular-nums leading-tight">{value}{delta}</p><p className="truncate text-[12px] text-secondary">{label}</p></div>
    </div>
  );
}

/* ------------------------------------------------------------------ the page */
type HomeTab = "overview" | "keywords" | "competitors" | "history" | "reports";

export function TrackerHome({ data, canEdit, apiKey }: { data: ListData; canEdit: boolean; apiKey: string | null }) {
  const { scans, keywords, runs, reports } = data;
  const [tab, setTab] = useState<HomeTab>("overview");
  const lastOf = (s: ScanSummary) => s.history[s.history.length - 1] ?? null;
  const prevOf = (s: ScanSummary) => s.history[s.history.length - 2] ?? null;
  const k = useMemo(() => {
    const pair = (f: (h: ScanSummary["history"][number]) => number | null) => {
      const now = avg(scans.map((s) => { const l = lastOf(s); return l ? f(l) : null; }));
      const both = scans.filter((s) => lastOf(s) && prevOf(s) && f(lastOf(s)!) != null && f(prevOf(s)!) != null);
      const was = both.length ? avg(both.map((s) => f(prevOf(s)!))) : null, nowBoth = both.length ? avg(both.map((s) => f(lastOf(s)!))) : null;
      return { now, was, nowBoth };
    };
    return { maps: pair((h) => h.maps), pack: pair((h) => h.pack), finder: pair((h) => h.finder), solv: pair((h) => h.solv) };
  }, [scans]);
  const tracked = keywords.filter((x) => x.tracking).length;
  const active = scans.filter((s) => s.tracking > 0).length;

  const tabs: [HomeTab, string, typeof Gauge, number | null][] = [
    ["overview", "Overview", LayoutDashboard, null], ["keywords", "Keywords", Key, keywords.length], ["competitors", "Competitors", Swords, null],
    ["history", "History", HistoryIcon, runs.length], ["reports", "Reports", FileText, reports.length],
  ];

  if (!data.ready) return <ScanList scans={scans} groups={data.groups} canEdit={canEdit} ready={false} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={MapPin} tone="bg-accent-soft text-accent" value={String(active)} label="Active reports" title={`${scans.length} reports, ${active} with keywords being tracked`} />
        <Kpi icon={Key} tone="bg-warn-soft text-warn" value={String(tracked)} label={`Total keywords${keywords.length !== tracked ? ` · ${keywords.length - tracked} paused` : ""}`} />
        <Kpi icon={Activity} tone="bg-positive-soft text-positive" value={k.maps.now != null ? k.maps.now.toFixed(1) : "—"} label="Avg Maps rank" delta={<Delta now={k.maps.nowBoth} was={k.maps.was} />} title="Average of each report's latest Google Maps AGR; the change compares the reports' previous run" />
        <Kpi icon={Layers} tone="bg-[#e8f0fe] text-[#1a56db]" value={k.pack.now != null ? `${k.pack.now.toFixed(0)}%` : "—"} label="In Local Pack (top 3)" delta={<Delta now={k.pack.nowBoth} was={k.pack.was} pct />} />
        <Kpi icon={Search} tone="bg-warn-soft text-warn" value={k.finder.now != null ? k.finder.now.toFixed(1) : "—"} label="Avg Finder rank" delta={<Delta now={k.finder.nowBoth} was={k.finder.was} />} />
        <Kpi icon={Target} tone="bg-negative-soft text-negative" value={k.solv.now != null ? `${k.solv.now.toFixed(0)}%` : "—"} label="SoLV (visibility)" delta={<Delta now={k.solv.nowBoth} was={k.solv.was} pct />} />
      </div>

      <div className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-surface p-1">
        {tabs.map(([id, l, I, n]) => (
          <button key={id} type="button" onClick={() => setTab(id)} className={cn("inline-flex h-9 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition-colors", tab === id ? "bg-accent-soft text-accent" : "text-secondary hover:bg-surface-muted hover:text-foreground")}>
            <I className="size-4" />{l}{n != null && <span className={cn("rounded-md px-1.5 text-[11px] tabular-nums", tab === id ? "bg-accent/15" : "bg-surface-muted")}>{n}</span>}
          </button>
        ))}
      </div>

      {tab === "overview" && <>
        {scans.some((s) => s.history.length) && <OverviewBoard scans={scans} apiKey={apiKey} />}
        <ScanList scans={scans} groups={data.groups} canEdit={canEdit} ready />
      </>}
      {tab === "keywords" && <KeywordsAll data={data} />}
      {tab === "competitors" && <CompetitorsAll data={data} />}
      {tab === "history" && <HistoryAll data={data} />}
      {tab === "reports" && <ReportsAll data={data} />}
    </div>
  );
}

/* ------------------------------------------------------------------ Overview: map, trend, distribution, changes */
function OverviewBoard({ scans, apiKey }: { scans: ScanSummary[]; apiKey: string | null }) {
  const withRuns = scans.filter((s) => s.history.length);
  const [id, setId] = useState(withRuns[0]?.id ?? "");
  const s = scans.find((x) => x.id === id) ?? withRuns[0];
  const [list, setList] = useState<List>("maps");
  const lst: List = s?.lists.includes(list) ? list : "maps";
  const [days, setDays] = useState<"7" | "30" | "90" | "all">("30");
  const [snaps, setSnaps] = useState<Record<string, Snapshot | "error">>({});
  const snap = s ? snaps[s.id] : undefined;
  useEffect(() => {
    if (!s || snaps[s.id]) return;
    let alive = true;
    snapshotAction(s.id).then((r) => alive && setSnaps((m) => ({ ...m, [s.id]: r.ok ? r.snap : "error" })));
    return () => { alive = false; };
  }, [s, snaps]);
  const [now] = useState(() => Date.now());

  // per point: the average rank over the keywords of a run (not in top 20 counts as 21; above 20 shows as 21+)
  const perPoint = (runId: string | undefined, n: number) => {
    if (!snap || snap === "error" || !runId) return null;
    const rs = snap.results.filter((r) => r.runId === runId && r.list === lst);
    if (!rs.length) return null;
    return Array.from({ length: n }, (_, i) => {
      const v = rs.map((r) => r.ranks[i]).filter((x) => x !== -1 && x !== undefined) as (number | null)[];
      if (!v.length) return -1;
      const m = v.reduce<number>((a, b) => a + (b ?? 21), 0) / v.length;
      return m > 20 ? null : Math.round(m);
    });
  };
  const run = snap && snap !== "error" ? snap.runs[0] : undefined, prev = snap && snap !== "error" ? snap.runs[1] : undefined;
  const ranks = run ? perPoint(run.id, run.points.length) : null;
  const prevRanks = run && prev && prev.points.length === run.points.length ? perPoint(prev.id, prev.points.length) : null;
  const kwCount = snap && snap !== "error" && run ? new Set(snap.results.filter((r) => r.runId === run.id && r.list === lst).map((r) => r.keywordId)).size : 0;
  const dots: MapDot[] = run && ranks ? run.points.map((p, i) => ({ lat: p.lat, lng: p.lng, bg: dotColor(ranks[i]).bg, text: dotColor(ranks[i]).text, label: dotText(ranks[i]) })) : [];
  const dist = useMemo(() => {
    const r = (ranks ?? []).filter((x) => x !== -1);
    const c = (f: (x: number | null) => boolean) => r.filter(f).length;
    return { total: r.length, parts: [
      { label: "1 – 3", n: c((x) => x != null && x <= 3), color: "#16a34a" }, { label: "4 – 10", n: c((x) => x != null && x >= 4 && x <= 10), color: "#eab308" },
      { label: "11 – 20", n: c((x) => x != null && x >= 11), color: "#f97316" }, { label: "21+", n: c((x) => x == null), color: "#94a3b8" },
    ] };
  }, [ranks]);
  const changes = useMemo(() => {
    if (!ranks || !prevRanks) return null;
    let up = 0, same = 0, down = 0;
    ranks.forEach((r, i) => { const p = prevRanks[i]; if (r === -1 || p === -1) return; const a = r ?? 21, b = p ?? 21; if (a < b) up++; else if (a > b) down++; else same++; });
    return { up, same, down };
  }, [ranks, prevRanks]);
  const metric = (h: ScanSummary["history"][number]) => (lst === "finder" ? h.finder : lst === "pack" ? null : h.maps);
  const trend = (s?.history ?? []).filter((h) => days === "all" || new Date(h.at).getTime() >= now - Number(days) * 86_400_000).map((h) => ({ at: h.at, v: metric(h) })).filter((p): p is { at: string; v: number } => p.v != null);
  if (!s) return null;
  const listBtn = (l: List, label: string, I: typeof Gauge) => <button key={l} type="button" disabled={!s.lists.includes(l)} onClick={() => setList(l)} title={!s.lists.includes(l) ? "This report doesn't search this list" : undefined} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium disabled:opacity-40", lst === l ? "bg-accent-soft text-accent ring-1 ring-accent/30" : "text-secondary hover:bg-surface-muted")}><I className="size-3.5" />{label}</button>;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <div className={cn(card, "flex min-w-0 flex-col p-3")}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Menu label="Report" align="left" className="inline-flex h-9 min-w-0 max-w-full items-center gap-2 rounded-lg border border-border px-2.5 text-sm font-semibold hover:bg-surface-muted" trigger={<><MapPin className="size-4 shrink-0 text-accent" /><span className="truncate">{s.name}</span><ChevronDown className="size-3.5 shrink-0 text-muted" /></>}>
            {(close) => <div className="max-h-80 w-80 overflow-y-auto">{withRuns.map((x) => <MenuItem key={x.id} onClick={() => { close(); setId(x.id); }}><span className="min-w-0 flex-1 truncate">{x.id === s.id ? <b>{x.name}</b> : x.name}</span></MenuItem>)}</div>}
          </Menu>
          <div className="ml-auto flex items-center gap-0.5 rounded-xl border border-border p-0.5">{listBtn("maps", "Google Maps", MapPin)}{listBtn("pack", "Local Pack", Layers)}{listBtn("finder", "Local Finder", ListOrdered)}</div>
        </div>
        <div className="relative min-h-[300px] flex-1 overflow-hidden rounded-xl">
          {snap === "error" ? <p className="grid h-full place-items-center text-sm text-muted">Couldn&apos;t load this report&apos;s latest run.</p>
            : !snap ? <div className="absolute inset-0 animate-pulse bg-surface-muted" />
            : !ranks ? <p className="grid h-full place-items-center p-6 text-center text-sm text-muted">The latest run has no {LISTS.find((l) => l.id === lst)!.label} results.</p>
            : <GMap apiKey={apiKey} center={run!.center} dots={dots} fitKey={`${s.id}-${lst}`} business={s.business.name} controls fitPad={{ top: 20, bottom: 20, left: 20, right: 52 }} className="absolute inset-0" />}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary">
          {([["1", 1], ["2", 2], ["3", 3], ["4", 4], ["5", 5], ["6", 6], ["8", 8], ["9–10", 9], ["11–20", 11], ["21+", null]] as const).map(([l, r]) => <span key={l} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: dotColor(r).bg }} />{l}</span>)}
          {run && <span className="ml-auto text-muted">{run.points.length} points ({run.size}×{run.size}) · {fmtDist(run.radiusM, run.unit as Unit)} radius · average of {kwCount} keyword{kwCount === 1 ? "" : "s"}, {fmtDate(run.at)}</span>}
        </div>
      </div>

      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className={cn(card, "p-4 sm:col-span-2")}>
          <div className="mb-2 flex items-center gap-2"><h3 className="text-sm font-semibold">Average rank trend</h3><span className="text-[12px] text-muted">{LISTS.find((l) => l.id === lst)!.label} AGR · lower is better</span>
            <select value={days} onChange={(e) => setDays(e.target.value as typeof days)} className="ml-auto h-8 rounded-lg border border-border bg-surface px-2 text-[12px]" aria-label="Period"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All runs</option></select></div>
          {lst === "pack" ? <p className="py-10 text-center text-sm text-muted">The Local Pack shows 3 businesses, so it is tracked as a share (In the pack), not an average rank.</p> : <AreaTrend points={trend} />}
        </div>
        <div className={cn(card, "p-4")}>
          <h3 className="mb-3 text-sm font-semibold">Map rank distribution</h3>
          {ranks ? <Donut parts={dist.parts} total={dist.total} /> : <p className="text-sm text-muted">—</p>}
        </div>
        <div className={cn(card, "p-4")}>
          <h3 className="mb-3 text-sm font-semibold">Rank changes <span className="font-normal text-muted">(vs previous run)</span></h3>
          {changes ? (
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-positive-soft p-2.5 text-positive"><ArrowUp className="mx-auto size-4" /><p className="text-xl font-semibold tabular-nums">{changes.up}</p><p className="text-[11px]">Improved</p></div>
              <div className="rounded-xl bg-surface-muted p-2.5 text-secondary"><Minus className="mx-auto size-4" /><p className="text-xl font-semibold tabular-nums">{changes.same}</p><p className="text-[11px]">No change</p></div>
              <div className="rounded-xl bg-negative-soft p-2.5 text-negative"><ArrowDown className="mx-auto size-4" /><p className="text-xl font-semibold tabular-nums">{changes.down}</p><p className="text-[11px]">Declined</p></div>
            </div>
          ) : <p className="text-sm text-muted">{run ? "Needs a second run with the same grid." : "—"}</p>}
          <p className="mt-2 text-[11px] text-muted">Grid points, comparing the average rank over the keywords.</p>
        </div>
        <SourceNote src="dfs" kind="calc" className="sm:col-span-2" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Keywords across reports */
function KeywordsAll({ data }: { data: ListData }) {
  const [q, setQ] = useState("");
  const [scan, setScan] = useState("");
  const [status, setStatus] = useState<"" | "on" | "paused">("");
  const name = (id: string) => data.scans.find((s) => s.id === id)?.name ?? "—";
  const rows = data.keywords.filter((k) => (!q || k.keyword.toLowerCase().includes(q.toLowerCase()) || k.tags.some((t) => t.toLowerCase().includes(q.toLowerCase()))) && (!scan || k.scanId === scan) && (!status || (status === "on") === k.tracking))
    .sort((a, b) => (a.maps ?? 99) - (b.maps ?? 99));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search keyword or tag" className="h-9 w-full rounded-lg border border-border bg-surface pl-9 pr-3 text-sm" /></div>
        <select value={scan} onChange={(e) => setScan(e.target.value)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Report"><option value="">All reports</option>{data.scans.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Status"><option value="">Tracking and paused</option><option value="on">Tracking</option><option value="paused">Paused</option></select>
        <span className="ml-auto text-[13px] text-muted">{rows.length} keywords · best Maps rank first</span>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-border text-left text-xs text-secondary"><tr><th className="px-4 py-3 font-medium">Keyword</th><th className="px-3 py-3 font-medium">Report</th><th className="px-3 py-3 font-medium">Maps avg</th><th className="px-3 py-3 font-medium">Last searched</th><th className="px-3 py-3 font-medium">Status</th></tr></thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((k) => (
              <tr key={k.id} className="hover:bg-surface-muted/40">
                <td className="max-w-[320px] px-4 py-3"><Link href={`/rank-tracker/${k.scanId}?kw=${k.id}`} className="font-medium hover:underline">{k.keyword}</Link><div className="mt-1 flex flex-wrap gap-1">{k.tags.map((t) => <Chip key={t}><Tag className="size-3" />{t}</Chip>)}</div></td>
                <td className="max-w-[260px] truncate px-3 py-3 text-secondary">{name(k.scanId)}</td>
                <td className="px-3 py-3"><span className="inline-flex items-center gap-1.5"><RankPill value={k.maps} /><Delta now={k.maps} was={k.prev} /></span></td>
                <td className="whitespace-nowrap px-3 py-3 text-secondary">{k.at ? fmtDate(k.at) : "Not searched yet"}</td>
                <td className="px-3 py-3">{k.tracking ? <span className="rounded-full bg-positive-soft px-2 py-0.5 text-[11px] font-medium text-positive">Tracking</span> : <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">Paused</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-6 text-center text-sm text-muted">No keywords match.</p>}
      </div>
      <p className="text-[12px] text-muted">Add, rename, pause or delete keywords inside a report (Keywords tab). Source: DataForSEO API · Calculated.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ Competitors (stored results of the latest run, free) */
function CompetitorsAll({ data }: { data: ListData }) {
  const withRuns = data.scans.filter((s) => s.history.length);
  const [scan, setScan] = useState(withRuns[0]?.id ?? "");
  const kws = data.keywords.filter((k) => k.scanId === scan && k.at);
  const [kw, setKw] = useState("");
  const kwId = kws.some((k) => k.id === kw) ? kw : kws[0]?.id ?? "";
  const [list, setList] = useState<List>("maps");
  const lastRun = data.runs.find((r) => r.scanId === scan && DONE.includes(r.status));
  const key = `${lastRun?.id}|${kwId}|${list}`;
  const [got, setGot] = useState<{ key: string; rows: Competitor[] | null; error?: string } | null>(null);
  useEffect(() => {
    if (!lastRun || !kwId) return;
    let alive = true;
    competitorsAction(lastRun.id, kwId, list).then((r) => alive && setGot({ key, rows: r.ok ? r.rows : null, error: r.ok ? undefined : r.error }));
    return () => { alive = false; };
  }, [key, lastRun, kwId, list]);
  const rows = got?.key === key ? got.rows : undefined;
  const s = data.scans.find((x) => x.id === scan);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select value={scan} onChange={(e) => { setScan(e.target.value); setKw(""); }} className="h-9 max-w-72 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Report">{withRuns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select value={kwId} onChange={(e) => setKw(e.target.value)} className="h-9 max-w-72 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Keyword">{kws.map((k) => <option key={k.id} value={k.id}>{k.keyword}</option>)}</select>
        <select value={list} onChange={(e) => setList(e.target.value as List)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="List">{LISTS.map((l) => <option key={l.id} value={l.id} disabled={!s?.lists.includes(l.id)}>{l.label}</option>)}</select>
        {lastRun && <span className="ml-auto text-[13px] text-muted">From the run of {fmtDate(lastRun.at)} · businesses found at the grid points</span>}
      </div>
      {!withRuns.length ? <p className="text-sm text-muted">Run a report first.</p> : rows === undefined ? <div className="h-40 animate-pulse rounded-2xl bg-surface-muted" /> : rows === null ? <p className="text-sm text-negative">{got?.error ?? "Couldn't load competitors."}</p> : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-border text-left text-xs text-secondary"><tr><th className="w-10 px-4 py-3 font-medium">#</th><th className="px-3 py-3 font-medium">Business</th><th className="px-3 py-3 font-medium" title="Average over every searched point (not found = 21)">ATGR</th><th className="px-3 py-3 font-medium" title="Average where found">AGR</th><th className="px-3 py-3 font-medium">SoLV</th><th className="px-3 py-3 font-medium">Points found</th><th className="px-3 py-3 font-medium">Rating</th></tr></thead>
            <tbody className="divide-y divide-hairline">
              {rows.slice(0, 50).map((c, i) => (
                <tr key={c.key} className={cn(c.isYou && "bg-accent-soft/60 font-semibold")}>
                  <td className="px-4 py-2.5 text-muted">{i + 1}</td>
                  <td className="max-w-[320px] px-3 py-2.5"><span className="block truncate">{c.name}{c.isYou && " (you)"}</span><span className="block truncate text-xs font-normal text-muted">{[c.category, c.address].filter(Boolean).join(" · ")}</span></td>
                  <td className="px-3 py-2.5"><RankPill value={c.atgr} /></td>
                  <td className="px-3 py-2.5 tabular-nums">{c.agr?.toFixed(1) ?? "—"}</td>
                  <td className="px-3 py-2.5 tabular-nums">{c.solv.toFixed(0)}%</td>
                  <td className="px-3 py-2.5 tabular-nums">{c.points}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-normal">{c.rating != null ? `★ ${c.rating} (${c.reviews ?? 0})` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="p-6 text-center text-sm text-muted">No businesses in this run.</p>}
        </div>
      )}
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}

/* ------------------------------------------------------------------ History: every run of every report */
function HistoryAll({ data }: { data: ListData }) {
  const [scan, setScan] = useState("");
  const name = (id: string) => data.scans.find((s) => s.id === id)?.name ?? "—";
  const rows = data.runs.filter((r) => !scan || r.scanId === scan);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><select value={scan} onChange={(e) => setScan(e.target.value)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Report"><option value="">All reports</option>{data.scans.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><span className="ml-auto text-[13px] text-muted">{rows.length} runs, newest first</span></div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-border text-left text-xs text-secondary"><tr><th className="px-4 py-3 font-medium">Run</th><th className="px-3 py-3 font-medium">Report</th><th className="px-3 py-3 font-medium">Maps avg</th><th className="px-3 py-3 font-medium">Searches</th><th className="px-3 py-3 font-medium">Cost</th><th className="px-3 py-3 font-medium">Status</th></tr></thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-surface-muted/40">
                <td className="whitespace-nowrap px-4 py-3"><span className="inline-flex items-center gap-2"><CalendarClock className="size-4 text-muted" />{fmtDate(r.at, true)}</span></td>
                <td className="max-w-[300px] truncate px-3 py-3"><Link href={`/rank-tracker/${r.scanId}`} className="hover:underline">{name(r.scanId)}</Link></td>
                <td className="px-3 py-3"><RankPill value={r.maps} /></td>
                <td className="px-3 py-3 tabular-nums text-secondary">{r.done.toLocaleString()} / {r.total.toLocaleString()}{r.failed ? <span className="text-negative"> · {r.failed} failed</span> : null}</td>
                <td className="px-3 py-3 tabular-nums text-secondary">${r.cost.toFixed(2)}</td>
                <td className="px-3 py-3"><RunProgress status={r.status} done={r.done} failed={r.failed} total={r.total} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-6 text-center text-sm text-muted">No runs yet.</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Reports: saved report views + quick links */
function ReportsAll({ data }: { data: ListData }) {
  const name = (id: string) => data.scans.find((s) => s.id === id)?.name ?? "—";
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className={cn(card, "p-4")}>
        <h3 className="text-sm font-semibold">Saved reports</h3>
        <ul className="mt-3 divide-y divide-hairline">
          {data.reports.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">{r.progress ? <Eye className="size-4" /> : <FileText className="size-4" />}</span>
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.name}</span><span className="block truncate text-xs text-muted">{name(r.scanId)} · saved {fmtDate(r.updatedAt)}</span></span>
              <Link href={r.progress ? `/rank-tracker/${r.scanId}?view=progress` : `/rank-tracker/${r.scanId}/report`} className="text-[13px] font-medium text-accent hover:underline">Open</Link>
            </li>
          ))}
          {!data.reports.length && <li className="py-6 text-center text-sm text-muted">No saved reports yet. Open a report, go to History → Date ranges, then Configure and Save.</li>}
        </ul>
      </div>
      <div className={cn(card, "p-4")}>
        <h3 className="text-sm font-semibold">Progress reports by business</h3>
        <ul className="mt-3 divide-y divide-hairline">
          {data.scans.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-muted text-secondary"><Users className="size-4" /></span>
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{s.name}</span><span className="block text-xs text-muted">{s.history.length} finished run{s.history.length === 1 ? "" : "s"}</span></span>
              <Link href={`/rank-tracker/${s.id}?view=progress`} className="whitespace-nowrap text-[13px] font-medium text-accent hover:underline">Progress view</Link>
              <Link href={`/rank-tracker/${s.id}/report`} className="whitespace-nowrap text-[13px] font-medium text-secondary hover:underline">Monthly table</Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
