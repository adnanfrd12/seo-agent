"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { featureAnalysisAction, featureItemsAction, requestFeatureAnalysisAction, type FeatureAnalysis, type FeatureRow } from "@/app/(dashboard)/organic-rank-tracker/serp-actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { featureLabel } from "@/lib/ort/features";
import "./ort.css";

export interface Overview { searches: number; read: number; domains: { domain: string; keywords: number; avg: number }[]; features: { type: string; searches: number; mine: number }[] }
const IMPACT: Record<string, string> = { biggest: "bad", big: "warn", medium: "", small: "" };

export function SerpClient({ trackerId, domain, engine, device, o, analysis, price, canEdit }: { trackerId: string; domain: string; engine: string; device: string; o: Overview; analysis: FeatureAnalysis | null; price: number; canEdit: boolean }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [pick, setPick] = useState<string | null>(null);
  const [rows, setRows] = useState<FeatureRow[] | "loading" | null>(null);
  const [view, setView] = useState<"common" | "keywords">("common");
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [ai, setAi] = useState<FeatureAnalysis | null>(analysis);
  const features = o.features.filter((f) => f.type !== "paid").concat(o.features.filter((f) => f.type === "paid"));
  const maxD = Math.max(1, ...o.domains.map((d) => d.keywords)), maxF = Math.max(1, o.searches);

  // still reading the older pages: refresh until done
  useEffect(() => { if (o.read >= o.searches) return; const id = setInterval(() => router.refresh(), 8000); return () => clearInterval(id); }, [o.read, o.searches, router]);
  // the AI is working: ask for its answer every 4 seconds
  useEffect(() => {
    if (!ai || (ai.status !== "queued" && ai.status !== "running")) return;
    const id = setInterval(async () => { const a = await featureAnalysisAction(trackerId); if (a) setAi(a); }, 4000);
    return () => clearInterval(id);
  }, [ai, trackerId]);

  const open = (type: string) => {
    if (pick === type) { setPick(null); return; }
    setPick(type); setRows("loading");
    featureItemsAction(trackerId, type, engine, device).then((r) => { if (r.ok) setRows(r.rows); else { setRows(null); toast(r.error); } });
  };
  const common = useMemo(() => {
    if (!Array.isArray(rows)) return [];
    const m = new Map<string, { title: string; site: string | null; url: string | null; n: number; mine: boolean; text: string | null }>();
    for (const r of rows) for (const it of r.items) {
      const title = it.title ?? it.domain ?? it.url ?? ""; if (!title) continue;
      const k = title.toLowerCase(); const x = m.get(k) ?? { title, site: it.domain, url: it.url, n: 0, mine: it.mine, text: it.text }; x.n++; x.mine ||= it.mine; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 60);
  }, [rows]);
  const byKw = Array.isArray(rows) ? rows.filter((r) => !onlyMissing || !r.mine).sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99)) : [];
  const f = features.find((x) => x.type === pick);
  const ask = () => start(async () => { const r = await requestFeatureAnalysisAction(trackerId, engine, device); if (!r.ok) { toast(r.error); return; } setAi({ id: "", status: "queued", result: null, error: null, cost: 0, at: new Date().toISOString() }); });

  if (!o.searches) return <div className="aiv-card"><div className="aiv-state"><b>No results pages stored yet</b><span>They appear after the tracker&apos;s first run.</span></div></div>;
  return (
    <div style={{ display: "grid", gap: 14 }}>
      {o.read < o.searches && <div className="aiv-note" style={{ padding: "8px 12px", borderRadius: 8, background: "var(--a-soft, #f6f7f9)", fontSize: 12.5 }}>Reading the rest of your last run&apos;s results pages: {o.read.toLocaleString("en-US")} of {o.searches.toLocaleString("en-US")} done. Free. New runs save it straight away.</div>}
      <div className="ort-two">
        <div className="aiv-card ort-bars">
          <div className="ort-bh"><b>Who ranks in the top 10 for your keywords</b><span className="mute">Keywords · avg place</span></div>
          {o.domains.slice(0, 12).map((d) => (
            <div key={d.domain} className={d.domain === domain ? "row me" : "row"}>
              <div className="lab"><a className="aiv-lk" href={`https://${d.domain}`} target="_blank" rel="noreferrer">{d.domain}</a>{d.domain === domain && <small className="aiv-tg ok">You</small>}<span className="sp tnum">{d.keywords.toLocaleString("en-US")} <span className="mute">#{d.avg}</span></span></div>
              <div className="bar"><i style={{ width: `${(d.keywords / maxD) * 100}%` }} /></div>
            </div>))}
          <small className="mute">From the results pages of your {o.searches.toLocaleString("en-US")} tracked searches. Source: DataForSEO</small>
        </div>
        <div className="aiv-card ort-bars">
          <div className="ort-bh"><b>What else Google shows on your searches</b><span className="mute">Searches · share · you in it</span></div>
          {!features.length && <p className="mute" style={{ fontSize: 13 }}>{o.read ? "Nothing besides the regular results." : "Being read now."}</p>}
          {features.slice(0, 14).map((x) => (
            <button key={x.type} type="button" className={pick === x.type ? "row on" : "row"} aria-expanded={pick === x.type} onClick={() => open(x.type)} title="Click to see the items">
              <div className="lab"><span>{featureLabel(x.type)}</span><span className="sp tnum">{x.searches.toLocaleString("en-US")} <span className="mute">{Math.round((x.searches / maxF) * 100)}%</span> <span className={x.mine ? "ort-up" : "mute"} style={{ minWidth: 54, display: "inline-block", textAlign: "right" }}>{x.mine ? `you ${x.mine}` : "you 0"}</span></span></div>
              <div className="bar"><i style={{ width: `${(x.searches / maxF) * 100}%` }} /><i className="mine" style={{ width: `${(x.mine / maxF) * 100}%` }} /></div>
            </button>))}
          <small className="mute">Click a line to see what Google shows in it. Green part: searches where your site is in it.</small>
        </div>
      </div>

      {pick && f && (
        <div className="aiv-card flush">
          <div className="aiv-tb">
            <b>{featureLabel(pick)}</b><span className="mute">on {f.searches.toLocaleString("en-US")} of your searches · your site is in it on {f.mine.toLocaleString("en-US")}</span>
            <span className="sp" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
              <button type="button" className={`aiv-btn sm${view === "common" ? " pri" : ""}`} onClick={() => setView("common")}>Most common items</button>
              <button type="button" className={`aiv-btn sm${view === "keywords" ? " pri" : ""}`} onClick={() => setView("keywords")}>By keyword</button>
              <button type="button" className="aiv-btn sm" onClick={() => setPick(null)}>Close</button>
            </span>
          </div>
          {rows === "loading" ? <p className="mute" style={{ padding: 16 }}>Loading</p> : view === "common" ? (
            <div className="ort-scroll"><table>
              <thead><tr><th>Item</th><th>Site</th><th className="n">Seen on</th><th>Yours</th></tr></thead>
              <tbody>{common.map((c) => <tr key={c.title}><td style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis" }} title={c.text ?? c.title}>{c.url ? <a className="aiv-lk" href={c.url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}</td><td>{c.site ?? <span className="mute">-</span>}</td><td className="n">{c.n} {c.n === 1 ? "search" : "searches"}</td><td>{c.mine ? <small className="aiv-tg ok">You</small> : <span className="mute">-</span>}</td></tr>)}
                {!common.length && <tr><td colSpan={4} className="mute" style={{ padding: 16 }}>Google shows this feature without listing items.</td></tr>}</tbody></table></div>
          ) : (
            <>
              <div className="aiv-tb" style={{ borderTop: 0 }}><label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5 }}><input type="checkbox" className="aiv-cb" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />Only searches where your site is missing</label><span className="sp mute">{byKw.length.toLocaleString("en-US")} searches</span></div>
              <div className="ort-scroll"><table>
                <thead><tr><th>Keyword</th><th className="n">Your rank</th><th>What Google shows</th></tr></thead>
                <tbody>{byKw.slice(0, 300).map((r) => <tr key={r.keywordId}><td title={r.keyword} style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500 }}>{r.keyword}</td><td className="n">{r.pos ?? <span className="mute">20+</span>}</td>
                  <td style={{ maxWidth: 640, overflow: "hidden", textOverflow: "ellipsis" }} title={r.items.map((i) => `${i.title ?? ""}${i.domain ? ` (${i.domain})` : ""}`).join("\n")}>{r.items.slice(0, 4).map((i, k) => <span key={k} style={i.mine ? { fontWeight: 600, color: "#0a8f4e" } : undefined}>{k ? " · " : ""}{i.title ?? i.domain}</span>)}{r.items.length > 4 && <span className="mute"> +{r.items.length - 4}</span>}</td></tr>)}
                  {!byKw.length && <tr><td colSpan={3} className="mute" style={{ padding: 16 }}>Your site is in it on every search.</td></tr>}</tbody></table></div>
            </>)}
        </div>)}

      <div className="aiv-card">
        <div className="ort-bh"><b>What you&apos;re missing, and what to do</b>
          {canEdit && <button type="button" className="aiv-btn sm pri" disabled={busy || ai?.status === "queued" || ai?.status === "running" || !features.length} onClick={ask}>{ai?.status === "done" ? "Ask AI again" : "Ask AI"} <small>about {usd(price)}</small></button>}</div>
        {!ai && <p className="mute" style={{ fontSize: 13, margin: "6px 0 0" }}>The AI reads every feature above, the questions, sources and businesses Google shows, and where your site is missing, then gives the changes worth most first.</p>}
        {ai && (ai.status === "queued" || ai.status === "running") && <p className="mute" style={{ fontSize: 13 }}><span className="ort-pulse" /> Reading your results pages. This takes a minute or two.</p>}
        {ai && (ai.status === "failed" || ai.status === "refused") && <p style={{ fontSize: 13, color: "#c62828" }}>{ai.error ?? "The AI could not finish. Try again."}</p>}
        {ai?.status === "done" && ai.result && (
          <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
            <p style={{ margin: 0, fontSize: 13.5 }}>{ai.result.summary}</p>
            {ai.result.actions.map((x, i) => (
              <div key={i} className="ort-aiact">
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><b>{i + 1}. {x.feature}</b><small className={`aiv-tg ${IMPACT[x.impact] ?? ""}`}>{x.impact} gain</small><small className="mute">{x.effort}</small></div>
                <p style={{ margin: "4px 0" }}>{x.missing}</p>
                <ol style={{ margin: 0, paddingLeft: 20 }}>{x.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>
                {x.keywords.length > 0 && <div className="ort-chips" style={{ marginTop: 6 }}>{x.keywords.map((k) => <small key={k} className="aiv-tg">{k}</small>)}</div>}
              </div>))}
            {ai.result.cautions.length > 0 && <p className="mute" style={{ fontSize: 12, margin: 0 }}>{ai.result.cautions.join(" ")}</p>}
            <small className="mute">Read on {new Date(ai.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · cost {usd(ai.cost)}</small>
          </div>)}
      </div>
    </div>
  );
}
