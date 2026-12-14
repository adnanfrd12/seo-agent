"use client";

import Link from "next/link";
import { useState } from "react";
import { ENGINE } from "@/lib/aiv/engines";
import type { CompetitiveData, ActionLine, PageLine, PromptLine, SiteLine } from "@/lib/aiv/competitive";
import { DataTable, type Column } from "../data-table";
import { Card, EmptyState, ExtLink, StatRow, Tag } from "../ui";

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

export function PagesTable({ d }: { d: CompetitiveData }) {
  if (!d.pages.length) return <EmptyState title="No cited pages of theirs yet">Their own pages show up here once an answer that names them cites their site.</EmptyState>;
  return (
    <div className="aiv-card flush">
      <DataTable rows={d.pages} rowKey={(r) => r.url} csvName="their-cited-pages" searchPlaceholder="Search their pages" columns={[
        { key: "u", label: "Their page", fixed: true, asc: true, value: (r) => r.title ?? r.url, cell: (r) => <><ExtLink href={r.url} />{r.title && <div className="mute">{r.title}</div>}</> },
        { key: "c", label: "Citations", num: true, value: (r) => r.citations },
        { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
        { key: "e", label: "Cited by", value: (r) => r.engines.length, cell: (r) => dots(r.engines) ?? "-" },
      ] as Column<PageLine>[]} />
      <p className="aiv-hp" style={{ margin: 8 }}>Page type, word count, last update and your closest page need their pages to be read (a paid step, about $0.00015 a page). Not read yet.</p>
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
      <p className="aiv-hp" style={{ marginTop: 8 }}>Site type, how each page names them and the outreach pitch need the cited pages to be read, which is a paid step and is not built yet.</p>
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
      <p className="aiv-hp" style={{ marginTop: 8 }}>Not measured here yet: words on the page, last update, answer in the first third, referring domains and Google review counts. They need the page scan and the reviews lookup. Levers with no proven lift (llms.txt, extra schema markup, layout alone) are left out of the plan on purpose.</p>
    </>
  );
}
function GreenNoteLike({ children }: { children: string }) {
  return <div className="aiv-card" style={{ borderLeft: "3px solid #1f9d66" }}><div className="aiv-ct">The short answer</div><p style={{ margin: "6px 0 0", lineHeight: 1.6 }}>{children}</p></div>;
}

export function Plan({ d }: { d: CompetitiveData }) {
  const demand = d.plan.reduce((s, a) => s + a.demand, 0), prompts = new Set(d.plan.flatMap((a) => a.promptTexts)).size;
  if (!d.plan.length) return <EmptyState title="Nothing to plan yet">The plan fills in once the runs show prompts you miss or sites that name only them.</EmptyState>;
  return (
    <>
      <StatRow items={[
        { label: "Actions", value: d.plan.length, color: "#2e90fa", helper: "Suggested from your runs", source: "Your runs" },
        { label: "Prompts targeted", value: prompts, color: "#7a5af8", helper: "Across all actions", source: "Your runs" },
        { label: "AI demand at stake", value: num(demand), color: "#d99a2b", helper: "Estimated", source: "Prompt AI volume" },
      ]} />
      <div className="aiv-card flush mt">
        <DataTable rows={d.plan} rowKey={(r) => r.id} csvName="game-plan" searchable={false} defaultSort={{ key: "d", dir: "desc" }}
          detail={(r) => <PlanDetail a={r} />} columns={[
            { key: "a", label: "Action", fixed: true, asc: true, value: (r) => r.action, cell: (r) => <span style={{ whiteSpace: "normal" }}>{r.action}</span> },
            { key: "t", label: "Type", asc: true, value: (r) => r.type, cell: (r) => <Tag>{r.type}</Tag> },
            { key: "p", label: "Prompts", num: true, value: (r) => r.prompts },
            { key: "d", label: "AI demand", num: true, value: (r) => r.demand, cell: (r) => (r.demand ? num(r.demand) : "-") },
            { key: "i", label: "Impact", asc: true, value: (r) => r.impact },
            { key: "f", label: "Effort", asc: true, value: (r) => r.effort },
            { key: "e", label: "Evidence", asc: true, value: (r) => r.evidence },
            { key: "s", label: "Status", value: () => "Suggested", cell: () => <Tag>Suggested</Tag> },
          ] as Column<ActionLine>[]} />
      </div>
      <Card title="Left out on purpose" helper="Not in the plan, and why.">
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          <li><b>Fix access for AI bots.</b> Needs the Cloudflare bot data, which is not connected for this client.</li>
          <li><b>Reviews.</b> Needs the Google review lookup, which is not part of this page yet.</li>
          <li><b>llms.txt, extra schema markup, layout changes.</b> No proven lift in the studies the brief cites, so no action is created for them.</li>
        </ul>
      </Card>
      <p className="aiv-hp" style={{ marginTop: 8 }}>Planned, In progress and Done, with before-and-after baselines, need a place to store them and are not built yet. Every action is shown as Suggested.</p>
    </>
  );
}
function PlanDetail({ a }: { a: ActionLine }) {
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p style={{ margin: 0 }}><b>Why.</b> {a.why}</p>
      <div><b>Steps</b><ol style={{ margin: "4px 0 0", paddingLeft: 20, lineHeight: 1.7 }}>{a.steps.map((s) => <li key={s}>{s}</li>)}</ol></div>
      {a.promptTexts.length > 0 && <div><b>Prompts this targets ({a.promptTexts.length})</b><ul style={{ margin: "4px 0 0", paddingLeft: 20, lineHeight: 1.6 }}>{a.promptTexts.map((t) => <li key={t}>{t}</li>)}</ul></div>}
    </div>
  );
}
