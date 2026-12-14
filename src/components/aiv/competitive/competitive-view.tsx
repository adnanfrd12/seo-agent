"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { findMorePromptsAction, marketEstimateAction, rescanPagesAction, setActionStatusAction } from "@/app/(dashboard)/ai-visibility/competitive/actions";
import { ENGINE } from "@/lib/aiv/engines";
import type { ActionLine, ActionStatus, CompetitiveData, MarketLine, PageLine, PromptLine, SiteLine } from "@/lib/aiv/competitive";
import { DataTable, type Column } from "../data-table";
import { Dialog, useToast } from "../dialog";
import { Card, EmptyState, ExtLink, SourceLabel, StatRow, Tag } from "../ui";

const dot = (k: string) => <i key={k} title={ENGINE[k]?.name ?? k} style={{ display: "inline-block", width: 9, height: 9, borderRadius: 9, background: ENGINE[k]?.color ?? "#888", marginRight: 3 }} />;
const dots = (ks: string[]) => (ks.length ? <span style={{ whiteSpace: "nowrap" }}>{ks.map(dot)}</span> : null);
const posWith = (p: number | null, ks: string[]) => (p == null && !ks.length ? "-" : <>{pos(p)} {dots(ks)}</>);
const num = (n: number) => n.toLocaleString("en-US");
const pos = (p: number | null) => (p == null ? "-" : `#${p}`);
const Chips = <T extends string>({ value, set, items }: { value: T; set: (v: T) => void; items: { key: T; label: string; count?: number }[] }) => (
  <div className="aiv-kw" role="group" style={{ margin: "0 0 10px" }}>{items.map((i) => <button key={i.key} type="button" className="aiv-chip" aria-pressed={value === i.key} onClick={() => set(i.key)}>{i.label}{i.count != null && ` (${i.count})`}</button>)}</div>
);
const statusTag = (s: PromptLine["status"]) => (s === "missing" ? <Tag tone="bad">Missing</Tag> : s === "lead" ? <Tag tone="warn">They lead</Tag> : <Tag tone="ok">You win</Tag>);

export function Glance({ d }: { d: CompetitiveData }) {
  return (
    <div className="aiv-card flush">
      <DataTable rows={d.competitors} rowKey={(r) => r.name} searchable={false} csvName="competitors-at-a-glance" pageSize={20}
        columns={[
          { key: "n", label: "Competitor", fixed: true, asc: true, value: (r) => r.name, cell: (r) => <b>{r.name}{r.domain && <span className="mute"> · {r.domain}</span>}</b> },
          { key: "a", label: "Answers naming them", num: true, value: (r) => r.named },
          { key: "y", label: "Answers naming you", num: true, value: (r) => r.you },
          { key: "m", label: "Missing", num: true, value: (r) => r.missing },
          { key: "l", label: "They lead", num: true, value: (r) => r.lead },
          { key: "w", label: "You win", num: true, value: (r) => r.win },
          { key: "d", label: "AI demand you miss", num: true, value: (r) => r.demand, cell: (r) => (r.demand ? num(r.demand) : "-") },
          { key: "o", label: "", value: () => "", cell: (r) => (r.name === d.selected ? <Tag tone="you">Open</Tag> : <Link className="aiv-btn sm" href={`/ai-visibility/competitive?c=${encodeURIComponent(r.name)}`}>Open</Link>) },
        ] as Column<(typeof d.competitors)[number]>[]} />
    </div>
  );
}

export function HeadToHead({ d }: { d: CompetitiveData }) {
  const c = d.cards;
  return (
    <>
      <StatRow items={[
        { label: "Prompts you are missing", value: c.missing, color: "#dc4a4a", helper: `Named instead of ${d.own}`, source: "Your runs" },
        { label: "Prompts where they lead", value: c.lead, color: "#d99a2b", helper: "You are named, they rank higher", source: "Your runs" },
        { label: "Prompts you win", value: c.win, color: "#1f9d66", helper: "You rank above them or alone", source: "Your runs" },
        { label: "AI demand you miss", value: num(c.demand), color: "#7a5af8", helper: "Estimated, from the missing prompts", source: "Prompt AI volume" },
        { label: "Their cited pages", value: c.pages, color: "#2e90fa", helper: "Pages of theirs the engines cite", source: "Your runs" },
        { label: "Sites naming only them", value: c.sites, color: "#0e9384", helper: "Never next to you", source: "Your runs" },
      ]} />
      <div className="g2e mt" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))" }}>
        <div className="aiv-card flush"><div className="aiv-ct">By engine</div><div className="aiv-cs">Share of the prompts asked on each engine that name each brand.</div>
          <DataTable rows={d.byEngine} rowKey={(r) => r.engine} searchable={false} csvName="by-engine" frozen={false} columns={[
            { key: "e", label: "Engine", fixed: true, asc: true, value: (r) => ENGINE[r.engine]?.name ?? r.engine, cell: (r) => <>{dot(r.engine)}{ENGINE[r.engine]?.name ?? r.engine}</> },
            { key: "t", label: "Name them", num: true, value: (r) => r.their, cell: (r) => `${r.their.toFixed(0)}%` },
            { key: "y", label: "Name you", num: true, value: (r) => r.yours, cell: (r) => `${r.yours.toFixed(0)}%` },
            { key: "g", label: "Gap", num: true, value: (r) => r.gap, cell: (r) => `${r.gap > 0 ? "+" : ""}${r.gap.toFixed(0)} pts` },
            { key: "l", label: "Leader", value: (r) => r.leader, cell: (r) => (r.leader === "them" ? <Tag tone="bad">{d.selected}</Tag> : r.leader === "you" ? <Tag tone="ok">You</Tag> : <Tag>Even</Tag>) },
          ] as Column<(typeof d.byEngine)[number]>[]} /></div>
        <div className="aiv-card flush"><div className="aiv-ct">By topic</div><div className="aiv-cs">Where the missing prompts sit.</div>
          <DataTable rows={d.byTopic} rowKey={(r) => r.topic} searchable={false} csvName="by-topic" frozen={false} columns={[
            { key: "t", label: "Topic", fixed: true, asc: true, value: (r) => r.topic },
            { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
            { key: "m", label: "Missing", num: true, value: (r) => r.missing },
            { key: "l", label: "They lead", num: true, value: (r) => r.lead },
            { key: "w", label: "You win", num: true, value: (r) => r.win },
          ] as Column<(typeof d.byTopic)[number]>[]} /></div>
      </div>
    </>
  );
}

export function PromptsTable({ d }: { d: CompetitiveData }) {
  const [tab, setTab] = useState<"missing" | "lead" | "win" | "all">("missing");
  const n = (s: PromptLine["status"]) => d.prompts.filter((p) => p.status === s).length;
  const rows = tab === "all" ? d.prompts : d.prompts.filter((p) => p.status === tab);
  return (
    <>
      <Chips value={tab} set={setTab} items={[{ key: "missing", label: "Missing", count: n("missing") }, { key: "lead", label: "They lead", count: n("lead") }, { key: "win", label: "You win", count: n("win") }, { key: "all", label: "All", count: d.prompts.length }]} />
      <div className="aiv-card flush">
        <DataTable rows={rows} rowKey={(r) => r.id} csvName="prompts-they-win" searchPlaceholder="Search prompts" empty="No prompts in this group." columns={[
          { key: "p", label: "Prompt", fixed: true, asc: true, value: (r) => r.text },
          { key: "s", label: "Status", asc: true, value: (r) => r.status, cell: (r) => statusTag(r.status) },
          { key: "a", label: "AI volume", num: true, value: (r) => r.ai, cell: (r) => (r.ai == null ? "-" : num(r.ai)) },
          { key: "g", label: "Google volume", num: true, value: (r) => r.google, cell: (r) => (r.google == null ? "-" : num(r.google)) },
          { key: "y", label: "Your position", num: true, asc: true, value: (r) => r.yourPos, cell: (r) => posWith(r.yourPos, r.yourEngines) },
          { key: "t", label: "Their position", num: true, asc: true, value: (r) => r.theirPos, cell: (r) => posWith(r.theirPos, r.theirEngines) },
          { key: "w", label: "Engines they win", value: (r) => r.winEngines.length, cell: (r) => dots(r.winEngines) ?? "-" },
          { key: "c", label: "Their cited page", asc: true, value: (r) => r.page ?? "", cell: (r) => (r.page ? <ExtLink href={r.page} /> : "-") },
          { key: "k", label: "Top site naming them", asc: true, value: (r) => r.site ?? "", cell: (r) => (r.site ? <ExtLink href={r.site} /> : "-") },
          { key: "o", label: "Topic", asc: true, hidden: true, value: (r) => r.topic },
        ] as Column<PromptLine>[]} />
      </div>
      <p className="aiv-hp" style={{ marginTop: 8 }}>The wider prompt database (real questions you do not track yet) is a paid DataForSEO lookup and is not part of this page yet.</p>
    </>
  );
}

const DASH = "-";
const ago = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : DASH);
const yes = (v: boolean | null) => (v == null ? DASH : v ? "Yes" : "No");
const gapTone = (g: PageLine["gap"]) => (g === "Match" ? "ok" : g === "Not read" ? undefined : g === "No page" ? "bad" : "warn") as "ok" | "bad" | "warn" | undefined;

/** "Rescan their pages" (free) with the date their pages were last read. */
export function RescanButton({ d }: { d: CompetitiveData }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition();
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--a-mute)" }}>
      Pages read {d.scan.read} of {d.scan.total}{d.scan.lastRead && <> · last {ago(d.scan.lastRead)}</>}
      <button type="button" className="aiv-btn sm" disabled={busy || !d.pages.length} onClick={() => start(async () => { const r = await rescanPagesAction(d.selected ?? ""); toast(r.ok ? r.message : r.error); if (r.ok) router.refresh(); })}>
        {busy ? "Starting…" : "Rescan their pages"} <small>free</small>
      </button>
    </span>
  );
}

export function PagesTable({ d }: { d: CompetitiveData }) {
  const [type, setType] = useState<string>("all");
  if (!d.pages.length) return <EmptyState title="No cited pages of theirs yet">Their own pages show up here once an answer that names them cites their site.</EmptyState>;
  const types = [...new Set(d.pages.map((p) => p.scan.type).filter((t): t is string => !!t))];
  const rows = type === "all" ? d.pages : type === "nopage" ? d.pages.filter((p) => !p.closest) : d.pages.filter((p) => p.scan.type === type);
  return (
    <>
      <Chips value={type} set={setType} items={[{ key: "all", label: "All", count: d.pages.length }, ...types.map((t) => ({ key: t, label: t[0].toUpperCase() + t.slice(1), count: d.pages.filter((p) => p.scan.type === t).length })), { key: "nopage", label: "No page of yours", count: d.pages.filter((p) => !p.closest).length }]} />
      <div className="aiv-card flush">
        <DataTable rows={rows} rowKey={(r) => r.url} csvName="their-cited-pages" searchPlaceholder="Search their pages" frozen detail={(r) => <PageDetail p={r} d={d} />} columns={[
          { key: "u", label: "Their page", fixed: true, asc: true, value: (r) => r.title ?? r.url, cell: (r) => <><ExtLink href={r.url} />{r.title && <div className="mute">{r.title}</div>}</> },
          { key: "t", label: "Page type", asc: true, value: (r) => r.scan.type ?? "", cell: (r) => (r.scan.type ? <Tag>{r.scan.type}</Tag> : r.scan.error ? <span className="mute" title={r.scan.error}>Couldn&apos;t read</span> : DASH) },
          { key: "c", label: "Citations", num: true, value: (r) => r.citations },
          { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
          { key: "d", label: "Updated", value: (r) => r.scan.updated ?? "", cell: (r) => ago(r.scan.updated) },
          { key: "w", label: "Words", num: true, value: (r) => r.scan.words, cell: (r) => (r.scan.words == null ? DASH : num(r.scan.words)) },
          { key: "y", label: "Your closest page", asc: true, value: (r) => r.closest?.url ?? "", cell: (r) => (r.closest ? <ExtLink href={r.closest.url} /> : <span className="mute">None</span>) },
          { key: "g", label: "Gap", asc: true, value: (r) => r.gap, cell: (r) => <Tag tone={gapTone(r.gap)}>{r.gap}</Tag> },
          { key: "e", label: "Cited by", hidden: true, value: (r) => r.engines.length, cell: (r) => dots(r.engines) ?? DASH },
          { key: "a", label: "", value: () => "", cell: (r) => <AddToPlan d={d} promptIds={r.promptIds} /> },
        ] as Column<PageLine>[]} />
      </div>
      <p className="aiv-hp" style={{ margin: "8px 0 0" }}>Pages are read by {"SEO Insights"} itself at no cost. Referring domains and Google top 10 keywords per page are not part of this read.</p>
    </>
  );
}

function PageDetail({ p, d }: { p: PageLine; d: CompetitiveData }) {
  const mine = p.closest?.scan ?? null;
  const checks: { label: string; evidence: "Strong" | "Mixed"; theirs: ReactNode; yours: ReactNode }[] = [
    { label: "Answer in the first third", evidence: "Mixed", theirs: yes(p.scan.answerEarly), yours: mine ? yes(mine.answerEarly) : DASH },
    { label: "Last updated", evidence: "Strong", theirs: ago(p.scan.updated), yours: mine ? ago(mine.updated) : DASH },
    { label: "Words", evidence: "Mixed", theirs: p.scan.words == null ? DASH : num(p.scan.words), yours: mine?.words == null ? DASH : num(mine.words) },
    { label: "Figures (prices, %, sizes)", evidence: "Mixed", theirs: p.scan.figures ?? DASH, yours: mine?.figures ?? DASH },
    { label: "Table", evidence: "Mixed", theirs: yes(p.scan.hasTable), yours: mine ? yes(mine.hasTable) : DASH },
    { label: "List", evidence: "Mixed", theirs: yes(p.scan.hasList), yours: mine ? yes(mine.hasList) : DASH },
    { label: "Schema types", evidence: "Mixed", theirs: p.scan.schema.join(", ") || DASH, yours: mine ? mine.schema.join(", ") || DASH : DASH },
  ];
  const ps = d.prompts.filter((x) => p.promptIds.includes(x.id));
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!p.scan.read && <p className="aiv-hp" style={{ margin: 0 }}>{p.scan.error ? `Their page could not be read: ${p.scan.error}` : "Their page has not been read yet. Use Rescan their pages."}</p>}
      <table className="aiv-mini"><thead><tr><th>Check</th><th>Evidence</th><th>Their page</th><th>{p.closest ? "Your closest page" : "Your page"}</th></tr></thead>
        <tbody>{checks.map((c) => <tr key={c.label}><td>{c.label}</td><td><Tag tone={c.evidence === "Strong" ? "ok" : "warn"}>{c.evidence}</Tag> <span className="mute">Page read</span></td><td>{c.theirs}</td><td>{c.yours}</td></tr>)}</tbody></table>
      {p.scan.headings.length > 0 && <div><b>Their headings</b><ul style={{ margin: "4px 0 0", paddingLeft: 18, lineHeight: 1.6 }}>{p.scan.headings.slice(0, 15).map((h, i) => <li key={i} style={{ marginLeft: (h.level - 1) * 12 }}>{h.text}</li>)}</ul></div>}
      <div><b>Every prompt this page is cited for ({ps.length})</b>
        <table className="aiv-mini"><thead><tr><th>Prompt</th><th>Status</th><th>AI volume</th><th>Google volume</th><th>You</th><th>Them</th><th>Engines they win</th></tr></thead>
          <tbody>{ps.map((x) => <tr key={x.id}><td>{x.text}</td><td>{statusTag(x.status)}</td><td className="n">{x.ai == null ? DASH : num(x.ai)}</td><td className="n">{x.google == null ? DASH : num(x.google)}</td><td>{posWith(x.yourPos, x.yourEngines)}</td><td>{posWith(x.theirPos, x.theirEngines)}</td><td>{dots(x.winEngines) ?? DASH}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

/** Sets the plan action that targets these prompts to Planned. */
function AddToPlan({ d, promptIds }: { d: CompetitiveData; promptIds: string[] }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition();
  const a = d.plan.find((x) => x.promptIds.some((id) => promptIds.includes(id)));
  if (!a) return null;
  if (a.status !== "suggested") return <Tag tone="ok">{STATUS_LABEL[a.status]}</Tag>;
  return <button type="button" className="aiv-btn sm" disabled={busy} title={a.action} onClick={(e) => { e.stopPropagation(); start(async () => { const r = await setActionStatusAction(d.selected ?? "", a.id, "planned"); toast(r.ok ? "Added to the plan as Planned." : r.error); if (r.ok) router.refresh(); }); }}>Add to plan</button>;
}

/** Questions from the wider prompt database (DataForSEO LLM Mentions) where their site is cited and yours is not. */
export function MarketPrompts({ d }: { d: CompetitiveData }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition();
  const [open, setOpen] = useState(false); const [est, setEst] = useState<{ line: string; connected: boolean } | null>(null);
  const ask = async () => { setOpen(true); const r = await marketEstimateAction(); setEst(r.ok ? { line: r.line, connected: r.connected } : { line: r.error, connected: false }); };
  return (
    <div className="aiv-card flush mt">
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px 0" }}>
        <div style={{ flex: 1 }}><div className="aiv-ct">From the wider prompt database <SourceLabel>DataForSEO</SourceLabel></div>
          <div className="aiv-cs">Real questions where {d.compDomain ?? "their site"} is cited and yours is not. It covers ChatGPT and Google AI Overview only, and its ChatGPT data is US English.{d.market.fetchedAt && <> Searched {ago(d.market.fetchedAt)}.</>}</div></div>
        <button type="button" className="aiv-btn sm" disabled={!d.compDomain} onClick={ask}>Find more prompts <small>paid</small></button>
      </div>
      {d.market.rows.length ? (
        <DataTable rows={d.market.rows} rowKey={(r) => `${r.platform}|${r.question}`} csvName="wider-prompts" searchPlaceholder="Search questions" defaultSort={{ key: "a", dir: "desc" }} columns={[
          { key: "q", label: "Question", fixed: true, asc: true, value: (r) => r.question, cell: (r) => <span style={{ whiteSpace: "normal" }}>{r.question}</span> },
          { key: "p", label: "Where seen", asc: true, value: (r) => r.platform, cell: (r) => (r.platform === "chat_gpt" ? "ChatGPT" : "Google AI Overview") },
          { key: "a", label: "AI volume", num: true, value: (r) => r.ai, cell: (r) => (r.ai == null ? DASH : num(r.ai)) },
          { key: "g", label: "Google volume", num: true, value: (r) => r.google, cell: (r) => (r.google == null ? DASH : num(r.google)) },
          { key: "c", label: "Their site", asc: true, value: (r) => (r.cited ? "Cited" : "Found, not cited"), cell: (r) => <Tag tone={r.cited ? "bad" : undefined}>{r.cited ? "Cited" : "Found, not cited"}</Tag> },
          { key: "t", label: "Tracked", asc: true, value: (r) => (r.tracked ? "Tracked" : "Not tracked"), cell: (r) => (r.tracked ? <Tag tone="ok">Tracked</Tag> : <span className="mute">Not tracked</span>) },
        ] as Column<MarketLine>[]} />
      ) : <p className="aiv-hp" style={{ margin: 14 }}>Not searched yet. &quot;Find more prompts&quot; shows its cost before anything is spent.</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title="Find more prompts" actions={<>
        <button type="button" className="aiv-btn" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className="aiv-btn pri" disabled={busy || !est?.connected} onClick={() => start(async () => { const r = await findMorePromptsAction(d.selected ?? ""); toast(r.ok ? r.message : r.error); setOpen(false); if (r.ok) router.refresh(); })}>{busy ? "Starting…" : "Search"}</button>
      </>}>
        <p style={{ margin: "0 0 8px" }}>Searches DataForSEO&apos;s database of real AI answers for questions that cite {d.compDomain} and not {d.ownDomain ?? "your site"}.</p>
        <p style={{ margin: 0 }}><b>Cost:</b> {est ? est.line : "Working it out…"}</p>
        {est && !est.connected && <p className="aiv-hp">DataForSEO is not connected. Add it in Integrations first.</p>}
      </Dialog>
    </div>
  );
}

export function SitesTable({ d }: { d: CompetitiveData }) {
  const [tab, setTab] = useState<"them" | "both" | "you" | "all">("them");
  const n = (k: SiteLine["both"]) => d.sites.filter((s) => s.both === k).length;
  const rows = tab === "all" ? d.sites : d.sites.filter((s) => s.both === tab);
  return (
    <>
      <Chips value={tab} set={setTab} items={[{ key: "them", label: "Only them", count: n("them") }, { key: "both", label: "Both", count: n("both") }, { key: "you", label: "Only you", count: n("you") }, { key: "all", label: "All", count: d.sites.length }]} />
      <div className="aiv-card flush">
        <DataTable rows={rows} rowKey={(r) => r.domain} csvName="sites-naming-them" searchPlaceholder="Search sites" empty="No sites in this group." columns={[
          { key: "d", label: "Site", fixed: true, asc: true, value: (r) => r.domain, cell: (r) => <ExtLink href={r.domain} /> },
          { key: "n", label: "Names them", num: true, value: (r) => r.names },
          { key: "y", label: "Names you", num: true, value: (r) => r.you },
          { key: "g", label: "Gap", num: true, value: (r) => r.gap, cell: (r) => (r.gap > 0 ? `+${r.gap}` : String(r.gap)) },
          { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
          { key: "a", label: "Pages", num: true, value: (r) => r.pages },
          { key: "e", label: "Example page", hidden: true, value: (r) => r.example ?? "", cell: (r) => (r.example ? <ExtLink href={r.example} /> : "-") },
        ] as Column<SiteLine>[]} />
      </div>
      <p className="aiv-hp" style={{ marginTop: 8 }}>Pages on these sites are read each night once they are cited. How each page names them, and the outreach pitch, are written by you: nothing is sent automatically.</p>
    </>
  );
}

export function Why({ d }: { d: CompetitiveData }) {
  const best = (f: (c: (typeof d.scorecard)[number]) => number | null, low = false) => { const v = d.scorecard.map(f).filter((x): x is number => x != null); return v.length ? (low ? Math.min(...v) : Math.max(...v)) : null; };
  const levers: { label: string; evidence: string; what: string; f: (c: (typeof d.scorecard)[number]) => number | null; show: (c: (typeof d.scorecard)[number]) => string; low?: boolean }[] = [
    { label: "Named in answers", evidence: "Strong", what: "Share of answers that name the brand. Raise it with pages that match what the engines search for and with mentions on other sites.", f: (c) => c.visibility, show: (c) => `${c.visibility.toFixed(0)}%` },
    { label: "Ranked in the top 3", evidence: "Strong", what: "Share of answers where the brand is in the first three. Put the answer early on a focused page.", f: (c) => c.top3, show: (c) => `${c.top3.toFixed(0)}%` },
    { label: "Position when named", evidence: "Strong", what: "Average place in the answer when the brand is named. Lower is better.", f: (c) => c.position, show: (c) => (c.position == null ? "-" : `#${c.position.toFixed(1)}`), low: true },
    { label: "Other sites in their answers", evidence: "Strong", what: "Distinct outside sites cited in answers that name the brand. See Who mentions them for the ones to approach.", f: (c) => c.sites, show: (c) => String(c.sites) },
    { label: "Pages cited", evidence: "Strong", what: "Pages cited in the answers that name the brand.", f: (c) => c.citations, show: (c) => String(c.citations) },
    { label: "Sentiment", evidence: "Mixed", what: "Average tone of what the answers say about the brand.", f: (c) => c.sentiment, show: (c) => (c.sentiment == null ? "-" : c.sentiment.toFixed(0)) },
  ];
  return (
    <>
      <GreenNoteLike>{d.why}</GreenNoteLike>
      <div className="aiv-card flush mt">
        <div className="aiv-ct">What AI rewards, brand by brand</div><div className="aiv-cs">The best figure in each row is marked green.</div>
        <DataTable rows={levers} rowKey={(r) => r.label} searchable={false} csvName="scorecard" frozen columns={[
          { key: "l", label: "What AI rewards", fixed: true, asc: true, value: (r) => r.label, cell: (r) => <><b>{r.label}</b><div className="mute" style={{ maxWidth: 320, whiteSpace: "normal" }}>{r.what}</div></> },
          { key: "e", label: "Evidence", asc: true, value: (r) => r.evidence, cell: (r) => <Tag tone={r.evidence === "Strong" ? "ok" : "warn"}>{r.evidence}</Tag> },
          ...d.scorecard.map((c) => ({ key: `c-${c.name}`, label: c.isYou ? `${c.name} (you)` : c.name, num: true, value: (r: (typeof levers)[number]) => r.f(c), cell: (r: (typeof levers)[number]) => { const b = best(r.f, r.low); const v = r.f(c); return <span style={v != null && b != null && v === b ? { color: "#1f9d66", fontWeight: 700 } : undefined}>{r.show(c)}</span>; } })),
        ] as Column<(typeof levers)[number]>[]} />
      </div>
      <p className="aiv-hp" style={{ marginTop: 8 }}>Words, last update and answer placement are compared page by page in Their cited pages. Referring domains and Google review counts are not measured here. Levers with no proven lift (llms.txt, extra schema markup, layout alone) are left out of the plan on purpose.</p>
    </>
  );
}
function GreenNoteLike({ children }: { children: string }) {
  return <div className="aiv-card" style={{ borderLeft: "3px solid #1f9d66" }}><div className="aiv-ct">The short answer</div><p style={{ margin: "6px 0 0", lineHeight: 1.6 }}>{children}</p></div>;
}

const STATUS_LABEL: Record<ActionStatus, string> = { suggested: "Suggested", planned: "Planned", in_progress: "In progress", done: "Done", dismissed: "Dismissed" };
const pct = (v: number) => `${v.toFixed(0)}%`;

function StatusPicker({ d, a }: { d: CompetitiveData; a: ActionLine }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition();
  return (
    <select className="aiv-dd" aria-label={`Status of: ${a.action}`} value={a.status} disabled={busy} onClick={(e) => e.stopPropagation()}
      onChange={(e) => { const v = e.target.value as ActionStatus; start(async () => { const r = await setActionStatusAction(d.selected ?? "", a.id, v); toast(r.ok ? r.message : r.error); if (r.ok) router.refresh(); }); }}>
      {(Object.keys(STATUS_LABEL) as ActionStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
    </select>
  );
}

export function Plan({ d }: { d: CompetitiveData }) {
  const toast = useToast();
  const live = d.plan.filter((a) => a.status !== "dismissed");
  const demand = live.reduce((s, a) => s + a.demand, 0), prompts = new Set(live.flatMap((a) => a.promptIds)).size;
  if (!d.plan.length) return <EmptyState title="Nothing to plan yet">The plan fills in once the runs show prompts you miss or sites that name only them.</EmptyState>;
  const copy = () => {
    const text = live.map((a, i) => `${i + 1}. [${STATUS_LABEL[a.status]}] ${a.action}\n   ${a.why}\n${a.steps.map((s) => `   - ${s}`).join("\n")}`).join("\n\n");
    navigator.clipboard.writeText(`Game plan against ${d.selected}\n\n${text}`).then(() => toast("Plan copied."), () => toast("Couldn't copy."));
  };
  return (
    <>
      <StatRow items={[
        { label: "Actions", value: live.length, color: "#2e90fa", helper: "Built from your runs", source: "Your runs" },
        { label: "Prompts targeted", value: prompts, color: "#7a5af8", helper: "Across all actions", source: "Your runs" },
        { label: "AI demand at stake", value: num(demand), color: "#d99a2b", helper: "Estimated", source: "Prompt AI volume" },
        { label: "Planned or in progress", value: live.filter((a) => a.status === "planned" || a.status === "in_progress").length, color: "#0891b2", helper: "Saved on this plan" },
        { label: "Done", value: live.filter((a) => a.status === "done").length, color: "#1f9d66", helper: "With a baseline" },
      ]} />
      <div className="aiv-card flush mt">
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "10px 12px 0" }}><button type="button" className="aiv-btn sm" onClick={copy}>Copy plan</button></div>
        <DataTable rows={d.plan} rowKey={(r) => r.id} csvName="game-plan" searchable={false} defaultSort={{ key: "d", dir: "desc" }} frozen
          detail={(r) => <PlanDetail a={r} d={d} />} columns={[
            { key: "a", label: "Action", fixed: true, asc: true, value: (r) => r.action, cell: (r) => <span style={{ whiteSpace: "normal", opacity: r.status === "dismissed" ? 0.55 : 1 }}>{r.action}</span> },
            { key: "t", label: "Type", asc: true, value: (r) => r.type, cell: (r) => <Tag>{r.type}</Tag> },
            { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
            { key: "d", label: "AI demand", num: true, value: (r) => r.demand, cell: (r) => (r.demand ? num(r.demand) : DASH) },
            { key: "i", label: "Impact", asc: true, value: (r) => r.impact },
            { key: "f", label: "Effort", asc: true, value: (r) => r.effort },
            { key: "e", label: "Evidence", asc: true, value: (r) => r.evidence },
            { key: "s", label: "Status", asc: true, value: (r) => STATUS_LABEL[r.status], cell: (r) => <StatusPicker d={d} a={r} /> },
          ] as Column<ActionLine>[]} />
      </div>
      <Card title="Left out on purpose" helper="Not in the plan, and why.">
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li><b>Fix access for AI bots.</b> Comes from the AI bot visits section of the report (404s and robots.txt), not from this competitor.</li>
          <li><b>Reviews.</b> Needs the Google review lookup, which is not part of this page yet.</li>
          <li><b>llms.txt, extra schema markup, layout changes.</b> No proven lift in the studies the brief cites, so no action is created for them.</li>
        </ul>
      </Card>
    </>
  );
}
function PlanDetail({ a, d }: { a: ActionLine; d: CompetitiveData }) {
  const ps = d.prompts.filter((x) => a.promptIds.includes(x.id));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p style={{ margin: 0 }}><b>Why.</b> {a.why}</p>
      <div><b>Steps</b><ol style={{ margin: "4px 0 0", paddingLeft: 20, lineHeight: 1.7 }}>{a.steps.map((s) => <li key={s}>{s}</li>)}</ol></div>
      <div><b>How it is measured.</b> The share of answers on these prompts that name you and that name {d.selected}. Now: you {pct(a.current.you)}, them {pct(a.current.them)} of {a.current.runs} answers.
        {a.status === "done" && a.baseline && <> Marked done {ago(a.doneAt)}. Before: you {pct(a.baseline.you)}, them {pct(a.baseline.them)}. {a.after && a.after.runs ? <>After: you {pct(a.after.you)}, them {pct(a.after.them)} ({a.after.runs} answers since).</> : <>No runs since then yet.</>}</>}
      </div>
      {ps.length > 0 && <div><b>Every prompt this targets ({ps.length})</b>
        <table className="aiv-mini"><thead><tr><th>Prompt</th><th>Status</th><th>AI volume</th><th>You</th><th>Them</th></tr></thead>
          <tbody>{ps.map((x) => <tr key={x.id}><td>{x.text}</td><td>{statusTag(x.status)}</td><td className="n">{x.ai == null ? DASH : num(x.ai)}</td><td>{posWith(x.yourPos, x.yourEngines)}</td><td>{posWith(x.theirPos, x.theirEngines)}</td></tr>)}</tbody></table></div>}
      <div><Link className="aiv-btn sm" href={a.type === "Get mentioned" ? "/backlinks" : "/ai-visibility#fa"}>{a.type === "Get mentioned" ? "Open backlinks" : "Open the fanouts in the report"}</Link></div>
    </div>
  );
}
