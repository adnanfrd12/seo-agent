"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Award, CalendarClock, Check, CheckSquare, Columns2, Download, ExternalLink, Info, Loader2, MapPin, Maximize2, Pause, Play, Plus, Search, Star, Trash2, X } from "lucide-react";
import { addScheduleAction, pullScanAction, scanDetailAction, updateScheduleAction, type PointDetail, type Rival } from "@/app/(dashboard)/geo-grid/actions";
import { ConfirmButton, Dialog, DialogBody, DialogFooter, dialogBtn } from "@/components/dashboard/dialog";
import { estimate, GRID_SIZES, gridPoints, metrics, MONTH_DAYS, RADII_MILES, rankColor, rankStatus, scanSeconds, type ScanView } from "@/lib/geogrid/shared";
import { cn } from "@/lib/utils";
import { CompareDialog, dayLabel } from "./compare";
import { Legend, MapGrid } from "./map-grid";
import { scansCsv } from "./scan-csv";

export interface ScheduleView { id: string; keyword: string; size: number; radiusMiles: number; active: boolean; lastRunAt: string | null; lastError: string | null }

type Sort = "newest" | "oldest" | "agr_asc" | "agr_desc" | "sov_desc";
const f2 = (n: number | null) => (n == null ? "—" : n.toFixed(2));
const pct = (n: number | null) => (n == null ? "—" : `${n.toFixed(1)}%`);
const money = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const field = "mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent";
const label = "block text-[11px] font-semibold uppercase tracking-wide text-muted";
const FIRST = 12;

/** The previous scan of the same keyword, business and grid size (for the change arrow and quick compare). */
function previousOf(s: ScanView, all: ScanView[]) {
  return all.find((x) => x.id !== s.id && x.scannedAt < s.scannedAt && x.keyword.toLowerCase() === s.keyword.toLowerCase() && x.business === s.business && x.size === s.size) ?? null;
}

export function GeoGridWorkspace({ scans, schedules, canEdit, ready, hasLocation, businessName, businessAddress, suggestions, rivals, today }: {
  scans: ScanView[]; schedules: ScheduleView[]; canEdit: boolean; ready: boolean; hasLocation: boolean; businessName: string | null; businessAddress: string | null;
  suggestions: string[]; rivals: { name: string; cid: string | null }[]; today: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [kw, setKw] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [picked, setPicked] = useState<string[]>(() => {
    // the most recent keyword that has 2+ comparable scans (same business and grid size): its newest 3
    for (const last of scans) {
      const same = scans.filter((x) => x.keyword.toLowerCase() === last.keyword.toLowerCase() && x.business === last.business && x.size === last.size);
      if (same.length >= 2) return same.slice(0, 3).map((x) => x.id);
    }
    return [];
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [compareView, setCompareView] = useState<"side" | "delta" | "trend">("side");
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [shown, setShown] = useState(FIRST);
  const [open, setOpen] = useState<{ scan: ScanView; point: [number, number] | null } | null>(null);
  const [compare, setCompare] = useState<ScanView[] | null>(null);
  const [pull, setPull] = useState<{ keyword?: string; size?: number; radius?: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const keywords = useMemo(() => [...new Set(scans.map((s) => s.keyword.toLowerCase()))].sort(), [scans]);
  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = scans;
    if (onlyPicked) list = list.filter((s) => picked.includes(s.id));
    if (kw) list = list.filter((s) => s.keyword.toLowerCase() === kw);
    if (needle) list = list.filter((s) => `${s.keyword} ${s.business} ${dayLabel(s.scannedAt)} ${s.scannedAt.slice(0, 10)} ${s.tag ?? ""}`.toLowerCase().includes(needle));
    const n = (v: number | null, worst: number) => v ?? worst;
    const by: Record<Sort, (a: ScanView, b: ScanView) => number> = {
      newest: (a, b) => b.scannedAt.localeCompare(a.scannedAt), oldest: (a, b) => a.scannedAt.localeCompare(b.scannedAt),
      agr_asc: (a, b) => n(a.agr, 99) - n(b.agr, 99), agr_desc: (a, b) => n(b.agr, -1) - n(a.agr, -1), sov_desc: (a, b) => n(b.sov, -1) - n(a.sov, -1),
    };
    return [...list].sort(by[sort]);
  }, [scans, q, kw, sort, onlyPicked, picked]);
  const selected = scans.filter((s) => picked.includes(s.id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div className="space-y-5">
      {/* toolbar */}
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight">Scans <span className="font-normal text-muted">({sort === "oldest" ? "oldest first" : sort === "newest" ? "newest first" : "sorted"})</span></h2>
            <p className="mt-0.5 text-sm text-secondary">Click a scan to enlarge · check boxes to compare</p>
          </div>
          {canEdit && (
            <button type="button" disabled={!ready || !hasLocation} onClick={() => setPull({})} title={!ready ? "Apply the Geo-Grid migration first" : !hasLocation ? "Connect Google Business Profile first" : undefined}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-semibold text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-60">
              <Plus className="size-4" aria-hidden /> Pull Scan
            </button>
          )}
        </div>
        {flash && <p role="status" className="mt-3 rounded-lg border border-positive/30 bg-positive/5 px-3 py-2 text-sm text-positive">{flash}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <label className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
            <input value={q} onChange={(e) => { setQ(e.target.value); setShown(FIRST); }} placeholder="Search keyword, business, date…" aria-label="Search scans"
              className="h-10 w-full rounded-xl border border-border bg-surface-sunken pl-9 pr-3 text-sm outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-accent" />
          </label>
          {keywords.length > 1 && (
            <select value={kw} onChange={(e) => { setKw(e.target.value); setShown(FIRST); }} aria-label="Keyword" className="h-10 rounded-xl border border-border bg-surface px-3 text-sm">
              <option value="">All keywords</option>
              {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          )}
          <button type="button" onClick={() => setOnlyPicked((v) => !v)} aria-pressed={onlyPicked} disabled={!picked.length}
            className={cn("inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium disabled:opacity-50", onlyPicked ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-secondary hover:bg-surface-muted")}>
            <CheckSquare className="size-4" aria-hidden /> Show selected ({picked.length})
          </button>
          <label className="flex items-center gap-2 text-sm text-muted">Sort:
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-10 rounded-xl border border-border bg-surface px-3 text-sm text-foreground">
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
              <option value="agr_asc">Best rank (lowest AGR)</option><option value="agr_desc">Worst rank (highest AGR)</option>
              <option value="sov_desc">Highest share of voice</option>
            </select>
          </label>
        </div>
      </section>

      {!ready && <p role="alert" className="rounded-xl border border-warn/30 bg-warn/5 p-3 text-sm text-warn">Scan storage isn&apos;t set up yet: apply migration 20261130000041_geogrid_scans.sql. Local Brand Manager scans still show below.</p>}

      {/* gallery */}
      {scans.length === 0 ? (
        <section className="rounded-2xl border border-border bg-surface px-5 py-12 text-center">
          <p className="text-lg font-semibold">No scans yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-secondary">{canEdit ? <>Click <b>Pull Scan</b> to see where {businessName ?? "the business"} ranks on Google Maps across the area.</> : "An owner or admin can run the first scan."}</p>
        </section>
      ) : view.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface px-5 py-10 text-center text-sm text-muted">No scans match. <button type="button" className="font-medium text-foreground underline" onClick={() => { setQ(""); setKw(""); setOnlyPicked(false); }}>Clear filters</button></p>
      ) : (
        <section aria-label="Scans" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {view.slice(0, shown).map((s) => {
            const prev = previousOf(s, scans);
            const diff = prev && s.agr != null && prev.agr != null ? s.agr - prev.agr : null;
            const on = picked.includes(s.id);
            return (
              <article key={s.id} className={cn("group relative overflow-hidden rounded-2xl border bg-surface transition-shadow hover:shadow-md", on ? "border-accent ring-2 ring-accent/30" : "border-border")}>
                <label className="absolute left-3 top-3 z-10 grid size-7 cursor-pointer place-items-center rounded-lg border border-border bg-surface/95 shadow-sm">
                  <input type="checkbox" className="peer sr-only" checked={on} onChange={() => toggle(s.id)} aria-label={`Select scan of ${s.keyword} on ${dayLabel(s.scannedAt)}`} />
                  <span className={cn("grid size-full place-items-center rounded-lg", on ? "bg-accent text-accent-foreground" : "text-transparent")}><Check className="size-4" aria-hidden /></span>
                </label>
                {/* click anywhere to enlarge (centre point selected), or click a dot to open the inspector on that point */}
                <div role="button" tabIndex={0} title="Click to enlarge heatmap · click a dot to inspect that point"
                  onClick={() => setOpen({ scan: s, point: null })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen({ scan: s, point: null }); } }}
                  className="block w-full cursor-pointer p-3 pb-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Enlarge scan of ${s.keyword} on ${dayLabel(s.scannedAt)}`}>
                  <MapGrid ranks={s.ranks} center={s.center} radiusMiles={s.radiusMiles} labels={s.size <= 13} zoomHint focusDots={false} onPoint={(r, c) => setOpen({ scan: s, point: [r, c] })} />
                </div>
                <button type="button" onClick={() => setOpen({ scan: s, point: null })} title="Enlarge scan" aria-label="Enlarge scan"
                  className="absolute right-5 top-5 z-10 grid size-7 place-items-center rounded-lg bg-white/90 text-slate-600 opacity-0 shadow-sm backdrop-blur-sm transition-opacity hover:text-accent group-hover:opacity-100 focus-visible:opacity-100"><Maximize2 className="size-4" aria-hidden /></button>
                <div className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold" title={s.keyword}>{s.keyword}</p>
                      <p className="truncate text-xs text-muted">{s.isSelf ? s.business : `Competitor: ${s.business}`}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-sm font-semibold text-accent">AGR {f2(s.agr)}</p>
                      {diff != null && diff !== 0 && <p className={cn("text-[11px] font-medium", diff < 0 ? "text-positive" : "text-negative")}>{diff < 0 ? <ArrowUp className="inline size-3" aria-hidden /> : <ArrowDown className="inline size-3" aria-hidden />} {Math.abs(diff).toFixed(2)} vs prev.</p>}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 font-medium text-secondary">{dayLabel(s.scannedAt)}</span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-secondary">{s.size}×{s.size}{s.radiusMiles ? ` · ${s.radiusMiles} mi` : ""}</span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-secondary">Top-3 {pct(s.solv)}</span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-secondary">Source: {s.source === "lbm" ? "Local Brand Manager API" : "DataForSEO API"}</span>
                    {s.tag && <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-medium text-accent">{s.tag}</span>}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}
      {view.length > shown && (
        <div className="text-center"><button type="button" onClick={() => setShown((n) => n + 24)} className={dialogBtn.secondary}>Show {Math.min(24, view.length - shown)} more ({view.length - shown} hidden)</button></div>
      )}
      <Legend />

      <Schedules today={today} schedules={schedules} canEdit={canEdit && ready} suggestions={suggestions} onScan={(s) => setPull({ keyword: s.keyword, size: s.size, radius: s.radiusMiles })} />

      {/* floating selection bar (as in the reference: dark bar, count, Compare, Export, Select All, Clear) */}
      {picked.length > 0 && (
        <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 print:hidden">
          <div className="flex items-center gap-3 rounded-2xl border border-border-strong bg-background px-4 py-2.5 text-foreground shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-2 pl-1 pr-2">
              <span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" /><span className="relative inline-flex size-2.5 rounded-full bg-accent" /></span>
              <span className="whitespace-nowrap text-sm font-semibold">{picked.length} selected</span>
            </div>
            <div className="h-5 w-px bg-border" />
            <button type="button" disabled={picked.length < 2} onClick={() => setCompare(selected)} title={picked.length < 2 ? "Select at least 2 scans to compare" : "Compare selected scans"}
              className={cn("flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium shadow-sm transition-all", picked.length >= 2 ? "cursor-pointer bg-accent text-accent-foreground hover:opacity-90 active:scale-95" : "cursor-not-allowed bg-accent/30 text-accent-foreground/60")}>
              <Columns2 className="size-4" /> Compare
            </button>
            <div className="relative">
              <button type="button" onClick={() => setExportOpen((v) => !v)} aria-expanded={exportOpen} aria-haspopup="menu" title="Export comparison report"
                className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-secondary transition-colors hover:bg-surface-muted hover:text-foreground"><Download className="size-4" /><span className="hidden sm:inline">Export</span></button>
              {exportOpen && (
                <div role="menu" className="absolute bottom-full left-1/2 mb-3 w-72 -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong bg-background p-1.5 text-sm shadow-2xl">
                  {([
                    ["Comparison report", "Side-by-Side, Rank Delta Matrix and AGR Trend", () => setCompare(selected)],
                    ["Rank Delta Matrix", "The rank change at every grid point", () => setCompare(selected), "delta"],
                    ["AGR Trend", "AGR and top-3 coverage over time", () => setCompare(selected), "trend"],
                    ["Download CSV", "Every point of the selected scans", () => scansCsv(selected, "geo-grid-scans")],
                    ["Print / Save as PDF", "Opens the report, then the print dialog", () => { setCompare(selected); setTimeout(() => window.print(), 700); }],
                  ] as [string, string, () => void, ("delta" | "trend")?][]).map(([l, sub, fn, v]) => (
                    <button key={l} role="menuitem" type="button" onClick={() => { setExportOpen(false); setCompareView(v ?? "side"); fn(); }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-surface-muted">
                      <span className="block font-medium text-foreground">{l}</span><span className="block text-xs text-muted">{sub}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            {picked.length < view.length && (
              <button type="button" onClick={() => setPicked(view.map((s) => s.id))} className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-secondary transition-colors hover:bg-surface-muted hover:text-foreground"><CheckSquare className="size-3.5" /><span className="hidden sm:inline">Select All</span></button>
            )}
            <div className="h-4 w-px bg-border" />
            <button type="button" onClick={() => { setPicked([]); setOnlyPicked(false); setExportOpen(false); }} className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-negative/10 hover:text-negative"><X className="size-3.5" /> Clear</button>
          </div>
        </div>
      )}

      {open && <ScanDialog key={open.scan.id} scan={open.scan} address={businessAddress} initialPoint={open.point} prev={previousOf(open.scan, scans)} canEdit={canEdit && ready} onClose={() => setOpen(null)}
        selected={picked.includes(open.scan.id)} onToggleSelect={() => toggle(open.scan.id)}
        onCompare={(list) => { setOpen(null); setCompare(list); }} onRescan={(s) => { setOpen(null); setPull({ keyword: s.keyword, size: s.size, radius: s.radiusMiles ?? undefined }); }} />}
      {compare && <CompareDialog key={compareView} initialView={compareView} onClose={() => { setCompare(null); setCompareView("side"); }} scans={compare} />}
      {pull && <PullDialog initial={pull} businessName={businessName} suggestions={suggestions} rivals={rivals} onClose={() => setPull(null)}
        onDone={(m) => { setPull(null); setFlash(m); router.refresh(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------------ enlarged scan: the Node Rank Inspector */
function ScanDialog({ scan, address, initialPoint, prev, canEdit, selected, onToggleSelect, onClose, onCompare, onRescan }: {
  scan: ScanView; address: string | null; initialPoint: [number, number] | null; prev: ScanView | null; canEdit: boolean;
  selected: boolean; onToggleSelect: () => void; onClose: () => void; onCompare: (list: ScanView[]) => void; onRescan: (s: ScanView) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const size = scan.ranks.length;
  const mid = Math.floor(size / 2);
  const [sel, setSel] = useState<[number, number]>(initialPoint ?? [mid, mid]); // the centre point, like the reference
  const [detail, setDetail] = useState<{ points: PointDetail[]; rivals: Rival[] } | null>(null);
  const [loading, setLoading] = useState(scan.source === "dataforseo");
  const [as, setAs] = useState(-1); // -1 = the scanned business, else a rival's grid
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  useEffect(() => {
    if (scan.source !== "dataforseo") return;
    let live = true;
    void scanDetailAction(scan.id).then((r) => { if (!live) return; if (r.ok) setDetail({ points: r.points, rivals: r.rivals }); setLoading(false); });
    return () => { live = false; };
  }, [scan.id, scan.source]);

  const rival = as >= 0 ? detail?.rivals[as] ?? null : null;
  const ranks = rival ? rival.ranks : scan.ranks;
  const m = rival ? rival.metrics : metrics(scan.ranks);
  const agr = rival ? m.agr : scan.agr ?? m.agr, solv = rival ? m.solv : scan.solv ?? m.solv, sov = rival ? m.sov : scan.sov ?? m.sov;
  const rank = ranks[sel[0]]?.[sel[1]] ?? null;
  const color = rankColor(rank), status = rankStatus(rank);
  const pts = useMemo(() => (scan.center && scan.radiusMiles ? gridPoints(scan.center.lat, scan.center.lng, size, scan.radiusMiles) : []), [scan.center, scan.radiusMiles, size]);
  const point = detail?.points.find((p) => p.row === sel[0] && p.col === sel[1]) ?? null;
  const ll = point ?? pts[sel[0] * size + sel[1]] ?? null;
  const targetName = rival ? rival.name : scan.business;
  const isTarget = (t: PointDetail["top"][number]) => (rival ? (rival.cid ? t.cid === rival.cid : t.title === rival.name) : point?.rank != null && t.rank === point.rank);
  // arrow keys move the selection around the grid
  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key, d = k === "ArrowUp" ? [-1, 0] : k === "ArrowDown" ? [1, 0] : k === "ArrowLeft" ? [0, -1] : k === "ArrowRight" ? [0, 1] : null;
    if (!d || (e.target as HTMLElement).tagName === "SELECT") return;
    e.preventDefault();
    setSel(([r, c]) => [Math.min(size - 1, Math.max(0, r + d[0])), Math.min(size - 1, Math.max(0, c + d[1]))]);
  };

  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={onClose} onKeyDown={onKey}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} aria-label={`${scan.keyword}: Node Rank Inspector`}
      className="app-dialog m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-6xl overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl backdrop:bg-slate-900/70 backdrop:backdrop-blur-sm">
      <div className="flex max-h-[92dvh] flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* left: the grid */}
        <div className="flex min-w-0 flex-1 flex-col border-b border-border bg-surface-sunken p-5 lg:overflow-y-auto lg:border-b-0 lg:border-r">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold">{scan.keyword}</h2>
                <span className="rounded-md border border-accent/30 bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{size}x{size} Grid{scan.radiusMiles ? ` (${scan.radiusMiles} mi radius)` : ""}</span>
                <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-secondary">Source: {scan.source === "lbm" ? "Local Brand Manager API" : "DataForSEO API"}{scan.tag ? ` · ${scan.tag}` : ""}</span>
              </div>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-muted"><MapPin className="size-3.5 shrink-0" aria-hidden />{targetName}{address && !rival ? ` • ${address}` : ""}</p>
            </div>
            <button type="button" onClick={onToggleSelect} className={cn("rounded-lg px-3 py-1.5 text-xs font-medium transition-colors", selected ? "bg-accent text-accent-foreground hover:opacity-90" : "border border-border-strong bg-surface hover:border-accent")}>
              {selected ? "✓ Selected for Compare" : "+ Select to Compare"}
            </button>
          </div>
          {detail && detail.rivals.length > 0 && (
            <label className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">Show the grid of
              <select value={as} onChange={(e) => setAs(Number(e.target.value))} className="max-w-full rounded-lg border border-border bg-surface px-2 py-1 text-xs text-foreground">
                <option value={-1}>{scan.business}{scan.isSelf ? " (you)" : ""}</option>
                {detail.rivals.map((r, i) => r.name !== scan.business && <option key={`${r.name}-${i}`} value={i}>{r.name} · seen at {r.points} points</option>)}
              </select>
            </label>
          )}
          <div className="mx-auto my-auto w-full max-w-[520px]">
            <MapGrid ranks={ranks} center={scan.center} radiusMiles={scan.radiusMiles} selected={sel} onPoint={(r, c) => setSel([r, c])} className="rounded-xl border border-border shadow-inner" />
          </div>
          <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-muted"><Info className="size-3.5 shrink-0 text-accent" aria-hidden />Click any numbered circle on the grid (or use the arrow keys) to inspect local Google Business Profile rankings at that location.</p>
          <Legend className="mt-2 justify-center" />
        </div>

        {/* right: the inspector */}
        <div className="flex w-full flex-col bg-surface lg:w-[420px] lg:overflow-hidden">
          <div className="flex items-start justify-between border-b border-hairline bg-surface-sunken/50 px-5 py-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">Scan details • {dayLabel(scan.scannedAt)}</p>
              <h3 className="text-base font-bold">Node Rank Inspector</h3>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-foreground"><X className="size-5" /></button>
          </div>
          <div className="border-b border-hairline bg-surface-sunken/30 p-5">
            <div className="flex items-center gap-4">
              <div className="grid size-14 shrink-0 place-items-center rounded-2xl border text-xl font-extrabold shadow-sm" style={{ backgroundColor: color.bg, color: color.text, borderColor: color.border }}>
                {rank == null ? "20+" : `#${rank}`}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-xs font-semibold text-secondary">Row {sel[0] + 1}, Col {sel[1] + 1}</span>
                  {ll && <span className="text-xs text-muted">{ll.lat.toFixed(5)}, {ll.lng.toFixed(5)}</span>}
                </div>
                <p className={cn("mt-1 flex items-center gap-1 text-sm font-semibold", status.tone === "top" ? "text-positive" : status.tone === "page1" ? "text-lime-700 dark:text-lime-400" : status.tone === "low" ? "text-amber-700 dark:text-amber-400" : "text-muted")}>
                  {status.tone === "top" && <Award className="size-4" aria-hidden />}{status.text}
                </p>
                {ll && <a href={`https://www.google.com/maps/search/${encodeURIComponent(scan.keyword)}/@${ll.lat},${ll.lng},14z`} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline">Search from here on Google Maps <ExternalLink className="size-3" /></a>}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-hairline pt-3 text-center">
              {([["Scan AGR", f2(agr)], ["Share of Voice", pct(sov)], ["Top 3 Pack %", pct(solv)]] as const).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-hairline bg-surface p-2"><span className="block text-xs text-muted">{k}</span><span className="font-mono text-sm font-bold">{v}</span></div>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-muted">Found at {m.found} of {m.searched} points{rival ? ` · ${rival.name}` : ""}{scan.cost ? ` · scan cost ${money(scan.cost)}` : ""}</p>
          </div>
          <div className="min-h-0 flex-1 p-5 lg:overflow-y-auto">
            <h4 className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-muted"><span>Map pack competitors at this point</span><span className="font-normal normal-case text-faint">Top 10</span></h4>
            {loading ? <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" /> Loading the businesses at each point…</p>
              : !point ? <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted">{scan.source === "lbm" ? "Local Brand Manager only shares your rank at each point, not who else ranks there. Pull a scan here to see the top 10 at every point." : "No results stored for this point."}</p>
                : point.top.length === 0 ? <p className="text-xs text-muted">Google returned no businesses at this point.</p> : (
                  <ul className="space-y-2">
                    {point.top.map((t) => {
                      const me = isTarget(t);
                      return (
                        <li key={t.rank} className={cn("rounded-xl border p-3 text-xs transition-colors", me ? "border-accent/40 bg-accent-soft/60 ring-1 ring-accent/30" : "border-hairline bg-surface hover:border-border")}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2">
                              <span className={cn("grid size-5 shrink-0 place-items-center rounded-md font-mono text-[11px] font-bold", t.rank <= 3 ? "bg-emerald-600 text-white" : "bg-surface-muted text-secondary")}>{t.rank}</span>
                              <div className="min-w-0">
                                <span className={cn("block text-sm font-semibold", me && "font-bold")}>{t.title}{me && <span className="text-accent"> ⭐ ({rival ? "Shown business" : "Your Business"})</span>}</span>
                                {t.address && <span className="mt-0.5 block text-[11px] text-muted">{t.address}</span>}
                              </div>
                            </div>
                            {t.rating != null && (
                              <span className="flex shrink-0 items-center gap-1 rounded border border-hairline bg-surface-sunken px-1.5 py-0.5">
                                <Star className="size-3 fill-amber-400 text-amber-400" aria-hidden /><b>{t.rating.toFixed(1)}</b>{t.reviews != null && <span className="text-muted">({t.reviews})</span>}
                              </span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
            {point && point.top.length > 0 && point.top.every((t) => t.rating == null && !t.address) && <p className="mt-3 text-[11px] text-faint">Ratings and addresses are stored for scans pulled from now on.</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-hairline bg-surface-sunken px-5 py-3">
            {scan.publicUrl && <a href={scan.publicUrl} target="_blank" rel="noopener noreferrer" className={dialogBtn.ghost}>LBM report <ExternalLink className="size-3.5" /></a>}
            {prev && <button type="button" className={dialogBtn.secondary} onClick={() => onCompare([prev, scan])}><Columns2 className="size-4" /> Compare with {dayLabel(prev.scannedAt)}</button>}
            {canEdit && <button type="button" className={dialogBtn.secondary} onClick={() => onRescan(scan)}><Plus className="size-4" /> Scan again</button>}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/* ------------------------------------------------------------------ pull a new scan */
function PullDialog({ initial, businessName, suggestions, rivals, onClose, onDone }: {
  initial: { keyword?: string; size?: number; radius?: number }; businessName: string | null; suggestions: string[]; rivals: { name: string; cid: string | null }[];
  onClose: () => void; onDone: (message: string) => void;
}) {
  const [who, setWho] = useState("self"); // "self" | rival index | "other"
  const [other, setOther] = useState("");
  const [keyword, setKeyword] = useState(initial.keyword ?? "");
  const [size, setSize] = useState(initial.size ?? 9);
  const [radius, setRadius] = useState(initial.radius ?? 5);
  const [tag, setTag] = useState(() => new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));
  const [progress, setProgress] = useState(0);
  const [monthly, setMonthly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const self = who === "self";
  const target = self ? null : who === "other" ? { name: other.trim(), cid: null } : rivals[Number(who)] ?? null;
  const secs = scanSeconds(size);
  // progress while the searches run (the real duration is about scanSeconds; it stops at 95 % until the result is in)
  useEffect(() => {
    if (!pending) return;
    const t0 = Date.now();
    const id = setInterval(() => setProgress(Math.min(95, Math.round(((Date.now() - t0) / 1000 / secs) * 100))), 400);
    return () => { clearInterval(id); setProgress(0); };
  }, [pending, secs]);
  const submit = () => start(async () => {
    setErr(null);
    const r = await pullScanAction({ keyword, size, radiusMiles: radius, target, tag, monthly: self && monthly });
    if (r.ok) onDone(r.message); else setErr(r.error);
  });
  return (
    <Dialog open onClose={onClose} busy={pending} title="Pull new geo-grid scan" description="One Google local search (the full map results list, top 20) from every grid point around your Business Profile location (DataForSEO).">
      <DialogBody className="space-y-3 text-foreground">
        <label className={label}>Target business
          <select value={who} onChange={(e) => setWho(e.target.value)} className={field}>
            <option value="self">{businessName ?? "Your business"} (you)</option>
            {rivals.map((r, i) => <option key={`${r.name}-${i}`} value={String(i)}>{r.name}</option>)}
            <option value="other">Another business…</option>
          </select>
        </label>
        {who === "other" && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Business name exactly as on Google Maps" className={field} aria-label="Business name" />}
        <label className={label}>Target search keyword
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} list="geogrid-kw" placeholder={suggestions[0] ? `e.g. ${suggestions[0]}` : "e.g. plumber near me"} className={field} data-autofocus />
          <datalist id="geogrid-kw">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>Grid size matrix
            <select value={size} onChange={(e) => setSize(Number(e.target.value))} className={field}>
              {GRID_SIZES.map((g) => <option key={g} value={g}>{g} × {g} ({g * g} points){g === 9 ? " — standard" : ""}</option>)}
            </select>
          </label>
          <label className={label}>Scan radius (miles)
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value))} className={field}>
              {RADII_MILES.map((m) => <option key={m} value={m}>{m} mile{m === 1 ? "" : "s"}{m === 5 ? " — standard" : ""}</option>)}
            </select>
          </label>
        </div>
        <label className={label}>Scan tag <span className="normal-case tracking-normal text-faint">(optional)</span>
          <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="e.g. Before new GBP posts" className={field} maxLength={60} />
        </label>
        {self && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} />
            <span>Re-scan this keyword every month <span className="block text-xs text-muted">Same size and radius, so the scans compare point by point. About {money(estimate(size))} a month.</span></span>
          </label>
        )}
        <p className="rounded-lg bg-surface-sunken px-3 py-2 text-xs text-secondary">{size * size} Google local searches · about <b>{money(estimate(size))}</b> of DataForSEO budget · takes about {secs < 60 ? `${secs} seconds` : `${Math.round(secs / 60)} minute${secs >= 90 ? "s" : ""}`}.{!self && " A competitor's rank is read from the same results."}</p>
        {pending && (
          <div className="rounded-lg border border-accent/20 bg-accent-soft/40 p-3" role="status">
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-accent">
              <span className="flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" /> Querying Google for the {size * size} grid points…</span><span>{progress}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-accent/15"><div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress}%` }} /></div>
          </div>
        )}
        {err && <p role="alert" className="text-sm text-negative">{err}</p>}
      </DialogBody>
      <DialogFooter>
        <button type="button" className={dialogBtn.secondary} onClick={onClose} disabled={pending}>Cancel</button>
        <button type="button" className={dialogBtn.primary} onClick={submit} disabled={pending || keyword.trim().length < 2 || (who === "other" && other.trim().length < 2)}>
          {pending ? <><Loader2 className="size-4 animate-spin" /> Fetching grid…</> : "Pull Scan"}
        </button>
      </DialogFooter>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ monthly re-scans */
function Schedules({ today, schedules, canEdit, suggestions, onScan }: { today: string; schedules: ScheduleView[]; canEdit: boolean; suggestions: string[]; onScan: (s: ScheduleView) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [kw, setKw] = useState("");
  const [size, setSize] = useState(9);
  const [radius, setRadius] = useState(5);
  const act = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, after?: () => void) => start(async () => {
    const r = await fn();
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) { after?.(); router.refresh(); }
  });
  const next = (s: ScheduleView) => (s.lastRunAt ? new Date(Date.parse(s.lastRunAt) + MONTH_DAYS * 86_400_000) : null);
  const monthlyCost = schedules.filter((s) => s.active).reduce((a, s) => a + estimate(s.size), 0);

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5" aria-labelledby="sched-h">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="sched-h" className="flex items-center gap-2 text-base font-semibold"><CalendarClock className="size-4 text-accent" aria-hidden /> Monthly auto re-scan</h2>
          <p className="mt-0.5 text-sm text-secondary">These keywords are scanned again every month with the same grid, so the trend builds up on its own.{schedules.some((s) => s.active) ? ` About ${money(monthlyCost)} a month.` : ""}</p>
        </div>
        {canEdit && !adding && <button type="button" onClick={() => setAdding(true)} className={dialogBtn.secondary}><Plus className="size-4" /> Add keyword</button>}
      </div>
      {adding && canEdit && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-surface-sunken p-3">
          <label className={cn(label, "min-w-[12rem] flex-1")}>Keyword<input value={kw} onChange={(e) => setKw(e.target.value)} list="geogrid-kw2" className={field} /></label>
          <datalist id="geogrid-kw2">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
          <label className={label}>Grid<select value={size} onChange={(e) => setSize(Number(e.target.value))} className={field}>{GRID_SIZES.map((g) => <option key={g} value={g}>{g}×{g}</option>)}</select></label>
          <label className={label}>Radius<select value={radius} onChange={(e) => setRadius(Number(e.target.value))} className={field}>{RADII_MILES.map((m) => <option key={m} value={m}>{m} mi</option>)}</select></label>
          <button type="button" className={dialogBtn.primary} disabled={pending || kw.trim().length < 2} onClick={() => act(() => addScheduleAction({ keyword: kw, size, radiusMiles: radius }), () => { setAdding(false); setKw(""); })}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : null} Add · {money(estimate(size))}/month
          </button>
          <button type="button" className={dialogBtn.ghost} onClick={() => setAdding(false)}>Cancel</button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={cn("mt-2 text-sm", msg.ok ? "text-positive" : "text-negative")}>{msg.text}</p>}
      {schedules.length === 0 ? <p className="mt-3 text-sm text-muted">No keyword is re-scanned automatically yet. Tick &quot;Re-scan this keyword every month&quot; when pulling a scan, or add one here.</p> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 font-medium">Keyword</th><th className="py-1.5 font-medium">Grid</th><th className="py-1.5 font-medium">Last scan</th><th className="py-1.5 font-medium">Next scan</th><th className="py-1.5 font-medium">Status</th>{canEdit && <th />}</tr></thead>
            <tbody>
              {schedules.map((s) => {
                const n = next(s);
                return (
                  <tr key={s.id} className="border-t border-hairline align-top">
                    <td className="py-2 font-medium">{s.keyword}</td>
                    <td className="py-2 text-secondary">{s.size}×{s.size} · {s.radiusMiles} mi</td>
                    <td className="py-2 text-secondary">{s.lastRunAt ? dayLabel(s.lastRunAt) : "—"}</td>
                    <td className="py-2 text-secondary">{!s.active ? "Paused" : n ? (n.toISOString().slice(0, 10) <= today ? "Next automatic run" : dayLabel(n.toISOString())) : "Next automatic run"}</td>
                    <td className="py-2">{s.lastError ? <span className="text-xs text-negative" title={s.lastError}>Last run failed</span> : <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", s.active ? "bg-positive/10 text-positive" : "bg-surface-muted text-muted")}>{s.active ? "Active" : "Paused"}</span>}</td>
                    {canEdit && (
                      <td className="py-2 text-right">
                        <span className="inline-flex gap-1">
                          <button type="button" className={dialogBtn.ghost} onClick={() => onScan(s)} title="Scan now"><Play className="size-4" /></button>
                          <button type="button" className={dialogBtn.ghost} disabled={pending} onClick={() => act(() => updateScheduleAction(s.id, s.active ? "pause" : "resume"))} title={s.active ? "Pause" : "Resume"}>{s.active ? <Pause className="size-4" /> : <CalendarClock className="size-4" />}</button>
                          <ConfirmButton className={dialogBtn.ghost} ariaLabel={`Stop monthly re-scan of ${s.keyword}`} title="Stop the monthly re-scan?"
                            body={`"${s.keyword}" won't be scanned automatically any more. Past scans are kept.`} confirmLabel="Stop re-scan"
                            icon={null} onConfirm={() => act(() => updateScheduleAction(s.id, "remove"))}><Trash2 className="size-4" /></ConfirmButton>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
