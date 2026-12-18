"use client";

import { BarChart3, ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addKeywordsAction, checkNowAction, keywordDetailAction, keywordsActionBulk, type WhoRanks } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { Dialog, useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import type { KwRow } from "@/lib/ort/data";
import { changeOf, fmtPos, liveUrl, shortDate } from "@/lib/ort/format";
import { KeywordTools } from "./ai-box";
import { OInfo } from "./oinfo";
import { RankChart, Trend } from "./rank-chart";
import "./ort.css";

export interface TableTracker { id: string; domain: string; placeName: string | null; countryCode: string | null; language: string; compare: number; checkCost: number; canEdit: boolean; readOnly?: boolean; gscOn: boolean; bingOn: boolean; gaOn: boolean; selfOn: boolean; timezone: string; depth: number }
type Col = { key: string; label: string; metric?: string; num?: boolean; hidden?: boolean; fixed?: boolean; value: (r: KwRow) => string | number | null; cell?: (r: KwRow) => React.ReactNode };
const ORIGIN: Record<string, string> = { direct: "Added by you", research: "Keyword research", search_console: "Search Console", bing: "Bing Webmaster", competitor: "Competitor", trending: "Google Trends", import: "Import" };
const ORIGIN_TONE: Record<string, string> = { direct: "", search_console: "ok", bing: "ok", research: "warn", trending: "warn" };
const posOf = (r: KwRow) => r.series[0]?.pos ?? r.gscPos ?? r.bingPos ?? null;
const cmpHead = (d: number) => (d === 1 ? "Yesterday" : d === 7 ? "Last week" : d === 30 ? "Last month" : `${d} days ago`);
/** the ranking page as a path: the domain is the tracker's own */
const pathOf = (u: string) => { try { const x = new URL(u); return (x.pathname + x.search) || "/"; } catch { return u; } };

function Chg({ now, old, imported }: { now: number | null; old: number | null; imported: boolean }) {
  const c = changeOf(now, old, imported);
  if (c.kind === "up") return <span className="ort-up">▲ {c.by}</span>;
  if (c.kind === "down") return <span className="ort-down">▼ {c.by}</span>;
  if (c.kind === "new") return <span className="ort-up">new</span>;
  if (c.kind === "lost") return <span className="ort-down">lost</span>;
  return <span className="ort-flat">{c.kind === "same" ? "no change" : "-"}</span>;
}

/** The keyword list (brief 8.1): fixed column order, client-friendly names, clean report until "Edit keywords", big scroll arrows, sticky heading row. */
export function KwTable({ rows, t, estimate, rec }: { rows: KwRow[]; t: TableTracker; estimate: { perKeyword: number; volumeCall: number }; rec?: Record<string, string> }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [q, setQ] = useState("");
  const [origin, setOrigin] = useState("all");
  const [pos, setPos] = useState({ min: "", max: "", clicks: "" });
  const [checkNow, setCheckNow] = useState(true);
  const [edit, setEdit] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(50);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [picker, setPicker] = useState(false);
  const [add, setAdd] = useState(false);
  const [addText, setAddText] = useState("");
  const [detail, setDetail] = useState<Record<string, WhoRanks | "loading">>({});
  const scroller = useRef<HTMLDivElement>(null);
  // the keyword column: wide enough for most keywords, drag its edge to widen, double-click to fit the longest; remembered on this browser
  const tableRef = useRef<HTMLTableElement>(null), kwW = useRef(380);
  const applyKw = (v: number) => { kwW.current = v; tableRef.current?.style.setProperty("--kw-w", `${v}px`); };
  useEffect(() => { try { const v = Number(localStorage.getItem("ort-kw-w")); if (v >= 180 && v <= 900) applyKw(v); } catch { /* ignore */ } }, []);
  const saveKw = (w: number) => { const v = Math.round(Math.min(900, Math.max(180, w))); applyKw(v); try { localStorage.setItem("ort-kw-w", String(v)); } catch { /* ignore */ } };
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = kwW.current;
    const move = (ev: PointerEvent) => saveKw(w0 + ev.clientX - x0);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); document.body.style.cursor = "col-resize";
  };
  const fitKw = () => { const longest = Math.max(0, ...rows.map((r) => r.keyword.length)); saveKw(longest * 7.6 + 40); };
  const [arrows, setArrows] = useState({ left: false, right: false });
  const storeKey = `ort-cols-${t.id}`;
  const [hidden, setHidden] = useState<Set<string> | null>(null);

  const seriesCols: Col[] = (rows[0]?.series ?? []).map((s, i) => ({ key: `cur:${s.key}`, label: s.label, metric: "pos", num: true, value: (r) => r.series[i]?.pos ?? null,
    cell: (r) => {
      const c = r.series[i];
      if (!c) return null;
      if (c.status === "carried") return <span title={`Google served a wrong page. The last good ranking from ${shortDate(c.at, t.timezone) ?? "an earlier check"} is kept.`}>{fmtPos(c.pos) ?? "-"} <small className="aiv-tg warn">Possibly poisoned</small></span>;
      if (c.pos != null) return <b>{fmtPos(c.pos)}</b>;
      if (c.at) return <span className="mute" title={`Not in the top ${c.depth ?? t.depth}`}>{c.depth ?? t.depth}+</span>;
      return r.pending ? <span className="mute" title="The first check hasn't run yet">pending</span> : <span className="mute">-</span>;
    } }));
  const cols: Col[] = useMemo(() => [
    { key: "keyword", label: "Keyword", fixed: true, value: (r) => r.keyword },
    ...seriesCols,
    { key: "old", label: cmpHead(t.compare), metric: "oldpos", num: true, value: (r) => r.series[0]?.old ?? null,
      cell: (r) => { const c = r.series[0]; if (!c) return null; if (c.old != null) return <span>{fmtPos(c.old)}{c.oldAt && c.at && shortDate(c.oldAt, t.timezone) !== shortDate(new Date(Date.now() - t.compare * 864e5).toISOString(), t.timezone) ? <small className="ort-grey"> {shortDate(c.oldAt, t.timezone)}</small> : null}</span>; return <span className="mute">-</span>; } },
    { key: "chg", label: "Change", metric: "chg", num: true, value: (r) => { const c = r.series[0]; return c?.pos != null && c.old != null ? c.old - c.pos : null; }, cell: (r) => <Chg now={r.series[0]?.pos ?? null} old={r.series[0]?.old ?? null} imported={false} /> },
    { key: "start", label: "First", metric: "startpos", num: true, value: (r) => r.start, cell: (r) => (r.start != null ? fmtPos(r.start) : <span className="mute">-</span>) },
    { key: "best", label: "Best", metric: "best", num: true, value: (r) => r.best, cell: (r) => (r.best != null ? fmtPos(r.best) : <span className="mute">-</span>) },
    { key: "trend", label: "Trend", metric: "rtrend", value: () => null, cell: (r) => <Trend points={r.trend} /> },
    ...(t.gscOn ? [{ key: "gsc", label: "GSC", metric: "gscpos", num: true, value: (r: KwRow) => r.gscPos, cell: (r: KwRow) => (r.gscPos != null ? <span>{fmtPos(r.gscPos, true)} <Chg now={r.gscPos} old={r.gscOld} imported /></span> : <span className="mute">-</span>) } as Col] : []),
    ...(t.bingOn ? [{ key: "bing", label: "Bing", metric: "bingpos", num: true, value: (r: KwRow) => r.bingPos, cell: (r: KwRow) => (r.bingPos != null ? <span>{fmtPos(r.bingPos, true)} <Chg now={r.bingPos} old={r.bingOld} imported /></span> : <span className="mute">-</span>) } as Col] : []),
    ...(t.gscOn ? [{ key: "clicks", label: "Clicks", metric: "clicks28", num: true, value: (r: KwRow) => r.clicks, cell: (r: KwRow) => (r.clicks != null ? r.clicks.toLocaleString("en-US") : <span className="mute">-</span>) } as Col] : []),
    { key: "vol", label: "Volume", metric: "vol", num: true, value: (r) => r.volume, cell: (r) => (r.volume != null ? <span title={`Monthly searches in ${r.volumePlace ?? "the tracker's place"}. Source: DataForSEO`}>{r.volume.toLocaleString("en-US")}</span> : <span className="mute">-</span>) },
    { key: "page", label: "URL found", value: (r) => r.page, cell: (r) => (r.page ? <a className="aiv-lk ort-url" href={r.page} target="_blank" rel="noreferrer" title={r.page}>{pathOf(r.page)}</a> : <span className="mute">-</span>) },
    ...(rec ? [{ key: "next", label: "Next step", value: (r: KwRow) => rec[r.id] ?? null, cell: (r: KwRow) => (rec[r.id] ? <span>{rec[r.id]}</span> : <span className="mute">-</span>) } as Col] : []),
    { key: "origin", label: "Added from", value: (r) => ORIGIN[r.origin] ?? r.origin, cell: (r) => <span className={`aiv-tg ${ORIGIN_TONE[r.origin] ?? ""}`}>{ORIGIN[r.origin] ?? r.origin}</span> },
    { key: "tags", label: "Tags", value: (r) => r.tags.join(", "), cell: (r) => (r.tags.length ? r.tags.map((x) => <span key={x} className="aiv-tg" style={{ marginRight: 4 }}>{x}</span>) : <span className="mute">-</span>) },
    { key: "source", label: "Source", value: (r) => [r.selfTracked && "Checked by us", r.gsc && "Search Console", r.bing && "Bing"].filter(Boolean).join(", "), cell: (r) => <span title={ORIGIN[r.origin] ?? r.origin}>{[r.selfTracked && "Checked by us", r.gsc && "Search Console", r.bing && "Bing"].filter(Boolean).join(", ") || ORIGIN[r.origin]}</span> },
  ], [seriesCols.length, t.compare, t.gscOn, t.bingOn, rec]); // eslint-disable-line react-hooks/exhaustive-deps

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { try { const raw = localStorage.getItem(storeKey); setHidden(new Set(raw ? (JSON.parse(raw) as string[]) : ["vol_trend", "visits", "leads"])); } catch { setHidden(new Set()); } }, [storeKey]);
  const toggleCol = (k: string) => setHidden((h) => { const n = new Set(h ?? []); if (n.has(k)) n.delete(k); else n.add(k); try { localStorage.setItem(storeKey, JSON.stringify([...n])); } catch { /* ignore */ } return n; });
  const visible = cols.filter((c) => c.fixed || !(hidden ?? new Set()).has(c.key));

  const needle = q.trim().toLowerCase();
  const sorted = useMemo(() => {
    // words split by commas match any of them; position and clicks limits drop keywords with no figure
    const parts = needle.split(",").map((x) => x.trim()).filter(Boolean);
    const lo = pos.min ? Number(pos.min) : null, hi = pos.max ? Number(pos.max) : null, cl = pos.clicks ? Number(pos.clicks) : null;
    const f = rows.filter((r) => {
      if (parts.length && !parts.some((p) => r.keyword.includes(p) || r.tags.some((x) => x.toLowerCase().includes(p)))) return false;
      if (origin !== "all" && r.origin !== origin) return false;
      const p = posOf(r);
      if ((lo != null || hi != null) && p == null) return false;
      if (lo != null && p! < lo) return false;
      if (hi != null && p! > hi) return false;
      if (cl != null && (r.clicks ?? 0) < cl) return false;
      return true;
    });
    const col = sort ? cols.find((c) => c.key === sort.key) : null;
    const base = [...f];
    base.sort((a, b) => {
      if (a.paused !== b.paused) return a.paused ? 1 : -1;                       // paused keywords sit at the end, faded
      if (!col) return 0;
      const x = col.value(a), y = col.value(b);
      if (x == null) return 1; if (y == null) return -1;
      const m = sort!.dir === "asc" ? 1 : -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * m;
    });
    return base;
  }, [rows, needle, sort, cols, origin, pos]);
  const page = sorted.slice(0, shown);

  const measure = useCallback(() => { const el = scroller.current; if (!el) return; setArrows((a) => ({ left: el.scrollLeft > 8 && a.left !== false ? true : el.scrollLeft > 8, right: el.scrollWidth - el.clientWidth - el.scrollLeft > 8 })); }, []);
  useEffect(() => { measure(); const el = scroller.current; if (!el) return; el.addEventListener("scroll", measure, { passive: true }); const ro = new ResizeObserver(measure); ro.observe(el); return () => { el.removeEventListener("scroll", measure); ro.disconnect(); }; }, [measure, visible.length, page.length]);
  const nudge = (dx: number) => scroller.current?.scrollBy({ left: dx, behavior: "smooth" });

  const act = (f: () => Promise<{ ok: boolean; error?: string; message?: string }>, done?: () => void) => start(async () => { const r = await f(); toast(r.ok ? (r.message ?? "Done.") : (r.error ?? "Something went wrong.")); if (r.ok) { done?.(); router.refresh(); } });
  const ids = [...picked];
  const flip = (r: KwRow) => {
    setOpen((o) => { const n = new Set(o); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; });
    if (!t.readOnly && !detail[r.id] && r.series[0]) { setDetail((d) => ({ ...d, [r.id]: "loading" })); const [engine, device] = r.series[0].key.split(":"); keywordDetailAction(t.id, r.id, engine, device).then((x) => setDetail((d) => { const n = { ...d }; if (x.ok) n[r.id] = x.detail; else delete n[r.id]; return n; })); }
  };
  const csv = () => {
    const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = [visible.map((c) => esc(c.label)).join(","), ...sorted.map((r) => visible.map((c) => esc(c.value(r))).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = "organic-keywords.csv"; a.click(); URL.revokeObjectURL(a.href);
  };
  const newWords = [...new Set(addText.split(/\r?\n/).map((l) => l.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))];
  const have = new Set(rows.map((r) => r.keyword));
  const fresh = newWords.filter((w) => !have.has(w));

  return (
    <div className="aiv-card flush">
      <div className="aiv-tb">
        <label style={{ position: "relative", display: "inline-flex" }}>
          <Search className="size-3.5" style={{ position: "absolute", left: 9, top: 10, color: "var(--a-faint)" }} aria-hidden />
          <input className="aiv-in" style={{ paddingLeft: 28 }} type="search" placeholder="Search keywords, e.g. refacing" aria-label="Search keywords" value={q} onChange={(e) => { setQ(e.target.value); setShown(50); }} />
        </label>
        <select className="aiv-dd" aria-label="Added from" value={origin} onChange={(e) => { setOrigin(e.target.value); setShown(50); }}>
          <option value="all">Added from: all</option>
          {[...new Set(rows.map((r) => r.origin))].map((o) => <option key={o} value={o}>{ORIGIN[o] ?? o}</option>)}
        </select>
        <label style={{ display: "inline-flex", gap: 4, alignItems: "center", fontSize: 12 }}>Position<input className="aiv-in" style={{ width: 50 }} inputMode="decimal" aria-label="Position from" value={pos.min} onChange={(e) => { setPos((p) => ({ ...p, min: e.target.value.replace(/[^\d.]/g, "") })); setShown(50); }} />to<input className="aiv-in" style={{ width: 50 }} inputMode="decimal" aria-label="Position to" value={pos.max} onChange={(e) => { setPos((p) => ({ ...p, max: e.target.value.replace(/[^\d.]/g, "") })); setShown(50); }} /></label>
        {t.gscOn && <label style={{ display: "inline-flex", gap: 4, alignItems: "center", fontSize: 12 }}>Clicks at least<input className="aiv-in" style={{ width: 50 }} inputMode="numeric" aria-label="Clicks at least" value={pos.clicks} onChange={(e) => { setPos((p) => ({ ...p, clicks: e.target.value.replace(/[^\d]/g, "") })); setShown(50); }} /></label>}
        {(q || origin !== "all" || pos.min || pos.max || pos.clicks) && <button type="button" className="aiv-btn sm" onClick={() => { setQ(""); setOrigin("all"); setPos({ min: "", max: "", clicks: "" }); setShown(50); }}>Clear filters</button>}
        {t.canEdit && !edit && <button type="button" className="aiv-btn sm" onClick={() => setEdit(true)}>Edit keywords</button>}
        {edit && <>
          <button type="button" className="aiv-btn sm pri" onClick={() => setAdd(true)}>Add keywords</button>
          <button type="button" className="aiv-btn sm" onClick={() => setPicked(new Set(sorted.map((r) => r.id)))}>Tick all {sorted.length.toLocaleString("en-US")} matching</button>
          <button type="button" className="aiv-btn sm" onClick={() => { setEdit(false); setPicked(new Set()); }}>Done editing</button>
        </>}
        <span className="sp">
          <span className="tnum">{sorted.length.toLocaleString("en-US")} {sorted.length === 1 ? "keyword" : "keywords"}</span>
          <span style={{ position: "relative" }}>
            <button type="button" className="aiv-btn sm" aria-expanded={picker} onClick={() => setPicker((p) => !p)}>Columns</button>
            {picker && <div className="aiv-card" style={{ position: "absolute", right: 0, top: 34, zIndex: 20, padding: 12, minWidth: 220, display: "grid", gap: 6, boxShadow: "0 6px 20px #0002" }}>
              {cols.filter((c) => !c.fixed).map((c) => <label key={c.key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5 }}><input type="checkbox" className="aiv-cb" checked={!(hidden ?? new Set()).has(c.key)} onChange={() => toggleCol(c.key)} />{c.label}</label>)}
            </div>}
          </span>
          <button type="button" className="aiv-btn sm" onClick={csv}><Download className="size-3.5" aria-hidden />CSV</button>
        </span>
      </div>
      {edit && picked.size > 0 && (
        <div className="aiv-tb" style={{ background: "var(--series-soft, #eef2ff)" }}>
          <b>{picked.size} ticked</b>
          <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => keywordsActionBulk(t.id, ids, "pause"), () => setPicked(new Set()))}>Pause</button>
          <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => keywordsActionBulk(t.id, ids, "resume"), () => setPicked(new Set()))}>Resume</button>
          <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => { if (ids.length < 20 || window.confirm(`Remove ${ids.length.toLocaleString("en-US")} keywords from this tracker? Their history is kept for 30 days.`)) act(() => keywordsActionBulk(t.id, ids, "remove"), () => setPicked(new Set())); }}>Remove</button>
          <button type="button" className="aiv-btn sm" onClick={() => setPicked(new Set())}>Clear ticks</button>
          {t.selfOn && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => checkNowAction(t.id, ids), () => setPicked(new Set()))}>Check now <small>{usd(estimate.perKeyword * picked.size)}</small></button>}
          <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => { const tag = window.prompt("Tag to add to the ticked keywords"); if (tag?.trim()) act(() => keywordsActionBulk(t.id, ids, "tag", tag.trim()), () => setPicked(new Set())); }}>Add tag</button>
        </div>)}
      <div className="ort-wrap">
        {arrows.right && <button type="button" className="ort-arrow r" aria-label="Show more columns" onClick={() => nudge(Math.max(280, (scroller.current?.clientWidth ?? 600) * 0.7))}><ChevronRight /></button>}
        {arrows.left && <button type="button" className="ort-arrow l" aria-label="Back to the earlier columns" onClick={() => nudge(-Math.max(280, (scroller.current?.clientWidth ?? 600) * 0.7))}><ChevronLeft /></button>}
        <div className="ort-scroll" ref={scroller}>
          <table ref={tableRef}>
            <thead><tr>
              {edit && <th style={{ width: 32, minWidth: 32, maxWidth: 32 }}><input type="checkbox" className="aiv-cb" aria-label="Tick all matching keywords" checked={sorted.length > 0 && sorted.every((r) => picked.has(r.id))} onChange={(e) => setPicked(e.target.checked ? new Set(sorted.map((r) => r.id)) : new Set())} /></th>}
              {visible.map((c, i) => <th key={c.key} className={c.num ? (i === 0 ? "n ort-kwh" : "n") : i === 0 ? "ort-kwh" : undefined} aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} tabIndex={0}
                onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: c.key === "keyword" || c.key === "page" ? "asc" : "asc" }))}
                onKeyDown={(e) => { if (e.key === "Enter") setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: "asc" })); }}>{c.label}{c.metric && <OInfo metric={c.metric} />}
                {i === 0 && <span className="ort-rs" role="separator" aria-orientation="vertical" aria-label="Drag to widen the keyword column. Double-click to fit the longest keyword." title="Drag to widen. Double-click to fit."
                  onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => { e.stopPropagation(); fitKw(); }} onPointerDown={startDrag} />}</th>)}
              <th className="ort-act" style={{ cursor: "default" }}>Actions</th>
            </tr></thead>
            <tbody>
              {page.length === 0 && <tr><td colSpan={visible.length + (edit ? 2 : 1)} className="mute" style={{ padding: 20 }}>{q ? "No keywords match the search." : "No keywords yet. Click Edit keywords, then Add keywords."}</td></tr>}
              {page.map((r) => {
                const isOpen = open.has(r.id);
                const live = liveUrl({ keyword: r.keyword, engine: r.series[0]?.key.split(":")[0] ?? "google", device: r.series[0]?.key.split(":")[1] ?? "desktop", placeName: t.placeName, countryCode: t.countryCode, language: t.language });
                return (
                  <Fragment key={r.id}>
                    <tr className={r.paused ? "paused" : undefined} data-open={String(isOpen)} onClick={(e) => { if (!(e.target as Element).closest("a,button,input,select,label")) flip(r); }}>
                      {edit && <td style={{ width: 32, minWidth: 32, maxWidth: 32 }}><input type="checkbox" className="aiv-cb" aria-label={`Tick ${r.keyword}`} checked={picked.has(r.id)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })} /></td>}
                      {visible.map((c, i) => (
                        <td key={c.key} className={c.num ? "n" : undefined}>
                          {i === 0 ? <span className="ort-kw"><span role="button" tabIndex={0} aria-expanded={isOpen} title={r.keyword} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(r); } }}>{r.keyword}</span>
                              {r.paused && <small className="aiv-tg" style={{ marginLeft: 6 }}>Paused</small>}</span>
                            : c.cell ? c.cell(r) : (c.value(r) ?? <span className="mute">-</span>)}
                        </td>))}
                      <td className="ort-act">
                        <a className="ort-mag" href={live.url} target="_blank" rel="noreferrer" aria-label={`Check "${r.keyword}" live on ${r.series[0]?.key.startsWith("bing") ? "Bing" : "Google"}`} title={`Check it live. The live page can differ by a place or two from the recorded ranking.${live.usedParent ? " Set to the parent place because the exact name is too long." : ""}`}><Search size={14} /></a>
                        <button type="button" className="ort-mag" aria-expanded={isOpen} aria-label={`${isOpen ? "Close" : "Open"} the details of "${r.keyword}"`} title="Ranking history and who ranks" onClick={() => flip(r)}><BarChart3 size={14} /></button>
                      </td>
                    </tr>
                    {isOpen && <tr><td colSpan={visible.length + (edit ? 2 : 1)} style={{ padding: 0, whiteSpace: "normal", background: "var(--a-soft, #f6f7f9)" }}><div className="ort-det"><Detail r={r} d={detail[r.id]} t={t} /></div></td></tr>}
                  </Fragment>);
              })}
            </tbody>
          </table>
        </div>
      </div>
      {sorted.length > 50 && <div className="aiv-more" style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <span>Showing {page.length.toLocaleString("en-US")} of {sorted.length.toLocaleString("en-US")}</span>
        {shown < sorted.length && <button type="button" className="aiv-btn sm" onClick={() => setShown(sorted.length)}>Show all</button>}
        {shown > 50 && <button type="button" className="aiv-btn sm" onClick={() => setShown(50)}>Show fewer</button>}
      </div>}
      <Dialog open={add} onClose={() => setAdd(false)} title="Add keywords"
        actions={<><button type="button" className="aiv-btn" onClick={() => setAdd(false)}>Cancel</button>
          <button type="button" className="aiv-btn pri" disabled={busy || !newWords.length} onClick={() => act(() => addKeywordsAction(t.id, newWords, [], checkNow && t.selfOn), () => { setAdd(false); setAddText(""); })}>Add {fresh.length || ""} keyword{fresh.length === 1 ? "" : "s"}</button></>}>
        <textarea className="aiv-in" style={{ width: "100%", minHeight: 120, padding: 8 }} value={addText} onChange={(e) => setAddText(e.target.value)} placeholder="One keyword per line" aria-label="Keywords to add, one per line" />
        <p className="aiv-hp">{newWords.length ? <>{fresh.length} new{newWords.length - fresh.length ? `, ${newWords.length - fresh.length} already tracked` : ""}. A run goes from <b>{usd(estimate.perKeyword * rows.filter((r) => r.selfTracked && !r.paused).length)}</b> to <b>{usd(estimate.perKeyword * (rows.filter((r) => r.selfTracked && !r.paused).length + fresh.length))}</b>. Looking up their monthly searches costs about <b>{usd(estimate.volumeCall + fresh.length * 0.00012)}</b> once. {checkNow && t.selfOn ? <>Checking them now costs about <b>{usd(estimate.perKeyword * fresh.length)}</b>.</> : "No ranking check is charged until the next run."}</> : "Type or paste one keyword per line."}</p>
        {t.selfOn && <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}><input type="checkbox" className="aiv-cb" checked={checkNow} onChange={(e) => setCheckNow(e.target.checked)} /><span><b>Check their rankings now, as part of the last run</b><br /><small className="mute">The last run&apos;s list then holds them too. Untick to wait for the next run.</small></span></label>}
      </Dialog>
    </div>
  );
}

function Detail({ r, d, t }: { r: KwRow; d: WhoRanks | "loading" | undefined; t: TableTracker }) {
  const detail = d && d !== "loading" ? d : null;
  const hist = detail?.history ?? r.trend;
  const [all, setAll] = useState(false);
  const [tools, setTools] = useState(false);
  const live = liveUrl({ keyword: r.keyword, engine: r.series[0]?.key.split(":")[0] ?? "google", device: "desktop", placeName: t.placeName, countryCode: t.countryCode, language: t.language });
  return (
    <>
      <div>
        <div className="ort-lbl">Ranking over time <OInfo metric="rtrend" /></div>
        <RankChart points={hist} height={120} />
        <div className="aiv-hp" style={{ marginTop: 4 }}>
          {r.start != null && <>Started at {fmtPos(r.start)}. </>}{r.best != null && <>Best {fmtPos(r.best)}. </>}
          {detail?.poisonedAt && <>Possibly poisoned: Google served a wrong page on {shortDate(detail.poisonedAt, t.timezone)}. The last good ranking is kept. </>}
          {detail && detail.restored > 0 && <>Google served a wrong page. DataForSEO restored the real results. </>}
          {detail?.spell && <>Google searched for &ldquo;{detail.spell}&rdquo; instead. </>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          <a className="aiv-btn sm" href={live.url} target="_blank" rel="noreferrer">Check it live</a>
          {detail?.checkUrl && <a className="aiv-btn sm" href={detail.checkUrl} target="_blank" rel="noreferrer">The page that was read</a>}
          {t.selfOn && !t.readOnly && r.series[0] && <button type="button" className="aiv-btn sm" aria-expanded={tools} onClick={() => setTools((x) => !x)}>{tools ? "Hide more tools" : "More tools"}</button>}
        </div>
      </div>
      <div>
        <div className="ort-lbl">Who ranks for this keyword{detail?.checkedAt && <small className="mute"> · read {shortDate(detail.checkedAt, t.timezone)}, top {detail.depth ?? "?"}</small>}</div>
        {t.readOnly ? <div className="mute">Open the full report to see who ranks for this keyword.</div> : d === "loading" || !detail ? <div className="mute">{d === "loading" ? "Loading" : "No results page stored yet."}</div> : !detail.rows.length ? <div className="mute">No results page stored yet.</div> : (
          <>
            <ol className="ort-serp">
              {(all ? detail.rows : detail.rows.slice(0, 10)).map((x) => (
                <li key={x.rank} className={x.mine ? "me" : undefined} title={x.title ?? undefined}>
                  <span className="rk">{x.rank}</span><a className="aiv-lk" href={x.url} target="_blank" rel="noreferrer">{x.url.replace(/^https?:\/\/(www\.)?/, "")}</a>{x.mine && <small className="aiv-tg ok">You</small>}{x.competitor && <small className="aiv-tg">Competitor</small>}
                </li>))}
            </ol>
            {detail.rows.length > 10 && <button type="button" className="aiv-btn sm" style={{ marginTop: 4 }} onClick={() => setAll((a) => !a)}>{all ? "Show the top 10" : `Show all ${detail.rows.length}`}</button>}
          </>)}
      </div>
      {tools && t.selfOn && !t.readOnly && r.series[0] && <div style={{ gridColumn: "1 / -1" }}><KeywordTools trackerId={t.id} keywordId={r.id} engine={r.series[0].key.split(":")[0]} device={r.series[0].key.split(":")[1]} canEdit={t.canEdit} /></div>}
    </>
  );
}
