"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Columns2, Download, ExternalLink, FileText, Loader2, MapPin, MoreHorizontal, Pencil, Play, Search } from "lucide-react";
import { cancelRunAction, deleteScansAction, duplicateScanAction, progressAction, runAction, spotAction, type Spot } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote, SourceScope } from "@/components/dashboard/source";
import type { Detail, ResultInfo, RunInfo } from "@/lib/rank-tracker/load";
import { dotColor, dotText, fmtDist, freqLabel, LISTS, pointDelta, pointMetrics, type List, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { gridPng } from "./charts";
import { GMap, type MapDot } from "./gmap";
import { DotLegend, PointMap } from "./point-map";
import { CompetitorsTab, HistoryTab, KeywordsTab, OverviewTab, SpotTab } from "./scan-tabs";
import { Delta, downloadCsv, fmtDate, fmtShort, Menu, MenuItem, RankPill, RunProgress, Spark } from "./ui";

export type Tab = "overview" | "competitors" | "keywords" | "spot" | "history";
const DONE = ["complete", "partial"];

export interface ViewCtx {
  d: Detail; canEdit: boolean; kwId: string | null; list: List; run: RunInfo | null; cmp: RunInfo | null;
  res: (runId: string | null | undefined, kwId?: string | null, list?: List) => ResultInfo | null;
  doneRuns: RunInfo[]; setRun: (id: string) => void; setCmp: (id: string | null) => void; setKw: (id: string) => void; setTab: (t: Tab) => void;
  point: number | null; setPoint: (i: number | null) => void; showing: { name: string; ranks: (number | null)[] } | null; setShowing: (s: { name: string; ranks: (number | null)[] } | null) => void;
  refresh: () => void; busy: boolean; act: (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => void;
}

export function ScanView({ d, canEdit, apiKey, scans }: { d: Detail; canEdit: boolean; apiKey: string | null; scans: { id: string; name: string }[] }) {
  const router = useRouter();
  const s = d.scan;
  const doneRuns = useMemo(() => d.runs.filter((r) => DONE.includes(r.status)), [d.runs]);
  const index = useMemo(() => new Map(d.results.map((r) => [`${r.runId}|${r.keywordId}|${r.list}`, r])), [d.results]);
  const res = (runId: string | null | undefined, kwId?: string | null, l?: List) => (runId ? index.get(`${runId}|${kwId ?? kw}|${l ?? list}`) ?? null : null);

  const firstKw = d.keywords.find((k) => d.results.some((r) => r.keywordId === k.id))?.id ?? d.keywords[0]?.id ?? null;
  const [kw, setKw] = useState<string | null>(firstKw);
  const [list, setList] = useState<List>("maps");
  const runsFor = useMemo(() => doneRuns.filter((r) => index.has(`${r.id}|${kw}|${list}`)), [doneRuns, index, kw, list]);
  const [runId, setRunId] = useState<string | null>(null);
  const [cmpId, setCmpId] = useState<string | null | undefined>(undefined);
  const run = runsFor.find((r) => r.id === runId) ?? runsFor[0] ?? null;
  const cmp = cmpId === null ? null : runsFor.find((r) => r.id === cmpId) ?? runsFor[runsFor.indexOf(run!) + 1] ?? null;
  const [tab, setTab] = useState<Tab>("overview");
  const [point, setPoint] = useState<number | null>(null);
  const [showing, setShowing] = useState<{ name: string; ranks: (number | null)[] } | null>(null);
  const [showDelta, setShowDelta] = useState(false);
  const [kwQ, setKwQ] = useState("");
  const [kwSort, setKwSort] = useState<"worst" | "best" | "name">("worst");
  const notice = useSearchParams().get("notice");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(notice ? { ok: false, text: notice.slice(0, 300) } : null);
  const [busy, start] = useTransition();
  const [confirmRun, setConfirmRun] = useState<{ opts: Parameters<typeof runAction>[1]; estimate: number; searches: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);

  // the open run, if any: poll it (which also moves it on)
  const active = d.runs.find((r) => ["queued", "running"].includes(r.status)) ?? null;
  const [live, setLive] = useState<{ status: string; done: number; failed: number; total: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const tick = async () => {
      const r = await progressAction([s.id]);
      if (!alive || !r.ok) return;
      const p = r.runs.find((x) => x.runId === active.id);
      if (p) setLive(p);
      if (!p || !["queued", "running"].includes(p.status)) router.refresh();
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [active, s.id, router]);

  // a different keyword, list or run clears the selected point
  const viewKey = `${kw}|${list}|${run?.id ?? ""}`;
  const [shownKey, setShownKey] = useState(viewKey);
  if (shownKey !== viewKey) { setShownKey(viewKey); setPoint(null); setShowing(null); setSpot(null); }
  useEffect(() => {
    if (point == null || !run || !kw) return;
    const idx = run.config.points[point]?.idx;
    if (idx == null) return;
    let alive = true;
    spotAction(run.id, kw, list, idx).then((r) => { if (alive && r.ok) setSpot(r.spot); });
    return () => { alive = false; };
  }, [point, run, kw, list]);

  function act(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setMsg(null);
    start(async () => { const r = await fn(); if (!r.ok) setMsg({ ok: false, text: r.error ?? "Failed." }); else { if (r.message) setMsg({ ok: true, text: r.message }); router.refresh(); } });
  }
  function runNow(opts: Parameters<typeof runAction>[1] = {}) {
    setMsg(null);
    start(async () => {
      const r = await runAction(s.id, opts);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      if (r.confirm) return setConfirmRun({ opts, ...r.confirm });
      setMsg({ ok: true, text: r.message }); router.refresh();
    });
  }

  const cur = res(run?.id);
  const prev = res(cmp?.id);
  const pts = run?.config.points ?? [];
  const ranks = showing?.ranks ?? cur?.ranks ?? [];
  const delta = showDelta && cmp && run ? pointDelta(cmp.config.points, prev?.ranks ?? [], pts, cur?.ranks ?? []) : null;
  const dots: MapDot[] = pts.map((p, i) => {
    if (delta) { const v = delta[i]; return { lat: p.lat, lng: p.lng, bg: v == null ? "#cbd5e1" : v > 0 ? "#16a34a" : v < 0 ? "#dc2626" : "#94a3b8", text: "#fff", label: v == null ? "–" : v > 0 ? `+${v}` : String(v), title: "Change vs the compared run" }; }
    const c = dotColor(ranks[i]);
    return { lat: p.lat, lng: p.lng, bg: c.bg, text: c.text, label: dotText(ranks[i]), title: `Rank ${dotText(ranks[i])} · ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` };
  });
  const m = cur ? pointMetrics(cur.ranks) : null;
  const kwName = d.keywords.find((k) => k.id === kw)?.keyword ?? cur?.keyword ?? "";
  const cfg = run?.config;
  const unit = (s.unit as Unit) ?? "mi";

  const kwRows = useMemo(() => d.keywords.map((k) => {
    const rs = doneRuns.map((r) => res(r.id, k.id)).filter(Boolean) as ResultInfo[];
    const last = rs[0] ?? null, before = rs[1] ?? null;
    const lastRun = last ? doneRuns.find((r) => r.id === last.runId) : null;
    return { k, last, before, at: lastRun?.at ?? null, trend: [...rs].reverse().slice(-12).map((r) => r.agr), cfg: lastRun?.config ?? null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }).filter((r) => r.k.keyword.toLowerCase().includes(kwQ.toLowerCase())).sort((a, b) => kwSort === "name" ? a.k.keyword.localeCompare(b.k.keyword) : ((kwSort === "worst" ? -1 : 1) * ((a.last?.agr ?? 99) - (b.last?.agr ?? 99)))), [d.keywords, doneRuns, list, kwQ, kwSort, index]);

  const ctx: ViewCtx = {
    d, canEdit, kwId: kw, list, run, cmp, res, doneRuns: runsFor, setRun: setRunId, setCmp: (id) => setCmpId(id), setKw, setTab, point, setPoint,
    showing, setShowing, refresh: () => router.refresh(), busy, act,
  };
  const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-40";

  return (
    <SourceScope src="dfs" kind="api">
      <div className="space-y-4">
        {/* toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/rank-tracker" className="inline-flex items-center gap-1 text-sm text-secondary hover:text-foreground"><ArrowLeft className="size-4" />Scans</Link>
          <span className="text-faint">/</span>
          <Menu label="Switch scan" align="left" className="inline-flex max-w-[min(60vw,520px)] items-center gap-1 truncate text-base font-semibold hover:underline" trigger={<span className="truncate">{s.name}</span>}>
            {(close) => scans.map((x) => <MenuItem key={x.id} onClick={() => { close(); router.push(`/rank-tracker/${x.id}`); }}>{x.id === s.id ? <b>{x.name}</b> : x.name}</MenuItem>)}
          </Menu>
          <span className="rounded-md bg-surface-muted px-2 py-0.5 text-xs text-secondary">{d.keywords.length} keywords</span>
          <span className="rounded-md bg-surface-muted px-2 py-0.5 text-xs text-secondary">{freqLabel(s.schedule?.freq)}{s.schedule?.freq !== "once" && s.schedule?.enabled === false ? " · paused" : ""}</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {active ? (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5">
                <RunProgress status={live?.status ?? active.status} done={live?.done ?? active.done} failed={live?.failed ?? active.failed} total={live?.total ?? active.total} />
                {canEdit && <button type="button" onClick={() => act(() => cancelRunAction(active.id))} className="text-xs font-medium text-negative">Cancel</button>}
              </div>
            ) : run ? <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-positive/30 bg-positive-soft px-3 text-sm font-medium text-positive">{fmtShort(run.at)} · {run.status === "complete" ? "complete" : "partly complete"}</span> : null}
            <Link href={`/rank-tracker/${s.id}/compare?kw=${kw ?? ""}&list=${list}${run && cmp ? `&runs=${cmp.id},${run.id}` : ""}`} className={btn}><Columns2 className="size-4" />Compare</Link>
            <Link href={`/rank-tracker/${s.id}/report`} className={btn}><FileText className="size-4" />Report</Link>
            <Menu label="Export" className={btn} trigger={<><Download className="size-4" />Export</>}>
              {(close) => <>
                <MenuItem disabled={!cur} onClick={() => { close(); downloadCsv(`${s.name}-${kwName}-${list}-${run ? run.at.slice(0, 10) : ""}`, [["Point", "Latitude", "Longitude", "Rank (blank = not in top 20)"], ...pts.map((p, i) => [i + 1, p.lat, p.lng, cur!.ranks[i] === -1 ? "not searched" : cur!.ranks[i] ?? ""])]); }}>This map (CSV)</MenuItem>
                <MenuItem disabled={!cur} onClick={() => { close(); gridPng(`${s.business.name}: ${kwName}`, `${LISTS.find((l) => l.id === list)!.label} · ${fmtDate(run!.at, true)} · AGR ${m?.agr ?? "—"} · ATGR ${m?.atgr ?? "—"} · SoLV ${m?.solv ?? "—"}%`, pts, cur!.ranks, `${s.name}-${kwName}-${run!.at.slice(0, 10)}`).then((ok) => !ok && setMsg({ ok: false, text: "The browser blocked the map image; try again." })); }}>This map (PNG)</MenuItem>
                <MenuItem onClick={() => { close(); downloadCsv(`${s.name}-all-results`, [["Run", "Keyword", "List", "AGR", "ATGR", "SoLV %", "Top 3", "Top 10", "Top 20", "Searched"], ...d.results.map((r) => [doneRuns.find((x) => x.id === r.runId)?.at ?? r.runId, r.keyword, r.list, r.agr, r.atgr, r.solv, r.top3, r.top10, r.top20, r.searched])]); }}>All results (CSV)</MenuItem>
              </>}
            </Menu>
            {canEdit && <>
              <Link href={`/rank-tracker/${s.id}/edit`} className={btn}><Pencil className="size-4" />Edit configuration</Link>
              <button type="button" disabled={busy || !!active} onClick={() => runNow()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-sm font-medium text-surface hover:opacity-90 disabled:opacity-40">{busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-3.5 fill-current" />}Run all keywords</button>
              <Menu label="More actions" className="grid size-9 place-items-center rounded-lg border border-border hover:bg-surface-muted" trigger={<MoreHorizontal className="size-4" />}>
                {(close) => <>
                  <MenuItem onClick={() => { close(); act(() => duplicateScanAction(s.id)); }}>Duplicate scan</MenuItem>
                  <MenuItem danger onClick={() => { close(); setConfirmDel(true); }}>Delete scan</MenuItem>
                </>}
              </Menu>
            </>}
          </div>
        </div>
        {msg && <p className={cn("rounded-lg px-3 py-2 text-sm", msg.ok ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{msg.text}</p>}
        {active?.error && <p className="rounded-lg bg-negative-soft px-3 py-2 text-sm text-negative">{active.error}</p>}
        {confirmRun && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warn bg-warn-soft px-3 py-2 text-sm">
            <span>{confirmRun.searches.toLocaleString()} searches, about <b>${confirmRun.estimate.toFixed(2)}</b>. Run?</span>
            <button type="button" className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface" onClick={() => { const o = confirmRun.opts; setConfirmRun(null); runNow({ ...o, confirmed: true }); }}>Run</button>
            <button type="button" className="h-8 rounded-lg border border-border px-3 text-xs font-medium" onClick={() => setConfirmRun(null)}>Cancel</button>
          </div>
        )}
        {confirmDel && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-negative/40 bg-negative-soft px-3 py-2 text-sm">
            <span>Delete this scan with all {d.runs.length} runs and their history? This can&apos;t be undone.</span>
            <button type="button" className="h-8 rounded-lg bg-negative px-3 text-xs font-medium text-white" onClick={() => start(async () => { const r = await deleteScansAction([s.id]); if (r.ok) router.push("/rank-tracker"); else setMsg({ ok: false, text: r.error }); })}>Delete</button>
            <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => setConfirmDel(false)}>Cancel</button>
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
          {/* left: business and keywords */}
          <aside className="flex min-h-0 flex-col rounded-xl border border-border bg-surface xl:max-h-[calc(100dvh-170px)]">
            <div className="border-b border-hairline p-4">
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 size-4 shrink-0 text-[#1d4ed8]" />
                <div className="min-w-0">
                  <p className="font-semibold leading-snug">{s.business.name}{s.business.maps_url && <a href={s.business.maps_url} target="_blank" rel="noreferrer" className="ml-1 inline-block align-[-2px] text-secondary hover:text-foreground" aria-label="Open on Google Maps"><ExternalLink className="size-3.5" /></a>}</p>
                  <p className="text-xs text-secondary">{s.business.address}</p>
                  <p className="mt-1 text-[11px] text-muted">{[s.business.category, s.business.rating != null ? `★ ${s.business.rating} (${s.business.reviews ?? 0})` : null].filter(Boolean).join(" · ")}</p>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-muted">{s.shape === "circle" ? "Circle" : s.shape === "area" ? "Drawn area" : "Square"} {s.grid_size}×{s.grid_size} · {fmtDist(Number(s.radius_m) * 2, unit)} edge to edge · {fmtDist(Number(s.spacing_m), unit)} apart · {(s.points ?? []).filter((p) => p.on).length} points</p>
              <SourceNote src="Google Places API" className="mt-1.5" />
            </div>
            <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
              <div className="relative flex-1"><Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted" /><input value={kwQ} onChange={(e) => setKwQ(e.target.value)} placeholder="Search keywords" className="h-8 w-full rounded-md border border-border pl-8 pr-2 text-[13px]" /></div>
              <select value={kwSort} onChange={(e) => setKwSort(e.target.value as typeof kwSort)} className="h-8 rounded-md border border-border px-1.5 text-[12px]" aria-label="Sort keywords"><option value="worst">Worst first</option><option value="best">Best first</option><option value="name">A–Z</option></select>
            </div>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
              {!d.keywords.length && <li className="p-3 text-sm text-muted">No keywords. Add them in Edit configuration or the Keywords tab.</li>}
              {kwRows.map(({ k, last, before, at, trend, cfg: kc }) => (
                <li key={k.id}>
                  <button type="button" onClick={() => { setKw(k.id); setRunId(null); setCmpId(undefined); }} className={cn("w-full rounded-lg border p-3 text-left transition-colors", kw === k.id ? "border-[#2563eb] bg-[#2563eb]/[0.04] ring-1 ring-[#2563eb]/30" : "border-border hover:border-foreground/30")}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] text-muted">{at ? fmtDate(at, true) : "Not run yet"}{!k.tracking && <span className="ml-1 rounded bg-warn-soft px-1 text-[10px] font-medium text-warn">Paused</span>}</p>
                        <p className="truncate text-sm font-semibold">{k.keyword}</p>
                        <div className="mt-1 flex gap-1 text-[10px] font-semibold"><span className="rounded border border-positive/40 px-1 text-positive">AGR</span><span className="rounded border border-border px-1 text-secondary">ATGR</span><span className="rounded border border-border px-1 text-secondary">SOLV</span></div>
                        <p className="mt-1 flex items-baseline gap-1.5"><span className="text-xl font-semibold tabular-nums">{last?.agr?.toFixed(2) ?? "N/A"}</span><Delta now={last?.agr ?? null} was={before?.agr ?? null} /><span className="text-[11px] text-muted">{last ? `ATGR ${last.atgr?.toFixed(2) ?? "—"} · SoLV ${last.solv?.toFixed(0) ?? 0}%` : ""}</span></p>
                      </div>
                      {last && kc && <PointMap points={kc.points} ranks={last.ranks} labels={false} dot={9} className="size-14 shrink-0 rounded-md" />}
                    </div>
                    <Spark values={trend} w={280} h={26} className="mt-1 w-full text-[#2563eb]" />
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {/* right: selectors, map, info bar, history strip */}
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <select value={kw ?? ""} onChange={(e) => { setKw(e.target.value); setRunId(null); setCmpId(undefined); }} className="h-9 max-w-xs rounded-lg border border-border bg-surface px-2 text-sm font-medium" aria-label="Keyword">
                {d.keywords.map((k) => { const r = kwRows.find((x) => x.k.id === k.id); return <option key={k.id} value={k.id}>{k.keyword}{r?.last?.agr != null ? ` · ${r.last.agr.toFixed(1)}` : ""}</option>; })}
              </select>
              <div className="flex rounded-lg border border-border bg-surface p-0.5">
                {LISTS.map((l) => <button key={l.id} type="button" disabled={!s.lists.includes(l.id) && !d.results.some((r) => r.list === l.id)} onClick={() => { setList(l.id); setRunId(null); setCmpId(undefined); }} className={cn("h-8 rounded-md px-2.5 text-[13px] font-medium disabled:opacity-30", list === l.id ? "bg-foreground text-surface" : "text-secondary hover:bg-surface-muted")}>{l.label}</button>)}
              </div>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Older run" disabled={!run || runsFor.indexOf(run) >= runsFor.length - 1} onClick={() => { setRunId(runsFor[runsFor.indexOf(run!) + 1].id); setCmpId(undefined); }} className="grid size-9 place-items-center rounded-lg border border-border bg-surface disabled:opacity-30"><ChevronLeft className="size-4" /></button>
                <select value={run?.id ?? ""} onChange={(e) => { setRunId(e.target.value); setCmpId(undefined); }} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Run date">
                  {!runsFor.length && <option value="">No runs yet</option>}
                  {runsFor.map((r, i) => <option key={r.id} value={r.id}>{fmtDate(r.at, true)}{i === 0 ? " (latest)" : ""}{r.status === "partial" ? " · partial" : ""}</option>)}
                </select>
                <button type="button" aria-label="Newer run" disabled={!run || runsFor.indexOf(run) <= 0} onClick={() => { setRunId(runsFor[runsFor.indexOf(run!) - 1].id); setCmpId(undefined); }} className="grid size-9 place-items-center rounded-lg border border-border bg-surface disabled:opacity-30"><ChevronRight className="size-4" /></button>
              </div>
              <label className="flex items-center gap-1.5 text-sm text-secondary">vs
                <select value={cmp?.id ?? ""} onChange={(e) => setCmpId(e.target.value || null)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Compare with">
                  <option value="">No comparison</option>
                  {runsFor.filter((r) => r.id !== run?.id).map((r) => <option key={r.id} value={r.id}>{fmtDate(r.at)}</option>)}
                </select>
              </label>
              <label className="ml-auto inline-flex items-center gap-1.5 text-[13px] text-secondary"><input type="checkbox" checked={showDelta} disabled={!cmp} onChange={(e) => setShowDelta(e.target.checked)} className="accent-foreground" />Show change per point</label>
            </div>

            <div className="overflow-hidden rounded-xl border border-border bg-surface">
              <div className="relative h-[min(62vh,560px)] min-h-[360px]">
                {cur || showing ? (
                  <GMap apiKey={apiKey} center={cfg?.center ?? { lat: s.center_lat, lng: s.center_lng }} business={s.business.name} dots={dots} selected={point} onDot={(i) => { setPoint(i); setTab("spot"); }}
                    fitKey={`${run?.id}-${pts.length}`} className="absolute inset-0">
                    <div className="absolute left-3 top-3 z-10 rounded-lg border border-border bg-surface/95 px-3 py-2 shadow">
                      <p className="max-w-64 truncate text-sm font-semibold">{showing ? showing.name : kwName}</p>
                      <p className="flex items-center gap-1.5 text-xs text-secondary">{showing ? "Competitor's ranks" : <>AGR <RankPill value={cur?.agr ?? null} digits={2} /> <Delta now={cur?.agr ?? null} was={prev?.agr ?? null} /></>}</p>
                      {showing && <button type="button" onClick={() => setShowing(null)} className="mt-1 text-xs font-medium text-accent">Back to {s.business.name}</button>}
                    </div>
                  </GMap>
                ) : (
                  <div className="grid h-full place-items-center p-6 text-center text-sm text-secondary">
                    {active ? <div><Loader2 className="mx-auto mb-2 size-5 animate-spin" />The first run is in progress. Results appear here when it finishes (Normal speed: about 5 minutes, up to 45).</div>
                      : d.keywords.length ? <div>No results for this keyword and list yet.{canEdit && <button type="button" onClick={() => runNow()} className="ml-1 font-semibold text-accent">Run now</button>}</div> : "Add keywords to start tracking."}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-hairline px-4 py-2 text-xs">
                <Info label="Created" value={fmtDate(s.created_at)} />
                <Info label="Run" value={run ? fmtDate(run.at, true) : "—"} />
                <Info label="Grid" value={cfg ? `${cfg.size}×${cfg.size}, ${fmtDist(cfg.spacingM, unit)}` : `${s.grid_size}×${s.grid_size}`} />
                <Info label="Coverage" value={cfg ? fmtDist(cfg.radiusM * 2, unit) : "—"} />
                <Info label="Points" value={cfg ? String(cfg.points.length) : "—"} />
                <Info label="List" value={LISTS.find((l) => l.id === list)!.label} />
                <Info label="AGR" value={m?.agr?.toFixed(2) ?? "—"} />
                <Info label="ATGR" value={m?.atgr?.toFixed(2) ?? "—"} />
                <Info label="SoLV" value={m?.solv != null ? `${m.solv.toFixed(0)}%` : "—"} />
                <DotLegend className="ml-auto" />
              </div>
              <p className="border-t border-hairline px-4 py-1.5 text-[11px] text-faint">Map: Google Maps JavaScript API · Rankings: DataForSEO API · AGR, ATGR and SoLV: calculated from the DataForSEO results</p>
            </div>

            {/* history strip */}
            {runsFor.length > 0 && (
              <div className="flex snap-x gap-2 overflow-x-auto pb-1">
                {runsFor.slice(0, 24).map((r) => {
                  const x = res(r.id);
                  return (
                    <button key={r.id} type="button" onClick={() => { setRunId(r.id); setCmpId(undefined); }} className={cn("w-24 shrink-0 snap-start rounded-lg border bg-surface p-1 text-left", run?.id === r.id ? "border-[#2563eb] ring-1 ring-[#2563eb]/40" : "border-border hover:border-foreground/30")}>
                      {x && <PointMap points={r.config.points} ranks={x.ranks} labels={false} className="rounded-md" />}
                      <p className="mt-1 text-[11px] font-medium">{fmtShort(r.at)}</p>
                      <p className="text-[10px] text-muted">avg {x?.agr?.toFixed(1) ?? "—"} · {x?.solv?.toFixed(0) ?? 0}%</p>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* tabs */}
        <div className="rounded-xl border border-border bg-surface">
          <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border px-3">
            {(["overview", "competitors", "keywords", "spot", "history"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={cn("-mb-px border-b-2 px-3 py-3 text-sm font-medium capitalize", tab === t ? "border-foreground text-foreground" : "border-transparent text-secondary hover:text-foreground")}>{t}</button>
            ))}
            <span className="ml-auto hidden items-center text-xs text-muted md:flex">{LISTS.find((l) => l.id === list)!.label} · {kwName}{run ? ` · ${fmtShort(run.at)}` : ""}{cmp ? ` vs ${fmtShort(cmp.at)}` : ""}</span>
          </div>
          <div className="p-4">
            {tab === "overview" && <OverviewTab c={ctx} />}
            {tab === "competitors" && <CompetitorsTab c={ctx} />}
            {tab === "keywords" && <KeywordsTab c={ctx} runKeyword={(id) => runNow({ keywordIds: [id] })} />}
            {tab === "spot" && <SpotTab c={ctx} spot={spot} />}
            {tab === "history" && <HistoryTab c={ctx} />}
          </div>
        </div>
      </div>
    </SourceScope>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <span className="whitespace-nowrap"><span className="text-muted">{label} </span><b className="font-semibold tabular-nums">{value}</b></span>;
}
