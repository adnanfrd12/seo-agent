"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { ArrowUpDown, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, CircleHelp, Columns3, Copy, Download, Folder, FolderInput, Grid3x3, LayoutGrid, ListFilter, MoreHorizontal, Pause, Pencil, Play, Plus, PlusCircle, RefreshCw, Ruler, Search, Tag, Table2, Trash2, X } from "lucide-react";
import { bulkRunAction, deleteScansAction, duplicateScanAction, groupAction, progressAction, runAction, syncLbmAction, updateScansAction, type Progress } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote } from "@/components/dashboard/source";
import type { ScanSummary } from "@/lib/rank-tracker/load";
import { fmtDist, freqLabel, LISTS, type List, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { Chip, Delta, downloadCsv, Menu, MenuItem, RankPill, RunProgress, Spark, Switch, useDates } from "./ui";

type Col = "avg" | "pack" | "solv" | "trend" | "keywords" | "schedule" | "last" | "next";
const COLS: { id: Col; label: string }[] = [
  { id: "avg", label: "Avg rank" }, { id: "solv", label: "SoLV" }, { id: "pack", label: "In the pack" },
  { id: "trend", label: "Last runs" }, { id: "keywords", label: "Keywords" }, { id: "schedule", label: "Schedule" }, { id: "last", label: "Last run" }, { id: "next", label: "Next run" },
];
const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-40";
const chipBtn = (on: boolean) => cn("inline-flex h-8 items-center rounded-md px-2.5 text-[13px] font-medium", on ? "bg-surface-muted text-foreground ring-1 ring-border" : "text-secondary hover:bg-surface-muted");

export function ScanList({ scans: initial, groups, canEdit, ready }: { scans: ScanSummary[]; groups: { id: string; name: string }[]; canEdit: boolean; ready: boolean }) {
  const { fmtDate } = useDates();
  const router = useRouter();
  const [tab, setTab] = useState<"reports" | "groups">("reports");
  const [q, setQ] = useState("");
  const [list, setList] = useState<List | "all">("all");
  const [tag, setTag] = useState("");
  const [group, setGroup] = useState("");
  const [sched, setSched] = useState("");
  const [status, setStatus] = useState("");
  const [dropped, setDropped] = useState(false);
  const [sort, setSort] = useState<"last" | "name" | "avg">("last");
  const [view, setView] = useState<"table" | "cards">("table");
  const [hidden, setHidden] = useState<Col[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [live, setLive] = useState<Record<string, Progress>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const lbmSynced = initial.filter((x) => x.source === "lbm" && x.syncedAt).map((x) => x.syncedAt!).sort().pop() ?? null;
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [confirmRun, setConfirmRun] = useState<{ ids: string[]; estimate: number; searches: number } | null>(null);
  const [page, setPage] = useState(0);
  const PER = 25;

  const scans = initial;
  const running = scans.filter((s) => s.lastRun && ["queued", "running"].includes(s.lastRun.status)).map((s) => s.id);
  const runningKey = running.join(",");
  // poll open runs (reads only: the pingback and the tick move them on)
  useEffect(() => {
    if (!runningKey) return;
    // one check at a time, then a short pause, so checks never queue up behind each other
    let alive = true, finished = false, t: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await progressAction(runningKey.split(",")).catch(() => null);
      if (!alive) return;
      if (r?.ok) {
        setLive(Object.fromEntries(r.runs.map((x) => [x.scanId, x])));
        if (r.runs.some((x) => !["queued", "running"].includes(x.status)) && !finished) { finished = true; router.refresh(); }
      }
      t = setTimeout(tick, 3000);
    };
    tick();
    return () => { alive = false; clearTimeout(t); };
  }, [runningKey, router]);

  const allTags = useMemo(() => [...new Set(scans.flatMap((s) => s.tags))].sort(), [scans]);
  // every number on the list is the scan's main list (Local Finder first), from full runs only
  const last = (s: ScanSummary) => s.history[s.history.length - 1] ?? null;
  const prev = (s: ScanSummary) => s.history[s.history.length - 2] ?? null;
  const agrOf = (s: ScanSummary, h: ScanSummary["history"][number] | null) => h?.agr[s.main] ?? null;
  const solvOf = (s: ScanSummary, h: ScanSummary["history"][number] | null) => h?.solv[s.main] ?? null;
  const packOf = (h: ScanSummary["history"][number] | null) => h?.solv.pack ?? null;
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    let r = scans.filter((s) => (!t || [s.name, s.business.name, s.business.address ?? "", ...s.tags].join(" ").toLowerCase().includes(t))
      && (list === "all" || s.lists.includes(list)) && (!tag || s.tags.includes(tag)) && (!group || s.groupId === group)
      && (!sched || (sched === "paused" ? s.schedule?.freq !== "once" && s.schedule?.enabled === false && s.source !== "lbm" : (s.schedule?.freq ?? "once") === sched))
      && (!status || (status === "never" ? !s.lastRun : s.lastRun?.status === status || (status === "running" && s.lastRun?.status === "queued")))
      && (!dropped || ((agrOf(s, last(s)) ?? 0) > (agrOf(s, prev(s)) ?? Infinity))));
    r = [...r].sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "avg" ? (agrOf(a, last(a)) ?? 99) - (agrOf(b, last(b)) ?? 99) : (b.lastRun?.at ?? b.createdAt).localeCompare(a.lastRun?.at ?? a.createdAt));
    return r;
  }, [scans, q, list, tag, group, sched, status, dropped, sort]);
  const shown = rows.slice(page * PER, page * PER + PER);
  const pages = Math.max(1, Math.ceil(rows.length / PER));
  const show = (c: Col) => !hidden.includes(c);

  function act(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setMsg({ ok: false, text: r.error ?? "Failed." });
      else { if (r.message) setMsg({ ok: true, text: r.message }); after?.(); router.refresh(); }
    });
  }
  /** Local Brand Manager import in steps (each ~45 s) until everything is in; the page refreshes after each step. */
  function syncAll(scanId?: string) {
    setMsg({ ok: true, text: "Syncing from Local Brand Manager…" });
    start(async () => {
      let results = 0, runs = 0;
      for (let step = 0; step < 80; step++) {
        const r = await syncLbmAction(scanId);
        if (!r.ok) return setMsg({ ok: false, text: results ? `Imported ${results} scan results in ${runs} runs, then: ${r.error}` : r.error });
        results += r.results; runs += r.runs;
        router.refresh();
        if (!r.more) return setMsg({ ok: true, text: results ? `Synced from Local Brand Manager: ${r.scans} report${r.scans === 1 ? "" : "s"}, ${results} new scan results in ${runs} new runs.` : r.message });
        setMsg({ ok: true, text: `Importing from Local Brand Manager… ${results} scan results in ${runs} runs so far. Keep this page open.` });
      }
    });
  }
  function runScans(ids: string[], confirmed = false) {
    setMsg(null);
    start(async () => {
      const r = ids.length === 1 ? await runAction(ids[0], { confirmed }) : await bulkRunAction(ids, confirmed);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      if (r.confirm) return setConfirmRun({ ids, ...r.confirm });
      setMsg({ ok: true, text: r.message }); router.refresh();
    });
  }
  const exportCsv = (s: ScanSummary) => downloadCsv(`${s.name}-runs`, [["Run date", "Local Finder avg (AGR)", "Local Finder SoLV %", "Google Maps avg (AGR)", "Google Maps SoLV %", "Local Pack SoLV %"],
    ...s.history.map((h) => [h.at, h.agr.finder ?? "", h.solv.finder ?? "", h.agr.maps ?? "", h.solv.maps ?? "", h.solv.pack ?? ""])]);

  if (!ready) {
    return <div className="rounded-xl border border-warn bg-warn-soft p-5 text-sm"><p className="font-semibold">Rank Tracker storage isn&apos;t set up yet.</p><p className="mt-1 text-secondary">Apply the migration <code>supabase/migrations/20261205000042_rank_tracker.sql</code> in Supabase (SQL editor), then reload this page.</p></div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-surface-muted p-1">
          {(["reports", "groups"] as const).map((t) => <button key={t} type="button" onClick={() => setTab(t)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", tab === t ? "bg-surface shadow-sm" : "text-secondary")}>{t === "reports" ? <>Reports <span className="ml-1 text-muted">{scans.length}</span></> : <>Groups <span className="ml-1 text-muted">{groups.length}</span></>}</button>)}
        </div>
        {canEdit && <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={pending} onClick={() => syncAll()} title={lbmSynced ? `Brings in the rank scans of the connected Local Brand Manager locations. Last synced ${fmtDate(lbmSynced, true)}.` : "Brings in the rank scans of the connected Local Brand Manager locations (read-only, no credits used)."}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#7c3aed]/30 bg-[#7c3aed]/10 px-3.5 text-sm font-medium text-[#6d28d9] hover:bg-[#7c3aed]/15 disabled:opacity-60"><RefreshCw className={cn("size-4", pending && "animate-spin")} />Sync LBM report data</button>
          <Link href="/rank-tracker/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-sm font-medium text-surface hover:opacity-90"><Plus className="size-4" /> New report</Link>
        </div>}
      </div>

      {msg && <p className={cn("rounded-lg px-3 py-2 text-sm", msg.ok ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{msg.text}</p>}
      {confirmRun && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warn bg-warn-soft px-3 py-2 text-sm">
          <span>{confirmRun.searches.toLocaleString()} searches, about <b>${confirmRun.estimate.toFixed(2)}</b>. Run?</span>
          <button type="button" className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface" onClick={() => { const ids = confirmRun.ids; setConfirmRun(null); runScans(ids, true); }}>Run</button>
          <button type="button" className="h-8 rounded-lg border border-border px-3 text-xs font-medium" onClick={() => setConfirmRun(null)}>Cancel</button>
        </div>
      )}

      {tab === "groups" ? <Groups groups={groups} scans={scans} canEdit={canEdit} act={act} onOpen={(id) => { setGroup(id); setTab("reports"); }} /> : <>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Search name, address or tag" className="h-9 w-full rounded-lg border border-border bg-surface pl-9 pr-3 text-sm outline-none focus:border-foreground/40" /></div>
          <div className="flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
            {([["all", "All lists"], ["maps", "Google Maps"], ["pack", "Local Pack"], ["finder", "Local Finder"]] as const).map(([id, l]) => <button key={id} type="button" className={chipBtn(list === id)} onClick={() => setList(id)}>{l}</button>)}
          </div>
          <span title="Google Maps: the map results (top 20). Local Pack: the 3 businesses shown in Google Search. Local Finder: the More places list." className="text-muted"><CircleHelp className="size-4" /></span>
          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
              <button type="button" className={chipBtn(view === "table")} onClick={() => setView("table")}><Table2 className="mr-1 size-3.5" />Table</button>
              <button type="button" className={chipBtn(view === "cards")} onClick={() => setView("cards")}><LayoutGrid className="mr-1 size-3.5" />Cards</button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
          <Pick icon={<ListFilter className="size-3.5" />} label="Schedule" value={sched} onChange={(v) => { setSched(v); setPage(0); }} options={[["once", "One time"], ["daily", "Daily"], ["weekly", "Weekly"], ["twice_monthly", "Twice per month"], ["monthly", "Monthly"], ["custom", "Every N days"], ["paused", "Paused"]]} />
          <Pick icon={<PlusCircle className="size-3.5" />} label="Tags" value={tag} onChange={(v) => { setTag(v); setPage(0); }} options={allTags.map((t) => [t, t] as const)} empty="No tags yet. Select scans, then Tag." />
          <Pick icon={<Folder className="size-3.5" />} label="Groups" value={group} onChange={(v) => { setGroup(v); setPage(0); }} options={groups.map((g) => [g.id, g.name] as const)} empty="No groups yet." />
          <Pick icon={<PlusCircle className="size-3.5" />} label="Status" value={status} onChange={(v) => { setStatus(v); setPage(0); }} options={[["running", "Running"], ["complete", "Complete"], ["partial", "Partly complete"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["never", "Never run"]]} />
          <label className="ml-1 inline-flex h-8 items-center gap-2 px-1.5 text-[13px] text-secondary">Dropped since last run <Switch on={dropped} onChange={(v) => { setDropped(v); setPage(0); }} label="Dropped since last run" /></label>
          <Pick icon={<ArrowUpDown className="size-3.5" />} label="Sort" value={sort} onChange={(v) => setSort((v || "last") as typeof sort)} options={[["last", "Last run"], ["name", "Name"], ["avg", "Best avg rank"]]} always />
          {(sched || tag || group || status || dropped || q) && <button type="button" onClick={() => { setSched(""); setTag(""); setGroup(""); setStatus(""); setDropped(false); setQ(""); setPage(0); }} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px] text-secondary hover:bg-surface-muted"><X className="size-3.5" />Clear</button>}
          <div className="ml-auto"><Menu label="Columns" className={cn(btn, "h-8")} trigger={<><Columns3 className="size-4" /> View</>}>
            {() => COLS.map((c) => <label key={c.id} className="flex items-center gap-2 px-3 py-1.5 text-sm"><input type="checkbox" checked={show(c.id)} onChange={() => setHidden(show(c.id) ? [...hidden, c.id] : hidden.filter((x) => x !== c.id))} className="accent-foreground" />{c.label}</label>)}
          </Menu></div>
        </div>

        {sel.length > 0 && canEdit && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm">
            <b>{sel.length} selected</b>
            <button type="button" className={btn} disabled={pending} onClick={() => runScans(sel)}><Play className="size-3.5" /> Run</button>
            <Menu label="Tag" className={btn} align="left" trigger={<><Tag className="size-3.5" /> Tag</>}>{(close) => <TagForm onDone={(t, mode) => { close(); act(() => updateScansAction(sel, { tags: t, tagMode: mode })); }} />}</Menu>
            <Menu label="Move to group" className={btn} align="left" trigger={<><FolderInput className="size-3.5" /> Group</>}>{(close) => <>{groups.map((g) => <MenuItem key={g.id} onClick={() => { close(); act(() => updateScansAction(sel, { groupId: g.id })); }}>{g.name}</MenuItem>)}<MenuItem onClick={() => { close(); act(() => updateScansAction(sel, { groupId: null })); }}>No group</MenuItem></>}</Menu>
            <Menu label="Schedule" className={btn} align="left" trigger={<><Pause className="size-3.5" /> Schedule</>}>{(close) => <>
              <MenuItem onClick={() => { close(); act(() => updateScansAction(sel, { schedule: { enabled: false } })); }}>Pause schedules</MenuItem>
              <MenuItem onClick={() => { close(); act(() => updateScansAction(sel, { schedule: { enabled: true } })); }}>Resume schedules</MenuItem>
              {(["once", "daily", "weekly", "twice_monthly", "monthly"] as const).map((f) => <MenuItem key={f} onClick={() => { close(); act(() => updateScansAction(sel, { schedule: { freq: f, enabled: true } })); }}>Set: {freqLabel(f)}</MenuItem>)}
            </>}</Menu>
            <button type="button" className={cn(btn, "text-negative")} onClick={() => setConfirmDelete(sel)}><Trash2 className="size-3.5" /> Delete</button>
            <button type="button" className="ml-auto text-secondary hover:text-foreground" onClick={() => setSel([])} aria-label="Clear selection"><X className="size-4" /></button>
          </div>
        )}
        {confirmDelete && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-negative/40 bg-negative-soft px-3 py-2 text-sm">
            <span>Delete {confirmDelete.length} scan{confirmDelete.length === 1 ? "" : "s"} with all their runs and history? This can&apos;t be undone.</span>
            <button type="button" className="h-8 rounded-lg bg-negative px-3 text-xs font-medium text-white" onClick={() => { const ids = confirmDelete; setConfirmDelete(null); setSel([]); act(() => deleteScansAction(ids)); }}>Delete</button>
            <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => setConfirmDelete(null)}>Cancel</button>
          </div>
        )}

        {!scans.length ? (
          <div className="rounded-xl border border-dashed border-border p-10 text-center">
            <p className="text-base font-semibold">No scans yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-secondary">A scan searches your keywords from every point of a grid around the business and shows where it ranks on Google Maps at each point.</p>
            {canEdit && <Link href="/rank-tracker/new" className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-sm font-medium text-surface"><Plus className="size-4" /> New scan</Link>}
          </div>
        ) : view === "cards" ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((s) => { const l = last(s), p = prev(s), lv = live[s.id]; return (
              <Link key={s.id} href={`/rank-tracker/${s.id}`} className="rounded-xl border border-border bg-surface p-4 hover:border-foreground/30">
                <div className="flex items-center gap-2"><p className="min-w-0 truncate font-semibold">{s.name}</p><SourceBadge source={s.source} /></div><p className="truncate text-xs text-muted">{s.business.address}</p>
                <div className="mt-3 flex items-center gap-3"><RankPill value={agrOf(s, l)} /><Delta now={agrOf(s, l)} was={agrOf(s, p)} /><span className="text-[11px] text-muted">{listName(s.main)}</span><Spark values={s.history.slice(-12).map((h) => agrOf(s, h))} className="ml-auto" /></div>
                {s.lastStartError && <p className="mt-2 text-xs text-warn">{s.lastStartError}</p>}
                <div className="mt-3 text-xs text-secondary">{lv || s.lastRun ? <RunProgress status={lv?.status ?? s.lastRun!.status} done={lv?.done ?? s.lastRun!.done} failed={lv?.failed ?? s.lastRun!.failed} total={lv?.total ?? s.lastRun!.total} /> : "Never run"}</div>
              </Link>
            ); })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-surface">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="border-b border-border text-left text-xs text-secondary">
                <tr>
                  <th className="w-10 px-3 py-3"><input type="checkbox" aria-label="Select all" checked={shown.length > 0 && shown.every((s) => sel.includes(s.id))} onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...shown.map((s) => s.id)])] : sel.filter((id) => !shown.some((s) => s.id === id)))} className="accent-foreground" /></th>
                  <th className="px-3 py-3 font-medium">Report</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">Platform</th>
                  {COLS.filter((c) => show(c.id)).map((c) => <th key={c.id} className="whitespace-nowrap px-3 py-3 font-medium">{c.label}</th>)}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {shown.map((s) => {
                  const l = last(s), p = prev(s), lv = live[s.id];
                  const st = lv?.status ?? s.lastRun?.status;
                  return (
                    <tr key={s.id} className="align-middle hover:bg-surface-muted/40">
                      <td className="px-3 py-4"><input type="checkbox" aria-label={`Select ${s.name}`} checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} className="accent-foreground" /></td>
                      <td className="max-w-[340px] px-3 py-4">
                        {renaming?.id === s.id ? (
                          <form onSubmit={(e) => { e.preventDefault(); const n = renaming.name; setRenaming(null); act(() => updateScansAction([s.id], { name: n })); }} className="flex gap-1">
                            <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: s.id, name: e.target.value })} onBlur={() => setRenaming(null)} className="h-8 flex-1 rounded-md border border-border px-2 text-sm" />
                          </form>
                        ) : <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><Link href={`/rank-tracker/${s.id}`} className="font-semibold underline-offset-2 hover:underline">{s.name}</Link></div>}
                        <p className="mt-0.5 truncate text-xs text-secondary">{s.business.address ?? s.business.name}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          <Chip><Grid3x3 className="size-3" />{s.shape === "circle" ? "Circle" : s.shape === "area" ? "Area" : "Square"} {s.size}×{s.size}</Chip>
                          <Chip><Ruler className="size-3" />{fmtDist(s.radiusM * 2, s.unit as Unit)}</Chip>
                          {s.active !== s.points && <Chip>{s.active}/{s.points} points</Chip>}
                          {s.tags.map((t) => <Chip key={t}><Tag className="size-3" />{t}</Chip>)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-4">
                        <SourceBadge source={s.source} />
                        <p className="mt-1 text-[11px] text-muted">{s.source === "lbm" ? (s.syncedAt ? `Synced ${fmtDate(s.syncedAt)}` : "Imported") : "Scanned here"}</p>
                      </td>
                      {show("avg") && <td className="px-3 py-4"><div className="flex items-center gap-1.5"><RankPill value={agrOf(s, l)} /><Delta now={agrOf(s, l)} was={agrOf(s, p)} /></div><p className="mt-1 text-[11px] text-muted">{listName(s.main)}</p></td>}
                      {show("solv") && <td className="px-3 py-4 tabular-nums">{solvOf(s, l) != null ? `${solvOf(s, l)!.toFixed(0)}%` : <span className="text-faint">—</span>}</td>}
                      {show("pack") && <td className="px-3 py-4 tabular-nums">{s.lists.includes("pack") && packOf(l) != null ? <span>{packOf(l)!.toFixed(0)}% <Delta now={packOf(l)} was={packOf(p)} pct /></span> : <span className="text-faint">—</span>}</td>}
                      {show("trend") && <td className="px-3 py-4"><Spark values={s.history.slice(-12).map((h) => agrOf(s, h))} /></td>}
                      {show("keywords") && <td className="px-3 py-4 tabular-nums">{s.tracking}{s.tracking !== s.keywords && <span className="text-muted">/{s.keywords}</span>}</td>}
                      {show("schedule") && <td className="whitespace-nowrap px-3 py-4">{freqLabel(s.schedule?.freq)}{s.schedule?.freq !== "once" && s.schedule?.enabled === false && s.source !== "lbm" && <span className="ml-1 text-xs text-warn">paused</span>}</td>}
                      {show("last") && <td className="whitespace-nowrap px-3 py-4">{st && ["queued", "running"].includes(st) ? <RunProgress status={st} done={lv?.done ?? s.lastRun!.done} failed={lv?.failed ?? s.lastRun!.failed} total={lv?.total ?? s.lastRun!.total} /> : s.lastRun ? <div>{fmtDate(s.lastRun.at)}{s.lastRun.status !== "complete" && <div><RunProgress status={s.lastRun.status} done={s.lastRun.done} failed={s.lastRun.failed} total={s.lastRun.total} /></div>}</div> : <span className="text-faint">Not run yet</span>}
                        {s.lastStartError && <p className="mt-1 max-w-[260px] whitespace-normal text-xs text-warn" title={s.lastStartErrorAt ? `Since ${fmtDate(s.lastStartErrorAt, true)}` : undefined}>Didn&apos;t start: {s.lastStartError}</p>}</td>}
                      {show("next") && <td className="whitespace-nowrap px-3 py-4 text-secondary">{s.nextRunAt ? fmtDate(s.nextRunAt) : "—"}</td>}
                      <td className="px-2 py-3">
                        <Menu label={`Actions for ${s.name}`} className="grid size-8 place-items-center rounded-md hover:bg-surface-muted" trigger={<MoreHorizontal className="size-4" />}>
                          {(close) => <>
                            <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}`); }}>Open</MenuItem>
                            {canEdit && <>
                              {s.source === "lbm"
                                ? <MenuItem onClick={() => { close(); syncAll(s.id); }}><RefreshCw className="size-3.5" />Sync LBM report data</MenuItem>
                                : <MenuItem onClick={() => { close(); runScans([s.id]); }}><Play className="size-3.5" />Run now</MenuItem>}
                              <MenuItem onClick={() => { close(); setRenaming({ id: s.id, name: s.name }); }}><Pencil className="size-3.5" />Rename</MenuItem>
                              {s.source !== "lbm" && <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}/edit`); }}>Edit configuration</MenuItem>}
                              <MenuItem onClick={() => { close(); act(() => duplicateScanAction(s.id)); }}><Copy className="size-3.5" />Duplicate</MenuItem>
                              {s.schedule?.freq !== "once" && s.source !== "lbm" && <MenuItem onClick={() => { close(); act(() => updateScansAction([s.id], { schedule: { enabled: s.schedule?.enabled === false } })); }}><Pause className="size-3.5" />{s.schedule?.enabled === false ? "Resume schedule" : "Pause schedule"}</MenuItem>}
                            </>}
                            <MenuItem onClick={() => { close(); exportCsv(s); }}><Download className="size-3.5" />Export runs (CSV)</MenuItem>
                            {canEdit && <MenuItem danger onClick={() => { close(); setConfirmDelete([s.id]); }}><Trash2 className="size-3.5" />Delete</MenuItem>}
                          </>}
                        </Menu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!rows.length && <p className="p-6 text-center text-sm text-muted">No scans match these filters.</p>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-secondary">
          <span>Showing {rows.length ? page * PER + 1 : 0} to {Math.min(rows.length, page * PER + PER)} of {rows.length} results</span>
          <span className="flex items-center gap-1">Page {page + 1} of {pages}
            {([[ChevronsLeft, 0, "First page"], [ChevronLeft, page - 1, "Previous page"], [ChevronRight, page + 1, "Next page"], [ChevronsRight, pages - 1, "Last page"]] as const).map(([I, to, l], i) => (
              <button key={l} type="button" aria-label={l} className={cn("grid size-8 place-items-center rounded-md border border-border bg-surface text-secondary hover:bg-surface-muted disabled:opacity-40", i === 0 && "ml-2")} disabled={i < 2 ? page === 0 : page >= pages - 1} onClick={() => setPage(to)}><I className="size-4" /></button>
            ))}
          </span>
        </div>
        <SourceNote src="dfs" kind="calc" className="mt-0" />
      </>}
    </div>
  );
}

function TagForm({ onDone }: { onDone: (tags: string[], mode: "add" | "remove") => void }) {
  const [v, setV] = useState("");
  const tags = v.split(",").map((t) => t.trim()).filter(Boolean);
  return (
    <div className="w-64 space-y-2 p-3">
      <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="Tags, comma separated" className="h-9 w-full rounded-lg border border-border px-2 text-sm" />
      <div className="flex gap-2"><button type="button" disabled={!tags.length} onClick={() => onDone(tags, "add")} className="h-8 flex-1 rounded-lg bg-foreground text-xs font-medium text-surface disabled:opacity-40">Add</button><button type="button" disabled={!tags.length} onClick={() => onDone(tags, "remove")} className="h-8 flex-1 rounded-lg border border-border text-xs font-medium disabled:opacity-40">Remove</button></div>
    </div>
  );
}

function Groups({ groups, scans, canEdit, act, onOpen }: { groups: { id: string; name: string }[]; scans: ScanSummary[]; canEdit: boolean; act: (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => void; onOpen: (id: string) => void }) {
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  return (
    <div className="space-y-3">
      {canEdit && <form onSubmit={(e) => { e.preventDefault(); const n = name; setName(""); act(() => groupAction({ op: "create", name: n })); }} className="flex max-w-md gap-2"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="New group, e.g. Twinsburg location" className="h-9 flex-1 rounded-lg border border-border bg-surface px-3 text-sm" /><button className={btn} disabled={!name.trim()}><Plus className="size-4" />Create</button></form>}
      <div className="divide-y divide-hairline rounded-xl border border-border bg-surface">
        {!groups.length && <p className="p-6 text-sm text-muted">No groups yet. Group scans by location or client, then filter the list by group.</p>}
        {groups.map((g) => (
          <div key={g.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            {edit?.id === g.id ? <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); const n = edit.name; setEdit(null); act(() => groupAction({ op: "rename", id: g.id, name: n })); }}><input autoFocus value={edit.name} onChange={(e) => setEdit({ id: g.id, name: e.target.value })} className="h-8 flex-1 rounded-md border border-border px-2" /><button className="text-xs font-medium text-accent">Save</button></form>
              : <button type="button" onClick={() => onOpen(g.id)} className="flex-1 text-left font-medium hover:underline">{g.name}</button>}
            <span className="text-muted">{scans.filter((s) => s.groupId === g.id).length} scans</span>
            {canEdit && <><button type="button" onClick={() => setEdit({ id: g.id, name: g.name })} className="text-xs text-secondary hover:text-foreground">Rename</button><button type="button" onClick={() => act(() => groupAction({ op: "delete", id: g.id }))} className="text-xs text-negative">Delete</button></>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** A filter button (icon + label, then the chosen value) with a checklist of options. */
function Pick({ icon, label, value, onChange, options, empty, always }: { icon: React.ReactNode; label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[]; empty?: string; always?: boolean }) {
  const cur = options.find((o) => o[0] === value)?.[1];
  return (
    <Menu label={label} align="left" className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium hover:bg-surface-muted", cur && !always && "bg-surface-muted")}
      trigger={<>{icon}{always && cur ? cur : label}{cur && !always && <span className="max-w-32 truncate font-normal text-secondary">: {cur}</span>}<ChevronDown className="size-3 text-muted" /></>}>
      {(close) => <div className="max-h-72 overflow-y-auto">
        {!always && <MenuItem onClick={() => { close(); onChange(""); }}><span className="w-4">{!value && <Check className="size-3.5" />}</span>Any</MenuItem>}
        {!options.length && empty && <p className="px-3 py-2 text-xs text-muted">{empty}</p>}
        {options.map(([v, l]) => <MenuItem key={v} onClick={() => { close(); onChange(v); }}><span className="w-4">{value === v && <Check className="size-3.5" />}</span>{l}</MenuItem>)}
      </div>}
    </Menu>
  );
}

/** Where a report's rankings come from: our own searches or a Local Brand Manager import. */
export function SourceBadge({ source }: { source: "dfs" | "lbm" }) {
  return source === "lbm"
    ? <span title="Imported from Local Brand Manager (read-only: sync to bring in new scans)" className="inline-flex shrink-0 items-center rounded-full border border-[#7c3aed]/25 bg-[#7c3aed]/10 px-2 py-0.5 text-[11px] font-medium text-[#6d28d9]">Local Brand Manager</span>
    : <span title="Scanned by SEO Insights (DataForSEO searches)" className="inline-flex shrink-0 items-center rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">SEO Insights</span>;
}

const listName = (l: List) => LISTS.find((x) => x.id === l)?.label ?? l;
