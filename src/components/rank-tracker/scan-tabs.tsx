"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Columns2, Download, FileDown, Flag, Globe, LayoutGrid, MoreHorizontal, Plus, Search, Settings2, TrendingUp } from "lucide-react";
import { competitorsAction, deleteRunsAction, retryErrorsAction, runNoteAction, updateKeywordsAction, type Competitor, type Spot } from "@/app/(dashboard)/rank-tracker/actions";
import { SourceNote } from "@/components/dashboard/source";
import type { ResultInfo } from "@/lib/rank-tracker/load";
import { dotColor, dotText, fmtDist, LISTS, mapsHereUrl, pointDelta, runZoom, searchHereUrl, type Unit } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { gridPng, LineChart } from "./charts";
import { PointMap } from "./point-map";
import { ConfigurePanel, ExportPreview, isProgress, KeywordChooser, PROGRESS_DEFAULT, ProgressView, type ProgressCfg } from "./progress";
import type { ViewCtx } from "./scan-view";
import { Chip, Delta, downloadCsv, Menu, MenuItem, RankPill, Spark, useDates } from "./ui";

const card = "rounded-xl border border-border bg-surface p-4";
const h3 = "text-sm font-semibold";

/* ------------------------------------------------------------------ Overview */
export function OverviewTab({ c }: { c: ViewCtx }) {
  const { fmtShort } = useDates();
  const cur = c.res(c.run?.id), prev = c.res(c.cmp?.id);
  const [rivals, setRivals] = useState<Competitor[] | null>(null);
  useEffect(() => {
    if (!c.run || !c.kwId) return;
    let alive = true;
    competitorsAction(c.run.id, c.kwId, c.list).then((r) => alive && r.ok && setRivals(r.rows));
    return () => { alive = false; };
  }, [c.run, c.kwId, c.list]);
  if (!cur || !c.run) return <p className="text-sm text-muted">No results for this keyword yet. Run the scan to see the overview.</p>;
  const series = [...c.doneRuns].reverse();
  const hist = series.map((r) => c.res(r.id)).filter(Boolean) as ResultInfo[];
  const labels = series.filter((r) => c.res(r.id)).map((r) => fmtShort(r.at));
  const d = c.cmp ? pointDelta(c.cmp.config.points, prev?.ranks ?? [], c.run.config.points, cur.ranks) : null;
  const up = d?.filter((x) => x != null && x > 0).length ?? null, down = d?.filter((x) => x != null && x < 0).length ?? null;
  const n = cur.searched || 1;
  const kpis: [string, string, number | null, number | null, boolean, string][] = [
    ["Average grid rank (AGR)", cur.agr?.toFixed(2) ?? "—", cur.agr, prev?.agr ?? null, false, "Average position at the points where the business is in the top 20. Lower is better."],
    ["Average total grid rank (ATGR)", cur.atgr?.toFixed(2) ?? "—", cur.atgr, prev?.atgr ?? null, false, "Average over every searched point; a point where it isn't in the top 20 counts as 21."],
    ["Share of local voice", `${cur.solv?.toFixed(0) ?? 0}%`, cur.solv, prev?.solv ?? null, true, "Share of searched points where the business is in the top 3."],
    ["In top 3", `${cur.top3} / ${cur.searched}`, cur.top3, prev?.top3 ?? null, true, "Points ranking 1-3"],
    ["In top 10", String(cur.top10), cur.top10, prev?.top10 ?? null, true, "Points ranking 1-10"],
    ["In top 20", String(cur.top20), cur.top20, prev?.top20 ?? null, true, "Points ranking 1-20"],
    ["Not in top 20", String(cur.searched - cur.top20), cur.searched - cur.top20, prev ? prev.searched - prev.top20 : null, false, "Searched points where the business isn't in the top 20 results"],
  ];
  const band = [["1–3", cur.top3, prev?.top3, "#22c55e"], ["4–10", cur.top10 - cur.top3, prev ? prev.top10 - prev.top3 : undefined, "#eab308"], ["11–20", cur.top20 - cur.top10, prev ? prev.top20 - prev.top10 : undefined, "#ef4444"], ["Not in top 20", cur.searched - cur.top20, prev ? prev.searched - prev.top20 : undefined, "#475569"]] as const;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.slice(0, 4).map(([l, v, now, was, higher, tip]) => (
          <div key={l} className={card} title={tip}>
            <p className="text-xs text-muted">{l}</p>
            <div className="mt-1 flex items-end justify-between gap-2"><p className="text-2xl font-semibold tabular-nums">{v}</p><Spark values={hist.map((h) => l.startsWith("Average grid") ? h.agr : l.startsWith("Average total") ? h.atgr : l.startsWith("Share") ? h.solv : h.top3)} invert={!higher} /></div>
            <Delta now={now} was={was} pct={higher && l.startsWith("Share")} />
            <SourceNote src="dfs" kind="calc" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className={card}>
          <p className={h3}>{cur.searched} spots by rank{c.cmp && <span className="font-normal text-muted"> · vs {fmtShort(c.cmp.at)}</span>}</p>
          <div className="mt-3 flex h-3 overflow-hidden rounded-full">{band.map(([l, v, , col]) => <span key={l} style={{ width: `${(v / n) * 100}%`, background: col }} />)}</div>
          <ul className="mt-3 space-y-1.5 text-sm">
            {band.map(([l, v, was, col]) => <li key={l} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: col }} /><span className="flex-1">{l}</span><b className="tabular-nums">{v}</b>{was != null && <span className={cn("w-10 text-right text-xs tabular-nums", v - was === 0 ? "text-muted" : (l === "Not in top 20" || l === "11–20" ? v < was : v > was) ? "text-positive" : "text-negative")}>{v - was > 0 ? "+" : ""}{v - was}</span>}</li>)}
          </ul>
          {up != null && <p className="mt-3 border-t border-hairline pt-2 text-xs text-secondary"><b className="text-positive">{up}</b> points improved, <b className="text-negative">{down}</b> declined vs {fmtShort(c.cmp!.at)}</p>}
          {c.cmp && d == null && <p className="mt-3 border-t border-hairline pt-2 text-xs text-muted">The compared run used a different grid, so points can&apos;t be compared one by one.</p>}
          <SourceNote src="dfs" kind="calc" />
        </div>
        <div className={card}>
          <p className={h3}>Who beats you here</p>
          {!rivals ? <p className="mt-3 text-sm text-muted">Loading…</p> : (
            <ol className="mt-2 divide-y divide-hairline text-sm">
              {rivals.slice(0, 8).map((r, i) => <li key={r.key} className={cn("flex items-center gap-2 py-1.5", r.isYou && "font-semibold")}><span className="w-4 text-xs text-muted">{i + 1}</span><span className="min-w-0 flex-1 truncate">{r.name}{r.isYou && " (you)"}</span><RankPill value={r.agr} /><span className="w-10 text-right text-xs tabular-nums text-secondary">{r.solv.toFixed(0)}%</span></li>)}
            </ol>
          )}
          <button type="button" onClick={() => c.setTab("competitors")} className="mt-2 text-xs font-medium text-accent">All competitors →</button>
          <SourceNote src="dfs" kind="calc" />
        </div>
        <div className={card}>
          <p className={h3}>Average rank over the runs</p>
          <LineChart series={[{ name: "AGR", color: "#2563eb", values: hist.map((h) => h.agr) }, { name: "ATGR", color: "#94a3b8", values: hist.map((h) => h.atgr) }]} labels={labels} invert height={190} />
          <SourceNote src="dfs" kind="calc" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className={card}>
          <p className={h3}>Share of local voice and top-3 / 10 / 20 over the runs</p>
          <LineChart series={[{ name: "SoLV", color: "#16a34a", values: hist.map((h) => h.solv) }, { name: "Top 10 %", color: "#eab308", values: hist.map((h) => (h.searched ? (h.top10 / h.searched) * 100 : null)) }, { name: "Top 20 %", color: "#f97316", values: hist.map((h) => (h.searched ? (h.top20 / h.searched) * 100 : null)) }]} labels={labels} unit="%" max={100} height={190} />
          <SourceNote src="dfs" kind="calc" />
        </div>
        <div className={card}>
          <p className={h3}>Keyword trends ({LISTS.find((l) => l.id === c.list)!.label}, AGR)</p>
          <ul className="mt-2 max-h-[220px] divide-y divide-hairline overflow-y-auto text-sm">
            {c.d.keywords.map((k) => {
              const rs = [...c.doneRuns].reverse().map((r) => c.res(r.id, k.id)).filter(Boolean) as ResultInfo[];
              const last = rs[rs.length - 1], before = rs[rs.length - 2];
              return <li key={k.id} className="flex items-center gap-2 py-1.5"><button type="button" onClick={() => c.setKw(k.id)} className="min-w-0 flex-1 truncate text-left hover:underline">{k.keyword}</button><Spark values={rs.map((r) => r.agr)} /><RankPill value={last?.agr ?? null} /><Delta now={last?.agr ?? null} was={before?.agr ?? null} className="w-10" /></li>;
            })}
          </ul>
          <SourceNote src="dfs" kind="calc" />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Competitors */
export function CompetitorsTab({ c }: { c: ViewCtx }) {
  const key = `${c.run?.id}|${c.kwId}|${c.list}`;
  const [got, setGot] = useState<{ key: string; rows: Competitor[] | null; err: string | null }>({ key: "", rows: null, err: null });
  const rows = got.key === key ? got.rows : null, err = got.key === key ? got.err : null;
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"atgr" | "agr" | "solv" | "reviews" | "rating" | "distance">("atgr");
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!c.run || !c.kwId) return;
    let alive = true;
    competitorsAction(c.run.id, c.kwId, c.list).then((r) => { if (alive) setGot(r.ok ? { key, rows: r.rows, err: null } : { key, rows: null, err: r.error }); });
    return () => { alive = false; };
  }, [c.run, c.kwId, c.list, key]);
  const shown = useMemo(() => (rows ?? []).filter((r) => [r.name, r.address ?? "", r.category ?? ""].join(" ").toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => sort === "atgr" ? a.atgr - b.atgr : sort === "agr" ? (a.agr ?? 99) - (b.agr ?? 99) : sort === "solv" ? b.solv - a.solv : sort === "reviews" ? (b.reviews ?? 0) - (a.reviews ?? 0) : sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) : (a.distanceM ?? 1e9) - (b.distanceM ?? 1e9)), [rows, q, sort]);
  if (!c.run) return <p className="text-sm text-muted">No results yet.</p>;
  if (err) return <p className="text-sm text-negative">{err}</p>;
  if (!rows) return <p className="text-sm text-muted">Loading the businesses found in this run…</p>;
  const unit = (c.d.scan.unit as Unit) ?? "mi";
  const PER = 20, view = shown.slice(page * PER, page * PER + PER);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-secondary">The businesses ranked for this keyword in this run, by their average over every point. Click one to show its grid on the map.</p>
        <div className="relative ml-auto"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Search" className="h-9 w-56 rounded-lg border border-border pl-8 pr-2 text-sm" /></div>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Sort"><option value="atgr">Sort: avg rank (all points)</option><option value="agr">Sort: avg where found</option><option value="solv">Sort: SoLV</option><option value="reviews">Sort: reviews</option><option value="rating">Sort: rating</option><option value="distance">Sort: distance</option></select>
        <button type="button" onClick={() => downloadCsv(`competitors-${c.run!.at.slice(0, 10)}`, [["Business", "Address", "Rating", "Reviews", "Avg rank where found (AGR)", "Avg rank all points (ATGR)", "SoLV %", "Points found", "Distance (m)", "Category", "Phone", "Hours now", "Website"], ...shown.map((r) => [r.name, r.address, r.rating, r.reviews, r.agr, r.atgr, r.solv, r.points, r.distanceM, r.category, r.phone, r.hours, r.domain])])} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><Download className="size-4" />Export CSV</button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted"><tr>{["#", "Business", "Rating", "Avg rank", "ATGR", "SoLV", "Coverage", "Distance", "Category", "Hours"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-hairline">
            {view.map((r, i) => (
              <tr key={r.key} onClick={() => c.setShowing({ name: r.name, ranks: r.ranks })} className={cn("cursor-pointer hover:bg-surface-muted/50", r.isYou && "bg-[#2563eb]/[0.04]")}>
                <td className="px-3 py-2.5 text-xs text-muted">{page * PER + i + 1}</td>
                <td className="max-w-[300px] px-3 py-2.5"><p className="font-medium">{r.name}{r.isYou && <span className="ml-1 text-xs text-[#2563eb]">(you)</span>}{r.url && <a href={r.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="ml-1 inline-block align-[-2px] text-muted" aria-label="Website"><Globe className="size-3.5" /></a>}</p><p className="truncate text-xs text-muted">{r.address}</p></td>
                <td className="whitespace-nowrap px-3 py-2.5">{r.rating != null ? <>★ {r.rating.toFixed(1)} <span className="text-xs text-muted">({r.reviews ?? 0})</span></> : "—"}</td>
                <td className="px-3 py-2.5"><RankPill value={r.agr} /></td>
                <td className="px-3 py-2.5 tabular-nums">{r.atgr.toFixed(1)}</td>
                <td className="px-3 py-2.5 tabular-nums">{r.solv.toFixed(1)}%</td>
                <td className="px-3 py-2.5 tabular-nums">{r.points} pts</td>
                <td className="whitespace-nowrap px-3 py-2.5">{r.isYou ? "You" : r.distanceM != null ? fmtDist(r.distanceM, unit) : "—"}</td>
                <td className="px-3 py-2.5 text-xs">{r.category ?? "—"}</td>
                <td className="px-3 py-2.5 text-xs capitalize">{r.hours ? (r.hours === "close" ? "closed" : r.hours.replace(/_/g, " ")) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted"><span>Showing {shown.length ? page * PER + 1 : 0} to {Math.min(shown.length, page * PER + PER)} of {shown.length}</span>
        <span className="flex gap-1"><button type="button" disabled={!page} onClick={() => setPage(page - 1)} className="h-7 rounded border border-border px-2 disabled:opacity-40">‹</button><button type="button" disabled={(page + 1) * PER >= shown.length} onClick={() => setPage(page + 1)} className="h-7 rounded border border-border px-2 disabled:opacity-40">›</button></span></div>
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}

/* ------------------------------------------------------------------ Keywords */
export function KeywordsTab({ c, runKeyword, runKeywords, addKeywords }: { c: ViewCtx; runKeyword: (id: string) => void; runKeywords: (ids: string[]) => void; addKeywords: (text: string, tags: string[]) => Promise<boolean> }) {
  const { fmtDate } = useDates();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | "on" | "paused">("");
  const [tag, setTag] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");
  const [tagFor, setTagFor] = useState<string[] | null>(null);
  const [tagText, setTagText] = useState("");
  const [confirmDel, setConfirmDel] = useState<string[] | null>(null);
  const [renameFor, setRenameFor] = useState<{ id: string; text: string } | null>(null);
  const allTags = [...new Set(c.d.keywords.flatMap((k) => k.tags))].sort();
  const latest = (kwId: string, list: "maps" | "pack" | "finder") => { for (const r of c.doneRuns.length ? c.d.runs : []) { const x = c.res(r.id, kwId, list); if (x) return { x, at: r.at, id: r.id }; } return null; };
  const rows = c.d.keywords.filter((k) => k.keyword.toLowerCase().includes(q.toLowerCase()) && (!status || (status === "on" ? k.tracking : !k.tracking)) && (!tag || k.tags.includes(tag)));
  const ed = c.canEdit;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-9 w-56 rounded-lg border border-border pl-8 pr-2 text-sm" /></div>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Status"><option value="">Status: all</option><option value="on">Tracking</option><option value="paused">Paused</option></select>
        <select value={tag} onChange={(e) => setTag(e.target.value)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Tag"><option value="">Tags: all</option>{allTags.map((t) => <option key={t}>{t}</option>)}</select>
        {ed && <button type="button" onClick={() => setAdding(!adding)} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-surface"><Plus className="size-4" />Add keywords</button>}
      </div>
      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); const t = text, tg = tags; addKeywords(t, tg.split(",").map((x) => x.trim()).filter(Boolean)).then((ok) => { if (ok) { setText(""); setAdding(false); } }); }} className="grid gap-2 rounded-lg border border-border bg-surface-sunken p-3 md:grid-cols-[1fr_240px_auto]">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="One keyword per line (bulk paste works). New keywords run right away." className="rounded-lg border border-border bg-surface p-2 text-sm" />
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags (comma separated)" className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" />
          <button className="h-9 rounded-lg bg-foreground px-3 text-sm font-medium text-surface" disabled={!text.trim() || c.busy}>Add</button>
        </form>
      )}
      {sel.length > 0 && ed && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm">
          <b>{sel.length} selected</b>
          <button type="button" className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface" onClick={() => runKeywords(sel)}>Run selected now</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => c.act(() => updateKeywordsAction(sel, { tracking: true }))}>Resume tracking</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => c.act(() => updateKeywordsAction(sel, { tracking: false }))}>Pause</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => { setTagFor(sel); setTagText(""); }}>Tag</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-negative" onClick={() => setConfirmDel(sel)}>Delete</button>
        </div>
      )}
      {tagFor && (
        <form onSubmit={(e) => { e.preventDefault(); const ids = tagFor; setTagFor(null); c.act(() => updateKeywordsAction(ids, { tags: tagText.split(",").map((x) => x.trim()).filter(Boolean), tagMode: "set" })); }} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-sm">
          <span>Tags for {tagFor.length} keyword{tagFor.length === 1 ? "" : "s"}:</span><input autoFocus value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="Money KWs, Near me" className="h-8 flex-1 rounded-md border border-border px-2" /><button className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface">Save tags</button><button type="button" onClick={() => setTagFor(null)} className="text-xs text-secondary">Cancel</button>
        </form>
      )}
      {renameFor && (
        <form onSubmit={(e) => { e.preventDefault(); const r = renameFor; setRenameFor(null); c.act(() => updateKeywordsAction([r.id], { keyword: r.text })); }} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-sm">
          <span>Rename keyword:</span>
          <input autoFocus value={renameFor.text} onChange={(e) => setRenameFor({ ...renameFor, text: e.target.value })} maxLength={200} className="h-8 min-w-48 flex-1 rounded-md border border-border px-2" aria-label="New keyword text" />
          <button className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface">Save</button>
          <button type="button" onClick={() => setRenameFor(null)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
          <span className="w-full text-xs text-muted">New runs search the new text. Past runs keep the results of the old text.</span>
        </form>
      )}
      {confirmDel && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-negative/40 bg-negative-soft px-3 py-2 text-sm">
          <span>Delete {confirmDel.length} keyword{confirmDel.length === 1 ? "" : "s"}? Their past results stay in the run history and reports; to only stop searching them, pause instead.</span>
          <button type="button" className="h-8 rounded-lg bg-negative px-3 text-xs font-medium text-white" onClick={() => { const ids = confirmDel; setConfirmDel(null); setSel([]); c.act(() => updateKeywordsAction(ids, { delete: true })); }}>Delete</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium" onClick={() => setConfirmDel(null)}>Cancel</button>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted"><tr>
            <th className="w-9 px-3 py-2"><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && rows.every((k) => sel.includes(k.id))} onChange={(e) => setSel(e.target.checked ? rows.map((k) => k.id) : [])} className="accent-foreground" /></th>
            {["Keyword", "Maps avg", "Local Pack", "Finder avg", "ATGR", "SoLV", "Last runs", "Last run", "Tracking", ""].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-hairline">
            {rows.map((k) => {
              const mp = latest(k.id, "maps"), pk = latest(k.id, "pack"), fd = latest(k.id, "finder");
              const runs = [...c.d.runs].reverse().map((r) => c.res(r.id, k.id, "maps")).filter(Boolean) as ResultInfo[];
              const before = runs[runs.length - 2];
              return (
                <tr key={k.id} className={cn("hover:bg-surface-muted/40", c.kwId === k.id && "bg-[#2563eb]/[0.04]")}>
                  <td className="px-3 py-2.5"><input type="checkbox" aria-label={`Select ${k.keyword}`} checked={sel.includes(k.id)} onChange={(e) => setSel(e.target.checked ? [...sel, k.id] : sel.filter((x) => x !== k.id))} className="accent-foreground" /></td>
                  <td className="max-w-[280px] px-3 py-2.5"><button type="button" onClick={() => c.setKw(k.id)} className="text-left font-medium hover:underline">{k.keyword}</button>{!k.tracking && <span className="ml-1.5 rounded bg-warn-soft px-1.5 text-[10px] font-medium text-warn">Paused</span>}<div className="mt-1 flex flex-wrap gap-1">{k.tags.map((t) => <Chip key={t}>{t}</Chip>)}</div></td>
                  <td className="px-3 py-2.5"><span className="inline-flex items-center gap-1"><RankPill value={mp?.x.agr ?? null} /><Delta now={mp?.x.agr ?? null} was={before?.agr ?? null} /></span></td>
                  <td className="px-3 py-2.5 tabular-nums">{pk ? `${pk.x.solv?.toFixed(0) ?? 0}% in pack` : <span className="text-faint">—</span>}</td>
                  <td className="px-3 py-2.5"><RankPill value={fd?.x.agr ?? null} /></td>
                  <td className="px-3 py-2.5 tabular-nums">{mp?.x.atgr?.toFixed(1) ?? "—"}</td>
                  <td className="px-3 py-2.5 tabular-nums">{mp?.x.solv != null ? `${mp.x.solv.toFixed(0)}%` : "—"}</td>
                  <td className="px-3 py-2.5"><Spark values={runs.slice(-12).map((r) => r.agr)} /></td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-secondary">{mp ? fmtDate(mp.at) : "—"}</td>
                  <td className="px-3 py-2.5">
                    <button type="button" role="switch" aria-checked={k.tracking} aria-label={`Tracking ${k.keyword}`} disabled={!ed} onClick={() => c.act(() => updateKeywordsAction([k.id], { tracking: !k.tracking }))} className={cn("relative h-5 w-9 rounded-full transition-colors disabled:opacity-50", k.tracking ? "bg-foreground" : "bg-border-strong")}><span className={cn("absolute top-0.5 size-4 rounded-full bg-surface transition-all", k.tracking ? "left-[18px]" : "left-0.5")} /></button>
                  </td>
                  <td className="px-2 py-2.5">{ed && (
                    <Menu label={`Actions for ${k.keyword}`} className="grid size-8 place-items-center rounded-md hover:bg-surface-muted" trigger={<MoreHorizontal className="size-4" />}>
                      {(close) => <>
                        <MenuItem onClick={() => { close(); runKeyword(k.id); }}>Run this keyword now</MenuItem>
                        <MenuItem onClick={() => { close(); setRenameFor({ id: k.id, text: k.keyword }); }}>Rename</MenuItem>
                        <MenuItem onClick={() => { close(); setTagFor([k.id]); setTagText(k.tags.join(", ")); }}>Edit tags</MenuItem>
                        <MenuItem onClick={() => { close(); c.act(() => updateKeywordsAction([k.id], { tracking: !k.tracking })); }}>{k.tracking ? "Pause tracking" : "Resume tracking"}</MenuItem>
                        <MenuItem danger onClick={() => { close(); setConfirmDel([k.id]); }}>Delete</MenuItem>
                      </>}
                    </Menu>
                  )}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="p-5 text-center text-sm text-muted">No keywords match.</p>}
      </div>
      <p className="text-xs text-muted">Paused keywords are skipped by future runs (no cost); their past results stay.</p>
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}

/* ------------------------------------------------------------------ Spot */
export function SpotTab({ c, spot }: { c: ViewCtx; spot: Spot | null }) {
  const { fmtDate, fmtShort } = useDates();
  if (!c.run) return <p className="text-sm text-muted">No results yet.</p>;
  const pts = c.run.config.points;
  const cur = c.res(c.run.id), prevRes = c.res(c.cmp?.id);
  if (c.point == null) return <p className="text-sm text-muted">Click a dot on the map to see the results at that point.</p>;
  const p = pts[c.point];
  const rank = cur?.ranks[c.point];
  const cmpIdx = c.cmp ? c.cmp.config.points.findIndex((q) => Math.abs(q.lat - p.lat) < 1e-4 && Math.abs(q.lng - p.lng) < 1e-4) : -1;
  const was = cmpIdx >= 0 ? prevRes?.ranks[cmpIdx] : undefined;
  const history = [...c.doneRuns].reverse().map((r) => { const i = r.config.points.findIndex((q) => Math.abs(q.lat - p.lat) < 1e-4 && Math.abs(q.lng - p.lng) < 1e-4); const x = c.res(r.id); return i >= 0 && x ? { at: r.at, rank: x.ranks[i] } : null; }).filter(Boolean) as { at: string; rank: number | null }[];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <button type="button" disabled={c.point <= 0} onClick={() => c.setPoint(c.point! - 1)} className="h-8 rounded-md border border-border px-2 text-sm disabled:opacity-30">‹</button>
          <span className="flex-1 text-center text-sm font-semibold">Point {c.point + 1} of {pts.length}</span>
          <button type="button" disabled={c.point >= pts.length - 1} onClick={() => c.setPoint(c.point! + 1)} className="h-8 rounded-md border border-border px-2 text-sm disabled:opacity-30">›</button>
        </div>
        <div className={card}>
          <div className="flex items-center gap-3"><span className="grid size-12 place-items-center rounded-full text-base font-semibold" style={{ background: dotColor(rank).bg, color: dotColor(rank).text, boxShadow: dotColor(rank).ring ? `inset 0 0 0 2px ${dotColor(rank).ring}` : undefined }}>{dotText(rank)}</span>
            <div><p className="text-sm font-semibold">{rank == null ? (spot?.errorCode === 40102 ? "No results at this point" : "Not in the top 20") : rank === -1 ? "Error: this point has no answer" : rank > 20 ? `Rank ${rank}, past the top 20` : `Rank ${rank}`}</p>{was !== undefined && <p className="text-xs text-secondary">Was {dotText(was)} on {fmtShort(c.cmp!.at)}</p>}</div></div>
          {rank === -1 && spot && spot.status !== "failed" && (
            <div className="mt-3 rounded-md bg-warn-soft px-2.5 py-2 text-xs">
              <p className="font-medium text-warn">{spot.status === "done" ? `The answer is stored (${spot.rank == null ? "not in the top 20" : `rank ${spot.rank}`}), but this map was made before it was read.` : "The answer hadn't arrived when this map was made."}</p>
              <p className="mt-0.5 text-secondary">Retry errors (above the map) rebuilds the map from the stored answers, without new searches.</p>
            </div>
          )}
          {rank === -1 && (!spot || spot.status === "failed") && (
            <div className="mt-3 rounded-md bg-negative-soft px-2.5 py-2 text-xs">
              <p className="font-medium text-negative">{spot?.error ?? "The search failed."}{spot?.errorCode ? ` (DataForSEO ${spot.errorCode})` : ""}</p>
              {spot && <p className="mt-0.5 text-secondary">{spot.attempts} attempt{spot.attempts === 1 ? "" : "s"}{spot.updatedAt ? ` · last ${fmtDate(spot.updatedAt, true)}` : ""}. Left out of AGR, ATGR and SoLV.</p>}
              {c.canEdit && cur && <button type="button" disabled={c.busy} onClick={() => c.act(() => retryErrorsAction(c.run!.id, { keywordId: cur.keywordId, list: c.list, pointIdx: p.idx }))} className="mt-2 h-7 rounded-md bg-negative px-2.5 font-medium text-white disabled:opacity-50">Retry this point</button>}
            </div>
          )}
          <dl className="mt-3 space-y-1 text-xs"><div className="flex justify-between"><dt className="text-muted">Coordinates</dt><dd className="tabular-nums">{p.lat.toFixed(5)}, {p.lng.toFixed(5)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Keyword</dt><dd>{cur?.keyword}</dd></div><div className="flex justify-between"><dt className="text-muted">List</dt><dd>{LISTS.find((l) => l.id === c.list)!.label}</dd></div></dl>
          {spot?.nearMiss && (
            <div className="mt-3 rounded-md bg-warn-soft px-2.5 py-2 text-xs">
              <p className="font-medium text-warn">Possible duplicate listing</p>
              <p className="mt-0.5 text-secondary">&quot;{spot.nearMiss.title}&quot; is #{spot.nearMiss.rank} here with the same {spot.nearMiss.by === "website" ? "website" : "name"} but another Google listing ID, so it isn&apos;t counted as this business.</p>
            </div>
          )}
          {spot && (spot.matchedBy || spot.rankAbsolute != null || spot.dfsId || spot.cost != null || spot.resultsCount != null) && (
            <dl className="mt-2 space-y-1 border-t border-hairline pt-2 text-xs">
              {spot.matchedBy && <div className="flex justify-between"><dt className="text-muted">Matched by</dt><dd>{spot.matchedBy === "name" ? "name match" : spot.matchedBy === "cid" ? "CID" : "Place ID"}</dd></div>}
              {spot.rankAbsolute != null && <div className="flex justify-between"><dt className="text-muted">Position on the page</dt><dd className="tabular-nums">{spot.rankAbsolute}</dd></div>}
              {spot.resultsCount != null && <div className="flex justify-between"><dt className="text-muted">Listings read</dt><dd className="tabular-nums">{spot.resultsCount}</dd></div>}
              {spot.dfsId && <div className="flex justify-between gap-2"><dt className="text-muted">DataForSEO task</dt><dd className="truncate font-mono text-[10px]">{spot.dfsId}</dd></div>}
              {spot.cost != null && spot.cost > 0 && <div className="flex justify-between"><dt className="text-muted">Cost</dt><dd className="tabular-nums">${spot.cost.toFixed(4)}</dd></div>}
            </dl>
          )}
          <div className="mt-2 flex flex-col gap-1 text-xs font-medium">
            {cur && <button type="button" onClick={() => window.open(searchHereUrl(cur.keyword, p.lat, p.lng, Date.now()), "_blank", "noopener,noreferrer")} className="text-left text-accent">Search from here (Google Search) ↗</button>}
            {cur && <a href={spot?.checkUrl && c.list === "maps" ? spot.checkUrl : mapsHereUrl(cur.keyword, p.lat, p.lng, runZoom(c.run.config, c.list))} target="_blank" rel="noreferrer" className="text-accent">Maps view, then press Search this area ↗</a>}
            {spot?.checkUrl && <a href={spot.checkUrl} target="_blank" rel="noreferrer" className="text-accent">DataForSEO check URL ↗</a>}
            <details className="font-normal text-secondary"><summary className="cursor-pointer font-medium text-accent">How to verify</summary>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>Open a private window, signed out of Google.</li>
                <li>Block location for google.com in that window.</li>
                <li>Open &quot;Search from here&quot; (or the Maps view).</li>
                <li>On Maps, press Search this area.</li>
                <li>Compare with the businesses listed here. If the page footer or the results show another country, the check isn&apos;t valid. Local Finder and Maps are different lists: compare the one this run used ({LISTS.find((l) => l.id === c.list)!.label}).</li>
              </ol>
            </details>
          </div>
        </div>
        {history.length > 1 && <div className={card}><p className="text-xs text-muted">This point over the runs</p><div className="mt-2 flex flex-wrap gap-1">{history.map((h) => <span key={h.at} title={fmtDate(h.at)} className="grid size-7 place-items-center rounded-full text-[10px] font-semibold" style={{ background: dotColor(h.rank).bg, color: dotColor(h.rank).text }}>{dotText(h.rank)}</span>)}</div></div>}
      </div>
      <div>
        <p className={h3}>Businesses returned at this point</p>
        {!spot ? <p className="mt-2 text-sm text-muted">Loading…</p> : !spot.top.length ? <p className="mt-2 text-sm text-muted">{spot.status === "failed" ? "This search failed: no businesses to show." : "No local results at this point."}</p> : (
          <ol className="mt-2 divide-y divide-hairline rounded-lg border border-border">
            {spot.top.map((t) => {
              const you = t.rank === spot.rank;
              return <li key={`${t.rank}-${t.title}`} className={cn("flex items-center gap-3 px-3 py-2 text-sm", you && "bg-[#2563eb]/[0.06] font-semibold")}>
                <span className="grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold" style={{ background: dotColor(t.rank).bg, color: dotColor(t.rank).text }}>{t.rank}</span>
                <span className="min-w-0 flex-1"><span className="block truncate">{t.title}{you && " (you)"}</span><span className="block truncate text-xs font-normal text-muted">{[t.category, t.address].filter(Boolean).join(" · ")}</span></span>
                {t.rating != null && <span className="whitespace-nowrap text-xs font-normal">★ {t.rating} ({t.reviews ?? 0})</span>}
              </li>;
            })}
          </ol>
        )}
        <SourceNote src="dfs" />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ History */
export function HistoryTab({ c }: { c: ViewCtx }) {
  const { fmtDate, tz } = useDates();
  const [range, setRange] = useState<"all" | "30" | "90" | "365">("all");
  const mode = c.hmode, setMode = c.setHmode;
  const saved = c.d.reports.find((r) => isProgress(r.config));
  const [reportId, setReportId] = useState<string | null>(saved?.id ?? null);
  const [pcfg, setPcfgState] = useState<ProgressCfg>(() => ({ ...PROGRESS_DEFAULT, ...((saved?.config ?? {}) as Partial<ProgressCfg>) }));
  const setPcfg = (p: Partial<ProgressCfg>) => setPcfgState((x) => ({ ...x, ...p }));
  const [configure, setConfigure] = useState(false);
  const [choose, setChoose] = useState(false);
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [delRuns, setDelRuns] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const [start, setStart] = useState<number | null>(null);
  const [now] = useState(() => Date.now());
  const since = range === "all" ? 0 : now - Number(range) * 86_400_000;
  const inRange = (at: string) => new Date(at).getTime() >= since;
  const runs = c.doneRuns.filter((r) => inRange(r.at));
  // timeline: every run of the scan, oldest to newest; runs without this keyword show a flag
  const tl = [...c.d.runs].reverse().filter((r) => inRange(r.at));
  const WIN = 14;
  const curIdx = Math.max(0, tl.findIndex((r) => r.id === c.run?.id));
  const first = Math.min(Math.max(0, tl.length - WIN), Math.max(0, start ?? curIdx - (WIN - 4)));
  const shown = tl.slice(first, first + WIN);
  const earlier = first, later = Math.max(0, tl.length - first - WIN);
  const year = new Date().getFullYear();
  const label = (at: string) => { const d = new Date(at); return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== year ? { year: "numeric" } : {}), timeZone: tz }); };
  const notes = c.d.runs.filter((r) => r.note);
  const cmpOptions = c.doneRuns.filter((r) => r.id !== c.run?.id);
  const before = c.run ? c.doneRuns[c.doneRuns.findIndex((r) => r.id === c.run!.id) + 1] : undefined;
  const allRuns = c.d.runs;
  const kw = c.d.keywords.find((k) => k.id === c.kwId)?.keyword ?? "";
  const png = (r: (typeof runs)[number]) => { const x = c.res(r.id); if (x) gridPng(`${c.d.scan.business?.name ?? c.d.scan.name}: ${kw}`, `${LISTS.find((l) => l.id === c.list)!.label} · ${fmtDate(r.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`, r.config.points, x.ranks, `${kw}-${r.at.slice(0, 10)}`); };

  return (
    <div className="space-y-4">
      {/* runs header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <span className="font-semibold">Runs</span>
        <select value={range} onChange={(e) => { setRange(e.target.value as typeof range); setStart(null); }} className="h-8 rounded-md bg-transparent pr-1 text-[13px] text-secondary hover:bg-surface-muted" aria-label="Date range"><option value="all">All time</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option></select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2 text-secondary">
            <Columns2 className="size-3.5" />
            <select value={c.cmp?.id ?? ""} onChange={(e) => c.setCmp(e.target.value || null)} className="max-w-64 bg-transparent text-[13px] text-foreground" aria-label="Compared with">
              <option value="">Not compared</option>
              {cmpOptions.map((r) => <option key={r.id} value={r.id}>Compared with {fmtDate(r.at)}{r.id === before?.id ? ", the run before" : ""}</option>)}
            </select>
          </label>
          <Menu label="Notes" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[13px] font-medium hover:bg-surface-muted" trigger={<><Flag className="size-3.5" />Notes <span className="text-muted">{notes.length}</span><ChevronDown className="size-3 text-muted" /></>}>
            {(close) => <div className="w-72">
              {!notes.length && <p className="px-3 py-2 text-xs text-muted">No notes yet. Add one to a run to remember what changed (posts, reviews, site edits).</p>}
              {notes.map((r) => <MenuItem key={r.id} onClick={() => { close(); if (c.res(r.id)) c.setRun(r.id); }}><span className="min-w-0 flex-1"><span className="block text-xs text-muted">{fmtDate(r.at, true)}</span><span className="block truncate">{r.note}</span></span></MenuItem>)}
              {c.canEdit && c.run && <MenuItem onClick={() => { close(); setNoteFor(c.run!.id); setNote(c.run!.note ?? ""); }}><Plus className="size-3.5" />{c.run.note ? "Edit the note of this run" : "Add a note to this run"}</MenuItem>}
            </div>}
          </Menu>
        </div>
      </div>

      {/* timeline */}
      <div className="flex items-start gap-1">
        <div className="flex w-16 shrink-0 flex-col items-center gap-1">
          <button type="button" aria-label="Earlier runs" disabled={!earlier} onClick={() => setStart(Math.max(0, first - WIN + 2))} className="grid size-8 place-items-center rounded-full border border-border text-secondary hover:bg-surface-muted disabled:opacity-30"><ChevronLeft className="size-4" /></button>
          <span className="text-[11px] text-muted">{earlier ? `${earlier} earlier` : ""}</span>
        </div>
        <div className="relative flex min-w-0 flex-1 justify-between overflow-x-auto">
          <span className="pointer-events-none absolute left-4 right-4 top-4 h-px bg-hairline" aria-hidden />
          {shown.map((r) => {
            const x = c.res(r.id), on = c.run?.id === r.id, isCmp = c.cmp?.id === r.id;
            const v = x?.agr != null ? Math.round(x.agr) : null, col = dotColor(v ?? 21).bg;
            return (
              <button key={r.id} type="button" disabled={!x} onClick={() => x && c.setRun(r.id)} title={`${fmtDate(r.at, true)} · ${x ? `avg ${x.agr?.toFixed(1) ?? "—"}` : r.status === "failed" ? "failed" : "this keyword wasn't searched"}${r.note ? ` · ${r.note}` : ""}`}
                className="relative flex min-w-[64px] shrink-0 flex-col items-center gap-1 px-1 disabled:cursor-default">
                {x ? <span className={cn("grid size-8 place-items-center rounded-full border-2 bg-surface text-[12px] font-semibold tabular-nums", isCmp && "border-dashed")} style={on ? { background: col, borderColor: col, color: "#fff" } : { borderColor: col }}>{v ?? "–"}</span>
                  : <span className="grid size-8 place-items-center rounded-full bg-surface"><Flag className={cn("size-4", r.status === "failed" ? "text-negative" : "text-[#6366f1]")} /></span>}
                <span className={cn("whitespace-nowrap text-[11px]", on ? "font-semibold text-foreground" : "text-secondary")}>{label(r.at)}</span>
                {r.note && <span className="absolute right-2 top-0 size-1.5 rounded-full bg-[#2563eb]" title={r.note} />}
              </button>
            );
          })}
          {!shown.length && <p className="py-2 text-sm text-muted">No runs in this range.</p>}
        </div>
        <div className="flex w-16 shrink-0 flex-col items-center gap-1">
          <button type="button" aria-label="Later runs" disabled={!later} onClick={() => setStart(first + WIN - 2)} className="grid size-8 place-items-center rounded-full border border-border text-secondary hover:bg-surface-muted disabled:opacity-30"><ChevronRight className="size-4" /></button>
          <span className="text-[11px] text-muted">{later ? `${later} later` : ""}</span>
        </div>
      </div>

      {/* view switch */}
      <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-3 text-[13px]">
        <div className="flex rounded-lg border border-border p-0.5">
          {([["every", "Every run", LayoutGrid], ["month", "Date ranges", CalendarRange], ["trend", "Trend", TrendingUp]] as const).map(([k, l, I]) => <button key={k} type="button" onClick={() => setMode(k)} className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-medium", mode === k ? "bg-surface-muted text-foreground shadow-sm" : "text-secondary hover:text-foreground")}><I className="size-3.5" />{l}</button>)}
        </div>
        <span className="inline-flex h-8 items-center rounded-lg border border-border px-2.5 text-secondary">Showing <b className="ml-1 max-w-64 truncate font-medium text-foreground">{c.d.scan.business?.name ?? c.d.scan.name}</b><span className="ml-1 text-muted">(you)</span></span>
        {picked.length > 0 && <Link href={`/rank-tracker/${c.d.scan.id}/compare?kw=${c.kwId}&list=${c.list}&runs=${picked.join(",")}`} aria-disabled={picked.length < 2} className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 font-medium text-surface", picked.length < 2 && "pointer-events-none opacity-40")}><Columns2 className="size-3.5" />Compare {picked.length}</Link>}
        {picked.length > 0 && c.canEdit && <button type="button" onClick={() => setDelRuns(picked)} className="inline-flex h-8 items-center rounded-lg border border-border px-3 font-medium text-negative hover:bg-negative-soft">Delete {picked.length}</button>}
        {mode === "month" ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setConfigure(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 font-medium hover:bg-surface-muted"><Settings2 className="size-3.5" />Configure</button>
            <button type="button" onClick={() => setChoose(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 font-medium hover:bg-surface-muted"><FileDown className="size-3.5" />Export progress report</button>
          </div>
        ) : <span className="ml-auto text-[12px] text-muted">{mode === "trend" ? "Average rank of every run, oldest to newest" : "Newest first · click a run to show it on the map"}</span>}
      </div>

      {configure && <ConfigurePanel c={c} cfg={pcfg} reportId={reportId} onClose={() => setConfigure(false)} onApply={(x) => setPcfgState(x)} onSaved={setReportId} />}
      {choose && <KeywordChooser keywords={c.d.keywords} title="Export progress report" desc="Each keyword gets its own page with the stats strip and its grid maps, using the ranges currently shown. Up to 100 keywords per export."
        initial={c.kwId ? [c.kwId] : []} confirm="Open export preview" onClose={() => setChoose(false)} onConfirm={(ids) => { setChoose(false); setExportIds(ids); }} />}
      {exportIds && <ExportPreview c={c} cfg={pcfg} keywordIds={exportIds} list={c.list} onClose={() => setExportIds(null)} />}
      {mode === "month" ? <ProgressView c={c} cfg={pcfg} setCfg={setPcfg} onConfigure={() => setConfigure(true)} onExport={() => setChoose(true)} /> : mode === "trend" ? (
        runs.length ? <LineChart series={[{ name: "Avg rank (AGR)", color: "#2563eb", values: [...runs].reverse().map((r) => c.res(r.id)?.agr ?? null) }, { name: "Avg over all points (ATGR)", color: "#94a3b8", values: [...runs].reverse().map((r) => c.res(r.id)?.atgr ?? null) }]} labels={[...runs].reverse().map((r) => label(r.at))} invert height={220} /> : null
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7">
          {runs.map((r) => {
            const x = c.res(r.id)!;
            const on = c.run?.id === r.id, ticked = picked.includes(r.id);
            return (
              <div key={r.id} className={cn("group relative rounded-xl border bg-surface p-1.5 transition-colors", on ? "border-foreground ring-1 ring-foreground/20" : "border-border hover:border-foreground/30")}>
                <button type="button" onClick={() => c.setRun(r.id)} className="block w-full text-left" title={`${fmtDate(r.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`}>
                  <PointMap points={r.config.points} ranks={x.ranks} labels={false} plain className="rounded-lg" />
                  <span className="mt-1.5 flex items-baseline justify-between gap-1 px-0.5">
                    <b className="truncate text-[12px] font-semibold">{label(r.at)}</b>
                    <span className="shrink-0 text-[11px] text-muted">avg {x.agr?.toFixed(1) ?? "—"}</span>
                  </span>
                </button>
                <input type="checkbox" aria-label={`Select the run of ${fmtDate(r.at)} to compare`} checked={ticked} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((p) => p !== r.id))}
                  className={cn("absolute left-3 top-3 size-4 accent-foreground transition-opacity", ticked ? "opacity-100" : "opacity-0 focus:opacity-100 group-hover:opacity-100")} />
                <button type="button" onClick={() => png(r)} title="Download this grid (PNG)" aria-label={`Download the grid of ${fmtDate(r.at)} as PNG`}
                  className="absolute right-3 top-3 grid size-7 place-items-center rounded-md border border-border bg-surface/95 text-secondary opacity-0 shadow-sm transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100"><Download className="size-3.5" /></button>
                {r.note && <p className="mt-0.5 truncate px-0.5 text-[11px] text-[#2563eb]" title={r.note}>{r.note}</p>}
                {c.canEdit && <div className="flex justify-between opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                  <button type="button" onClick={() => { setNoteFor(r.id); setNote(r.note ?? ""); }} className="px-0.5 text-[11px] text-muted hover:text-foreground">{r.note ? "Edit note" : "Add note"}</button>
                  <button type="button" onClick={() => setDelRuns([r.id])} className="px-0.5 text-[11px] text-muted hover:text-negative">Delete</button>
                </div>}
              </div>
            );
          })}
        </div>
      )}
      {delRuns && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-negative/40 bg-negative-soft p-2 text-sm">
          <span>Delete {delRuns.length === 1 ? `the run of ${fmtDate(allRuns.find((r) => r.id === delRuns[0])?.at, true)}` : `${delRuns.length} runs`} for every keyword? Its map, ranks and competitors are removed for good. This can&apos;t be undone.</span>
          <button type="button" className="h-8 rounded-lg bg-negative px-3 text-xs font-medium text-white" onClick={() => { const list = delRuns; setDelRuns(null); setPicked(picked.filter((p) => !list.includes(p))); c.act(() => deleteRunsAction(list)); }}>Delete</button>
          <button type="button" className="h-8 rounded-lg border border-border bg-surface px-3 text-xs" onClick={() => setDelRuns(null)}>Cancel</button>
        </div>
      )}
      {mode !== "month" && !runs.length && <p className="text-sm text-muted">No completed runs in this range.</p>}
      {noteFor && (
        <form onSubmit={(e) => { e.preventDefault(); const id = noteFor; setNoteFor(null); c.act(() => runNoteAction(id, note)); }} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-sm">
          <span>Note for {fmtDate(allRuns.find((r) => r.id === noteFor)?.at)}:</span><input autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Posted 4 GBP updates this week" className="h-8 flex-1 rounded-md border border-border px-2" /><button className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface">Save</button><button type="button" onClick={() => setNoteFor(null)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">{([[2, "1–3"], [5, "4–8"], [15, "9–20"], [null, "Not in top 20"]] as const).map(([v, l]) => <span key={l} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: dotColor(v).bg }} />{l}</span>)}</div>
      <SourceNote src="dfs" />
    </div>
  );
}
