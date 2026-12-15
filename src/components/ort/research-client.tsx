"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteListAction, openResearchAction, researchPriceAction, runResearchAction, saveListAction, type ResearchRow } from "@/app/(dashboard)/organic-rank-tracker/research-actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { SOURCES } from "@/lib/ort/sources";
import { OInfo } from "./oinfo";
import { TrackerPicker } from "./tracker-picker";
import "./ort.css";

export interface TrackerOpt { id: string; name: string; domain: string; gsc: boolean; bing: boolean; competitors: string[]; locationCode: number | null; language: string }
export interface HistoryRow { id: string; source: string; seed: string; rows: number; cost: number; at: string }
export interface ListRow { id: string; name: string; source: string | null; at: string; keywords: string[]; tracked: number }
const WHEN = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
const BAND = (d: number | null) => (d == null ? "-" : d < 30 ? "Easy" : d < 60 ? "Medium" : "Hard");

export function ResearchClient({ trackers, history, lists, canEdit, dfs }: { trackers: TrackerOpt[]; history: HistoryRow[]; lists: ListRow[]; canEdit: boolean; dfs: boolean }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [source, setSource] = useState<(typeof SOURCES)[number]["key"]>("ideas");
  const [seed, setSeed] = useState("");
  const [trackerId, setTrackerId] = useState(trackers[0]?.id ?? "");
  const [rowsCap, setRowsCap] = useState<100 | 300 | 500 | 1000>(100);
  const [exact, setExact] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [res, setRes] = useState<{ rows: ResearchRow[]; tracked: Record<string, string[]>; cost: number | null } | null>(null);
  const [q, setQ] = useState(""); const [minVol, setMinVol] = useState(""); const [maxKd, setMaxKd] = useState(""); const [intent, setIntent] = useState(""); const [fresh, setFresh] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState<string[] | null>(null);
  const [saveName, setSaveName] = useState("");
  const src = SOURCES.find((s) => s.key === source)!;
  const tr = trackers.find((t) => t.id === trackerId);
  const needsTracker = source === "gsc" || source === "bing" || source === "gap";
  const refreshPrice = (s = source, r = rowsCap, e = exact) => { void researchPriceAction(s, r, e).then((x) => setPrice(x.ok ? x.price : null)); };
  const run = () => start(async () => {
    const r = await runResearchAction({ source, seed, trackerId: trackerId || undefined, rows: rowsCap, exact, location: tr?.locationCode ?? undefined, language: tr?.language ?? "en" });
    if (!r.ok) { toast(r.error); return; }
    setRes({ rows: r.rows, tracked: r.tracked, cost: r.cost }); setSel(new Set()); toast(`${r.rows.length} keywords found. The search cost ${usd(r.cost)}.`); router.refresh();
  });
  const list = useMemo(() => (res?.rows ?? []).filter((r) => (!q || r.keyword.includes(q.toLowerCase())) && (!minVol || (r.volume ?? 0) >= Number(minVol)) && (!maxKd || (r.difficulty ?? 0) <= Number(maxKd)) && (!intent || r.intent === intent) && (!fresh || !res?.tracked[r.keyword])), [res, q, minVol, maxKd, intent, fresh]);
  const ticked = (res?.rows ?? []).filter((r) => sel.has(r.keyword));
  const csv = () => { const e = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; const t = ["Keyword,Monthly searches,3 month trend,Cost per click,Ads competition,Difficulty,Intent", ...list.map((r) => [r.keyword, r.volume, r.trend, r.cpc, r.competition, r.difficulty, r.intent].map(e).join(","))].join("\n"); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "text/csv" })); a.download = "keyword-research.csv"; a.click(); URL.revokeObjectURL(a.href); };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="aiv-rh"><div><h1>Keyword research</h1><div className="aiv-meta">Find keywords with their numbers, pick the good ones and send them to a tracker. The price is shown before every paid search.</div></div></div>
      {!dfs && <div className="aiv-note" style={{ padding: 10, borderRadius: 8, background: "#fff7e6" }}>DataForSEO is not connected. Paid searches are off. Add the login in Integrations. Search Console and Bing searches are free.</div>}
      <div className="aiv-card" style={{ padding: 14, display: "grid", gap: 12 }}>
        <div role="radiogroup" aria-label="Source" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {SOURCES.map((s) => <button key={s.key} type="button" role="radio" aria-checked={source === s.key} className="aiv-chip" onClick={() => { setSource(s.key); refreshPrice(s.key); }} title={s.blurb}>{s.label} <small className={`aiv-tg${s.paid ? "" : " ok"}`}>{s.paid ? "Paid" : "Free"}</small></button>)}
        </div>
        <p className="aiv-hp" style={{ margin: 0 }}>{src.blurb}</p>
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))" }}>
          {!(source === "gsc" || source === "bing") && <label className="aiv-fl">{source === "mysite" || source === "gap" ? "Website" : source === "paste" ? "Keywords, one per line" : "Seed keyword"}
            {source === "paste" ? <textarea className="aiv-in" style={{ width: "100%", minHeight: 90 }} value={seed} onChange={(e) => setSeed(e.target.value)} /> : <input className="aiv-in" style={{ width: "100%" }} value={seed} onChange={(e) => setSeed(e.target.value)} list={source === "gap" ? "comps" : undefined} placeholder={source === "mysite" || source === "gap" ? "example.com" : "dental implants"} />}
            <datalist id="comps">{(tr?.competitors ?? []).map((c) => <option key={c} value={c} />)}</datalist></label>}
          {needsTracker && <label className="aiv-fl">Tracker<select className="aiv-in" style={{ width: "100%" }} value={trackerId} onChange={(e) => setTrackerId(e.target.value)}>{trackers.filter((t) => source === "gsc" ? t.gsc : source === "bing" ? t.bing : true).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
          <label className="aiv-fl">How many rows at most<select className="aiv-in" style={{ width: "100%" }} value={rowsCap} onChange={(e) => { const v = Number(e.target.value) as typeof rowsCap; setRowsCap(v); refreshPrice(source, v); }}>{[100, 300, 500, 1000].map((n) => <option key={n} value={n}>{n.toLocaleString("en-US")}</option>)}</select></label>
          {src.paid && <label className="aiv-fl" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" className="aiv-cb" checked={exact} onChange={(e) => { setExact(e.target.checked); refreshPrice(source, rowsCap, e.target.checked); }} />Use exact Google Ads volume</label>}
        </div>
        <div><button type="button" className="aiv-btn pri" disabled={!canEdit || busy || (src.paid && !dfs)} onClick={run}>{busy ? "Searching" : "Search"} {src.paid && <small>about {usd(price ?? (source === "gap" ? 0.024 : 0.012) + rowsCap * 0.00012)}</small>}</button>
          <p className="aiv-hp" style={{ margin: "6px 0 0" }}>{src.paid ? `At most ${usd(price ?? 0.012 + rowsCap * 0.00012)}. You pay for the rows that come back.` : "Free: read from the connection you already have."}</p></div>
      </div>
      {res && (
        <div className="aiv-card flush">
          <div className="aiv-tb">
            <input className="aiv-in" type="search" placeholder="Search keywords" aria-label="Search results" value={q} onChange={(e) => setQ(e.target.value)} />
            <input className="aiv-in" style={{ width: 120 }} inputMode="numeric" placeholder="Volume at least" aria-label="Volume at least" value={minVol} onChange={(e) => setMinVol(e.target.value.replace(/\D/g, ""))} />
            <input className="aiv-in" style={{ width: 130 }} inputMode="numeric" placeholder="Difficulty at most" aria-label="Difficulty at most" value={maxKd} onChange={(e) => setMaxKd(e.target.value.replace(/\D/g, ""))} />
            <select className="aiv-in" aria-label="Intent" value={intent} onChange={(e) => setIntent(e.target.value)}><option value="">Any intent</option>{["informational", "commercial", "transactional", "navigational"].map((i) => <option key={i} value={i}>{i}</option>)}</select>
            <label style={{ display: "inline-flex", gap: 6, fontSize: 12.5, alignItems: "center" }}><input type="checkbox" className="aiv-cb" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />Not tracked only</label>
            <span className="sp"><span className="tnum mute">{list.length} of {res.rows.length}</span><button type="button" className="aiv-btn sm" onClick={csv}>Export</button></span>
          </div>
          {ticked.length > 0 && <div className="aiv-tb" style={{ background: "var(--series-soft, #eef2ff)" }}><b>{ticked.length} ticked</b>
            <button type="button" className="aiv-btn sm pri" disabled={!canEdit} onClick={() => setPicker(ticked.map((r) => r.keyword))}>Add ticked to a tracker</button>
            <button type="button" className="aiv-btn sm" onClick={() => { void navigator.clipboard.writeText(ticked.map((r) => r.keyword).join("\n")); toast("Copied."); }}>Copy ticked</button>
            <input className="aiv-in" style={{ width: 180 }} placeholder="List name" aria-label="List name" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
            <button type="button" className="aiv-btn sm" disabled={!canEdit || !saveName.trim()} onClick={() => start(async () => { const r = await saveListAction(saveName, ticked, source); toast(r.ok ? "List saved." : r.error); if (r.ok) { setSaveName(""); router.refresh(); } })}>Save ticked as a list</button></div>}
          <div className="ort-scroll"><table>
            <thead><tr><th><input type="checkbox" className="aiv-cb" aria-label="Tick all shown" checked={list.length > 0 && list.every((r) => sel.has(r.keyword))} onChange={(e) => setSel(e.target.checked ? new Set(list.map((r) => r.keyword)) : new Set())} /> Keyword</th><th className="n">Monthly searches<OInfo metric="vol" /></th><th className="n">3 month trend</th><th className="n">Cost per click<OInfo metric="cpc" /></th><th>Ads competition<OInfo metric="adcomp" /></th><th className="n">Difficulty<OInfo metric="kd" /></th><th>Intent<OInfo metric="intent" /></th><th>Search features<OInfo metric="sf" /></th><th className="n">Your ranking in DataForSEO<OInfo metric="labpos" /></th><th>Tracked</th></tr></thead>
            <tbody>{list.slice(0, 500).map((r) => (
              <tr key={r.keyword}><td><input type="checkbox" className="aiv-cb" aria-label={`Tick ${r.keyword}`} checked={sel.has(r.keyword)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(r.keyword)) n.delete(r.keyword); else n.add(r.keyword); return n; })} /> {r.keyword}</td>
                <td className="n" title="Source: DataForSEO">{r.volume?.toLocaleString("en-US") ?? "-"}</td><td className="n">{r.trend != null ? `${r.trend > 0 ? "+" : ""}${r.trend}%` : "-"}</td><td className="n">{r.cpc != null ? usd(r.cpc) : "-"}</td><td>{r.competition ?? "-"}</td><td className="n">{r.difficulty != null ? `${r.difficulty} ${BAND(r.difficulty)}` : "-"}</td><td>{r.intent ?? "-"}</td><td>{r.features.join(", ") || "-"}</td><td className="n" title="Country-wide and some days old">{r.position ?? "-"}</td>
                <td>{res.tracked[r.keyword]?.join(", ") ?? <span className="mute">Not tracked</span>}</td></tr>))}</tbody></table></div>
        </div>)}
      <div className="aiv-card flush"><div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Research history</div>
        <div className="ort-scroll"><table><thead><tr><th>When</th><th>Source</th><th>Search</th><th className="n">Rows</th><th className="n">Cost</th><th>&nbsp;</th></tr></thead>
          <tbody>{history.map((h) => <tr key={h.id}><td>{WHEN(h.at)}</td><td>{SOURCES.find((s) => s.key === h.source)?.label ?? h.source}</td><td>{h.seed || "-"}</td><td className="n">{h.rows}</td><td className="n">{usd(h.cost)}</td><td><button type="button" className="aiv-btn sm" onClick={() => start(async () => { const r = await openResearchAction(h.id); if (r.ok) { setRes({ rows: r.rows, tracked: r.tracked, cost: null }); setSel(new Set()); window.scrollTo({ top: 0, behavior: "smooth" }); toast("Opened. Reopening a past search is free."); } else toast(r.error); })}>Open</button></td></tr>)}
            {!history.length && <tr><td colSpan={6} className="mute" style={{ padding: 16 }}>No searches yet.</td></tr>}</tbody></table></div></div>
      <div className="aiv-card flush"><div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Saved keyword lists</div>
        <div className="ort-scroll"><table><thead><tr><th>Name</th><th className="n">Keywords</th><th className="n">Already tracked</th><th>Source</th><th>Updated</th><th>&nbsp;</th></tr></thead>
          <tbody>{lists.map((l) => <tr key={l.id}><td>{l.name}</td><td className="n">{l.keywords.length}</td><td className="n">{l.tracked}</td><td>{SOURCES.find((s) => s.key === l.source)?.label ?? "-"}</td><td>{WHEN(l.at)}</td>
            <td><span style={{ display: "inline-flex", gap: 6 }}><button type="button" className="aiv-btn sm" onClick={() => { setRes({ rows: l.keywords.map((k) => ({ keyword: k, volume: null, trend: null, cpc: null, competition: null, difficulty: null, intent: null, features: [], position: null })), tracked: {}, cost: null }); setSel(new Set()); }}>Open</button>
              <button type="button" className="aiv-btn sm" disabled={!canEdit} onClick={() => setPicker(l.keywords)}>Add to a tracker</button>
              <button type="button" className="aiv-btn sm" onClick={() => { void navigator.clipboard.writeText(l.keywords.join("\n")); toast("Copied."); }}>Copy</button>
              <button type="button" className="aiv-btn sm" disabled={!canEdit} onClick={() => start(async () => { const r = await deleteListAction(l.id); toast(r.ok ? "List deleted. Tracked keywords are not removed." : r.error); if (r.ok) router.refresh(); })}>Delete</button></span></td></tr>)}
            {!lists.length && <tr><td colSpan={6} className="mute" style={{ padding: 16 }}>No lists yet. Tick keywords in a result and save them.</td></tr>}</tbody></table></div></div>
      {picker && <TrackerPicker open onClose={() => setPicker(null)} words={picker} origin="research" onDone={() => router.refresh()} />}
    </div>
  );
}
