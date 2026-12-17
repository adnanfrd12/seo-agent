"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ENGINE, ENGINES, SERIES, engineColor, engineName, usd } from "@/lib/aiv/engines";
import type { ReportData } from "@/lib/aiv/report";
import { BubbleFig, LineFig } from "../charts";
import type { ReputationData } from "@/lib/aiv/reputation";
import { ReputationBlock, reputationStats } from "./extra-sections";
import { DataTable, type Column } from "../data-table";
import { Info } from "../info";
import { StatRow, Card, EmptyState, ExtLink, GreenNote, NotConnected, OriginTag, SourceLabel, Tag } from "../ui";

const p1 = (v: number | null | undefined) => (v == null ? "-" : v.toFixed(1));
const pc = (v: number | null | undefined) => (v == null ? "-" : `${v.toFixed(1)}%`);
const pos = (v: number | null | undefined) => (v == null ? "-" : `#${v.toFixed(1)}`);
const kf = (n: number | null) => (n == null ? "-" : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
const short = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const num = (n: number) => Math.round(n).toLocaleString("en-US");

/* ------------------------------------------------------------------ 2. prompts */
type PromptRow = ReportData["prompts"][number];
const monthOf = (iso: string) => iso.slice(0, 7);
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
type MonthStat = { vis: number; pos: number | null; runs: number } | null;
/** One prompt's runs in one calendar month: the share of answers naming you and the average place when named. */
function monthStat(r: PromptRow, m: string | null): MonthStat {
  if (!m) return null;
  const hs = r.history.filter((h) => monthOf(h.at) === m);
  if (!hs.length) return null;
  const named = hs.filter((h) => h.position != null);
  return { vis: (hs.filter((h) => h.detected).length / hs.length) * 100, pos: named.length ? named.reduce((s, h) => s + h.position!, 0) / named.length : null, runs: hs.length };
}
/** The change from last month to this month with an arrow: green when better (a lower place, a higher visibility), red when worse. */
function Change({ prev, cur, kind }: { prev: number | null | undefined; cur: number | null | undefined; kind: "pos" | "pct" }) {
  if (cur == null && prev == null) return <span className="mute">-</span>;
  if (prev == null) return <span className="mute" title="Not named last month">New</span>;
  if (cur == null) return <span style={{ color: "#dc2626" }} title="Named last month, not this month">Lost</span>;
  const diff = kind === "pos" ? prev - cur : cur - prev; // positive is better in both
  if (Math.abs(diff) < 0.05) return <span className="mute">0</span>;
  const up = diff > 0;
  const text = kind === "pos" ? `${Math.abs(diff).toFixed(1)}` : `${Math.abs(diff).toFixed(1)}%`;
  return <span style={{ color: up ? "#059669" : "#dc2626", fontWeight: 600, whiteSpace: "nowrap" }} title={kind === "pos" ? `${up ? "Up" : "Down"} ${text} place${text === "1.0" ? "" : "s"}` : `${up ? "Up" : "Down"} ${text}`}>{up ? "▲" : "▼"} {text}</span>;
}
const changeValue = (prev: number | null | undefined, cur: number | null | undefined, kind: "pos" | "pct") => (prev == null || cur == null ? null : kind === "pos" ? prev - cur : cur - prev);

export function PromptsSection({ d, engines }: { d: ReportData; engines: { key: string; connected: boolean }[] }) {
  const [range, setRange] = useState({ pos: "", vis: "", sent: "", cit: "" });
  // one column only for each engine that has answers in this report, in the fixed engine order
  const keys = useMemo(() => {
    const have = new Set(d.prompts.flatMap((p) => [...Object.keys(p.perEngine), ...p.history.map((h) => h.engine)]));
    return ENGINES.map((e) => e.key).filter((k) => have.has(k));
  }, [d.prompts]);
  // month to month: the month picked (newest by default) against the month with runs before it
  const months = useMemo(() => [...new Set(d.prompts.flatMap((p) => p.history.map((h) => monthOf(h.at))))].sort().reverse(), [d.prompts]);
  const [picked, setPicked] = useState("");
  const cm = months.includes(picked) ? picked : months[0] ?? null;
  const pm = cm ? months[months.indexOf(cm) + 1] ?? null : null;
  const stats = useMemo(() => new Map(d.prompts.map((p) => [p.id, { cur: monthStat(p, cm), prev: monthStat(p, pm) }])), [d.prompts, cm, pm]);
  const at = (r: PromptRow) => stats.get(r.id) ?? { cur: null, prev: null };
  const rows = useMemo(() => d.prompts.filter((p) => {
    const ok = (v: number | null | undefined, f: string) => { if (!f) return true; const [a, b] = f.split("-").map(Number); return v != null && v >= a && (b ? v <= b : true); };
    const st = stats.get(p.id);
    const vis = cm ? st?.cur?.vis ?? null : p.visibility, ps = cm ? st?.cur?.pos ?? null : p.position;
    return ok(ps, range.pos) && ok(vis, range.vis) && ok(p.sentiment, range.sent) && ok(p.citations, range.cit);
  }), [d.prompts, range, stats, cm]);
  const connected = new Set(engines.filter((e) => e.connected).map((e) => e.key));
  const cName = cm ? monthName(cm) : "", pName = pm ? monthName(pm) : "";
  const monthCols: Column<PromptRow>[] = cm ? [
    { key: "pos", label: `Avg position ${cName}`, info: "pos", num: true, asc: true, value: (r) => at(r).cur?.pos ?? null, cell: (r) => pos(at(r).cur?.pos) },
    { key: "ppos", label: pm ? `Avg position ${pName}` : "Last month", info: "pos", num: true, asc: true, value: (r) => at(r).prev?.pos ?? null, cell: (r) => pos(at(r).prev?.pos) },
    { key: "dpos", label: "Position change", num: true, value: (r) => changeValue(at(r).prev?.pos, at(r).cur?.pos, "pos"), cell: (r) => (pm ? <Change prev={at(r).prev?.pos} cur={at(r).cur?.pos} kind="pos" /> : <span className="mute">-</span>) },
    { key: "vis", label: `Visibility ${cName}`, info: "det", num: true, value: (r) => at(r).cur?.vis ?? null, cell: (r) => pc(at(r).cur?.vis) },
    { key: "pvis", label: pm ? `Visibility ${pName}` : "Last month", info: "det", num: true, value: (r) => at(r).prev?.vis ?? null, cell: (r) => pc(at(r).prev?.vis) },
    { key: "dvis", label: "Visibility change", num: true, value: (r) => changeValue(at(r).prev?.vis, at(r).cur?.vis, "pct"), cell: (r) => (pm ? <Change prev={at(r).prev?.runs ? at(r).prev?.vis : null} cur={at(r).cur?.runs ? at(r).cur?.vis : null} kind="pct" /> : <span className="mute">-</span>) },
  ] : [
    { key: "vis", label: "Visibility", info: "det", num: true, value: (r) => r.runs ? r.visibility : null, cell: (r) => (r.runs ? pc(r.visibility) : "-") },
    { key: "pos", label: "Avg position", info: "pos", num: true, asc: true, value: (r) => r.position, cell: (r) => pos(r.position) },
  ];
  const columns: Column<PromptRow>[] = [
    { key: "text", label: "Prompt", fixed: true, asc: true, value: (r) => r.text },
    ...monthCols,
    { key: "ai", label: "AI volume (est.)", info: "aivol", num: true, value: (r) => r.aiVolume, cell: (r) => kf(r.aiVolume) },
    { key: "g", label: "Google volume", info: "gvol", num: true, value: (r) => r.googleVolume, cell: (r) => kf(r.googleVolume) },
    { key: "sent", label: "Sentiment", info: "sent", num: true, value: (r) => r.sentiment, cell: (r) => pc(r.sentiment) },
    { key: "cit", label: "Citations", info: "cit", num: true, value: (r) => r.citations },
    ...keys.map((e): Column<PromptRow> => ({ key: `e_${e}`, label: engineName(e), num: true, asc: true, value: (r) => r.perEngine[e] ?? null, cell: (r) => (r.perEngine[e] != null ? pos(r.perEngine[e]) : r.outcome?.[e]?.status === "failed" ? <span title={r.outcome[e].reason ?? undefined}><Tag tone="warn">Failed</Tag></span> : r.outcome?.[e]?.status === "waiting" ? <span className="mute">Waiting</span> : r.outcome?.[e]?.status === "not_shown" ? <span className="mute" title="Google showed no AI answer for this search">Not shown</span> : connected.has(e) ? "-" : <span className="mute">off</span>) })),
    { key: "rr", label: "Reruns", value: (r) => r.every ?? 0, cell: (r) => (r.every ? `Every ${r.every} d` : "Manual") },
    { key: "cost", label: "Cost / run", info: "credit", num: true, value: (r) => r.costPerRun, cell: (r) => usd(r.costPerRun) },
  ];
  const sel = (k: keyof typeof range, label: string, opts: [string, string][]) => (
    <select className="aiv-dd" aria-label={label} value={range[k]} onChange={(e) => setRange({ ...range, [k]: e.target.value })}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  if (!d.prompts.length) return <EmptyState title="No prompts yet">Create a tracker and add prompts to see them here.</EmptyState>;
  return (
    <div className="aiv-card flush">
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} searchPlaceholder="Search prompts" csvName={cm ? `prompts-${cm}` : "prompts"} defaultSort={{ key: "pos", dir: "asc" }}
        actions={<>
          {months.length > 0 && <select className="aiv-dd" aria-label="Month" value={cm ?? ""} onChange={(e) => setPicked(e.target.value)}>
            {months.map((m, i) => <option key={m} value={m}>{monthName(m)}{months[i + 1] ? ` vs ${monthName(months[i + 1])}` : " (first month)"}</option>)}
          </select>}
          {sel("pos", "Position", [["", "Any position"], ["1-3", "Position 1 to 3"], ["4-10", "Position 4 to 10"], ["11-99", "Position 11 or lower"]])}
          {sel("vis", "Visibility", [["", "Any visibility"], ["67-100", "High (67%+)"], ["34-66", "Medium"], ["1-33", "Low (under 34%)"]])}
          {sel("sent", "Sentiment", [["", "Any sentiment"], ["67-100", "Mostly positive"], ["1-66", "Mixed or negative"]])}
          {sel("cit", "Citations", [["", "Any citations"], ["1-9", "1 to 9"], ["10-999", "10 or more"]])}
        </>}
        detail={(r) => (
          <div>
            <b>Every run of this prompt</b>
            {r.history.length ? (
              <table className="aiv-sub" style={{ marginTop: 8 }}>
                <thead><tr><th>When</th><th>Engine</th><th>Named</th><th>Position</th><th>Cost</th></tr></thead>
                <tbody>{r.history.map((h, i) => <tr key={i}><td>{short(h.at)}</td><td><span className="ed" style={{ background: engineColor(h.engine) }} /> {engineName(h.engine)}</td><td>{h.detected ? "Yes" : "No"}</td><td>{h.position ? `#${h.position}` : "-"}</td><td>{usd(h.cost)}</td></tr>)}</tbody>
              </table>
            ) : <p className="aiv-hp">No runs of this prompt in this period.</p>}
          </div>
        )} />
    </div>
  );
}

/* ------------------------------------------------------------------ 3. competitors */
type BrandStat = ReportData["brands"][number];
const COLORS = ["#2563eb", ...SERIES, "#0891b2", "#db2777", "#65a30d", "#ea580c"];
export function CompetitorsSection({ d, canEdit, onAction }: { d: ReportData; canEdit: boolean; onAction?: (name: string, action: "confirm" | "ignore" | "add") => Promise<string> }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  const colorOf = (name: string) => { const i = d.bubbles.findIndex((b) => b.name === name); return d.bubbles[i]?.me ? "#2563eb" : COLORS[(i + 1) % COLORS.length]; };
  const pts = d.bubbles.filter((b) => !hidden.has(b.name)).map((b) => ({ name: b.name, vis: b.x, pos: b.y, mentions: b.z, color: colorOf(b.name), me: b.me }));
  const act = async (name: string, a: "confirm" | "ignore") => setMsg(await onAction!(name, a));
  const columns: Column<BrandStat>[] = [
    { key: "n", label: "Brand", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <span><span className="ed" style={{ background: r.isOwn ? "#2563eb" : colorOf(r.name) }} /> <span className="pt" style={{ display: "inline" }}>{r.name}</span>{r.domain && <span className="sub"> {r.domain}</span>}</span> },
    { key: "lp", label: "Latest position", info: "lpos", num: true, asc: true, value: (r) => r.latest, cell: (r) => pos(r.latest) },
    { key: "ap", label: "Avg position", info: "pos", num: true, asc: true, value: (r) => r.position, cell: (r) => pos(r.position) },
    { key: "v", label: "Visibility", info: "bvis", num: true, value: (r) => r.visibility, cell: (r) => pc(r.visibility) },
    { key: "t3", label: "Top 3", info: "top3", num: true, value: (r) => r.top3, cell: (r) => pc(r.top3) },
    { key: "m", label: "Mentions", info: "men", num: true, value: (r) => r.mentions },
    { key: "c", label: "Citations", info: "cit", num: true, value: (r) => r.citations },
    { key: "s", label: "Share of voice", info: "sov", num: true, value: (r) => r.sov, cell: (r) => pc(r.sov) },
    { key: "se", label: "Sentiment", info: "sent", num: true, value: (r) => r.sentiment, cell: (r) => pc(r.sentiment) },
    { key: "st", label: "Status", value: (r) => r.status, cell: (r) => r.status === "you" ? <Tag tone="you">You</Tag> : r.status === "confirmed" ? <Tag>Confirmed</Tag> : r.status === "ignored" ? <Tag>Ignored</Tag>
      : canEdit && onAction ? <span style={{ display: "inline-flex", gap: 6 }}><button type="button" className="aiv-tg warn" onClick={() => act(r.name, "confirm")}>Suggested · confirm</button><button type="button" className="aiv-btn sm" onClick={() => act(r.name, "ignore")}>Ignore</button></span> : <Tag tone="warn">Suggested</Tag> },
  ];
  const gapCols: Column<ReportData["gaps"][number]>[] = [
    { key: "p", label: "Prompt", fixed: true, asc: true, value: (r) => r.prompt },
    { key: "e", label: "Missing in", asc: true, value: (r) => engineName(r.engine), cell: (r) => <><span className="ed" style={{ background: engineColor(r.engine) }} /> {engineName(r.engine)}</> },
    { key: "c", label: "Competitors named", value: (r) => r.competitors.join(", ") },
    { key: "n", label: "Count", num: true, value: (r) => r.competitors.length },
  ];
  if (!d.brands.some((b) => b.runs > 0)) return <EmptyState title="No brands named yet">Brands appear here once a tracker has collected answers.</EmptyState>;
  return (
    <>
      <div className="aiv-g2e">
        <Card title={<>Competition map <Info term="cmap" /></>} helper="Visibility across · average position up · bubble = mentions">
          <BubbleFig points={pts} label="Bubble chart of brands by visibility and average position" />
          <div className="aiv-kw" style={{ marginTop: 8 }}>
            {d.bubbles.map((b) => (
              <button key={b.name} type="button" className="aiv-chip" aria-pressed={!hidden.has(b.name)} style={{ height: 22, fontSize: 11.5 }}
                onClick={() => { const n = new Set(hidden); if (n.has(b.name)) n.delete(b.name); else n.add(b.name); setHidden(n); }}>
                <i style={{ background: colorOf(b.name) }} />{b.name}
              </button>
            ))}
          </div>
          <SourceLabel>AI runs · click a brand to show or hide it</SourceLabel>
        </Card>
        <div className="aiv-card flush">
          <div className="aiv-ct">Gaps: they are named, you are not <Info term="gap" /></div>
          <div className="aiv-cs">Prompts to win back, the most competitors first</div>
          <DataTable rows={d.gaps} columns={gapCols} rowKey={(r) => `${r.prompt}|${r.engine}`} searchable={false} csvName="gaps" pageSize={5} defaultSort={{ key: "n", dir: "desc" }} empty="No gaps: every prompt where a competitor is named also names you." />
        </div>
      </div>
      <div className="aiv-card flush mt">
        <DataTable rows={d.brands} columns={columns} rowKey={(r) => r.name} searchPlaceholder="Search brands" csvName="competitors" defaultSort={{ key: "m", dir: "desc" }} />
      </div>
      {msg && <p className="aiv-note mt" role="status">{msg}</p>}
    </>
  );
}

/* ------------------------------------------------------------------ 4. citations */
type DomainRow = ReportData["domains"][number];
type UrlRow = ReportData["urls"][number];
const TYPE_COLOR: Record<string, string> = { owned: "#0e9f6e", competitor: "#dc4a4a", editorial: "#2563eb", community: "#d98a08", directory: "#7c4ddb", reference: "#0891b2" };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
export function CitationsSection({ d }: { d: ReportData }) {
  const [filter, setFilter] = useState<"all" | "with" | "without">("all");
  const [domain, setDomain] = useState<string | null>(null);
  const t = d.citeTotals;
  const urls = d.urls.filter((u) => (!domain || u.domain === domain) && (filter === "all" || (filter === "with" ? u.names : !u.names)));
  const dCols: Column<DomainRow>[] = [
    { key: "d", label: "Domain", fixed: true, asc: true, value: (r) => r.domain, cell: (r) => <button type="button" className="aiv-lk" onClick={() => setDomain(domain === r.domain ? null : r.domain)}>{r.domain}</button> },
    { key: "t", label: "Type", info: "stype", asc: true, value: (r) => r.type, cell: (r) => <span className="aiv-tg" style={{ color: TYPE_COLOR[r.type] }}>{cap(r.type)}</span> },
    { key: "b", label: "Brands mentioned", num: true, value: (r) => r.brands },
    { key: "u", label: "URLs", num: true, value: (r) => r.urls },
    { key: "c", label: "Citations", num: true, value: (r) => r.citations },
    { key: "s", label: "Share", num: true, value: (r) => r.share, cell: (r) => pc(r.share) },
    { key: "f", label: "First seen", value: (r) => r.first, cell: (r) => short(r.first) },
    { key: "l", label: "Last seen", value: (r) => r.last, cell: (r) => short(r.last) },
  ];
  const uCols: Column<UrlRow>[] = [
    { key: "p", label: "Page", fixed: true, asc: true, value: (r) => `${r.title ?? ""} ${r.url}`, cell: (r) => <span className="pt"><ExtLink href={r.url}>{r.title || r.url}</ExtLink><span className="sub">{r.url}</span></span> },
    { key: "pr", label: "Prompts", num: true, value: (r) => r.prompts },
    { key: "b", label: "Mentioned brands", value: (r) => r.brands.join(", ") },
    { key: "e", label: "Engines", value: (r) => r.engines.map(engineName).join(", ") },
    { key: "n", label: "Names your brand", value: (r) => (r.names ? 1 : 0), cell: (r) => (r.names ? <Tag tone="ok">Yes</Tag> : "-") },
    { key: "l", label: "Links your brand", value: (r) => (r.links ? 1 : 0), cell: (r) => (r.links ? <Tag tone="ok">Yes</Tag> : "-") },
    { key: "c", label: "Citations", num: true, value: (r) => r.citations },
  ];
  if (!t.total) return <EmptyState title="No citations yet">Engines that search the web attach sources to their answers. They appear here after a run.</EmptyState>;
  return (
    <>
      <StatRow items={[
        { label: "Total citations", info: "cit", value: num(t.total), color: "#2563eb" }, { label: "Unique URLs", info: "ucit", value: num(t.urls), color: "#7c4ddb" },
        { label: "Unique domains", value: num(t.domains), color: "#0891b2" }, { label: "Brands found", info: "brands", value: num(t.brands), color: "#d98a08" },
        { label: "Citation rate", info: "crate", value: pc(t.rate), color: "#0e9f6e" }, { label: "Owned source share", info: "own", value: pc(t.ownedShare), color: "#dc4a4a" },
      ]} />
      <div className="aiv-g2">
        <Card title="Citations over time" helper="The five most cited domains, per day"><LineFig data={d.citationsByDay} series={d.topDomains.map((x, i) => ({ key: x, label: x, color: COLORS[i] }))} label="Citations over time" /></Card>
        <Card title={<>Source type mix <Info term="stype" /></>} helper="Where citations come from">
          <div className="aiv-bl">{d.typeMix.map((m) => (
            <div key={m.type}><div className="rw"><span>{cap(m.type)}</span><span>{num(m.count)}</span></div><div className="tr"><i style={{ width: `${(m.count / Math.max(...d.typeMix.map((x) => x.count), 1)) * 100}%`, background: TYPE_COLOR[m.type] }} /></div></div>
          ))}</div>
        </Card>
      </div>
      <div className="aiv-g2e mt">
        <div className="aiv-card flush"><div className="aiv-ct">Domains</div><div className="aiv-cs">Click a domain to filter the URL table</div>
          <DataTable rows={d.domains} columns={dCols} rowKey={(r) => r.domain} searchPlaceholder="Search domains" csvName="citation-domains" defaultSort={{ key: "c", dir: "desc" }} pageSize={10} /></div>
        <div className="aiv-card flush"><div className="aiv-ct">URLs{domain && <span className="sp"><button className="aiv-btn sm" type="button" onClick={() => setDomain(null)}>Clear {domain}</button></span>}</div>
          <div className="aiv-cs"><span style={{ display: "inline-flex", gap: 6 }}>{(["all", "with", "without"] as const).map((f) => <button key={f} type="button" className="aiv-btn sm aiv-rrb" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "all" ? "All" : f === "with" ? "With your brand" : "Without your brand"}</button>)}</span></div>
          <DataTable rows={urls} columns={uCols} rowKey={(r) => r.url} searchPlaceholder="Search URLs" csvName="citation-urls" defaultSort={{ key: "c", dir: "desc" }} pageSize={10} /></div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 5. sentiment */
export function SentimentSection({ d, rep, canEdit }: { d: ReportData; rep: ReputationData; canEdit: boolean }) {
  const s = d.sentiment; const total = s.split.positive + s.split.neutral + s.split.negative;
  const [open, setOpen] = useState<string | null>(null);
  void open; void setOpen;
  const cols: Column<ReportData["sentiment"]["byBrand"][number]>[] = [
    { key: "b", label: "Brand", fixed: true, asc: true, value: (r) => r.brand },
    { key: "e", label: "Engine", asc: true, value: (r) => engineName(r.engine), cell: (r) => <><span className="ed" style={{ background: engineColor(r.engine) }} /> {engineName(r.engine)}</> },
    { key: "s", label: "Sentiment", info: "sent", num: true, value: (r) => r.score, cell: (r) => pc(r.score) },
    { key: "p", label: "Positive", num: true, value: (r) => r.positive }, { key: "n", label: "Neutral", num: true, value: (r) => r.neutral }, { key: "g", label: "Negative", num: true, value: (r) => r.negative },
    { key: "m", label: "Mentions", num: true, value: (r) => r.mentions },
  ];
  if (!total && !s.byBrand.length) return <EmptyState title="No tone data yet">After a run, each answer is read for how it describes your brand and competitors.</EmptyState>;
  return (
    <>
      <StatRow items={[
        { label: "Sentiment score", info: "sent", value: pc(d.kpis.sentiment), color: "#65a30d" },
        { label: "Positive", value: total ? pc((s.split.positive / total) * 100) : "-", color: "#0e9f6e" }, { label: "Neutral", value: total ? pc((s.split.neutral / total) * 100) : "-", color: "#8b95a1" }, { label: "Negative", value: total ? pc((s.split.negative / total) * 100) : "-", color: "#dc4a4a" },
        ...reputationStats(rep),
      ]} />
      <div className="aiv-g2">
        <Card title="Sentiment over time" helper="Your brand, 7-day average"><LineFig data={s.byDay} series={[{ key: "score", label: d.meta.ownName, color: "#2563eb", me: true }]} unit="%" label="Sentiment over time" /></Card>
        <Card title="Words engines use" helper="How answers describe your brand">
          <div className="aiv-g2f">
            <div><b style={{ color: "#0e9f6e" }}>Positive</b><div className="aiv-kw" style={{ marginTop: 6 }}>{s.positive.length ? s.positive.map((k) => <span key={k.phrase} className="aiv-tg ok">{k.phrase} · {k.count}</span>) : <span className="mute">None yet</span>}</div></div>
            <div><b style={{ color: "#dc4a4a" }}>Negative</b><div className="aiv-kw" style={{ marginTop: 6 }}>{s.negative.length ? s.negative.map((k) => <span key={k.phrase} className="aiv-tg bad">{k.phrase} · {k.count}</span>) : <span className="mute">None yet</span>}</div></div>
          </div>
        </Card>
      </div>
      <div className="aiv-card flush mt"><div className="aiv-ct">By brand and engine</div><div className="aiv-cs">How each engine describes each brand</div>
        <DataTable rows={s.byBrand} columns={cols} rowKey={(r) => `${r.brand}|${r.engine}`} searchPlaceholder="Search brands" csvName="sentiment" defaultSort={{ key: "m", dir: "desc" }} /></div>
      <ReputationBlock r={rep} canEdit={canEdit} />
    </>
  );
}

/* ------------------------------------------------------------------ 6. fanouts */
export function FanoutsSection({ d, engines }: { d: ReportData; engines: string[] }) {
  const f = d.fanouts;
  const cols: Column<ReportData["fanouts"]["table"][number]>[] = [
    { key: "q", label: "Query", fixed: true, asc: true, value: (r) => r.query },
    { key: "f", label: "Fanouts", info: "fan", num: true, value: (r) => r.fanouts },
    { key: "d", label: "Detection", info: "det", num: true, value: (r) => r.detection, cell: (r) => pc(r.detection) },
    { key: "r", label: "Rank", info: "pos", num: true, asc: true, value: (r) => r.rank, cell: (r) => pos(r.rank) },
  ];
  const pcols: Column<ReportData["fanouts"]["byPrompt"][number]>[] = [
    { key: "p", label: "Prompt", fixed: true, asc: true, value: (r) => r.prompt },
    { key: "e", label: "Engines that searched", num: true, value: (r) => r.engines },
    { key: "s", label: "Searches", num: true, value: (r) => r.searches },
    { key: "u", label: "Different searches", num: true, value: (r) => r.different },
    { key: "l", label: "Last run", value: (r) => r.last },
  ];
  const detail = (r: ReportData["fanouts"]["byPrompt"][number]) => (
    <div style={{ padding: "6px 4px", display: "grid", gap: 10 }}>
      {r.runs.filter((x) => x.queries.length).map((x, i) => (
        <div key={i}>
          <div style={{ fontWeight: 600 }}><span className="ed" style={{ background: engineColor(x.engine) }} /> {engineName(x.engine)} <span className="sub">{x.date}</span> {x.detected ? <Tag tone="ok">Brand named</Tag> : <Tag tone="warn">Brand not named</Tag>}</div>
          <ol style={{ margin: "4px 0 0 20px", padding: 0 }}>{x.queries.map((q, j) => <li key={j}>{q}</li>)}</ol>
        </div>
      ))}
      {!r.runs.some((x) => x.queries.length) && <p className="aiv-hp" style={{ margin: 0 }}>No engine reported a search for this prompt.</p>}
      {r.silent.map((e) => <p key={e} className="aiv-hp" style={{ margin: 0 }}>{engineName(e)} does not report its searches.</p>)}
    </div>
  );
  const promptSearches = f.byPrompt.length ? (
    <div className="aiv-card flush mt"><div className="aiv-ct">Prompts and the searches behind them</div><div className="aiv-cs">The prompt you tracked is never a search. These are the searches each engine ran by itself to answer it. Open a row to read them.</div>
      <DataTable rows={f.byPrompt} columns={pcols} rowKey={(r) => r.id} searchPlaceholder="Search prompts" csvName="prompts-and-searches" defaultSort={{ key: "s", dir: "desc" }} detail={detail} /></div>
  ) : null;
  if (!f.searches) return <><EmptyState title="No fanout searches yet">Engines that search the web while answering show the searches they ran. They appear here after a run.</EmptyState>{promptSearches}</>;
  return (
    <>
      <StatRow items={[
        { label: "Fanout searches", info: "fan", value: num(f.searches), color: "#2563eb" }, { label: "Queries per run", info: "qpr", value: p1(f.perRun), color: "#7c4ddb" },
        { label: "Unique queries", info: "uq", value: num(f.unique), color: "#0e9f6e" }, { label: "Run coverage", info: "rcov", value: pc(f.coverage), color: "#d98a08" },
      ]} />
      <div className="aiv-g2">
        <Card title="Fanout searches per week" helper="Stacked by engine">
          <div role="img" aria-label="Fanout searches per week" style={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%"><BarChart data={f.weekly}><CartesianGrid vertical={false} stroke="var(--border)" /><XAxis dataKey="week" tick={{ fontSize: 11, fill: "var(--faint)" }} tickLine={false} axisLine={false} /><YAxis tick={{ fontSize: 11, fill: "var(--faint)" }} tickLine={false} axisLine={false} width={36} /><Tooltip /><Legend />
              {engines.map((e) => <Bar key={e} dataKey={e} name={engineName(e)} stackId="a" fill={engineColor(e)} isAnimationActive={false} />)}</BarChart></ResponsiveContainer>
          </div>
        </Card>
        <Card title={<>Probed domains <Info term="probe" /></>} helper="Sites engines searched for by name">
          <div className="aiv-bl">{f.probed.slice(0, 10).map((p) => <div key={p.domain}><div className="rw"><span>{p.domain} {p.owned && <Tag tone="ok">Owned</Tag>}</span><span>{p.appearances}</span></div><div className="tr"><i className={p.owned ? "me" : ""} style={{ width: `${(p.appearances / Math.max(...f.probed.map((x) => x.appearances), 1)) * 100}%` }} /></div></div>)}
            {!f.probed.length && <p className="aiv-hp">No engine searched for a site by name in this period.</p>}</div>
        </Card>
      </div>
      {promptSearches}
      <div className="aiv-card flush mt"><div className="aiv-ct">Wins and losses <Info term="wl" /></div><div className="aiv-cs">Each search an engine ran, and how your brand did in the answers that used it</div>
        <DataTable rows={f.table} columns={cols} rowKey={(r) => r.query} searchPlaceholder="Search queries" csvName="fanouts" defaultSort={{ key: "f", dir: "desc" }} /></div>
    </>
  );
}

/* ------------------------------------------------------------------ 7, 8, 9, 10 */
export function TrafficSection({ d }: { d: ReportData }) {
  const t = d.traffic;
  if (!t.connected) return <NotConnected what="Google Analytics">Connect Google Analytics in Integrations to see the people who came from AI answers.</NotConnected>;
  const names = t.rows.map((r) => r.source);
  const cols: Column<ReportData["traffic"]["rows"][number]>[] = [
    { key: "s", label: "AI source", fixed: true, asc: true, value: (r) => r.source, cell: (r) => <><span className="ed" style={{ background: (r.engine && ENGINE[r.engine]?.color) || "#8b95a1" }} /> {r.source}</> },
    { key: "n", label: "Sessions", num: true, value: (r) => r.sessions }, { key: "sh", label: "Share of AI", num: true, value: (r) => (t.sessions ? (r.sessions / t.sessions) * 100 : 0), cell: (r) => pc(t.sessions ? (r.sessions / t.sessions) * 100 : 0) },
    { key: "u", label: "Users", num: true, value: (r) => r.users }, { key: "e", label: "Engaged", num: true, value: (r) => r.engaged }, { key: "k", label: "Key events", num: true, value: (r) => r.keyEvents },
    { key: "cr", label: "Conversion rate", num: true, value: (r) => (r.sessions ? (r.keyEvents / r.sessions) * 100 : 0), cell: (r) => pc(r.sessions ? (r.keyEvents / r.sessions) * 100 : 0) },
  ];
  return (
    <>
      <GreenNote headline="These numbers undercount AI visits.">Many assistants open links without telling Google Analytics where the visitor came from, so those visits land in Direct. Treat these as the visits we can prove.</GreenNote>
      <StatRow items={[
        { label: "AI sessions", info: "ais", value: num(t.sessions), color: "#111827", source: "Google Analytics" }, { label: "AI share of sessions", info: "aishare", value: pc(t.share), color: "#64748b", source: "Google Analytics" },
        { label: "Users from AI", info: "aiusers", value: num(t.users), color: "#0891b2", source: "Google Analytics" }, { label: "Engaged sessions", value: num(t.engaged), color: "#0e9f6e", source: "Google Analytics" },
        { label: "Key events", info: "aikev", value: num(t.keyEvents), color: "#7c3aed", source: "Google Analytics" },
      ]} />
      {t.rows.length ? (
        <>
          <div className="aiv-g2">
            <Card title="AI sessions per day" helper="By the AI that sent them"><LineFig data={t.byDay} series={names.map((n, i) => ({ key: n, label: n, color: (t.rows[i].engine && ENGINE[t.rows[i].engine!]?.color) || COLORS[i + 1] }))} label="AI sessions per day" /></Card>
            <Card title="Which AI sends visitors" helper="Sessions in this period"><div className="aiv-bl">{t.rows.map((r) => <div key={r.source}><div className="rw"><span>{r.source}</span><span>{num(r.sessions)}</span></div><div className="tr"><i style={{ width: `${(r.sessions / Math.max(...t.rows.map((x) => x.sessions), 1)) * 100}%`, background: (r.engine && ENGINE[r.engine]?.color) || "#8b95a1" }} /></div></div>)}</div></Card>
          </div>
          <div className="aiv-card flush mt"><div className="aiv-ct">By AI source</div><DataTable rows={t.rows} columns={cols} rowKey={(r) => r.source} searchable={false} csvName="ai-traffic" /></div>
        </>
      ) : <p className="aiv-hp" style={{ marginTop: 12 }}>Google Analytics shows no sessions from AI assistants in this period.</p>}
    </>
  );
}

export function RecsSection({ d }: { d: ReportData }) {
  const cols: Column<ReportData["recs"][number]>[] = [
    { key: "p", label: "Priority", asc: true, value: (r) => ({ High: 0, Medium: 1, Low: 2 })[r.priority], cell: (r) => <Tag tone={r.priority === "High" ? "bad" : r.priority === "Medium" ? "warn" : undefined}>{r.priority}</Tag> },
    { key: "w", label: "What to do", fixed: true, value: (r) => r.what, cell: (r) => <span className="pt">{r.what}</span> },
    { key: "y", label: "Why", value: (r) => r.why },
    { key: "a", label: "", value: () => "", cell: (r) => <Link className="aiv-btn sm" href={r.href}>{r.label}</Link> },
  ];
  return <div className="aiv-card flush"><DataTable rows={d.recs} columns={cols} rowKey={(r) => r.what} searchable={false} csvName="recommendations" defaultSort={{ key: "p", dir: "asc" }} empty="No recommendations: nothing in the data calls for action right now." /></div>;
}
void OriginTag;
