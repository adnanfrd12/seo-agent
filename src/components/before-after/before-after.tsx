"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addNoteAction, compareAction, deleteNoteAction, type Comparison } from "@/app/(dashboard)/search-console/before-after/actions";
import { useToast } from "@/components/aiv/dialog";
import type { GoogleUpdate, Row, Verdict } from "@/lib/before-after/compare";
import "@/components/ort/ort.css";
import "./before-after.css";

export interface Note { id: string; day: string; title: string; page: string | null }
type Pick = { kind: "note"; id: string; start: string; end: null; page: string | null; label: string } | { kind: "google"; id: string; start: string; end: string | null; page: null; label: string } | { kind: "day"; id: "day"; start: string; end: null; page: null; label: string };

const VERDICT: Record<Verdict, { label: string; cls: string }> = {
  improved: { label: "Improved", cls: "up" }, declined: { label: "Declined", cls: "down" }, same: { label: "No change", cls: "same" },
  new: { label: "Newly shown", cls: "up soft" }, gone: { label: "No longer shown", cls: "down soft" }, thin: { label: "Not enough data", cls: "same soft" },
};
const CARDS: { k: Verdict; tip: string }[] = [
  { k: "improved", tip: "Moved up at least 1 place and at least a tenth of where it was." },
  { k: "declined", tip: "Moved down at least 1 place and at least a tenth of where it was." },
  { k: "same", tip: "Moved less than that." },
  { k: "new", tip: "Shown after, not before." },
  { k: "gone", tip: "Shown before, not after." },
  { k: "thin", tip: "Fewer than 10 impressions on one side, too few to judge." },
];
const sd = (iso: string, year = false) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const range = (a: string, b: string) => `${sd(a)} to ${sd(b, true)}`;
const num = (n: number) => n.toLocaleString("en-US");
const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));
const pathOf = (u: string) => { try { const x = new URL(u); return x.pathname + x.search || "/"; } catch { return u; } };

export function BeforeAfter({ notes, updates, pages, lastDay, canEdit }: { notes: Note[]; updates: GoogleUpdate[]; pages: string[]; lastDay: string; canEdit: boolean }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const first: Pick | null = notes[0] ? { kind: "note", id: notes[0].id, start: notes[0].day, end: null, page: notes[0].page, label: notes[0].title }
    : updates.find((u) => u.end && u.end < lastDay) ? (() => { const u = updates.find((x) => x.end && x.end < lastDay)!; return { kind: "google" as const, id: u.id, start: u.start, end: u.end, page: null, label: u.name }; })() : null;
  const [pick, setPick] = useState<Pick | null>(first);
  const [days, setDays] = useState(7);
  const [page, setPage] = useState<string>(first?.page ?? "");
  const [res, setRes] = useState<Comparison | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState<Verdict | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ k: keyof Row; dir: 1 | -1 }>({ k: "change", dir: -1 });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ day: lastDay, title: "", page: "" });

  useEffect(() => {
    if (!pick) return;
    let live = true;
    start(async () => {
      const r = await compareAction(pick.start, pick.end, days, page || null);
      if (!live) return;
      if (r.ok) { setRes(r); setErr(null); } else { setRes(null); setErr(r.error); }
    });
    return () => { live = false; };
  }, [pick, days, page]);

  const chips = useMemo(() => {
    const c: (Pick & { dot: string; when: string })[] = [
      ...notes.map((n) => ({ kind: "note" as const, id: n.id, start: n.day, end: null, page: n.page, label: n.title, dot: "you", when: sd(n.day, true) })),
      ...updates.map((u) => ({ kind: "google" as const, id: u.id, start: u.start, end: u.end, page: null, label: u.name, dot: /spam/i.test(u.name) ? "spam" : "core", when: u.end && u.end !== u.start ? `${sd(u.start)} to ${sd(u.end, true)}` : sd(u.start, true) })),
    ];
    return c.sort((a, b) => b.start.localeCompare(a.start));
  }, [notes, updates]);
  const shown = all ? chips : chips.slice(0, 8);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = (res?.rows ?? []).filter((r) => (!filter || r.verdict === filter) && (!t || r.query.toLowerCase().includes(t)));
    const v = (r: Row) => { const x = r[sort.k]; return x == null ? (sort.dir === 1 ? Infinity : -Infinity) : x; };
    return [...list].sort((a, b) => { const x = v(a), y = v(b); return typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) * sort.dir : ((x as number) - (y as number)) * sort.dir; });
  }, [res, filter, q, sort]);

  const choose = (p: Pick) => { setPick(p); setFilter(null); if (p.kind === "note") setPage(p.page ?? ""); };
  const save = () => start(async () => {
    const r = await addNoteAction(form.day, form.title, form.page || null);
    if (!r.ok) { toast(r.error); return; }
    setAdding(false); setForm({ day: lastDay, title: "", page: "" });
    choose({ kind: "note", id: r.id, start: form.day, end: null, page: form.page || null, label: form.title });
    router.refresh();
  });
  const remove = (id: string) => start(async () => { if (!window.confirm("Remove this change from the list?")) return; const r = await deleteNoteAction(id); if (!r.ok) toast(r.error); else { if (pick?.id === id) setPick(null); router.refresh(); } });
  const head = (k: keyof Row, label: string, n = true) => (
    <th className={n ? "n" : undefined} aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"} onClick={() => setSort((s) => (s.k === k ? { k, dir: (s.dir * -1) as 1 | -1 } : { k, dir: k === "query" ? 1 : -1 }))}>
      {label}{sort.k === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</th>);

  const s = res?.sum;
  const skipped = res?.skipped?.includes("|") ? `Google's rollout, ${range(res.skipped.split("|")[0], res.skipped.split("|")[1])}, is skipped.` : res?.skipped ? `${sd(res.skipped, true)} is skipped.` : "";
  return (
    <div className="ba">
      <div className="aiv-card ba-pick">
        <div className="ba-row">
          <span className="ba-lab">Compare around</span>
          <div className="ba-chips">
            {shown.map((c) => (
              <span key={`${c.kind}:${c.id}`} className={`ba-chip${pick?.kind === c.kind && pick.id === c.id ? " on" : ""}`}>
                <button type="button" onClick={() => choose(c)} title={c.page ? `Page: ${c.page}` : c.label}><i className={`ba-dot ${c.dot}`} />{c.label}<small>{c.when}</small></button>
                {c.kind === "note" && canEdit && <button type="button" className="ba-x" aria-label={`Remove ${c.label}`} onClick={() => remove(c.id)}>×</button>}
              </span>))}
            {chips.length > 8 && <button type="button" className="aiv-lk" onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all (${chips.length})`}</button>}
          </div>
        </div>
        <div className="ba-row">
          <label className="ba-lab" htmlFor="ba-day">Or a date</label>
          <input id="ba-day" type="date" className="aiv-in" max={lastDay} value={pick?.kind === "day" ? pick.start : ""} onChange={(e) => e.target.value && choose({ kind: "day", id: "day", start: e.target.value, end: null, page: null, label: sd(e.target.value, true) })} />
          <span className="ba-lab" style={{ marginLeft: 12 }}>Window</span>
          <div className="ba-seg" role="group" aria-label="Days on each side">{[7, 14, 28].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}</div>
          <span className="ba-lab" style={{ marginLeft: 12 }}>Searches for</span>
          <select className="aiv-in" value={page} onChange={(e) => setPage(e.target.value)} style={{ maxWidth: 320 }}>
            <option value="">All pages</option>
            {page && !pages.includes(page) && <option value={page}>{pathOf(page)}</option>}
            {pages.map((p) => <option key={p} value={p}>{pathOf(p)}</option>)}
          </select>
          {canEdit && <button type="button" className="aiv-btn sm pri" style={{ marginLeft: "auto" }} onClick={() => setAdding((a) => !a)}>Add a change</button>}
        </div>
        {adding && (
          <div className="ba-row ba-add">
            <input type="date" className="aiv-in" max={lastDay} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} aria-label="Day of the change" />
            <input className="aiv-in" style={{ flex: 1, minWidth: 220 }} placeholder="What you changed, e.g. Rewrote the vanity page title" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <select className="aiv-in" value={form.page} onChange={(e) => setForm({ ...form, page: e.target.value })} style={{ maxWidth: 280 }} aria-label="Page changed">
              <option value="">Whole site</option>
              {pages.map((p) => <option key={p} value={p}>{pathOf(p)}</option>)}
            </select>
            <button type="button" className="aiv-btn sm pri" disabled={busy || !form.title.trim() || !form.day} onClick={save}>Save</button>
            <button type="button" className="aiv-btn sm" onClick={() => setAdding(false)}>Cancel</button>
          </div>)}
      </div>

      {!pick && <div className="aiv-card"><div className="aiv-state"><b>Pick a change, a Google update or a date</b><span>Add the changes you make (a new title, a rewritten page, new links) with their day, and come back a week later.</span></div></div>}
      {err && <p className="ba-err">{err}</p>}
      {pick && res && (
        <>
          <p className="ba-sum">
            <b>{range(res.b1, res.b2)}</b> compared with <b>{res.afterDays ? range(res.a1, res.afterDays < res.days ? res.lastDay : res.a2) : range(res.a1, res.a2)}</b> (Pacific time). {skipped}
            {page && <> Only searches <b>{pathOf(page)}</b> was shown for.</>}
            {busy && <span className="mute"> Updating</span>}
          </p>
          {!res.afterDays && <div className="aiv-card"><div className="aiv-state"><b>Too early</b><span>The days after {pick.end ? "the rollout" : "this change"} aren&apos;t in Search Console yet. Google adds each day 2 to 3 days later. Latest day in: {sd(res.lastDay, true)}.</span></div></div>}
          {res.afterDays > 0 && res.afterDays < res.days && <p className="ba-warn">Only {res.afterDays} of the {res.days} days after are in Search Console so far, so these numbers can still move.</p>}
          {res.afterDays > 0 && s && (
            <>
              <div className="ba-cards">
                {CARDS.map((c) => (
                  <button key={c.k} type="button" className={`ba-card ${VERDICT[c.k].cls}`} aria-pressed={filter === c.k} title={c.tip} onClick={() => setFilter((f) => (f === c.k ? null : c.k))}>
                    <span>{VERDICT[c.k].label}</span><b>{num(s[c.k])}</b></button>))}
                <div className="ba-card stat" title="The middle of all position changes. Positive means up.">
                  <span>Median change</span><b className={s.median == null || s.median === 0 ? "" : s.median > 0 ? "pos" : "neg"}>{s.median == null ? "-" : s.median > 0 ? `+${s.median}` : s.median}</b></div>
                <div className="ba-card stat" title={`${num(s.clicksB)} before, ${num(s.clicksA)} after`}>
                  <span>Clicks</span><b className={s.clicksA - s.clicksB > 0 ? "pos" : s.clicksA - s.clicksB < 0 ? "neg" : ""}>{signed(s.clicksA - s.clicksB)}</b><small>{num(s.clicksB)} to {num(s.clicksA)}</small></div>
                <div className="ba-card stat" title={`${num(s.impB)} before, ${num(s.impA)} after`}>
                  <span>Impressions</span><b className={s.impA - s.impB > 0 ? "pos" : s.impA - s.impB < 0 ? "neg" : ""}>{signed(s.impA - s.impB)}</b><small>{num(s.impB)} to {num(s.impA)}</small></div>
              </div>
              <div className="aiv-card flush">
                <div className="aiv-tb">
                  <input className="aiv-in" placeholder="Search keywords" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
                  {filter && <button type="button" className="aiv-btn sm" onClick={() => setFilter(null)}>{VERDICT[filter].label} ×</button>}
                  <span className="sp mute">{num(rows.length)} searches</span>
                </div>
                <div className="ort-scroll"><table>
                  <thead><tr>{head("query", "Keyword", false)}{head("before", "Before")}{head("after", "After")}{head("change", "Change")}{head("clicksB", "Clicks before")}{head("clicksA", "Clicks after")}<th className="n">Clicks change</th>{head("impA", "Impressions after")}<th>Verdict</th></tr></thead>
                  <tbody>
                    {rows.slice(0, 500).map((r) => (
                      <tr key={r.query}>
                        <td title={r.query} style={{ maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", fontWeight: 500 }}>{r.query}</td>
                        <td className="n">{r.before ?? <span className="mute">-</span>}</td>
                        <td className="n">{r.after ?? <span className="mute">-</span>}</td>
                        <td className="n">{r.change == null ? <span className="mute">-</span> : <span className={`ba-pill ${r.verdict === "improved" ? "up" : r.verdict === "declined" ? "down" : "same"}`}>{r.change > 0 ? `+${r.change}` : r.change}</span>}</td>
                        <td className="n">{num(r.clicksB)}</td>
                        <td className="n">{num(r.clicksA)}</td>
                        <td className={`n ${r.clicksA - r.clicksB > 0 ? "pos" : r.clicksA - r.clicksB < 0 ? "neg" : "mute"}`}>{signed(r.clicksA - r.clicksB)}</td>
                        <td className="n">{num(r.impA)}</td>
                        <td><span className={`ba-v ${VERDICT[r.verdict].cls}`}>{VERDICT[r.verdict].label}</span></td>
                      </tr>))}
                    {!rows.length && <tr><td colSpan={9} className="mute" style={{ padding: 16 }}>No searches match.</td></tr>}
                  </tbody></table></div>
                {rows.length > 500 && <p className="mute" style={{ padding: "8px 12px", fontSize: 12 }}>Showing the first 500. Search or filter to narrow it.</p>}
              </div>
              <p className="ba-foot">Position is Google&apos;s average for each search over the days on each side, weighted by impressions. Positive change means it moved up. Searches Google keeps private are not listed, so clicks here can be lower than your Search Console total. Source: Google Search Console. Google update dates: Google Search Status Dashboard.</p>
            </>)}
        </>)}
    </div>
  );
}
