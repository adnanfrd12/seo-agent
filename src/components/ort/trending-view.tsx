"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { hideSearchesAction, refreshTrendingAction, type AddOrigin } from "@/app/(dashboard)/organic-rank-tracker/rec-actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { filterSearches, type SearchFilter } from "@/lib/ort/search-filter";
import { OInfo } from "./oinfo";
import { TrackerPicker } from "./tracker-picker";
import "./ort.css";

export interface TrendRow { kind: "site" | "market"; keyword: string; source: string; growth: number | null; impressions: number | null; clicks: number | null; position: number | null; volume: number | null; topic: string | null; rising: boolean; hidden: boolean }
const SRC: Record<string, string> = { gsc: "Search Console", bing: "Bing Webmaster", google_trends: "Google Trends" };
const num = (v: number | null | undefined) => (v == null ? <span className="mute">-</span> : v.toLocaleString("en-US"));
const EMPTY: SearchFilter = { has: "", not: "", source: "all", show: "all", posMin: "", posMax: "", clicksMin: "", imprMin: "", hidden: false };
type SortKey = "keyword" | "growth" | "impressions" | "clicks" | "position";

function Growth({ r }: { r: TrendRow }) {
  if (r.kind === "market") return r.growth == null ? <b className="ort-up">New</b> : r.growth > 5000 ? <b className="ort-up">Breakout</b> : <b className="ort-up">+{Math.round(r.growth).toLocaleString("en-US")}%</b>;
  if (r.growth == null) return r.rising ? <b className="ort-up">New</b> : <span className="mute" title="Fewer than 20 impressions, so not counted as rising yet">new</span>;
  const g = Math.round(r.growth);
  if (r.rising) return <b className="ort-up">+{g.toLocaleString("en-US")}%</b>;
  return <span className={g < 0 ? "ort-down" : "mute"}>{g > 0 ? "+" : ""}{g.toLocaleString("en-US")}%</span>;
}

export function TrendingView({ trackerId, rows, mine, canEdit, needs, hiddenReady }: { trackerId: string; rows: TrendRow[]; mine: string[]; canEdit: boolean; needs: string | null; hiddenReady: boolean }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [picked, setPicked] = useState<{ words: string[]; origin: AddOrigin } | null>(null);
  const [f, setF] = useState<SearchFilter>(EMPTY);
  const [tick, setTick] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(100);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const have = useMemo(() => new Set(mine), [mine]);
  const site = useMemo(() => rows.filter((r) => r.kind === "site"), [rows]);
  const market = rows.filter((r) => r.kind === "market");
  const set = (p: Partial<SearchFilter>) => { setF((o) => ({ ...o, ...p })); setShown(100); };

  const list = useMemo(() => {
    const out = filterSearches(site, f, have);
    if (!sort) return out;
    const val = (r: TrendRow) => (sort.key === "keyword" ? r.keyword : sort.key === "growth" ? (r.growth ?? (r.rising ? 1e9 : null)) : r[sort.key]);
    return [...out].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
  }, [site, f, have, sort]);
  const page = list.slice(0, shown);
  const key = (r: TrendRow) => `${r.source}:${r.keyword}`;
  const tickedRows = site.filter((r) => tick.has(key(r)));
  const addable = [...new Set(tickedRows.filter((r) => !have.has(r.keyword)).map((r) => r.keyword))];
  const allTicked = list.length > 0 && list.every((r) => tick.has(key(r)));
  const filtered = JSON.stringify(f) !== JSON.stringify(EMPTY);
  const hiddenCount = site.filter((r) => r.hidden).length;

  const refresh = () => start(async () => { const r = await refreshTrendingAction(trackerId); toast(r.ok ? r.message : r.error); if (r.ok) setTimeout(() => router.refresh(), 20000); });
  const hide = (words: string[], on: boolean) => start(async () => { const r = await hideSearchesAction(trackerId, words, on); toast(r.ok ? r.message : r.error); if (r.ok) { setTick(new Set()); router.refresh(); } });
  const addTicked = () => {
    const bing = tickedRows.filter((r) => !have.has(r.keyword)).every((r) => r.source === "bing");
    setPicked({ words: addable, origin: bing ? "bing" : "search_console" });
  };
  const sortBy = (k: SortKey) => setSort((s) => (s?.key === k ? { key: k, dir: (s.dir === 1 ? -1 : 1) as 1 | -1 } : { key: k, dir: k === "keyword" || k === "position" ? 1 : -1 }));
  const th = (k: SortKey, label: React.ReactNode, n = true) => (
    <th className={n ? "n" : undefined} style={{ cursor: "pointer" }} aria-sort={sort?.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"} tabIndex={0}
      onClick={() => sortBy(k)} onKeyDown={(e) => { if (e.key === "Enter") sortBy(k); }}>{label}{sort?.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</th>);
  const numIn = (label: string, v: string, on: (s: string) => void, w = 64) => (
    <label style={{ display: "inline-flex", gap: 4, alignItems: "center", fontSize: 12 }}>{label}<input className="aiv-in" style={{ width: w }} inputMode="decimal" value={v} onChange={(e) => on(e.target.value.replace(/[^\d.]/g, ""))} /></label>);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Searches for your site <span className="aiv-tg ok">Free</span></div>
        <div className="aiv-cs" style={{ padding: "0 16px" }}>Every search your site showed up for in the last 28 days with at least 5 impressions, from your connected Search Console and Bing Webmaster, updated after each daily import. Rising means at least 20 impressions and 30% more than the 28 days before.</div>
        {needs ? <div className="aiv-state"><b>Not connected</b><span>{needs}</span></div> : !site.length ? <div className="aiv-state"><b>No searches yet</b><span>They are worked out after each daily import.</span></div> : <>
          <div className="aiv-tb">
            <label style={{ position: "relative", display: "inline-flex" }}>
              <Search className="size-3.5" style={{ position: "absolute", left: 9, top: 10, color: "var(--a-faint)" }} aria-hidden />
              <input className="aiv-in" style={{ paddingLeft: 28, width: 210 }} type="search" placeholder="Contains, e.g. refacing" aria-label="Searches that contain these words" value={f.has} onChange={(e) => set({ has: e.target.value })} />
            </label>
            <input className="aiv-in" style={{ width: 170 }} type="search" placeholder="Leave out words" aria-label="Leave out searches with these words" value={f.not} onChange={(e) => set({ not: e.target.value })} />
            <select className="aiv-dd" aria-label="Which searches" value={f.show} onChange={(e) => set({ show: e.target.value as SearchFilter["show"] })}>
              <option value="all">All searches</option><option value="rising">Rising only</option><option value="new">Not in the tracker</option><option value="tracked">Already in the tracker</option>
            </select>
            <select className="aiv-dd" aria-label="Source" value={f.source} onChange={(e) => set({ source: e.target.value as SearchFilter["source"] })}>
              <option value="all">Search Console and Bing</option><option value="gsc">Search Console</option><option value="bing">Bing Webmaster</option>
            </select>
            {numIn("Position", f.posMin, (v) => set({ posMin: v }), 52)}{numIn("to", f.posMax, (v) => set({ posMax: v }), 52)}
            {numIn("Clicks at least", f.clicksMin, (v) => set({ clicksMin: v }), 52)}
            {numIn("Impressions at least", f.imprMin, (v) => set({ imprMin: v }), 60)}
            {hiddenReady && hiddenCount > 0 && <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }}><input type="checkbox" className="aiv-cb" checked={f.hidden} onChange={(e) => set({ hidden: e.target.checked })} />Show hidden ({hiddenCount})</label>}
            {filtered && <button type="button" className="aiv-btn sm" onClick={() => set(EMPTY)}>Clear filters</button>}
            <span className="sp"><span className="tnum">{list.length.toLocaleString("en-US")} of {site.length.toLocaleString("en-US")} searches</span></span>
          </div>
          {canEdit && tick.size > 0 && (
            <div className="aiv-tb" style={{ background: "var(--series-soft, #eef2ff)" }}>
              <b>{tick.size.toLocaleString("en-US")} ticked</b>
              <button type="button" className="aiv-btn sm pri" disabled={busy || !addable.length} onClick={addTicked}>Add {addable.length.toLocaleString("en-US")} to tracker</button>
              {f.hidden
                ? <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => hide([...new Set(tickedRows.map((r) => r.keyword))], false)}>Show again</button>
                : hiddenReady && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => hide([...new Set(tickedRows.map((r) => r.keyword))], true)}>Hide from this list</button>}
              <button type="button" className="aiv-btn sm" onClick={() => setTick(new Set())}>Clear ticks</button>
              {addable.length < tick.size && <small className="mute">{(tick.size - addable.length).toLocaleString("en-US")} already in the tracker</small>}
            </div>)}
          {!list.length ? <div className="aiv-state"><b>No searches match</b><span>Change or clear the filters.</span></div> : <>
            <div className="ort-scroll"><table>
              <thead><tr>
                {canEdit && <th style={{ width: 32, minWidth: 32 }}><input type="checkbox" className="aiv-cb" aria-label={`Tick all ${list.length} matching searches`} checked={allTicked} onChange={(e) => setTick((t) => { const n = new Set(t); for (const r of list) { if (e.target.checked) n.add(key(r)); else n.delete(key(r)); } return n; })} /></th>}
                {th("keyword", "Search", false)}<th>Source</th>{th("growth", <>Growth<OInfo metric="growth" /></>)}{th("impressions", "Impressions (28 days)")}{th("clicks", "Clicks")}{th("position", "Position")}<th>&nbsp;</th>
              </tr></thead>
              <tbody>{page.map((r) => (
                <tr key={key(r)} className={r.hidden ? "paused" : undefined}>
                  {canEdit && <td style={{ width: 32, minWidth: 32 }}><input type="checkbox" className="aiv-cb" aria-label={`Tick ${r.keyword}`} checked={tick.has(key(r))} onChange={() => setTick((t) => { const n = new Set(t); if (n.has(key(r))) n.delete(key(r)); else n.add(key(r)); return n; })} /></td>}
                  <td>{r.keyword}{r.rising && <small className="aiv-tg ok" style={{ marginLeft: 6 }}>Rising</small>}{r.hidden && <small className="aiv-tg" style={{ marginLeft: 6 }}>Hidden</small>}</td>
                  <td>{SRC[r.source]}</td>
                  <td className="n"><Growth r={r} /></td>
                  <td className="n">{num(r.impressions)}</td>
                  <td className="n">{num(r.clicks)}</td>
                  <td className="n">{r.position != null ? r.position.toFixed(1) : <span className="mute">-</span>}</td>
                  <td>{have.has(r.keyword) ? <span className="mute">In your list</span> : canEdit ? <button type="button" className="aiv-btn sm" onClick={() => setPicked({ words: [r.keyword], origin: r.source === "bing" ? "bing" : "search_console" })}>Add to tracker</button> : null}</td>
                </tr>))}
              </tbody></table></div>
            {list.length > 100 && <div className="aiv-more" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span>Showing {page.length.toLocaleString("en-US")} of {list.length.toLocaleString("en-US")}. Ticking the top box ticks all {list.length.toLocaleString("en-US")}.</span>
              {shown < list.length && <button type="button" className="aiv-btn sm" onClick={() => setShown(list.length)}>Show all</button>}
              {shown > 100 && <button type="button" className="aiv-btn sm" onClick={() => setShown(100)}>Show fewer</button>}
            </div>}
          </>}
        </>}
      </div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Rising in your market <span className="aiv-tg">Paid</span>
          <span className="sp">{canEdit && <button type="button" className="aiv-btn sm" disabled={busy} onClick={refresh}>Refresh now <small>about {usd(0.19)}</small></button>}</span></div>
        <div className="aiv-cs" style={{ padding: "0 16px" }}>From Google Trends through DataForSEO, weekly. Growth is relative, not a count: the Searches a month column tells you whether a rising search is big enough to matter.</div>
        {!market.length ? <div className="aiv-state"><b>Nothing here yet</b><span>It is fetched once a week, or click Refresh now.</span></div> : (
          <div className="ort-scroll"><table>
            <thead><tr><th>Search</th><th className="n">Growth<OInfo metric="trend" /></th><th className="n">Searches a month<OInfo metric="vol" /></th><th>Rising under</th><th>&nbsp;</th></tr></thead>
            <tbody>{market.map((r) => (
              <tr key={key(r)}>
                <td>{r.keyword}</td><td className="n"><Growth r={r} /></td>
                <td className="n">{r.volume != null ? <span title="Source: DataForSEO">{r.volume.toLocaleString("en-US")}</span> : <span className="mute">-</span>}</td><td>{r.topic}</td>
                <td>{have.has(r.keyword) ? <span className="mute">In your list</span> : canEdit ? <button type="button" className="aiv-btn sm" onClick={() => setPicked({ words: [r.keyword], origin: "trending" })}>Add to tracker</button> : null}</td>
              </tr>))}
            </tbody></table></div>)}
      </div>
      {picked && <TrackerPicker open onClose={() => setPicked(null)} words={picked.words} origin={picked.origin} preferId={trackerId} onDone={() => { setTick(new Set()); router.refresh(); }} />}
    </div>
  );
}
