"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";
import { markRecAction } from "@/app/(dashboard)/organic-rank-tracker/rec-actions";
import { useToast } from "@/components/aiv/dialog";
import { KIND_LABEL, stepsFor, type Kind } from "@/lib/ort/recs";
import { fmtPos } from "@/lib/ort/format";
import { KeywordTools } from "./ai-box";
import { OInfo } from "./oinfo";
import "./ort.css";

export interface RecRow { id: string; keywordId: string; keyword: string; target: string | null; kind: string; priority: string; gain: number | null; basis: string | null; facts: { position?: number | null; old?: number | null; volume?: number | null; impressions28?: number | null; clicks28?: number | null; page?: string | null; source?: string }; status: string; engine: string; device: string; doneAt: string | null; positionAtDone: number | null }
const PRI: Record<string, number> = { high: 0, medium: 1, low: 2 };
const SRC: Record<string, string> = { self: "Checked by us", gsc: "Search Console", bing: "Bing Webmaster" };
/** one plain sentence per kind of tip, shown on the summary cards */
const ABOUT: Record<string, string> = {
  push_top3: "On page 1, below the top 3. A better page can move them up.",
  near_page_one: "On page 2, close to page 1.",
  dropped: "Fell 5 or more places since the last check.",
  low_clicks: "Seen often in Google, rarely clicked. Fix the title and description.",
  wrong_page: "A different page ranks than the one you chose.",
  two_pages: "Two of your pages take turns ranking.",
  weak_page: "Ranks low. The page needs more depth.",
  not_ranking: "Not in the top 20. Needs a page about the keyword.",
};
const WHEN = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(iso));

export function RecTable({ trackerId, rows, canEdit, depth = 20 }: { trackerId: string; rows: RecRow[]; canEdit: boolean; depth?: number }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => rows.filter((r) => (status === "all" || r.status === status) && (kind === "all" || r.kind === kind) && (!q || r.keyword.includes(q.toLowerCase()))).sort((a, b) => (b.gain ?? -1) - (a.gain ?? -1) || PRI[a.priority] - PRI[b.priority]), [rows, status, kind, q]);
  const nOpen = rows.filter((r) => r.status === "open").length, nDone = rows.length - nOpen;
  const groups = useMemo(() => {
    const m = new Map<string, { n: number; gain: number }>();
    for (const r of rows) if (r.status === "open") { const g = m.get(r.kind) ?? { n: 0, gain: 0 }; g.n++; g.gain += r.gain ?? 0; m.set(r.kind, g); }
    return [...m.entries()].sort((a, b) => b[1].gain - a[1].gain);
  }, [rows]);
  const mark = (id: string, done: boolean) => start(async () => { const r = await markRecAction(id, done); toast(r.ok ? (done ? "Marked done." : "Reopened.") : r.error); if (r.ok) router.refresh(); });
  return (
    <div style={{ display: "grid", gap: 12 }}>
    <div className="ort-recsum">
      {groups.map(([k, g]) => (
        <button key={k} type="button" className="ort-recard" aria-pressed={kind === k} onClick={() => { setKind(kind === k ? "all" : k); setStatus("open"); }}>
          <b>{KIND_LABEL[k as Kind] ?? k}</b>
          <span className="tnum"><strong>{g.n.toLocaleString("en-US")}</strong> keyword{g.n === 1 ? "" : "s"}{g.gain > 0 ? ` · about ${g.gain.toLocaleString("en-US")} more clicks a month` : ""}</span>
          <small>{ABOUT[k] ?? ""}</small>
        </button>))}
    </div>
    <div className="aiv-card flush">
      <div className="aiv-tb">
        <input className="aiv-in" type="search" placeholder="Search keywords" aria-label="Search recommendations" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="aiv-in" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="open">Open</option><option value="done">Done</option><option value="all">Open and done</option></select>
        <select className="aiv-in" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">Every kind</option>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <span className="sp mute">{list.length.toLocaleString("en-US")} shown · {nOpen.toLocaleString("en-US")} open, {nDone.toLocaleString("en-US")} done · click a row for the steps</span>
      </div>
      <div className="ort-scroll"><table>
        <thead><tr><th>Keyword</th><th className="n">Now</th><th>Problem</th><th>First step</th><th className="n">More clicks a month<OInfo metric="recgain" /></th><th>Priority<OInfo metric="recpri" /></th><th>Your page</th><th>&nbsp;</th></tr></thead>
        <tbody>
          {!list.length && <tr><td colSpan={8} className="mute" style={{ padding: 20 }}>Nothing matches.</td></tr>}
          {list.map((r) => {
            const label = KIND_LABEL[r.kind as Kind] ?? r.kind;
            return (
              <Fragment key={r.id}>
                <tr data-open={String(open === r.id)} onClick={(e) => { if (!(e.target as Element).closest("a,button")) setOpen(open === r.id ? null : r.id); }} style={{ cursor: "pointer" }}>
                  <td title={r.keyword} style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500 }}>{r.keyword}</td><td className="n">{r.facts.position != null ? fmtPos(r.facts.position, r.facts.source !== "self") : <span className="mute" title={`Not in the top ${depth}`}>{depth}+</span>}</td>
                  <td><span className="aiv-tg">{label}</span></td>
                  <td style={{ maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis" }} title={stepsFor(r.kind as Kind, { keyword: r.keyword, page: r.facts.page ?? null, chosen: r.target })[0]}>{stepsFor(r.kind as Kind, { keyword: r.keyword, page: r.facts.page ?? null, chosen: r.target })[0]}</td>
                  <td className="n">{r.gain != null ? r.gain.toLocaleString("en-US") : <span className="mute">-</span>}</td>
                  <td><span className={`aiv-tg${r.priority === "high" ? " bad" : r.priority === "medium" ? " warn" : ""}`}>{r.priority[0].toUpperCase() + r.priority.slice(1)}</span></td>
                  <td>{r.facts.page ? <a className="aiv-lk" href={r.facts.page} target="_blank" rel="noreferrer">{(() => { try { return new URL(r.facts.page).pathname; } catch { return r.facts.page; } })()}</a> : <span className="mute">-</span>}</td>
                  <td>{canEdit && (r.status === "open" ? <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => mark(r.id, true)}>Mark done</button> : <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => mark(r.id, false)}>Reopen</button>)}</td>
                </tr>
                {open === r.id && <tr><td colSpan={8} style={{ whiteSpace: "normal", background: "var(--a-soft, #f6f7f9)" }}>
                  <div className="ort-det">
                    <div>
                      <div className="ort-lbl">What we see</div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        <li>Ranking now: {r.facts.position != null ? fmtPos(r.facts.position, r.facts.source !== "self") : `not in the top ${depth}`}; at the check before: {r.facts.old != null ? fmtPos(r.facts.old, r.facts.source !== "self") : "not found"} <span className="mute">({SRC[r.facts.source ?? "self"]})</span></li>
                        {r.facts.volume != null && <li>Monthly searches: {r.facts.volume.toLocaleString("en-US")} <span className="mute">(DataForSEO)</span></li>}
                        {r.facts.impressions28 != null && <li>Shown {r.facts.impressions28.toLocaleString("en-US")} times and clicked {(r.facts.clicks28 ?? 0).toLocaleString("en-US")} times in the last 28 days <span className="mute">(Search Console)</span></li>}
                        {r.gain != null && <li>Possible gain: about {r.gain} clicks a month, worked out from {r.basis === "impressions" ? "your own impressions in Search Console" : "the search volume"}.</li>}
                        {r.status === "done" && r.doneAt && <li>Done on {WHEN(r.doneAt)} at position {r.positionAtDone != null ? fmtPos(r.positionAtDone) : "not found"}, now {r.facts.position != null ? fmtPos(r.facts.position) : "not found"}.</li>}
                      </ul>
                      <div className="ort-lbl" style={{ marginTop: 10 }}>What to do, in order</div>
                      <ol style={{ margin: 0, paddingLeft: 20 }}>{stepsFor(r.kind as Kind, { keyword: r.keyword, page: r.facts.page ?? null, chosen: r.target }).map((s, i) => <li key={i}>{s}</li>)}</ol>
                    </div>
                    <KeywordTools trackerId={trackerId} keywordId={r.keywordId} engine={r.engine} device={r.device} canEdit={canEdit} />
                  </div>
                </td></tr>}
              </Fragment>);
          })}
        </tbody></table></div>
    </div>
    </div>
  );
}
