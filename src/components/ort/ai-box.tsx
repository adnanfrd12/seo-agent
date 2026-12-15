"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { keywordToolsAction, requestAnalysisAction, requestCompareAction, setTargetUrlAction, type KeywordTools } from "@/app/(dashboard)/organic-rank-tracker/rec-actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { OInfo } from "./oinfo";

const WHEN = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
const GAIN: Record<string, string> = { biggest: "Biggest gain", big: "Big gain", medium: "Medium gain", small: "Small gain" };

/** "Compare my page with the top 3" and "Analyse with AI" for one keyword (brief 10 and 10A). Both are paid-looking buttons with their price before the click. */
export function KeywordTools({ trackerId, keywordId, engine, device, canEdit }: { trackerId: string; keywordId: string; engine: string; device: string; canEdit: boolean }) {
  const toast = useToast();
  const [t, setT] = useState<KeywordTools | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"compare" | "ai" | null>(null);
  const [page, setPage] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => { const r = await keywordToolsAction(trackerId, keywordId, engine, device); if (r.ok) { setT(r.tools); setErr(null); return r.tools; } setErr(r.error); return null; }, [trackerId, keywordId, engine, device]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); return () => { if (timer.current) clearInterval(timer.current); }; }, [load]);
  useEffect(() => {
    const running = t?.analysis && ["queued", "running"].includes(t.analysis.status);
    if (running && !timer.current) timer.current = setInterval(async () => { const x = await load(); if (x?.analysis && !["queued", "running"].includes(x.analysis.status)) { if (timer.current) clearInterval(timer.current); timer.current = null; setBusy(null); toast(x.analysis.status === "done" ? `Done. The analysis cost ${usd(x.analysis.cost)}.` : (x.analysis.error ?? "The analysis did not finish.")); } }, 6000);
    if (!running && timer.current) { clearInterval(timer.current); timer.current = null; }
  }, [t, load, toast]);

  if (err) return <div className="mute">{err}</div>;
  if (!t) return <div className="mute">Loading</div>;
  const known = t.target ?? t.page;
  const running = t.analysis && ["queued", "running"].includes(t.analysis.status);
  const a = t.analysis?.status === "done" ? t.analysis : null;

  const compare = async () => { setBusy("compare"); const r = await requestCompareAction(trackerId, keywordId, engine, device); if (!r.ok) { toast(r.error); setBusy(null); return; } setTimeout(async () => { await load(); setBusy(null); }, 6000); };
  const analyse = async () => { setBusy("ai"); const r = await requestAnalysisAction(trackerId, keywordId, engine, device); if (!r.ok) { toast(r.error); setBusy(null); return; } toast("Reading the pages and writing the plan. This takes about a minute."); await load(); };
  const savePage = async () => { const r = await setTargetUrlAction(trackerId, keywordId, page); toast(r.ok ? "Page saved." : r.error); if (r.ok) await load(); };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!known && (
        <div>
          <div className="ort-lbl">Which page should rank for this keyword?</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="aiv-in" style={{ flex: 1 }} placeholder="https://" value={page} onChange={(e) => setPage(e.target.value)} aria-label="Page that should rank" />
            <button type="button" className="aiv-btn" disabled={!canEdit || !page.trim()} onClick={savePage}>Save</button>
          </div>
          <div className="aiv-hp">The compare and AI buttons stay off until a page is known.</div>
        </div>)}
      <div>
        <div className="ort-lbl">Compare my page with the top 3 <OInfo metric="whoranks" /></div>
        <p className="aiv-hp" style={{ margin: "0 0 6px" }}>Reads your page and the three pages ranking first and sets them side by side. Free: the pages are read directly.</p>
        <button type="button" className="aiv-btn sm" disabled={!canEdit || !known || busy === "compare"} onClick={compare}>{busy === "compare" ? "Reading the pages" : "Compare now"} <small>Free</small></button>
        {t.compare && <>
          <table style={{ width: "100%", marginTop: 8 }}><thead><tr><th style={{ textAlign: "left" }}>&nbsp;</th><th>Your page</th><th>Top 3 pages</th></tr></thead>
            <tbody>{t.compare.result.rows.map((r) => <tr key={r.label}><td>{r.label}</td><td className="n">{r.yours}</td><td className="n">{r.top}</td></tr>)}</tbody></table>
          {t.compare.result.missing.length > 0 && <><div className="ort-lbl" style={{ marginTop: 8 }}>The top pages cover this and yours does not</div><ul style={{ margin: 0, paddingLeft: 18 }}>{t.compare.result.missing.map((m) => <li key={m}>{m}</li>)}</ul></>}
          <div className="aiv-hp">Read {WHEN(t.compare.at)}. Opening this again is free for 14 days.</div>
        </>}
      </div>
      <div>
        <div className="ort-lbl">Analyse with AI</div>
        <p className="aiv-hp" style={{ margin: "0 0 6px" }}>AI reads your page and the three pages ranking first, then writes in plain words what to change to rank. It never changes your site.</p>
        {!t.aiConnected ? <button type="button" className="aiv-btn sm" disabled>Connect AI in Integrations</button>
          : <button type="button" className="aiv-btn sm pri" disabled={!canEdit || !known || !!running || busy === "ai"} onClick={analyse}>{running ? "Working" : a ? "Analyse again" : "Analyse"} <small>about {usd(t.aiPrice)}</small></button>}
        {running && <p className="aiv-hp"><span className="aiv-spin" aria-hidden /> Reading the pages and writing the plan. This takes about a minute. You can leave the page: the result is here when you come back.</p>}
        {t.analysis && !running && !a && <p className="aiv-hp" style={{ color: "#c62828" }}>{t.analysis.error ?? "The analysis did not finish."}{t.analysis.cost > 0 ? ` It still cost ${usd(t.analysis.cost)}.` : ""}</p>}
        {a?.result && (
          <div style={{ marginTop: 8 }}>
            <div className="ort-lbl">What AI suggests <small className="mute">· {a.model} · {WHEN(a.at)} · stored for 30 days</small></div>
            <div className="ort-lbl">In short</div><p style={{ margin: "0 0 8px" }}>{a.result.summary}</p>
            {a.result.top_pages.length > 0 && <><div className="ort-lbl">What the top 3 pages do well</div><ul style={{ margin: "0 0 8px", paddingLeft: 18 }}>{a.result.top_pages.map((p) => <li key={p.url}><a className="aiv-lk" href={p.url} target="_blank" rel="noreferrer">{p.url.replace(/^https?:\/\//, "").slice(0, 50)}</a>: {p.what_it_does_well}</li>)}</ul></>}
            <div className="ort-lbl">Do this, in order</div>
            <ol style={{ margin: 0, paddingLeft: 20 }}>{a.result.steps.map((s, i) => <li key={i} style={{ marginBottom: 6 }}><b>{s.action}</b><br /><span className="mute">{s.why}</span><br /><small className="aiv-tg">{GAIN[s.gain] ?? s.gain}</small> <small className="mute">{s.time}</small></li>)}</ol>
            {a.result.missing_topics.length > 0 && <p className="aiv-hp">Topics missing from your page: {a.result.missing_topics.join(", ")}.</p>}
            {a.result.cautions.map((c) => <p key={c} className="aiv-hp" style={{ color: "#a15c00" }}>{c}</p>)}
            <p className="aiv-hp">Written by AI from your page and the three pages listed, plus your own ranking and click numbers. It can be wrong, so read it before you act. Nothing on your site was changed.</p>
          </div>)}
      </div>
    </div>
  );
}
