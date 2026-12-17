"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { ArrowLeft, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Columns2, Copy, Download, ExternalLink, Eye, EyeOff, FileImage, FileSpreadsheet, FileText, Film, Globe, Info as InfoIcon, Layers, Link2, ListChecks, Loader2, MapPin, MoreHorizontal, Play, Plus, RefreshCw, Repeat, Search, Settings2, Share2, Table2, Target, Trash2, Trophy, Users } from "lucide-react";
import { addKeywordsAction, cancelRunAction, competitorsAction, deleteKeywordRunAction, deleteRunsAction, retryErrorsAction, deleteScansAction, duplicateScanAction, liveGridAction, progressAction, runAction, runDataAction, spotAction, syncLbmAction, type Competitor, type Spot } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote, SourceScope } from "@/components/dashboard/source";
import type { Detail, ResultInfo, RunData, RunInfo } from "@/lib/rank-tracker/load";
import { distanceM, dotColor, dotText, estimateCost, fmtDist, freqLabel, LISTS, liveRanks, mapsHereUrl, pointDelta, pointMetrics, runZoom, searchHereUrl, trendChange, trendPoints, WAITING, type List, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { gridGif, gridPng, LineChart } from "./charts";
import { GMap, type MapDot } from "./gmap";
import { DotLegend, PointMap } from "./point-map";
import { KeywordPicker } from "./keyword-picker";
import { ImportSnapshots, RunDateDialog } from "./import-snapshots";
import { KeywordChooser } from "./progress";
import { CompetitorsTab, HistoryTab, KeywordsTab, OverviewTab, SpotTab } from "./scan-tabs";
import { Delta, downloadCsv, Menu, MenuItem, RunProgress, useDates } from "./ui";

export type Tab = "overview" | "competitors" | "keywords" | "spot" | "history";
const DONE = ["complete", "partial"];

export interface ViewCtx {
  d: Detail; canEdit: boolean; kwId: string | null; list: List; run: RunInfo | null; cmp: RunInfo | null;
  res: (runId: string | null | undefined, kwId?: string | null, list?: List) => ResultInfo | null;
  doneRuns: RunInfo[]; setRun: (id: string) => void; setCmp: (id: string | null) => void; setKw: (id: string) => void; setTab: (t: Tab) => void;
  point: number | null; setPoint: (i: number | null) => void; showing: { name: string; ranks: (number | null)[] } | null; setShowing: (s: { name: string; ranks: (number | null)[] } | null) => void;
  hmode: "every" | "month" | "trend"; setHmode: (m: "every" | "month" | "trend") => void;
  refresh: () => void; busy: boolean; act: (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => void;
}

/** Fills in the older runs' grid points and ranks that the first screen left out. */
function withRunData(base: Detail, more: RunData | null): Detail {
  if (!more) return base;
  const cfg = new Map(more.configs.map((c) => [c.id, c.config]));
  const rk = new Map(more.ranks.map((r) => [`${r.runId}|${r.keywordId}|${r.list}`, r.ranks]));
  return {
    ...base,
    runs: base.runs.map((r) => { const c = r.lite && cfg.get(r.id); return c ? { ...r, config: c, lite: undefined } : r; }),
    results: base.results.map((r) => { const x = r.lite && rk.get(`${r.runId}|${r.keywordId}|${r.list}`); return x ? { ...r, ranks: x, lite: undefined } : r; }),
  };
}

export function ScanView({ d: base, canEdit, apiKey, scans, allowRunDates = false }: { d: Detail; canEdit: boolean; apiKey: string | null; scans: { id: string; name: string }[]; allowRunDates?: boolean }) {
  const [importing, setImporting] = useState(false);
  const [dateRun, setDateRun] = useState<{ id: string; at: string } | null>(null);
  const { fmtDate, fmtShort, fmtZoned, fmtTime } = useDates();
  const router = useRouter();
  // the first screen has the latest run of each keyword; the older runs' grids and ranks load right after
  const [more, setMore] = useState<RunData | null>(null);
  // older finished runs don't change, so the last fetch still fills them in after a refresh
  const d = useMemo(() => withRunData(base, more), [base, more]);
  const loadingOlder = d.runs.some((r) => r.lite) || d.results.some((r) => r.lite);
  const scanId = base.scan.id;
  useEffect(() => {
    if (!loadingOlder) return;
    let alive = true;
    runDataAction(scanId).then((r) => { if (alive && r.ok) setMore(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [scanId, loadingOlder, base]);
  const s = d.scan;
  /** imported from Local Brand Manager: read-only here, "run" means sync its latest scans */
  const lbm = s.source === "lbm";
  const doneRuns = useMemo(() => d.runs.filter((r) => DONE.includes(r.status)), [d.runs]);
  const index = useMemo(() => new Map(d.results.map((r) => [`${r.runId}|${r.keywordId}|${r.list}`, r])), [d.results]);
  const res = (runId: string | null | undefined, kwId?: string | null, l?: List) => (runId ? index.get(`${runId}|${kwId ?? kw}|${l ?? list}`) ?? null : null);

  const sp = useSearchParams();
  const askedKw = sp.get("kw");
  const firstKw = (askedKw && d.keywords.some((k) => k.id === askedKw) ? askedKw : null) ?? d.keywords.find((k) => d.results.some((r) => r.keywordId === k.id))?.id ?? d.keywords[0]?.id ?? null;
  const [kw, setKw] = useState<string | null>(firstKw);
  // Local Finder is the list closest to what searchers see (Maps only lists businesses inside the visible map area)
  const [list, setList] = useState<List>(s.lists.includes("finder") || d.results.some((r) => r.list === "finder") ? "finder" : "maps");
  const runsFor = useMemo(() => doneRuns.filter((r) => index.has(`${r.id}|${kw}|${list}`)), [doneRuns, index, kw, list]);
  const [runId, setRunId] = useState<string | null>(null);
  const [cmpId, setCmpId] = useState<string | null | undefined>(undefined);
  const run = runsFor.find((r) => r.id === runId) ?? runsFor[0] ?? null;
  const cmp = cmpId === null ? null : runsFor.find((r) => r.id === cmpId) ?? runsFor[runsFor.indexOf(run!) + 1] ?? null;
  const [delRuns, setDelRuns] = useState<string[] | null>(null);
  // deleting one keyword's run from Scan history (soft, with a 10-second Undo)
  const [delKw, setDelKw] = useState<{ runId: string; at: string } | null>(null);
  const [undo, setUndo] = useState<{ runId: string; kwId: string; label: string } | null>(null);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 10_000); return () => clearTimeout(t); }, [undo]);
  // right-click on a map point: search from here
  const [menu, setMenu] = useState<{ i: number; x: number; y: number; check?: string | null } | null>(null);
  const [below, setBelow] = useState<"history" | "compare">("history");
  const [adding, setAdding] = useState(false);
  const [addText, setAddText] = useState("");
  const progressLink = sp.get("view") === "progress";
  const [tab, setTab] = useState<Tab>(progressLink ? "history" : "overview");
  const [hmode, setHmode] = useState<"every" | "month" | "trend">(progressLink ? "month" : "every");
  const [chooseRun, setChooseRun] = useState(false);
  const [point, setPoint] = useState<number | null>(null);
  const [showing, setShowing] = useState<{ name: string; ranks: (number | null)[] } | null>(null);
  const [showDelta, setShowDelta] = useState(false);
  const [kwQ, setKwQ] = useState("");
  const [kwSort, setKwSort] = useState<"worst" | "best" | "name">("worst");
  const notice = sp.get("notice");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(notice ? { ok: false, text: notice.slice(0, 300) } : null);
  const [busy, start] = useTransition();
  const [confirmRun, setConfirmRun] = useState<{ opts: Parameters<typeof runAction>[1]; estimate: number; searches: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [side, setSide] = useState<"terms" | "charts">("terms");
  const [metricOf, setMetricOf] = useState<Record<string, Metric>>({});
  const [pinOn, setPinOn] = useState(true);
  const [numbers, setNumbers] = useState(true);
  // phones: the info box sits under the map, so the map needs less room around the dots
  const narrow = useSyncExternalStore((cb) => { const q = matchMedia("(max-width: 639px)"); q.addEventListener("change", cb); return () => q.removeEventListener("change", cb); }, () => matchMedia("(max-width: 639px)").matches, () => false);
  const [picked, setPicked] = useState<string[]>([]);

  // the open run, if any: poll its progress (reads only: the pingback and the tick move it on)
  const active = d.runs.find((r) => ["queued", "running"].includes(r.status)) ?? null;
  const [live, setLive] = useState<{ status: string; done: number; failed: number; total: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    // one check at a time, then a short pause: checks never pile up behind each other
    let alive = true, t: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await progressAction([s.id]).catch(() => null);
      if (!alive) return;
      const p = r?.ok ? r.runs.find((x) => x.runId === active.id) : undefined;
      if (p) setLive(p);
      if (r?.ok && (!p || !["queued", "running"].includes(p.status))) { router.refresh(); return; }
      t = setTimeout(tick, 2500);
    };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [active, s.id, router]);

  // while a run is collecting, the map shows that run for the chosen keyword and list (points fill in as answers arrive),
  // unless the person steps back to an older run; "Running now" brings it back
  const [follow, setFollow] = useState(true);
  const liveRun = active && follow && !lbm && kw && active.config?.points?.length && (!active.config.keywordIds?.length || active.config.keywordIds.includes(kw)) && (active.config.lists ?? []).includes(list) ? active : null;
  const liveKey = liveRun ? `${liveRun.id}|${kw}|${list}` : "";
  const [liveGrid, setLiveGrid] = useState<{ key: string; ranks: (number | null)[] } | null>(null);
  useEffect(() => {
    if (!liveRun || !kw) return;
    let alive = true, t: ReturnType<typeof setTimeout> | undefined;
    const pull = async () => {
      const r = await liveGridAction(liveRun.id, kw, list).catch(() => null);
      if (!alive) return;
      if (r?.ok) setLiveGrid({ key: liveKey, ranks: liveRanks(liveRun.config.points, r.tasks) });
      t = setTimeout(pull, 3000);
    };
    pull();
    return () => { alive = false; clearTimeout(t); };
  }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const liveRanksNow = liveRun ? (liveGrid?.key === liveKey ? liveGrid.ranks : liveRun.config.points.map(() => WAITING)) : null;
  const liveTally = liveRanksNow ? { waiting: liveRanksNow.filter((r) => r === WAITING).length, ranked: liveRanksNow.filter((r) => typeof r === "number" && r >= 1 && r <= 20).length, none: liveRanksNow.filter((r) => r == null || (typeof r === "number" && r > 20)).length, errors: liveRanksNow.filter((r) => r === -1).length, total: liveRanksNow.length } : null;

  // a different keyword, list or run clears the selected point
  const viewKey = `${kw}|${list}|${liveRun?.id ?? run?.id ?? ""}`;
  const [shownKey, setShownKey] = useState(viewKey);
  if (shownKey !== viewKey) { setShownKey(viewKey); setPoint(null); setShowing(null); setSpot(null); }
  // until a dot is clicked, the Spot tab shows the searched point nearest the business
  const home = useMemo(() => {
    if (!run) return null;
    const c = run.config.center, ps = run.config.points;
    let best: number | null = null, bd = Infinity;
    ps.forEach((p, i) => { const dd = distanceM(c, p); if (dd < bd) { bd = dd; best = i; } });
    return best;
  }, [run]);
  const spotPoint = point ?? home;
  // a clicked dot of the run in progress opens that run's answer at the point
  const spotRun = point != null && liveRun ? liveRun : run;
  useEffect(() => {
    if (spotPoint == null || !spotRun || !kw) return;
    const idx = spotRun.config.points[spotPoint]?.idx;
    if (idx == null) return;
    let alive = true;
    spotAction(spotRun.id, kw, list, idx).then((r) => { if (alive && r.ok) setSpot(r.spot); });
    return () => { alive = false; };
  }, [spotPoint, spotRun, kw, list]);

  // the businesses found in the shown run (for the Competitors menu on the map)
  const compKey = run && kw ? `${run.id}|${kw}|${list}` : "";
  const [got, setGot] = useState<{ key: string; rows: Competitor[] } | null>(null);
  useEffect(() => {
    if (!compKey || !run || !kw) return;
    let alive = true;
    competitorsAction(run.id, kw, list).then((r) => { if (alive) setGot({ key: compKey, rows: r.ok ? r.rows : [] }); });
    return () => { alive = false; };
  }, [compKey, run, kw, list]);
  const comps = got?.key === compKey ? got.rows : null;

  function act(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setMsg(null);
    start(async () => { const r = await fn(); if (!r.ok) setMsg({ ok: false, text: r.error ?? "Failed." }); else { if (r.message) setMsg({ ok: true, text: r.message }); router.refresh(); } });
  }
  /** Add keywords, show the first one on the map and run them right away (only the new keywords, over the whole grid). */
  function addKeywords(text: string, tags: string[] = []): Promise<boolean> {
    setMsg(null);
    return new Promise((done) => start(async () => {
      const r = await addKeywordsAction(s.id, text, tags);
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return done(false); }
      done(true);
      if (r.keywordIds[0]) { setKw(r.keywordIds[0]); setRunId(null); setCmpId(undefined); }
      if (!r.keywordIds.length) { setMsg({ ok: true, text: r.message }); router.refresh(); return; }
      const opts = { keywordIds: r.keywordIds };
      setMsg({ ok: true, text: `${r.message} Starting a run for ${r.keywordIds.length === 1 ? "it" : "them"}: results usually show in 1–3 minutes.` });
      const x = await runAction(s.id, opts);
      if (!x.ok) setMsg({ ok: false, text: `${r.message} The run didn't start: ${x.error}` });
      else if (x.confirm) setConfirmRun({ opts, ...x.confirm });
      else setMsg({ ok: true, text: `${r.message} ${x.message}` });
      router.refresh();
    }));
  }
  function runNow(opts: Parameters<typeof runAction>[1] = {}) {
    if (lbm) {
      setMsg({ ok: true, text: "Syncing the latest scans from Local Brand Manager…" });
      start(async () => {
        let results = 0;
        for (let step = 0; step < 80; step++) {
          const r = await syncLbmAction(s.id);
          if (!r.ok) return setMsg({ ok: false, text: r.error });
          results += r.results; router.refresh();
          if (!r.more) return setMsg({ ok: true, text: results ? `Synced: ${results} new scan results from Local Brand Manager.` : r.message });
          setMsg({ ok: true, text: `Importing from Local Brand Manager… ${results} scan results so far. Keep this page open.` });
        }
      });
      return;
    }
    setMsg({ ok: true, text: "Starting the run: sending the searches to DataForSEO. A large grid takes about 10–20 seconds to start, then usually 1–3 minutes to finish." });
    start(async () => {
      const r = await runAction(s.id, opts);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      if (r.confirm) return setConfirmRun({ opts, ...r.confirm });
      setMsg({ ok: true, text: r.message }); router.refresh();
    });
  }

  const cur = res(run?.id);
  const prev = res(cmp?.id);
  const pts = useMemo(() => (liveRun ? liveRun.config.points : run?.config.points) ?? [], [run, liveRun]);
  const ranks = useMemo(() => showing?.ranks ?? liveRanksNow ?? cur?.ranks ?? [], [showing, liveRanksNow, cur]);
  const delta = useMemo(() => (showDelta && cmp && run && !liveRun ? pointDelta(cmp.config.points, prev?.ranks ?? [], pts, cur?.ranks ?? []) : null), [showDelta, cmp, run, prev, pts, cur, liveRun]);
  // the same dots object until something on the map changes, so the map doesn't redraw every dot (and flicker) on each click
  const dots: MapDot[] = useMemo(() => pts.map((p, i) => {
    if (delta) { const v = delta[i]; return { lat: p.lat, lng: p.lng, bg: v == null ? "#cbd5e1" : v > 0 ? "#16a34a" : v < 0 ? "#dc2626" : "#94a3b8", text: "#fff", label: v == null ? "–" : v > 0 ? `+${v}` : String(v), title: "Change vs the compared run" }; }
    const c = dotColor(ranks[i]);
    return { lat: p.lat, lng: p.lng, bg: c.bg, text: c.text, ring: c.ring, label: numbers || ranks[i] === -1 ? dotText(ranks[i]) : "", title: ranks[i] === WAITING ? `Waiting for a result · ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : ranks[i] === -1 ? `Error: no answer at this point (click for details) · ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : `Rank ${dotText(ranks[i])} · ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` };
  }), [pts, delta, ranks, numbers]);
  const m = cur ? pointMetrics(cur.ranks) : null;
  // the run's answers at this keyword's points: a rank, not in the top 20, or an error (never counted as a rank)
  const tally = cur && !cur.lite ? { ranked: cur.ranks.filter((r) => typeof r === "number" && r >= 1 && r <= 20).length, none: cur.ranks.filter((r) => r == null || (typeof r === "number" && r > 20)).length, errors: cur.ranks.filter((r) => r === -1).length, total: cur.ranks.length } : null;
  const kwName = d.keywords.find((k) => k.id === kw)?.keyword ?? cur?.keyword ?? "";
  const cfg = liveRun?.config ?? run?.config;
  const unit = (s.unit as Unit) ?? "mi";

  const allRows = useMemo(() => d.keywords.map((k) => {
    const rs = doneRuns.map((r) => res(r.id, k.id)).filter(Boolean) as ResultInfo[];
    const last = rs[0] ?? null, before = rs[1] ?? null;
    const lastRun = last ? doneRuns.find((r) => r.id === last.runId) : null;
    const hist = [...rs].reverse().slice(-24);
    const meta = hist.map((h) => { const r = doneRuns.find((x) => x.id === h.runId); return { at: r?.at ?? "", partial: r?.status === "partial" || h.ranks.includes(-1) }; });
    return { k, last, before, at: lastRun?.at ?? null, hist, meta, cfg: lastRun?.config ?? null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [d.keywords, doneRuns, list, index]);
  const kwRows = useMemo(() => allRows.filter((r) => r.k.keyword.toLowerCase().includes(kwQ.toLowerCase())).sort((a, b) => kwSort === "name" ? a.k.keyword.localeCompare(b.k.keyword) : ((kwSort === "worst" ? -1 : 1) * ((a.last?.agr ?? 99) - (b.last?.agr ?? 99)))), [allRows, kwQ, kwSort]);

  const ctx: ViewCtx = {
    d, canEdit, kwId: kw, list, run, cmp, res, doneRuns: runsFor, setRun: setRunId, setCmp: (id) => setCmpId(id), setKw, setTab, hmode, setHmode, point: spotPoint, setPoint,
    showing, setShowing, refresh: () => router.refresh(), busy, act,
  };
  const listLabel = LISTS.find((l) => l.id === list)!.label;
  const region = s.location_code === 2840 || /\bUSA?$/.test((s.business.address ?? "").trim()) ? "US" : s.location_code ? String(s.location_code) : "—";
  const tz = s.schedule?.timezone;
  const mapCsv = () => cur && downloadCsv(`${s.name}-${kwName}-${list}-${run ? run.at.slice(0, 10) : ""}`, [["Point", "Latitude", "Longitude", "Rank (blank = not in top 20)"], ...pts.map((p, i) => [i + 1, p.lat, p.lng, cur.ranks[i] === -1 ? "error" : cur.ranks[i] ?? ""])]);
  const allCsv = () => downloadCsv(`${s.name}-all-results`, [["Run", "Keyword", "List", "AGR", "ATGR", "SoLV %", "Top 3", "Top 10", "Top 20", "Searched"], ...d.results.map((r) => [doneRuns.find((x) => x.id === r.runId)?.at ?? r.runId, r.keyword, r.list, r.agr, r.atgr, r.solv, r.top3, r.top10, r.top20, r.searched])]);
  const mapPng = () => cur && run && gridPng(`${s.business.name}: ${kwName}`, `${listLabel} · ${fmtDate(run.at, true)} · AGR ${m?.agr ?? "—"} · ATGR ${m?.atgr ?? "—"} · SoLV ${m?.solv ?? "—"}%`, pts, cur.ranks, `${s.name}-${kwName}-${run.at.slice(0, 10)}`).then((ok) => !ok && setMsg({ ok: false, text: "The browser blocked the map image; try again." }));
  const gif = (n: number) => {
    const rs = runsFor.slice(0, n).reverse();
    if (rs.length < 2) return setMsg({ ok: false, text: "A GIF needs at least two runs of this keyword." });
    setMsg({ ok: true, text: `Making a GIF of ${rs.length} runs…` });
    gridGif(rs.map((r) => { const x = res(r.id)!; return { title: `${s.business.name}: ${kwName}`, sub: `${listLabel} · ${fmtDate(r.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`, points: r.config.points, ranks: x.ranks }; }), `${s.name}-${kwName}-${list}`)
      .then((ok) => setMsg(ok ? { ok: true, text: "GIF downloaded." } : { ok: false, text: "Couldn't make the GIF." }));
  };
  const share = () => {
    const url = `${window.location.origin}/rank-tracker/${s.id}`;
    navigator.clipboard?.writeText(url).then(() => setMsg({ ok: true, text: "Link copied. Anyone on your team with access to this client can open it." }), () => setMsg({ ok: false, text: url }));
  };
  const hbtn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium hover:bg-surface-muted";
  const tbtn = "inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 @5xl:px-1 text-[12px] font-medium text-foreground hover:bg-surface-muted disabled:opacity-40";
  const icon = "grid size-8 place-items-center rounded-md border border-border text-secondary hover:bg-surface-muted hover:text-foreground";

  return (
    <SourceScope src="dfs" kind="api">
      <div className="space-y-4">
        {canEdit && !lbm && <ImportSnapshots scanId={s.id} open={importing} onClose={() => setImporting(false)} allowDates={allowRunDates} />}
        {allowRunDates && <RunDateDialog run={dateRun} onClose={() => setDateRun(null)} />}
        {msg && <p className={cn("rounded-lg px-3 py-2 text-sm", msg.ok ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{msg.text}</p>}
        {s.last_start_error && !lbm && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">The scheduled run didn&apos;t start{s.last_start_error_at ? ` (${fmtDate(s.last_start_error_at, true)})` : ""}: {s.last_start_error}</p>}
        {active && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
            <RunProgress status={live?.status ?? active.status} done={live?.done ?? active.done} failed={live?.failed ?? active.failed} total={live?.total ?? active.total} />
            {canEdit && <button type="button" onClick={() => act(() => cancelRunAction(active.id))} className="text-xs font-medium text-negative">Cancel run</button>}
          </div>
        )}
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

        {/* page header: title, source, the main actions */}
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">GMB Rank Tracker</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent"><Layers className="size-3" />Source: {lbm ? "Local Brand Manager" : "Google Places API + DataForSEO"}</span>
            </div>
            <p className="mt-0.5 text-[12px] text-secondary">Track your Google Business Profile rankings on Google Maps, Local Pack and Local Finder with geo-grid precision.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/rank-tracker/${s.id}/compare?kw=${kw ?? ""}&list=${list}&runs=${(run && cmp ? [cmp.id, run.id] : []).join(",")}`} className={hbtn}><Columns2 className="size-4" />Compare</Link>
            <Menu label="Export" className={hbtn} trigger={<><Download className="size-4" />Export<ChevronDown className="size-3.5 text-muted" /></>}>
              {(close) => <>
                <MenuItem disabled={!cur || !!cur.lite || !!run?.lite} onClick={() => { close(); mapPng(); }}><FileImage className="size-3.5" />Map picture (PNG)</MenuItem>
                <MenuItem disabled={!cur || !!cur.lite || !!run?.lite} onClick={() => { close(); mapCsv(); }}><FileSpreadsheet className="size-3.5" />This map&apos;s points (CSV)</MenuItem>
                <MenuItem disabled={runsFor.length < 2 || loadingOlder} onClick={() => { close(); gif(runsFor.length); }}><Film className="size-3.5" />Animated GIF of the runs</MenuItem>
                <MenuItem onClick={() => { close(); allCsv(); }}><Table2 className="size-3.5" />All results (CSV)</MenuItem>
                <MenuItem onClick={() => { close(); setTab("history"); setHmode("month"); }}><FileText className="size-3.5" />Progress report (PDF)…</MenuItem>
                <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}/report`); }}><FileText className="size-3.5" />Monthly report (table)</MenuItem>
              </>}
            </Menu>
            <button type="button" onClick={share} className={hbtn}><Share2 className="size-4" />Share</button>
            <Menu label="More actions" className={cn(hbtn, "w-9 justify-center px-0")} trigger={<MoreHorizontal className="size-4" />}>
              {(close) => <>
                {canEdit && !lbm && <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}/edit`); }}><Settings2 className="size-3.5" />Edit config</MenuItem>}
                <MenuItem onClick={() => { close(); setTab("keywords"); }}><ListChecks className="size-3.5" />Manage keywords</MenuItem>
                {canEdit && !lbm && <MenuItem onClick={() => { close(); setImporting(true); }}><Download className="size-3.5" />Import SEO Utils snapshots</MenuItem>}
                {canEdit && !lbm && allowRunDates && run && <MenuItem onClick={() => { close(); setDateRun({ id: run.id, at: run.at }); }}><CalendarDays className="size-3.5" />Change this run&apos;s date</MenuItem>}
                <MenuItem onClick={() => { close(); setTab("history"); setHmode("month"); }}><Eye className="size-3.5" />Progress view</MenuItem>
                {canEdit && <MenuItem onClick={() => { close(); act(() => duplicateScanAction(s.id)); }}><Copy className="size-3.5" />Duplicate as a new scan</MenuItem>}
                {canEdit && <MenuItem danger onClick={() => { close(); setConfirmDel(true); }}><Trash2 className="size-3.5" />Delete scan</MenuItem>}
              </>}
            </Menu>
            {canEdit && lbm && (
              <button type="button" disabled={busy} onClick={() => runNow()} title={`Brings in this report's new scans from Local Brand Manager (read-only, no credits used)${s.synced_at ? `. Last synced ${fmtDate(s.synced_at, true)}` : ""}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50"><RefreshCw className={cn("size-3.5", busy && "animate-spin")} />Sync LBM report data</button>
            )}
            {canEdit && !lbm && (
              <div className="inline-flex h-8 overflow-hidden rounded-lg bg-accent text-accent-foreground shadow-sm">
                <button type="button" disabled={busy || !!active} onClick={() => runNow()} title={`Run every active keyword (${d.keywords.filter((k) => k.tracking).length}); paused keywords are skipped`} className="inline-flex items-center gap-1.5 px-3 text-[13px] font-medium hover:bg-black/10 disabled:opacity-50">{busy || active ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-3.5 fill-current" />}{active ? `Running ${live?.done ?? active.done}/${live?.total ?? active.total}` : "Run now"}</button>
                <button type="button" disabled={busy || !!active} onClick={() => setChooseRun(true)} title="Choose which keywords to run" aria-label="Choose which keywords to run" className="grid w-8 place-items-center border-l border-white/25 hover:bg-black/10 disabled:opacity-50"><ChevronDown className="size-4" /></button>
              </div>
            )}
            {chooseRun && <KeywordChooser keywords={d.keywords} title="Run keywords" desc="Choose the keywords to search in this run. Keywords you leave out are not searched and cost nothing. To leave a keyword out of every future run, pause it in Keywords."
              initial={d.keywords.filter((k) => k.tracking).map((k) => k.id)} max={1000} confirm="Run selected" note={(n) => (pts.length ? `${n} keyword${n === 1 ? "" : "s"} × ${pts.length} points × ${s.lists.length} list${s.lists.length === 1 ? "" : "s"} ≈ $${estimateCost(pts.length, n, s.lists, s.priority).cost.toFixed(2)}` : null)}
              onClose={() => setChooseRun(false)} onConfirm={(ids) => { setChooseRun(false); runNow({ keywordIds: ids }); }} />}
          </div>
        </div>

        {/* the report on screen and its headline numbers */}
        <div className="grid gap-2.5 2xl:grid-cols-[280px_minmax(0,1fr)]">
          <Menu label="Switch report" align="left" className="flex h-full min-h-[48px] w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-left hover:border-foreground/25" trigger={<>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><MapPin className="size-4" /></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{s.name}</span><span className="block truncate text-[11px] text-secondary">{d.keywords.length} keyword{d.keywords.length === 1 ? "" : "s"} · {freqLabel(s.schedule?.freq)}</span></span>
            <ChevronDown className="size-4 shrink-0 text-muted" /></>}>
            {(close) => <div className="max-h-80 w-80 overflow-y-auto">{scans.map((x) => <MenuItem key={x.id} onClick={() => { close(); router.push(`/rank-tracker/${x.id}`); }}><span className="min-w-0 flex-1 truncate">{x.id === s.id ? <b>{x.name}</b> : x.name}</span></MenuItem>)}</div>}
          </Menu>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {([
              [Target, "bg-accent-soft text-accent", cur?.agr != null ? cur.agr.toFixed(2) : "—", "Avg rank (AGR)", <Delta key="a" now={cur?.agr ?? null} was={prev?.agr ?? null} />, "Average position where the business was found in the top 20, for this keyword and run"],
              [Layers, "bg-[#e8f0fe] text-[#1a56db]", cur?.atgr != null ? cur.atgr.toFixed(2) : "—", "Avg rank (ATGR)", <Delta key="b" now={cur?.atgr ?? null} was={prev?.atgr ?? null} />, "Average over every point; not in the top 20 counts as 21"],
              [Eye, "bg-positive-soft text-positive", cur?.solv != null ? `${cur.solv.toFixed(0)}%` : "—", "SoLV (visibility)", <Delta key="c" now={cur?.solv ?? null} was={prev?.solv ?? null} pct />, "Share of grid points where the business is in the top 3"],
              [Trophy, "bg-warn-soft text-warn", cfg ? `${cfg.size}×${cfg.size}` : `${s.grid_size}×${s.grid_size}`, `${pts.length || s.points?.length || 0} grid points`, null, null],
              [MapPin, "bg-negative-soft text-negative", fmtDist(cfg?.radiusM ?? s.radius_m, unit), "Search radius", null, null],
              [CalendarDays, "bg-surface-muted text-secondary", run ? fmtDate(run.at) : "—", run ? `Last run · ${freqLabel(s.schedule?.freq)}` : "Not run yet", null, null],
            ] as const).map(([I, tone, v, l, dl, tip]) => (
              <div key={l} title={tip ?? undefined} className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-2">
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tone)}><I className="size-4" /></span>
                <span className="min-w-0"><span className="flex items-baseline gap-1 whitespace-nowrap text-[15px] font-semibold leading-tight tabular-nums">{v}{dl}</span><span className="block truncate text-[11px] text-secondary">{l}</span></span>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] 2xl:grid-cols-[320px_minmax(0,1fr)]">
          {/* left: business, search terms / metric charts */}
          {/* the sidebar fills the height of the map and history beside it; its list scrolls inside */}
          <div className="min-w-0 lg:relative">
          <aside className="flex min-h-0 min-w-0 flex-col rounded-xl border border-border bg-surface lg:absolute lg:inset-0">
            <div className="p-4 pb-3">
              <div className="flex items-center justify-between gap-2">
                <Link href="/rank-tracker" className="inline-flex items-center gap-1.5 text-sm text-secondary hover:text-foreground"><ArrowLeft className="size-4" />Back to scans</Link>
                {canEdit && !lbm && <Link href={`/rank-tracker/${s.id}/edit`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2563eb]/10 px-2.5 text-[13px] font-medium text-[#1d4ed8] hover:bg-[#2563eb]/15"><Settings2 className="size-3.5" />Edit config</Link>}
              </div>
              <h1 className="mt-2.5 text-[17px] font-bold leading-tight">{s.business.name}{s.business.maps_url && <a href={s.business.maps_url} target="_blank" rel="noreferrer" className="ml-1.5 inline-block align-[-1px] text-secondary hover:text-foreground" aria-label="Open on Google Maps"><ExternalLink className="size-4" /></a>}</h1>
              <p className="mt-1 text-[13px] text-secondary">{s.business.address}</p>
              {s.business.category && <p className="mt-2 text-[13px] font-medium">{s.business.category}</p>}
              <div className="mt-3 flex items-center gap-1.5">
                {canEdit && <button type="button" title="Run now" aria-label="Run now" disabled={busy || !!active} onClick={() => runNow()} className="grid size-8 place-items-center rounded-md bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:opacity-40">{busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-3.5 fill-current" />}</button>}
                {s.business.maps_url && <a href={s.business.maps_url} target="_blank" rel="noreferrer" title="Google Maps listing" aria-label="Google Maps listing" className={icon}><Link2 className="size-4" /></a>}
                {s.business.website && <a href={s.business.website} target="_blank" rel="noreferrer" title="Website" aria-label="Website" className={icon}><Globe className="size-4" /></a>}
                <Link href={`/rank-tracker/${s.id}/report`} title="Progress report" aria-label="Progress report" className={icon}><FileText className="size-4" /></Link>
                <Menu label="Switch scan" className={cn(icon, "ml-auto")} trigger={<ChevronRight className="size-4" />}>
                  {(close) => scans.map((x) => <MenuItem key={x.id} onClick={() => { close(); router.push(`/rank-tracker/${x.id}`); }}>{x.id === s.id ? <b>{x.name}</b> : x.name}</MenuItem>)}
                </Menu>
              </div>
              <SourceNote src="Google Places API" className="mt-2" />
              {/* keyword and run switcher, then the map tools (kept off the map so the grid stays clear) */}
              <div className="mt-3 space-y-1.5">
                <div className="flex min-w-0 items-center rounded-lg border border-border bg-surface p-0.5">
                  <div className="min-w-0 flex-1"><KeywordPicker rows={allRows} value={kw} onPick={(id) => { setKw(id); setRunId(null); setCmpId(undefined); }} canEdit={canEdit} addKeywords={addKeywords} onManage={() => setTab("keywords")} /></div>
                </div>
                <div className="flex min-w-0 items-center rounded-lg border border-border bg-surface p-0.5">
                  <button type="button" aria-label="Older run" disabled={liveRun ? !runsFor.length : !run || runsFor.indexOf(run) >= runsFor.length - 1} onClick={() => { if (liveRun) { setFollow(false); setRunId(runsFor[0].id); } else setRunId(runsFor[runsFor.indexOf(run!) + 1].id); setCmpId(undefined); }} className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-surface-muted disabled:opacity-30"><ChevronLeft className="size-4" /></button>
                  {liveRun ? <span className="min-w-0 flex-1 truncate px-1 text-center text-[12px]"><span className="mr-1 inline-block size-1.5 animate-pulse rounded-full bg-accent align-middle" /><b>{fmtShort(liveRun.at)}</b><span className="text-muted"> running now</span></span> : <>
                  <span className="min-w-0 flex-1 truncate px-1 text-center text-[12px]"><span className="mr-1 inline-block size-1.5 rounded-full bg-positive align-middle" /><b>{run ? fmtShort(run.at) : "No runs"}</b>{run && (runsFor[0]?.id === run.id ? <span className="text-muted"> latest run</span> : <span className="text-muted"> {runsFor.indexOf(run)} run{runsFor.indexOf(run) === 1 ? "" : "s"} ago</span>)}{cmp && <span className="text-muted"> · vs {fmtShort(cmp.at)}</span>}</span>
                  {run && runsFor[0] && runsFor[0].id !== run.id && <button type="button" onClick={() => { setRunId(runsFor[0].id); setCmpId(undefined); }} className="h-7 shrink-0 rounded-md border border-border px-2 text-[12px] font-medium hover:bg-surface-muted">Latest</button>}
                  {active && !follow && <button type="button" onClick={() => setFollow(true)} className="h-7 shrink-0 rounded-md border border-accent/40 bg-accent-soft px-2 text-[12px] font-medium text-accent">Running now</button>}
                  </>}
                  <button type="button" aria-label="Newer run" disabled={!!liveRun || ((!run || runsFor.indexOf(run) <= 0) && !(active && !follow))} onClick={() => { if (run && runsFor.indexOf(run) > 0) setRunId(runsFor[runsFor.indexOf(run) - 1].id); else setFollow(true); setCmpId(undefined); }} className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-surface-muted disabled:opacity-30"><ChevronRight className="size-4" /></button>
                </div>
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
                  {canEdit && <button type="button" title="Run now" aria-label="Run now" disabled={busy || !!active} onClick={() => runNow()} className={cn(tbtn, "bg-accent-soft text-accent hover:bg-accent-soft")}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}</button>}
                  {canEdit && !lbm && kw && <button type="button" title={`Run only "${kwName}" now (${listLabel}), after showing the cost`} aria-label="Run this keyword now" disabled={busy || !!active} onClick={() => runNow({ keywordIds: [kw], lists: [list], ask: true })} className={cn(tbtn, "whitespace-nowrap")}><RefreshCw className="size-3.5" />This keyword</button>}
                  <button type="button" title="Map picture (PNG)" aria-label="Map picture (PNG)" disabled={!cur || !!cur.lite || !!run?.lite} onClick={mapPng} className={tbtn}><FileImage className="size-3.5" /></button>
                  <button type="button" title="This map's points (CSV)" aria-label="This map's points (CSV)" disabled={!cur || !!cur.lite || !!run?.lite} onClick={mapCsv} className={tbtn}><FileSpreadsheet className="size-3.5" /></button>
                  <Menu label="GIF" align="left" className={tbtn} trigger={<><Film className="size-3.5" /><ChevronDown className="size-3" /></>}>
                    {(close) => <>
                      {loadingOlder && <p className="px-3 py-1.5 text-xs text-muted">Loading the older runs…</p>}
                      <MenuItem disabled={runsFor.length < 2 || loadingOlder} onClick={() => { close(); gif(runsFor.length); }}>All {runsFor.length} runs of this keyword</MenuItem>
                      <MenuItem disabled={runsFor.length < 2 || loadingOlder} onClick={() => { close(); gif(6); }}>Last 6 runs</MenuItem>
                      <MenuItem disabled={runsFor.length < 2 || loadingOlder} onClick={() => { close(); gif(12); }}>Last 12 runs</MenuItem>
                    </>}
                  </Menu>
                  {canEdit && !lbm && (
                    <Menu label="Repeat" align="left" className={tbtn} trigger={<Repeat className="size-3.5" />}>
                      {(close) => <>
                        <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}/edit`); }}>Change schedule ({freqLabel(s.schedule?.freq)})</MenuItem>
                        <MenuItem onClick={() => { close(); act(() => duplicateScanAction(s.id)); }}>Duplicate as a new scan</MenuItem>
                      </>}
                    </Menu>
                  )}
                  {canEdit && <button type="button" title="Delete scan" aria-label="Delete scan" onClick={() => setConfirmDel(true)} className={cn(tbtn, "text-negative")}><Trash2 className="size-3.5" /></button>}
                  <Menu label="Competitors" align="left" className={tbtn} trigger={<><Users className="size-3.5" /><ChevronDown className="size-3" /></>}>
                    {(close) => <div className="max-h-80 w-72 overflow-y-auto">
                      {showing && <MenuItem onClick={() => { close(); setShowing(null); }}><b>Back to {s.business.name}</b></MenuItem>}
                      {comps === null ? <p className="px-3 py-2 text-sm text-muted">Loading…</p> : !comps.length ? <p className="px-3 py-2 text-sm text-muted">No competitors in this run.</p>
                        : comps.filter((x) => !x.isYou).slice(0, 15).map((x) => <MenuItem key={x.key} onClick={() => { close(); setShowing({ name: x.name, ranks: x.ranks }); }}><span className="min-w-0 flex-1 truncate">{x.name}</span><span className="text-xs tabular-nums text-muted">{x.atgr.toFixed(1)}</span></MenuItem>)}
                      <MenuItem onClick={() => { close(); setTab("competitors"); }}>All competitors →</MenuItem>
                    </div>}
                  </Menu>
                  <span className="ml-auto flex items-center gap-0.5">
                    <button type="button" title={pinOn ? "Hide the business pin" : "Show the business pin"} aria-label="Business pin" aria-pressed={pinOn} onClick={() => setPinOn(!pinOn)} className={cn(tbtn, pinOn ? "text-foreground" : "text-faint")}><MapPin className="size-3.5" /></button>
                    <button type="button" title={numbers ? "Hide the ranks on the dots" : "Show the ranks on the dots"} aria-label="Ranks on the dots" aria-pressed={numbers} onClick={() => setNumbers(!numbers)} className={cn(tbtn, numbers ? "text-foreground" : "text-faint")}>{numbers ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}</button>
                  </span>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-1.5">
                <div className="flex flex-1 rounded-lg bg-surface-muted p-0.5">
                  {(["terms", "charts"] as const).map((v) => <button key={v} type="button" onClick={() => setSide(v)} className={cn("h-8 flex-1 rounded-md text-[13px] font-medium", side === v ? "bg-surface text-foreground shadow-sm" : "text-secondary hover:text-foreground")}>{v === "terms" ? "Search terms" : "Metric charts"}</button>)}
                </div>
                <button type="button" title="Share" aria-label="Share" onClick={share} className={icon}><Share2 className="size-4" /></button>
                <button type="button" title="Download all results (CSV)" aria-label="Download all results (CSV)" onClick={allCsv} className={icon}><Table2 className="size-4" /></button>
              </div>
            </div>
            {side === "terms" ? <>
              {d.keywords.length > 4 && (
                <div className="flex items-center gap-2 px-3 pb-2">
                  <div className="relative flex-1"><Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted" /><input value={kwQ} onChange={(e) => setKwQ(e.target.value)} placeholder="Search keywords" className="h-8 w-full rounded-md border border-border pl-8 pr-2 text-[13px]" /></div>
                  <select value={kwSort} onChange={(e) => setKwSort(e.target.value as typeof kwSort)} className="h-8 rounded-md border border-border px-1.5 text-[12px]" aria-label="Sort keywords"><option value="worst">Worst first</option><option value="best">Best first</option><option value="name">A–Z</option></select>
                </div>
              )}
              <ul className="flex snap-x gap-2.5 overflow-x-auto px-3 pb-3 lg:block lg:min-h-0 lg:flex-1 lg:snap-none lg:space-y-2.5 lg:overflow-x-visible lg:overflow-y-auto">
                {!d.keywords.length && <li className="p-3 text-sm text-muted">No keywords. Add them in Edit config or the Keywords tab.</li>}
                {kwRows.map((row) => <TermCard key={row.k.id} row={row} on={kw === row.k.id} metric={metricOf[row.k.id] ?? "agr"} setMetric={(mm) => setMetricOf((o) => ({ ...o, [row.k.id]: mm }))}
                  onPick={() => { setKw(row.k.id); setRunId(null); setCmpId(undefined); }} />)}
              </ul>
            </> : (
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
                <p className="truncate text-[13px] font-semibold">{kwName} <span className="font-normal text-muted">· {listLabel}</span></p>
                {([["Average grid rank (AGR)", "agr"], ["Average total grid rank (ATGR)", "atgr"], ["Share of local voice (SoLV)", "solv"]] as const).map(([label, key]) => {
                  const hist = [...runsFor].reverse().map((r) => res(r.id));
                  return (
                    <div key={key}>
                      <p className="text-xs font-medium text-secondary">{label}</p>
                      <LineChart series={[{ name: key.toUpperCase(), color: key === "solv" ? "#16a34a" : "#2563eb", values: hist.map((h) => h?.[key] ?? null) }]} labels={[...runsFor].reverse().map((r) => fmtShort(r.at))} invert={key !== "solv"} unit={key === "solv" ? "%" : ""} max={key === "solv" ? 100 : undefined} height={130} />
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-auto space-y-2 border-t border-hairline p-3">
              {adding && canEdit && (
                <form onSubmit={(e) => { e.preventDefault(); const t = addText; addKeywords(t).then((ok) => { if (ok) { setAddText(""); setAdding(false); } }); }} className="space-y-2">
                  <textarea autoFocus value={addText} onChange={(e) => setAddText(e.target.value)} rows={3} placeholder={"One keyword per line\nroof repair near me"} className="w-full rounded-lg border border-border p-2 text-sm" aria-label="New keywords" />
                  <p className="text-[11px] text-muted">New keywords are searched right away over the whole grid (you confirm the cost first when it is above $1).</p>
                  <div className="flex gap-2"><button disabled={!addText.trim() || busy} className="h-8 flex-1 rounded-lg bg-accent text-xs font-medium text-accent-foreground disabled:opacity-40">Add and run</button><button type="button" onClick={() => setAdding(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button></div>
                </form>
              )}
              <div className="flex gap-2">
                {canEdit && !lbm && !adding && <button type="button" onClick={() => setAdding(true)} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-2 text-[13px] font-medium text-accent-foreground hover:opacity-90"><Plus className="size-4 shrink-0" />Add keyword</button>}
                <button type="button" onClick={() => { setTab("keywords"); document.getElementById("rt-tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border px-2 text-[13px] font-medium hover:bg-surface-muted"><Settings2 className="size-4 shrink-0" />Manage</button>
              </div>
            </div>
          </aside>
          </div>

          {/* right: the map with its toolbar and info box, then the runs */}
          <section className="min-w-0">
            {liveTally && !showing && (
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-accent-soft px-3 py-2 text-[13px] text-accent">
                <span className="inline-flex items-center gap-1.5 font-medium"><Loader2 className="size-3.5 animate-spin" />Collecting: {liveTally.total - liveTally.waiting} / {liveTally.total} points answered for this keyword</span>
                <span className="text-secondary">{liveTally.ranked} ranked · {liveTally.none} not in the top 20 · {liveTally.errors} error{liveTally.errors === 1 ? "" : "s"} · {liveTally.waiting} waiting</span>
                {runsFor[0] && <button type="button" onClick={() => { setFollow(false); setRunId(runsFor[0].id); setCmpId(undefined); }} className="ml-auto h-7 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted">Show the last finished run</button>}
              </div>
            )}
            {!liveRun && run && cur && !cur.lite && tally && !showing && (
              <div className={cn("mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-[13px]",
                run.error && tally.errors ? "bg-negative-soft text-negative" : tally.errors ? "bg-warn-soft text-warn" : "bg-positive-soft text-positive")}>
                <span className="font-medium">{run.error && tally.errors ? run.error : tally.errors ? `Partial: ${tally.total - tally.errors} done, ${tally.errors} error${tally.errors === 1 ? "" : "s"}` : `Complete: ${tally.total} / ${tally.total} points answered`}</span>
                <span className="text-secondary">{tally.ranked} ranked · {tally.none} not in the top 20 · {tally.errors} error{tally.errors === 1 ? "" : "s"}{tally.errors ? " (left out of AGR, ATGR and SoLV)" : ""}</span>
                {tally.errors > 0 && canEdit && !lbm && <button type="button" disabled={busy || !!active} onClick={() => act(() => retryErrorsAction(run.id, { keywordId: kw, list }))} className="ml-auto h-7 rounded-md bg-foreground px-2.5 text-xs font-medium text-surface disabled:opacity-40">Retry errors</button>}
              </div>
            )}
            {list === "maps" && cur && !showing && (
              <p className="mb-2 rounded-lg border border-border bg-surface px-3 py-2 text-[12px] text-secondary">
                Google Maps lists only the businesses inside the map area around each point ({runZoom(cfg, "maps")}z).
                Local Finder ranks like a normal Google search: its top 3 is the local pack.{d.results.some((r) => r.list === "finder" && r.keywordId === kw) ? <button type="button" onClick={() => { setList("finder"); setRunId(null); setCmpId(undefined); }} className="ml-1 font-medium text-accent">Show Local Finder</button> : canEdit && !lbm && kw ? <button type="button" disabled={busy || !!active} onClick={() => runNow({ keywordIds: [kw], lists: ["finder"], ask: true })} className="ml-1 font-medium text-accent disabled:opacity-40">Run this keyword in Local Finder</button> : null}
              </p>
            )}
            <div className={cn("@container relative h-[min(64vh,600px)] min-h-[400px] overflow-hidden border border-border bg-surface", doneRuns.length ? "rounded-t-xl" : "rounded-xl")}>
              {!showing && !liveRun && (run?.lite || cur?.lite) ? (
                <div className="grid h-full place-items-center p-6 text-center text-sm text-secondary"><div><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Loading this run&apos;s map…</div></div>
              ) : cur || showing || liveRun ? (
                <GMap apiKey={apiKey} center={cfg?.center ?? { lat: s.center_lat, lng: s.center_lng }} business={s.business.name} dots={dots} selected={point} hidePin={!pinOn} controls fitPad={narrow ? { top: 16, bottom: 16, left: 12, right: 12 } : { top: 24, bottom: 76, left: 24, right: 24 }} onDot={(i) => { setMenu(null); setPoint(i); setTab("spot"); }}
                  onDotMenu={(i, x, y) => {
                    setMenu({ i, x, y });
                    const idx = pts[i]?.idx;
                    const on = liveRun ?? run;
                    if (on && kw && idx != null) spotAction(on.id, kw, list, idx).then((r) => { if (r.ok) setMenu((mm) => (mm && mm.i === i ? { ...mm, check: r.spot?.checkUrl ?? null } : mm)); });
                  }}
                  fitKey={`${liveRun?.id ?? run?.id}-${pts.length}`} className="absolute inset-0" />
              ) : (
                <div className="grid h-full place-items-center p-6 text-center text-sm text-secondary">
                  {active ? <div><Loader2 className="mx-auto mb-2 size-5 animate-spin" />The first run is in progress. Results appear here when it finishes (Normal speed: about 5 minutes, up to 45).</div>
                    : d.keywords.length ? <div>No results for this keyword in {listLabel} yet.{canEdit && !lbm && kw && <button type="button" onClick={() => runNow({ keywordIds: [kw], lists: [list], ask: true })} className="ml-1 font-semibold text-accent">Run this keyword in {listLabel}</button>}</div> : "Add keywords to start tracking."}
                </div>
              )}
              {menu && pts[menu.i] && (() => {
                const p = pts[menu.i], zoom = runZoom(cfg, list);
                const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => setMsg({ ok: true, text: `${what} copied.` }), () => setMsg({ ok: false, text }));
                const item = "block w-full px-3 py-1.5 text-left text-[13px] hover:bg-surface-muted disabled:opacity-40";
                return (
                  <div role="menu" aria-label="Search from this point" className="absolute z-20 w-72 rounded-lg border border-border bg-surface py-1 shadow-lg" style={{ left: Math.max(8, Math.min(menu.x, 9999)), top: menu.y }} onMouseLeave={() => setMenu(null)}>
                    <p className="px-3 pb-1 pt-0.5 text-[11px] text-muted">Point {menu.i + 1} · {dotText(ranks[menu.i])}</p>
                    <button role="menuitem" type="button" className={item} onClick={() => { window.open(searchHereUrl(kwName, p.lat, p.lng, Date.now()), "_blank", "noopener,noreferrer"); setMenu(null); }}>Search from here (Google Search)</button>
                    <a role="menuitem" className={item} href={list === "maps" && menu.check ? menu.check : mapsHereUrl(kwName, p.lat, p.lng, zoom)} target="_blank" rel="noreferrer" onClick={() => setMenu(null)}>Maps view, then press Search this area</a>
                    <button role="menuitem" type="button" className={item} disabled={!menu.check} onClick={() => { copy(menu.check!, "DataForSEO check URL"); setMenu(null); }}>{menu.check === undefined ? "Copy DataForSEO check URL (loading…)" : menu.check ? "Copy DataForSEO check URL" : "Copy DataForSEO check URL (not stored for this run)"}</button>
                    <button role="menuitem" type="button" className={item} onClick={() => { copy(`${p.lat}, ${p.lng}, ${zoom}z`, "Coordinates"); setMenu(null); }}>Copy coordinates</button>
                    <p className="mt-1 border-t border-hairline px-3 pt-1.5 text-[11px] leading-snug text-muted">Open in a private window, signed out of Google, with location blocked for google.com. If the page footer or the results show another country, the check is not valid. Local Finder and Maps are different lists; compare the one the run used ({listLabel}).</p>
                  </div>
                );
              })()}
              {showing && (
                <div className="absolute left-1/2 top-2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-surface/95 px-3 py-1 text-xs shadow">
                  Showing <b className="max-w-56 truncate">{showing.name}</b>
                  <button type="button" onClick={() => setShowing(null)} className="font-medium text-accent">Back to you</button>
                </div>
              )}
              {cur && !delta && (
                <div className="absolute bottom-2 right-14 z-10 hidden items-center gap-2.5 rounded-lg border border-border bg-surface/95 px-2.5 py-1.5 text-[11px] text-secondary shadow-sm backdrop-blur @5xl:flex">
                  {([["1", 1], ["2", 2], ["3", 3], ["4", 4], ["5", 5], ["6", 6], ["7", 7], ["8", 8], ["9–20", 9], ["21+", null]] as const).map(([l, r]) => <span key={l} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: dotColor(r).bg }} />{l}</span>)}
                </div>
              )}
              {/* info box */}
              {cfg && (
                <div className="absolute bottom-2 left-2 z-10 hidden sm:flex max-w-[calc(100%-5rem)] @5xl:max-w-[calc(100%-30rem)] flex-wrap items-stretch divide-x divide-hairline rounded-lg border border-border bg-surface/95 text-[11px] shadow-sm backdrop-blur">
                  <Info label="Created" value={run ? fmtZoned(run.at, tz) : "—"} />
                  <Info label="Google region" value={region} />
                  <Info label="List" value={list === "pack" ? listLabel : `${listLabel}, ${runZoom(cfg, list)}z`} />
                  <Info label="Grid" value={`${cfg.size}×${cfg.size}, ${fmtDist(cfg.spacingM, unit)}`} />
                  <Info label="AGR" value={m?.agr?.toFixed(2) ?? "—"} />
                  <Info label="ATGR" value={m?.atgr?.toFixed(2) ?? "—"} />
                  <Info label="SoLV" value={m?.solv != null ? `${m.solv.toFixed(0)}%` : "—"} />
                  <span className="grid place-items-center px-2 text-muted" title={`${kwName} · ${listLabel}\nCoverage ${fmtDist(cfg.radiusM * 2, unit)} edge to edge · ${cfg.points.length} points\nScan created ${fmtDate(s.created_at)}\nAGR: average rank where found. ATGR: average over all points (not found = 21). SoLV: share of points in the top 3.\nMap: Google Maps JavaScript API · Rankings: DataForSEO API`}><InfoIcon className="size-3.5" /></span>
                </div>
              )}
            </div>
            {cfg && (
                <div className="grid grid-cols-3 sm:hidden flex-wrap items-stretch divide-x divide-y divide-hairline rounded-lg border border-border bg-surface text-[11px]">
                <Info label="Created" value={run ? fmtZoned(run.at, tz) : "—"} />
                <Info label="Google region" value={region} />
                <Info label="List" value={list === "pack" ? listLabel : `${listLabel}, ${runZoom(cfg, list)}z`} />
                <Info label="Grid" value={`${cfg.size}×${cfg.size}, ${fmtDist(cfg.spacingM, unit)}`} />
                <Info label="AGR" value={m?.agr?.toFixed(2) ?? "—"} />
                <Info label="ATGR" value={m?.atgr?.toFixed(2) ?? "—"} />
                <Info label="SoLV" value={m?.solv != null ? `${m.solv.toFixed(0)}%` : "—"} />
                <span className="grid place-items-center px-2 text-muted" title={`${kwName} · ${listLabel}\nCoverage ${fmtDist(cfg.radiusM * 2, unit)} edge to edge · ${cfg.points.length} points\nScan created ${fmtDate(s.created_at)}\nAGR: average rank where found. ATGR: average over all points (not found = 21). SoLV: share of points in the top 3.\nMap: Google Maps JavaScript API · Rankings: DataForSEO API`}><InfoIcon className="size-3.5" /></span>
              </div>
            )}

            {/* below the map: the runs of this keyword (scan history) or the comparison tools, and the rank trend */}
            {doneRuns.length > 0 && (
              <div className="rounded-b-xl border border-t-0 border-border bg-surface">
                <div className="flex flex-wrap items-center gap-2 border-b border-hairline px-3 pt-2">
                  {(["history", "compare"] as const).map((t) => <button key={t} type="button" onClick={() => setBelow(t)} className={cn("-mb-px border-b-2 px-2.5 pb-2 pt-1 text-[13px] font-medium", below === t ? "border-accent text-accent" : "border-transparent text-secondary hover:text-foreground")}>{t === "history" ? "Scan history" : <>Comparison{picked.length > 0 && <span className="ml-1 rounded bg-accent-soft px-1 text-[11px] text-accent">{picked.length}</span>}</>}</button>)}
                  <select value={list} onChange={(e) => { setList(e.target.value as List); setRunId(null); setCmpId(undefined); }} className="mb-1.5 ml-auto h-7 rounded-md border border-border bg-surface px-1.5 text-[12px] font-medium" aria-label="Result set">
                    {LISTS.map((l) => <option key={l.id} value={l.id} disabled={lbm && !d.results.some((r) => r.list === l.id)}>{l.label}{!s.lists.includes(l.id) && !d.results.some((r) => r.list === l.id) ? " (not run yet)" : ""}</option>)}
                  </select>
                </div>
                {delKw && kw && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-negative-soft px-3 py-2 text-[13px]">
                    <span>Delete the {fmtDate(delKw.at, true)} run of &apos;{kwName}&apos;? Other keywords and other runs are not affected.</span>
                    <button type="button" className="h-7 rounded-md bg-negative px-3 text-xs font-medium text-white" onClick={() => {
                      const x = delKw, kwId = kw, label = `the ${fmtDate(x.at, true)} run of '${kwName}'`;
                      setDelKw(null); setPicked(picked.filter((p) => p !== x.runId)); if (run?.id === x.runId) setRunId(null); setCmpId(undefined);
                      setMsg(null);
                      start(async () => { const r = await deleteKeywordRunAction(x.runId, kwId); if (!r.ok) setMsg({ ok: false, text: r.error }); else { setUndo({ runId: x.runId, kwId, label }); router.refresh(); } });
                    }}>Delete</button>
                    <button type="button" className="h-7 rounded-md border border-border bg-surface px-3 text-xs" onClick={() => setDelKw(null)}>Cancel</button>
                  </div>
                )}
                {undo && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface-muted px-3 py-2 text-[13px]">
                    <span>Deleted {undo.label}.</span>
                    <button type="button" className="h-7 rounded-md border border-border bg-surface px-3 text-xs font-medium" onClick={() => { const u = undo; setUndo(null); act(() => deleteKeywordRunAction(u.runId, u.kwId, true)); }}>Undo</button>
                  </div>
                )}
                {delRuns && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-negative-soft px-3 py-2 text-[13px]">
                    <span>Delete {delRuns.length === 1 ? `the run of ${fmtDate(d.runs.find((r) => r.id === delRuns[0])?.at, true)}` : `${delRuns.length} runs`} for every keyword? Its map, ranks and competitors are removed for good. This can&apos;t be undone.</span>
                    <button type="button" className="h-7 rounded-md bg-negative px-3 text-xs font-medium text-white" onClick={() => { const ids = delRuns; setDelRuns(null); setPicked(picked.filter((x) => !ids.includes(x))); if (run && ids.includes(run.id)) setRunId(null); setCmpId(undefined); act(() => deleteRunsAction(ids)); }}>Delete</button>
                    <button type="button" className="h-7 rounded-md border border-border bg-surface px-3 text-xs" onClick={() => setDelRuns(null)}>Cancel</button>
                  </div>
                )}
                <div className="p-3">
                  {below === "history" ? (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <button type="button" aria-label="Scroll to older runs" onClick={() => document.getElementById("rt-strip")?.scrollBy({ left: -280, behavior: "smooth" })} className="hidden size-8 shrink-0 place-items-center rounded-full border border-border text-secondary hover:bg-surface-muted sm:grid"><ChevronLeft className="size-4" /></button>
                      <div id="rt-strip" className="flex min-w-0 flex-1 snap-x gap-2.5 overflow-x-auto scroll-smooth pb-1">
                        {!runsFor.length && <p className="px-2 py-6 text-sm text-muted">This keyword hasn&apos;t been searched in a run yet.</p>}
                        {runsFor.map((r) => {
                          const x = res(r.id), on = picked.includes(r.id), here = run?.id === r.id;
                          return (
                            <div key={r.id} className={cn("group relative w-[88px] shrink-0 snap-start rounded-lg border p-1 transition-colors sm:w-[96px]", here ? "border-accent bg-accent-soft/60 ring-1 ring-accent/30" : "border-border hover:border-foreground/30")}>
                              <button type="button" onClick={() => { setRunId(r.id); setCmpId(undefined); }} aria-current={here} className="block w-full text-center" title={`${fmtDate(r.at, true)} · AGR ${x?.agr?.toFixed(2) ?? "—"} · ATGR ${x?.atgr?.toFixed(2) ?? "—"} · SoLV ${x?.solv?.toFixed(0) ?? 0}%`}>
                                {x && !x.lite && !r.lite ? <PointMap points={r.config.points} ranks={x.ranks} labels={false} dot={Math.min(14, 66 / Math.max(2, Math.sqrt(r.config.points.length) - 1))} className="aspect-square rounded-md" /> : x ? <span aria-label="Loading this run's map" className="block aspect-square animate-pulse rounded-md bg-surface-muted" /> : <span className="grid aspect-square place-items-center rounded-md bg-surface-muted text-[10px] text-muted">—</span>}
                                <p className="mt-1 truncate text-[11px] font-semibold leading-tight">{fmtShort(r.at)} <span className="font-normal text-muted">{fmtTime(r.at)}</span></p>
                                <p className="text-[10.5px] leading-tight text-secondary">Avg: {x?.agr?.toFixed(2) ?? "—"}</p>
                              </button>
                              <input type="checkbox" checked={on} disabled={!on && picked.length >= 4} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((p) => p !== r.id))} aria-label={`Select the run of ${fmtDate(r.at, true)} to compare`} className="absolute right-1.5 top-1.5 size-3.5 rounded-sm bg-surface accent-[var(--accent)]" />
                              {canEdit && allowRunDates && <button type="button" onClick={() => setDateRun({ id: r.id, at: r.at })} title="Change this run's date" aria-label={`Change the date of the run of ${fmtDate(r.at, true)}`} className="absolute bottom-9 right-1.5 grid size-5 place-items-center rounded-md border border-border bg-surface/95 text-secondary opacity-0 shadow-sm transition-opacity hover:text-accent focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"><CalendarDays className="size-3.5" /></button>}
                              {canEdit && <button type="button" onClick={() => setDelKw({ runId: r.id, at: r.at })} title="Delete this keyword's run" aria-label={`Delete the run of ${fmtDate(r.at, true)}`} className="absolute left-1.5 top-1.5 grid size-5 place-items-center rounded-md border border-border bg-surface/95 text-secondary opacity-0 shadow-sm transition-opacity hover:text-negative focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"><Trash2 className="size-3.5" /></button>}
                            </div>
                          );
                        })}
                      </div>
                      <button type="button" aria-label="Scroll to newer runs" onClick={() => document.getElementById("rt-strip")?.scrollBy({ left: 280, behavior: "smooth" })} className="hidden size-8 shrink-0 place-items-center rounded-full border border-border text-secondary hover:bg-surface-muted sm:grid"><ChevronRight className="size-4" /></button>
                    </div>
                  ) : (
                    <div className="flex min-w-0 flex-col gap-3 text-[13px] text-secondary">
                      <p>Tick runs in Scan history (up to 4) to compare them side by side, or compare the run on the map with another one.</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <label className="inline-flex items-center gap-1.5">Compare with
                          <select value={cmp?.id ?? ""} onChange={(e) => setCmpId(e.target.value || null)} className="h-8 max-w-48 rounded-md border border-border bg-surface px-1.5 text-[12px]" aria-label="Compare with">
                            <option value="">No comparison</option>
                            {runsFor.filter((r) => r.id !== run?.id).map((r) => <option key={r.id} value={r.id}>{fmtDate(r.at, true)}</option>)}
                          </select>
                        </label>
                        <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={showDelta} disabled={!cmp || loadingOlder} onChange={(e) => setShowDelta(e.target.checked)} className="accent-[var(--accent)]" />Show change per point on the map</label>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{picked.length ? `${picked.length} run${picked.length === 1 ? "" : "s"} ticked` : "No runs ticked"}</span>
                        <Link href={`/rank-tracker/${s.id}/compare?kw=${kw ?? ""}&list=${list}&runs=${(picked.length >= 2 ? picked : run && cmp ? [cmp.id, run.id] : []).join(",")}`} aria-disabled={picked.length === 1} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 font-medium text-accent-foreground hover:opacity-90", picked.length === 1 && "pointer-events-none opacity-40")}><Columns2 className="size-3.5" />Open comparison</Link>
                        {canEdit && picked.length > 0 && <button type="button" onClick={() => setDelRuns(picked)} className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 font-medium text-negative hover:bg-negative-soft"><Trash2 className="size-3.5" />Delete {picked.length}</button>}
                        {picked.length > 0 && <button type="button" onClick={() => setPicked([])} className="h-8 px-1 text-[12px] hover:text-foreground">Clear</button>}
                      </div>
                      <DotLegend />
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* tabs */}
        <div id="rt-tabs" className="scroll-mt-4 rounded-xl border border-border bg-surface">
          <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border px-3">
            {(["overview", "competitors", "keywords", "spot", "history"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={cn("-mb-px border-b-2 px-3 py-3 text-sm font-medium capitalize", tab === t ? "border-foreground text-foreground" : "border-transparent text-secondary hover:text-foreground")}>{t}</button>
            ))}
            <span className="ml-auto hidden items-center text-xs text-muted md:flex">{listLabel} · {kwName}{run ? ` · ${fmtShort(run.at)}` : ""}{cmp ? ` vs ${fmtShort(cmp.at)}` : ""}</span>
          </div>
          <div className="p-4">
            {tab === "overview" && <OverviewTab c={ctx} />}
            {tab === "competitors" && <CompetitorsTab c={ctx} />}
            {tab === "keywords" && <KeywordsTab c={ctx} runKeyword={(id) => runNow({ keywordIds: [id] })} runKeywords={(ids) => runNow({ keywordIds: ids })} addKeywords={addKeywords} />}
            {tab === "spot" && <SpotTab c={ctx} spot={spot} />}
            {tab === "history" && <HistoryTab c={ctx} />}
          </div>
        </div>
      </div>
    </SourceScope>
  );
}

type Metric = "agr" | "atgr" | "solv";
type KwRow = { k: { id: string; keyword: string; tracking: boolean }; last: ResultInfo | null; before: ResultInfo | null; at: string | null; hist: ResultInfo[]; meta: { at: string; partial: boolean }[]; cfg: RunInfo["config"] | null };

/** One search term: date, keyword, AGR / ATGR / SOLV switch, the value with its change and average, and its trend. */
function TermCard({ row, on, metric, setMetric, onPick }: { row: KwRow; on: boolean; metric: Metric; setMetric: (m: Metric) => void; onPick: () => void }) {
  const { fmtDate } = useDates();
  const { k, last, before, at, hist, cfg } = row;
  const val = last?.[metric] ?? null, was = before?.[metric] ?? null;
  const vals = hist.map((h) => h[metric]).filter((v): v is number => v != null);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const diff = val != null && was != null ? val - was : null;
  const better = diff == null ? null : metric === "solv" ? diff > 0 : diff < 0;
  const fmt = (v: number) => (metric === "solv" ? `${v.toFixed(0)}%` : v.toFixed(2));
  return (
    <li className="w-[240px] shrink-0 snap-start lg:w-auto">
      <div role="button" tabIndex={0} onClick={onPick} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); } }}
        className={cn("cursor-pointer rounded-lg border p-3 transition-colors", on ? "border-[#2563eb]/60 bg-[#2563eb]/[0.04] ring-1 ring-[#2563eb]/25" : "border-border hover:border-foreground/30")}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-muted">{at ? fmtDate(at, true) : "Not run yet"}{!k.tracking && <span className="ml-1 rounded bg-warn-soft px-1 text-[10px] font-medium text-warn">Paused</span>}</p>
            <p className="mt-0.5 truncate text-[13px] font-semibold">{k.keyword}</p>
          </div>
          {last && cfg && <PointMap points={cfg.points} ranks={last.ranks} labels={false} dot={9} className="size-10 shrink-0 rounded" />}
        </div>
        <div className="mt-2 flex gap-1 text-[10px] font-semibold">
          {(["agr", "atgr", "solv"] as const).map((x) => <button key={x} type="button" onClick={(e) => { e.stopPropagation(); setMetric(x); }} className={cn("rounded border px-1.5 py-px uppercase", metric === x ? "border-positive/50 bg-positive-soft text-positive" : "border-border text-secondary hover:text-foreground")}>{x}</button>)}
        </div>
        <p className="mt-1.5 flex items-baseline gap-1.5">
          <span className="text-[22px] font-semibold leading-none tabular-nums">{val != null ? fmt(val) : "N/A"}</span>
          {diff != null && Math.abs(diff) >= 0.005 && <span className={cn("text-[11px] font-medium tabular-nums", better ? "text-positive" : "text-negative")}>{diff > 0 ? "▲" : "▼"}{metric === "solv" ? `${Math.abs(diff).toFixed(0)}%` : Math.abs(diff).toFixed(2)}</span>}
          {avg != null && <span className="text-[11px] text-muted">avg {fmt(avg)}</span>}
        </p>
        <TrendSpark metric={metric} points={trendPoints(hist.map((h, i) => ({ at: row.meta[i]?.at ?? "", value: h[metric], partial: !!row.meta[i]?.partial })))} />
      </div>
    </li>
  );
}

/**
 * The trend under a search term: one dot per run, oldest left, newest right (ranks drawn upside down, so rank 1 is at
 * the top). Hover a dot for its date, value and change. Partial runs (some points failed) are hollow.
 */
function TrendSpark({ metric, points }: { metric: Metric; points: ReturnType<typeof trendPoints> }) {
  const { fmtDate } = useDates();
  const W = 260, H = 38, P = 5;
  const fmt = (v: number) => (metric === "solv" ? `${v.toFixed(0)}%` : v.toFixed(2));
  const name = metric.toUpperCase();
  if (!points.length) return <p className="mt-1.5 h-[38px] text-[11px] leading-[38px] text-faint">No runs yet</p>;
  const ys = points.map((p) => p.value);
  const lo = metric === "solv" ? 0 : Math.min(...ys), hi = metric === "solv" ? 100 : Math.max(...ys), span = hi - lo || 1;
  const x = (i: number) => (points.length === 1 ? W / 2 : P + (i / (points.length - 1)) * (W - 2 * P));
  const y = (v: number) => (metric === "solv" ? H - P - ((v - lo) / span) * (H - 2 * P) : P + ((v - lo) / span) * (H - 2 * P)) + (span === 1 && hi === lo ? (H / 2 - P) : 0);
  const tip = (p: (typeof points)[number]) => `${fmtDate(p.at, true)}${p.partial ? " (partial)" : ""}\n${name} ${fmt(p.value)}${p.prev != null ? `, previous ${fmt(p.prev)}, ${trendChange(metric, p.value, p.prev)}` : ""}`;
  return (
    <div className="mt-1.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[38px] w-full overflow-visible" role="img" aria-label={`${name} over ${points.length} run${points.length === 1 ? "" : "s"}`}>
        {points.length > 1 && <polyline points={points.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ")} fill="none" stroke="#14b8a6" strokeWidth={1.5} strokeLinejoin="round" />}
        {points.map((p, i) => (
          <g key={`${p.at}-${i}`}>
            <circle cx={x(i)} cy={y(p.value)} r={3.2} style={{ fill: p.partial ? "var(--surface, #fff)" : "#14b8a6" }} stroke="#14b8a6" strokeWidth={1.5} />
            {/* a wider invisible target so the hover text is easy to reach */}
            <circle cx={x(i)} cy={y(p.value)} r={9} fill="transparent"><title>{tip(p)}</title></circle>
          </g>
        ))}
      </svg>
      {points.length === 1 && <p className="text-[10px] text-faint">First run. The trend appears from the second run.</p>}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <span className="px-2.5 py-1.5 sm:whitespace-nowrap"><span className="block text-muted">{label}:</span><b className="font-semibold tabular-nums">{value}</b></span>;
}
