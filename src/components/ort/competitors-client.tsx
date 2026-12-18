"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addCompetitorAction, removeCompetitorAction } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { ignoreSiteAction } from "@/app/(dashboard)/organic-rank-tracker/comp-actions";
import { useToast } from "@/components/aiv/dialog";
import { OInfo } from "./oinfo";
import "./ort.css";

export interface CompStat { id: string; domain: string; colour: string; you: boolean; found: number; total: number; top3: number; top10: number; avg: number | null; above: number; below: number }
export interface CompKw { id: string; keyword: string; volume: number | null; you: number | null; comps: Record<string, number | null> }
export interface OtherSite { domain: string; kind: string; keywords: number; avg: number | null; ignored: boolean; main: boolean; score: number; star: boolean; why: string }
const cell = (p: number | null | undefined, depth: number) => (p == null ? <span className="mute">not in top {depth}</span> : p);

export function CompetitorsClient({ trackerId, depth, stats, kw, comps, sites, canEdit, max = 10 }: { trackerId: string; depth: number; stats: CompStat[]; kw: CompKw[]; comps: { id: string; domain: string; colour: string }[]; sites: OtherSite[]; canEdit: boolean; max?: number }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [filter, setFilter] = useState<"all" | "above" | "below">("all");
  const [showIgnored, setShowIgnored] = useState(false);
  const act = (f: () => Promise<{ ok: boolean; error?: string; message?: string }>) => start(async () => { const r = await f(); toast(r.ok ? (r.message ?? "Done.") : (r.error ?? "Something went wrong.")); if (r.ok) router.refresh(); });
  const leader = (r: CompKw) => { let best: { name: string; p: number } | null = r.you != null ? { name: "You", p: r.you } : null; for (const c of comps) { const p = r.comps[c.id]; if (p != null && (!best || p < best.p)) best = { name: c.domain, p }; } return best?.name ?? "-"; };
  const rows = kw.filter((r) => filter === "all" || (filter === "above" ? comps.some((c) => r.comps[c.id] != null && (r.you == null || r.comps[c.id]! < r.you)) : r.you != null && comps.every((c) => r.comps[c.id] == null || r.you! < r.comps[c.id]!)));
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="aiv-note ok" style={{ padding: "10px 14px", borderRadius: 8, background: "#ecfdf3", color: "#05603a" }}><b>Competitors cost nothing extra.</b> A competitor is never searched for: its place is read from the results pages your own keywords already paid for. A competitor that ranks below the top {depth} shows as not in top {depth}. A tracker follows up to {max} competitors. ★ marks the sites most likely to be your real competitors, rated 0 to 99.</div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>You and your competitors</div>
        {comps.length === 0 && <div className="aiv-state"><b>No competitor chosen yet</b><span>Pick one from &ldquo;Other sites in your results&rdquo; below.</span></div>}
        <div className="ort-scroll"><table>
          <thead><tr><th>Site</th><th className="n">Keywords found<OInfo metric="cfound" /></th><th className="n">In top 3</th><th className="n">In top 10</th><th className="n">Average position<OInfo metric="avgpos" /></th><th className="n">Ranks above you on<OInfo metric="cabove" /></th><th className="n">You rank above it on<OInfo metric="cbelow" /></th><th>&nbsp;</th></tr></thead>
          <tbody>{stats.map((s) => <tr key={s.id}><td><i style={{ display: "inline-block", width: 9, height: 9, borderRadius: 9, background: s.colour, marginRight: 6 }} /><a className="aiv-lk" href={`https://${s.domain}`} target="_blank" rel="noreferrer">{s.domain}</a>{s.you && <small className="aiv-tg ok" style={{ marginLeft: 6 }}>You</small>}</td>
            <td className="n">{s.found} of {s.total}</td><td className="n">{s.top3}</td><td className="n">{s.top10}</td><td className="n">{s.avg ?? "-"}</td><td className="n">{s.you ? "-" : s.above}</td><td className="n">{s.you ? "-" : s.below}</td>
            <td>{!s.you && canEdit && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => removeCompetitorAction(trackerId, s.id))}>Remove</button>}</td></tr>)}</tbody></table></div>
      </div>
      {comps.length > 0 && (
        <div className="aiv-card flush">
          <div className="aiv-tb"><b>Who ranks where</b><select className="aiv-in" aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">All keywords</option><option value="above">A competitor ranks above you</option><option value="below">You rank above all of them</option></select><span className="sp mute">{rows.length} keywords</span></div>
          <div className="ort-scroll"><table>
            <thead><tr><th>Keyword</th><th className="n">Monthly searches</th><th className="n">You</th>{comps.map((c) => <th key={c.id} className="n"><i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 8, background: c.colour, marginRight: 4 }} />{c.domain}</th>)}<th>Leader</th></tr></thead>
            <tbody>{rows.slice(0, 300).map((r) => <tr key={r.id}><td>{r.keyword}</td><td className="n">{r.volume?.toLocaleString("en-US") ?? "-"}</td><td className="n"><b>{cell(r.you, depth)}</b></td>{comps.map((c) => <td key={c.id} className="n">{cell(r.comps[c.id], depth)}</td>)}<td>{leader(r)}</td></tr>)}</tbody></table></div>
        </div>)}
      <div className="aiv-card flush">
        <div className="aiv-tb"><b>Other sites in your results</b>
          {canEdit && (() => { const picks = sites.filter((s) => s.star && !s.ignored).slice(0, Math.max(0, max - comps.length)); return picks.length > 0 && <button type="button" className="aiv-btn sm pri" disabled={busy} onClick={() => act(async () => { let n = 0; for (const p of picks) { const r = await addCompetitorAction(trackerId, p.domain); if (!r.ok) return n ? { ok: true, message: `${n} added. ${r.error}` } : r; n++; } return { ok: true, message: `${n} competitor${n === 1 ? "" : "s"} added. $0.00 extra.` }; })}>Add the {picks.length} starred</button>; })()}
          <span className="sp"><label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5 }}><input type="checkbox" className="aiv-cb" checked={showIgnored} onChange={(e) => setShowIgnored(e.target.checked)} />Show ignored sites</label></span></div>
        <div className="ort-scroll"><table>
          <thead><tr><th>Site</th><th>Match</th><th>Kind</th><th className="n">Keywords found</th><th className="n">Average position</th><th>&nbsp;</th></tr></thead>
          <tbody>{sites.filter((s) => showIgnored || !s.ignored).slice(0, 100).map((s) => <tr key={s.domain}><td><span aria-hidden style={{ display: "inline-block", width: 16, color: "#d97706" }}>{s.star ? "★" : ""}</span><a className="aiv-lk" href={`https://${s.domain}`} target="_blank" rel="noreferrer">{s.domain}</a>{s.main && <small className="aiv-tg ok" style={{ marginLeft: 6 }}>Main competitor</small>}{s.star && <span className="sr-only"> (suggested)</span>}</td>
            <td title={s.why}><b className="tnum" style={{ color: s.score >= 70 ? "#0a8f4e" : s.score >= 40 ? "#b45309" : "var(--a-mute)" }}>{s.score}</b> <span className="mute">({s.why})</span></td><td>{s.kind}</td><td className="n">{s.keywords.toLocaleString("en-US")}</td><td className="n">{s.avg ?? "-"}</td>
            <td>{canEdit && <span style={{ display: "inline-flex", gap: 6 }}>{!s.ignored && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(() => addCompetitorAction(trackerId, s.domain))}>Add as competitor</button>}<button type="button" className="aiv-btn sm" disabled={busy} onClick={() => act(async () => { const r = await ignoreSiteAction(trackerId, s.domain, !s.ignored); return r.ok ? { ok: true, message: s.ignored ? "Site is back in the list." : "Site ignored." } : r; })}>{s.ignored ? "Stop ignoring" : "Ignore"}</button></span>}</td></tr>)}
            {!sites.length && <tr><td colSpan={6} className="mute" style={{ padding: 16 }}>No other sites yet. They appear after a run.</td></tr>}</tbody></table></div>
      </div>
    </div>
  );
}
