"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, CalendarClock, Check, CheckSquare, Columns2, Download, ExternalLink, Loader2, Maximize2, Pause, Play, Plus, Search, Trash2, X } from "lucide-react";
import { addScheduleAction, pullScanAction, scanDetailAction, updateScheduleAction, type PointDetail, type Rival } from "@/app/(dashboard)/geo-grid/actions";
import { ConfirmButton, Dialog, DialogBody, DialogFooter, dialogBtn } from "@/components/dashboard/dialog";
import { estimate, GRID_SIZES, metrics, MONTH_DAYS, RADII_MILES, scanSeconds, type ScanView } from "@/lib/geogrid/shared";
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

export function GeoGridWorkspace({ scans, schedules, canEdit, ready, hasLocation, businessName, suggestions, rivals, today }: {
  scans: ScanView[]; schedules: ScheduleView[]; canEdit: boolean; ready: boolean; hasLocation: boolean; businessName: string | null;
  suggestions: string[]; rivals: { name: string; cid: string | null }[]; today: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [kw, setKw] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [picked, setPicked] = useState<string[]>([]);
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [shown, setShown] = useState(FIRST);
  const [open, setOpen] = useState<ScanView | null>(null);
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
                <button type="button" onClick={() => setOpen(s)} className="block w-full p-3 pb-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Enlarge scan of ${s.keyword} on ${dayLabel(s.scannedAt)}`}>
                  <MapGrid ranks={s.ranks} center={s.center} radiusMiles={s.radiusMiles} labels={s.size <= 13} />
                  <Maximize2 className="absolute right-5 top-5 size-4 text-secondary opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                </button>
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
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-secondary">{s.source === "lbm" ? "Local Brand Manager" : "DataForSEO"}</span>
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

      {/* floating selection bar */}
      {picked.length > 0 && (
        <div className="fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 print:hidden">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-foreground px-4 py-2.5 text-surface shadow-2xl">
            <span className="flex items-center gap-2 pr-2 text-sm font-semibold"><span className="size-2 rounded-full bg-accent" />{picked.length} selected</span>
            <button type="button" disabled={picked.length < 2} onClick={() => setCompare(selected)} title={picked.length < 2 ? "Select two or more scans" : undefined}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50"><Columns2 className="size-4" /> Compare</button>
            <button type="button" onClick={() => scansCsv(selected, "geo-grid-scans")} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm hover:bg-white/10"><Download className="size-4" /> Export</button>
            <button type="button" onClick={() => setPicked(view.map((s) => s.id))} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm hover:bg-white/10"><CheckSquare className="size-4" /> Select all</button>
            <button type="button" onClick={() => { setPicked([]); setOnlyPicked(false); }} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm opacity-80 hover:bg-white/10"><X className="size-4" /> Clear</button>
          </div>
        </div>
      )}

      {open && <ScanDialog scan={open} prev={previousOf(open, scans)} canEdit={canEdit && ready} onClose={() => setOpen(null)}
        onCompare={(list) => { setOpen(null); setCompare(list); }} onRescan={(s) => { setOpen(null); setPull({ keyword: s.keyword, size: s.size, radius: s.radiusMiles ?? undefined }); }} />}
      {compare && <CompareDialog open onClose={() => setCompare(null)} scans={compare} />}
      {pull && <PullDialog initial={pull} businessName={businessName} suggestions={suggestions} rivals={rivals} onClose={() => setPull(null)}
        onDone={(m) => { setPull(null); setFlash(m); router.refresh(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------------ enlarged scan */
function ScanDialog({ scan, prev, canEdit, onClose, onCompare, onRescan }: {
  scan: ScanView; prev: ScanView | null; canEdit: boolean; onClose: () => void; onCompare: (list: ScanView[]) => void; onRescan: (s: ScanView) => void;
}) {
  const [detail, setDetail] = useState<{ points: PointDetail[]; rivals: Rival[] } | null>(null);
  const [as, setAs] = useState<number>(-1); // -1 = the scanned business, else a rival
  const [sel, setSel] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (scan.source !== "dataforseo") return;
    let live = true;
    void scanDetailAction(scan.id).then((r) => { if (live && r.ok) setDetail({ points: r.points, rivals: r.rivals }); });
    return () => { live = false; };
  }, [scan.id, scan.source]);
  const rival = as >= 0 ? detail?.rivals[as] : null;
  const ranks = rival ? rival.ranks : scan.ranks;
  const m = rival ? rival.metrics : metrics(scan.ranks);
  const shownAgr = rival ? m.agr : scan.agr ?? m.agr, shownAtgr = rival ? m.atgr : scan.atgr ?? m.atgr, shownSolv = rival ? m.solv : scan.solv ?? m.solv;
  const point = sel && detail ? detail.points.find((p) => p.row === sel[0] && p.col === sel[1]) : null;

  return (
    <Dialog open onClose={onClose} size="lg" title={scan.keyword}
      description={`${rival ? rival.name : scan.business} · ${dayLabel(scan.scannedAt)} · ${scan.size}×${scan.size} grid${scan.radiusMiles ? `, ${scan.radiusMiles} mi radius` : ""} · ${scan.source === "lbm" ? "Local Brand Manager" : "DataForSEO"}${scan.tag ? ` · ${scan.tag}` : ""}`}>
      <DialogBody className="grid gap-4 text-foreground md:grid-cols-[minmax(0,1fr)_15rem]">
        <div>
          <MapGrid ranks={ranks} center={scan.center} radiusMiles={scan.radiusMiles} selected={sel} onPoint={detail ? (r, c) => setSel([r, c]) : undefined} />
          <Legend className="mt-2" />
        </div>
        <div className="space-y-3 text-sm">
          {detail && detail.rivals.length > 0 && (
            <label className="block text-xs text-muted">Show the grid of
              <select value={as} onChange={(e) => setAs(Number(e.target.value))} className="mt-1 block w-full rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground">
                <option value={-1}>{scan.business}{scan.isSelf ? " (you)" : ""}</option>
                {detail.rivals.map((r, i) => r.name !== scan.business && <option key={`${r.name}-${i}`} value={i}>{r.name} · {r.points} pts</option>)}
              </select>
            </label>
          )}
          <dl className="grid grid-cols-2 gap-2">
            {([["AGR", f2(shownAgr), "Average rank where it appears"], ["ATGR", f2(shownAtgr), "Average over all points (not found = 21)"], ["Top-3 coverage", pct(shownSolv), "Points in the map pack"], ["Share of voice", pct(m.sov), "Weighted visibility"]] as const).map(([k, v, h]) => (
              <div key={k} className="rounded-lg border border-hairline p-2" title={h}><dt className="text-[11px] text-muted">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
            ))}
          </dl>
          <p className="text-xs text-muted">Found at {m.found} of {m.searched} points{scan.cost ? ` · cost ${money(scan.cost)}` : ""}</p>
          {point ? (
            <div className="rounded-lg border border-hairline p-2.5">
              <p className="text-xs font-semibold">Point {point.row + 1}, {point.col + 1}: {rival ? `${rival.name} ` : ""}{ranks[point.row]?.[point.col] ? `#${ranks[point.row][point.col]}` : "not in top 20"}</p>
              <p className="mb-1 text-[11px] text-muted">{point.lat.toFixed(4)}, {point.lng.toFixed(4)}</p>
              <ol className="space-y-0.5 text-xs">{point.top.map((t) => <li key={t.rank} className="truncate"><span className="text-muted">{t.rank}.</span> {t.title}</li>)}</ol>
            </div>
          ) : detail ? <p className="text-xs text-muted">Click a point to see who ranks there.</p>
            : scan.source === "dataforseo" ? <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="size-3 animate-spin" /> Loading the businesses at each point…</p> : null}
          {scan.publicUrl && <a href={scan.publicUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline">Local Brand Manager report <ExternalLink className="size-3" /></a>}
        </div>
      </DialogBody>
      <DialogFooter>
        {prev && <button type="button" className={dialogBtn.secondary} onClick={() => onCompare([prev, scan])}><Columns2 className="size-4" /> Compare with {dayLabel(prev.scannedAt)}</button>}
        {canEdit && <button type="button" className={dialogBtn.secondary} onClick={() => onRescan(scan)}><Plus className="size-4" /> Scan again</button>}
        <button type="button" className={dialogBtn.primary} onClick={onClose}>Done</button>
      </DialogFooter>
    </Dialog>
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
  const [tag, setTag] = useState("");
  const [monthly, setMonthly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const self = who === "self";
  const target = self ? null : who === "other" ? { name: other.trim(), cid: null } : rivals[Number(who)] ?? null;
  const secs = scanSeconds(size);
  const submit = () => start(async () => {
    setErr(null);
    const r = await pullScanAction({ keyword, size, radiusMiles: radius, target, tag, monthly: self && monthly });
    if (r.ok) onDone(r.message); else setErr(r.error);
  });
  return (
    <Dialog open onClose={onClose} busy={pending} title="Pull new geo-grid scan" description="One Google Maps search from every grid point around your Business Profile location (DataForSEO).">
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
        {err && <p role="alert" className="text-sm text-negative">{err}</p>}
      </DialogBody>
      <DialogFooter>
        <button type="button" className={dialogBtn.secondary} onClick={onClose} disabled={pending}>Cancel</button>
        <button type="button" className={dialogBtn.primary} onClick={submit} disabled={pending || keyword.trim().length < 2 || (who === "other" && other.trim().length < 2)}>
          {pending ? <><Loader2 className="size-4 animate-spin" /> Scanning…</> : "Pull Scan"}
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
