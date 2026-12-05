"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { Columns3, Copy, Download, FolderInput, LayoutGrid, MoreHorizontal, Pause, Pencil, Play, Plus, Search, Tag, Table2, Trash2, X } from "lucide-react";
import { bulkRunAction, deleteScansAction, duplicateScanAction, groupAction, progressAction, runAction, updateScansAction, type Progress } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote } from "@/components/dashboard/source";
import type { ScanSummary } from "@/lib/rank-tracker/load";
import { fmtDist, freqLabel, type List, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { Chip, Delta, downloadCsv, fmtDate, Menu, MenuItem, RankPill, RunProgress, Spark } from "./ui";

type Col = "maps" | "pack" | "finder" | "solv" | "trend" | "keywords" | "schedule" | "last" | "next";
const COLS: { id: Col; label: string }[] = [
  { id: "maps", label: "Maps avg" }, { id: "pack", label: "In the pack" }, { id: "finder", label: "Finder avg" }, { id: "solv", label: "SoLV" },
  { id: "trend", label: "Last runs" }, { id: "keywords", label: "Keywords" }, { id: "schedule", label: "Schedule" }, { id: "last", label: "Last run" }, { id: "next", label: "Next run" },
];
const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-40";
const chipBtn = (on: boolean) => cn("inline-flex h-8 items-center rounded-md px-2.5 text-[13px] font-medium", on ? "bg-surface-muted text-foreground ring-1 ring-border" : "text-secondary hover:bg-surface-muted");

export function ScanList({ scans: initial, groups, canEdit, ready }: { scans: ScanSummary[]; groups: { id: string; name: string }[]; canEdit: boolean; ready: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<"reports" | "groups">("reports");
  const [q, setQ] = useState("");
  const [list, setList] = useState<List | "all">("all");
  const [tag, setTag] = useState("");
  const [group, setGroup] = useState("");
  const [sched, setSched] = useState("");
  const [status, setStatus] = useState("");
  const [dropped, setDropped] = useState(false);
  const [sort, setSort] = useState<"last" | "name" | "maps">("last");
  const [view, setView] = useState<"table" | "cards">("table");
  const [hidden, setHidden] = useState<Col[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [live, setLive] = useState<Record<string, Progress>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [confirmRun, setConfirmRun] = useState<{ ids: string[]; estimate: number; searches: number } | null>(null);
  const [page, setPage] = useState(0);
  const PER = 25;

  const scans = initial;
  const running = scans.filter((s) => s.lastRun && ["queued", "running"].includes(s.lastRun.status)).map((s) => s.id);
  const runningKey = running.join(",");
  // poll open runs (this also moves them on: posts and collects searches)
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
  const last = (s: ScanSummary) => s.history[s.history.length - 1] ?? null;
  const prev = (s: ScanSummary) => s.history[s.history.length - 2] ?? null;
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    let r = scans.filter((s) => (!t || [s.name, s.business.name, s.business.address ?? "", ...s.tags].join(" ").toLowerCase().includes(t))
      && (list === "all" || s.lists.includes(list)) && (!tag || s.tags.includes(tag)) && (!group || s.groupId === group)
      && (!sched || (sched === "paused" ? s.schedule?.freq !== "once" && s.schedule?.enabled === false : (s.schedule?.freq ?? "once") === sched))
      && (!status || (status === "never" ? !s.lastRun : s.lastRun?.status === status || (status === "running" && s.lastRun?.status === "queued")))
      && (!dropped || ((last(s)?.maps ?? 0) > (prev(s)?.maps ?? Infinity))));
    r = [...r].sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "maps" ? (last(a)?.maps ?? 99) - (last(b)?.maps ?? 99) : (b.lastRun?.at ?? b.createdAt).localeCompare(a.lastRun?.at ?? a.createdAt));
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
  function runScans(ids: string[], confirmed = false) {
    setMsg(null);
    start(async () => {
      const r = ids.length === 1 ? await runAction(ids[0], { confirmed }) : await bulkRunAction(ids, confirmed);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      if (r.confirm) return setConfirmRun({ ids, ...r.confirm });
      setMsg({ ok: true, text: r.message }); router.refresh();
    });
  }
  const exportCsv = (s: ScanSummary) => downloadCsv(`${s.name}-runs`, [["Run date", "Maps avg (AGR)", "Local Pack SoLV %", "Local Finder avg", "Maps SoLV %"], ...s.history.map((h) => [h.at, h.maps, h.pack, h.finder, h.solv])]);

  if (!ready) {
    return <div className="rounded-xl border border-warn bg-warn-soft p-5 text-sm"><p className="font-semibold">Rank Tracker storage isn&apos;t set up yet.</p><p className="mt-1 text-secondary">Apply the migration <code>supabase/migrations/20261205000042_rank_tracker.sql</code> in Supabase (SQL editor), then reload this page.</p></div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-surface-muted p-1">
          {(["reports", "groups"] as const).map((t) => <button key={t} type="button" onClick={() => setTab(t)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", tab === t ? "bg-surface shadow-sm" : "text-secondary")}>{t === "reports" ? <>Reports <span className="ml-1 text-muted">{scans.length}</span></> : <>Groups <span className="ml-1 text-muted">{groups.length}</span></>}</button>)}
        </div>
        {canEdit && <Link href="/rank-tracker/new" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-sm font-medium text-surface hover:opacity-90"><Plus className="size-4" /> New scan</Link>}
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
          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5">
              <button type="button" className={chipBtn(view === "table")} onClick={() => setView("table")}><Table2 className="mr-1 size-3.5" />Table</button>
              <button type="button" className={chipBtn(view === "cards")} onClick={() => setView("cards")}><LayoutGrid className="mr-1 size-3.5" />Cards</button>
            </div>
            <Menu label="Columns" className={btn} trigger={<><Columns3 className="size-4" /> View</>}>
              {() => COLS.map((c) => <label key={c.id} className="flex items-center gap-2 px-3 py-1.5 text-sm"><input type="checkbox" checked={show(c.id)} onChange={() => setHidden(show(c.id) ? [...hidden, c.id] : hidden.filter((x) => x !== c.id))} className="accent-foreground" />{c.label}</label>)}
            </Menu>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select value={sched} onChange={(e) => setSched(e.target.value)} className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px]" aria-label="Schedule"><option value="">Schedule: any</option><option value="once">One time</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="twice_monthly">Twice per month</option><option value="monthly">Monthly</option><option value="custom">Every N days</option><option value="paused">Paused</option></select>
          <select value={tag} onChange={(e) => setTag(e.target.value)} className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px]" aria-label="Tag"><option value="">Tags: any</option>{allTags.map((t) => <option key={t}>{t}</option>)}</select>
          <select value={group} onChange={(e) => setGroup(e.target.value)} className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px]" aria-label="Group"><option value="">Groups: any</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 rounded-lg border border-border bg-surface px-2 text-[13px]" aria-label="Status"><option value="">Status: any</option><option value="running">Running</option><option value="complete">Complete</option><option value="partial">Partly complete</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option><option value="never">Never run</option></select>
          <label className="inline-flex items-center gap-2 text-[13px] text-secondary"><input type="checkbox" checked={dropped} onChange={(e) => setDropped(e.target.checked)} className="accent-foreground" /> Dropped since last run</label>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="ml-auto h-8 rounded-lg border border-border bg-surface px-2 text-[13px]" aria-label="Sort"><option value="last">Sort: last run</option><option value="name">Sort: name</option><option value="maps">Sort: best Maps avg</option></select>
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
                <p className="truncate font-semibold">{s.name}</p><p className="truncate text-xs text-muted">{s.business.address}</p>
                <div className="mt-3 flex items-center gap-3"><RankPill value={l?.maps ?? null} /><Delta now={l?.maps ?? null} was={p?.maps ?? null} /><Spark values={s.history.slice(-12).map((h) => h.maps)} className="ml-auto" /></div>
                <div className="mt-3 text-xs text-secondary">{lv || s.lastRun ? <RunProgress status={lv?.status ?? s.lastRun!.status} done={lv?.done ?? s.lastRun!.done} failed={lv?.failed ?? s.lastRun!.failed} total={lv?.total ?? s.lastRun!.total} /> : "Never run"}</div>
              </Link>
            ); })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-surface">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="border-b border-border text-left text-xs text-muted">
                <tr>
                  <th className="w-10 px-3 py-2.5"><input type="checkbox" aria-label="Select all" checked={shown.length > 0 && shown.every((s) => sel.includes(s.id))} onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...shown.map((s) => s.id)])] : sel.filter((id) => !shown.some((s) => s.id === id)))} className="accent-foreground" /></th>
                  <th className="px-3 py-2.5 font-medium">Report</th>
                  {COLS.filter((c) => show(c.id)).map((c) => <th key={c.id} className="whitespace-nowrap px-3 py-2.5 font-medium">{c.label}</th>)}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {shown.map((s) => {
                  const l = last(s), p = prev(s), lv = live[s.id];
                  const st = lv?.status ?? s.lastRun?.status;
                  return (
                    <tr key={s.id} className="align-top hover:bg-surface-muted/40">
                      <td className="px-3 py-3"><input type="checkbox" aria-label={`Select ${s.name}`} checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} className="accent-foreground" /></td>
                      <td className="max-w-[320px] px-3 py-3">
                        {renaming?.id === s.id ? (
                          <form onSubmit={(e) => { e.preventDefault(); const n = renaming.name; setRenaming(null); act(() => updateScansAction([s.id], { name: n })); }} className="flex gap-1">
                            <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: s.id, name: e.target.value })} onBlur={() => setRenaming(null)} className="h-8 flex-1 rounded-md border border-border px-2 text-sm" />
                          </form>
                        ) : <Link href={`/rank-tracker/${s.id}`} className="font-semibold hover:underline">{s.name}</Link>}
                        <p className="truncate text-xs text-muted">{s.business.address ?? s.business.name}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          <Chip>{s.shape === "circle" ? "Circle" : s.shape === "area" ? "Area" : "Square"} {s.size}×{s.size}</Chip>
                          <Chip>{fmtDist(s.radiusM * 2, s.unit as Unit)}</Chip>
                          {s.active !== s.points && <Chip>{s.active}/{s.points} points</Chip>}
                          {s.tags.map((t) => <Chip key={t} className="bg-surface-muted">{t}</Chip>)}
                        </div>
                      </td>
                      {show("maps") && <td className="px-3 py-3"><div className="flex items-center gap-1.5"><RankPill value={l?.maps ?? null} /><Delta now={l?.maps ?? null} was={p?.maps ?? null} /></div></td>}
                      {show("pack") && <td className="px-3 py-3 tabular-nums">{s.lists.includes("pack") && l?.pack != null ? <span>{l.pack.toFixed(0)}% <Delta now={l.pack} was={p?.pack ?? null} pct /></span> : <span className="text-faint">—</span>}</td>}
                      {show("finder") && <td className="px-3 py-3">{s.lists.includes("finder") ? <div className="flex items-center gap-1.5"><RankPill value={l?.finder ?? null} /><Delta now={l?.finder ?? null} was={p?.finder ?? null} /></div> : <span className="text-faint">—</span>}</td>}
                      {show("solv") && <td className="px-3 py-3 tabular-nums">{l?.solv != null ? `${l.solv.toFixed(0)}%` : <span className="text-faint">—</span>}</td>}
                      {show("trend") && <td className="px-3 py-3"><Spark values={s.history.slice(-12).map((h) => h.maps)} /></td>}
                      {show("keywords") && <td className="px-3 py-3 tabular-nums">{s.tracking}{s.tracking !== s.keywords && <span className="text-muted">/{s.keywords}</span>}</td>}
                      {show("schedule") && <td className="whitespace-nowrap px-3 py-3">{freqLabel(s.schedule?.freq)}{s.schedule?.freq !== "once" && s.schedule?.enabled === false && <span className="ml-1 text-xs text-warn">paused</span>}</td>}
                      {show("last") && <td className="whitespace-nowrap px-3 py-3">{st && ["queued", "running"].includes(st) ? <RunProgress status={st} done={lv?.done ?? s.lastRun!.done} failed={lv?.failed ?? s.lastRun!.failed} total={lv?.total ?? s.lastRun!.total} /> : s.lastRun ? <div>{fmtDate(s.lastRun.at)}{s.lastRun.status !== "complete" && <div><RunProgress status={s.lastRun.status} done={s.lastRun.done} failed={s.lastRun.failed} total={s.lastRun.total} /></div>}</div> : <span className="text-faint">Not run yet</span>}</td>}
                      {show("next") && <td className="whitespace-nowrap px-3 py-3 text-secondary">{s.nextRunAt ? fmtDate(s.nextRunAt) : "—"}</td>}
                      <td className="px-2 py-3">
                        <Menu label={`Actions for ${s.name}`} className="grid size-8 place-items-center rounded-md hover:bg-surface-muted" trigger={<MoreHorizontal className="size-4" />}>
                          {(close) => <>
                            <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}`); }}>Open</MenuItem>
                            {canEdit && <>
                              <MenuItem onClick={() => { close(); runScans([s.id]); }}><Play className="size-3.5" />Run now</MenuItem>
                              <MenuItem onClick={() => { close(); setRenaming({ id: s.id, name: s.name }); }}><Pencil className="size-3.5" />Rename</MenuItem>
                              <MenuItem onClick={() => { close(); router.push(`/rank-tracker/${s.id}/edit`); }}>Edit configuration</MenuItem>
                              <MenuItem onClick={() => { close(); act(() => duplicateScanAction(s.id)); }}><Copy className="size-3.5" />Duplicate</MenuItem>
                              {s.schedule?.freq !== "once" && <MenuItem onClick={() => { close(); act(() => updateScansAction([s.id], { schedule: { enabled: s.schedule?.enabled === false } })); }}><Pause className="size-3.5" />{s.schedule?.enabled === false ? "Resume schedule" : "Pause schedule"}</MenuItem>}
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
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>Showing {rows.length ? page * PER + 1 : 0} to {Math.min(rows.length, page * PER + PER)} of {rows.length} results</span>
          <span className="flex items-center gap-2">Page {page + 1} of {pages}
            <button type="button" className="h-7 rounded border border-border px-2 disabled:opacity-40" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button>
            <button type="button" className="h-7 rounded border border-border px-2 disabled:opacity-40" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</button>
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
