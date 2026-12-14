"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { botRefreshAction, reputationAction } from "@/app/(dashboard)/ai-visibility/report-actions";
import type { BotsData } from "@/lib/aiv/bots";
import { engineName } from "@/lib/aiv/engines";
import type { InAppData } from "@/lib/aiv/inapp";
import type { ReputationData } from "@/lib/aiv/reputation";
import { LineFig } from "../charts";
import { DataTable, type Column } from "../data-table";
import { Dialog, useToast } from "../dialog";
import { Card, EmptyState, NotConnected, SourceLabel, StatRow, Tag } from "../ui";

const num = (n: number) => Math.round(n).toLocaleString("en-US");
const DASH = "-";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : DASH);
const CAT_COLOR = { live: "#2563eb", search: "#7c4ddb", training: "#d98a08" } as const;
const CAT_LABEL = { live: "Live fetch", search: "Search crawl", training: "Training crawl" } as const;

/* ------------------------------------------------------------------ deep reputation */
export function ReputationBlock({ r, canEdit }: { r: ReputationData; canEdit: boolean }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition(); const [open, setOpen] = useState(false);
  const l = r.latest;
  const running = l?.status === "running";
  const run = () => start(async () => { const m = await reputationAction(); toast(m); setOpen(false); router.refresh(); });
  const button = canEdit && (
    <button type="button" className="aiv-btn sm" disabled={busy || running || !r.engines.length} onClick={() => setOpen(true)} title={r.canRerunAt ? `Can run again after ${new Date(r.canRerunAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : undefined}>
      {running ? "Running…" : l ? "Run again" : "Run deep check"} <small>paid</small>
    </button>
  );
  return (
    <div className="aiv-card mt">
      <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <div style={{ flex: 1 }}><div className="aiv-ct">Deep reputation</div>
          <div className="aiv-cs">Eight reputation pillars, three topics each, asked on every connected engine that searches, then scored by Claude.{l?.finishedAt && <> Last run {when(l.finishedAt)}.</>}</div></div>
        {button}
      </div>
      {!l && <p className="aiv-hp">Not run yet. {r.engines.length ? `A run asks ${r.engines.length} engine${r.engines.length === 1 ? "" : "s"} 24 questions, up to $${r.estimate.toFixed(2)}.` : "No connected engine that searches the web is available."}</p>}
      {l && running && <p className="aiv-hp">Running: {l.progress.done} of {l.progress.total} answers ({l.stage}). Reload to update.</p>}
      {l && l.status === "failed" && <p className="aiv-hp" style={{ color: "var(--a-bad, #dc4a4a)" }}>The last run stopped: {l.error ?? "unknown error"}.</p>}
      {l && l.status === "done" && (
        <>
          {l.lowData && <p className="aiv-hp">Low data: many topics had no usable answers, so treat the score as rough.</p>}
          <div className="aiv-bars" style={{ marginTop: 12 }}>
            {l.pillars.map((p) => (
              <div key={p.pillar} className="aiv-bar" title={p.note ?? undefined}>
                <span>{p.pillar}</span>
                <i><b style={{ width: `${p.score ?? 0}%`, background: p.score == null ? "transparent" : p.score >= 60 ? "#1f9d66" : p.score >= 45 ? "#d99a2b" : "#dc4a4a" }} /></i>
                <span className="n">{p.score == null ? "No data" : p.score}</span>
              </div>
            ))}
          </div>
          {l.summary.length > 0 && <ul style={{ margin: "12px 0 0", paddingLeft: 18, lineHeight: 1.7 }}>{l.summary.map((s) => <li key={s}>{s}</li>)}</ul>}
          {l.explanation && <p className="aiv-hp">{l.explanation}</p>}
          <p className="aiv-hp">Engines: {l.engines.map(engineName).join(", ")} · Cost ${l.cost.toFixed(2)}</p>
        </>
      )}
      {r.dropped.length > 0 && <p className="aiv-hp">Left out: {r.dropped.map((d) => `${engineName(d.engine)} (${d.reason})`).join(", ")}.</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title="Run the deep reputation check" actions={<>
        <button type="button" className="aiv-btn" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className="aiv-btn pri" disabled={busy} onClick={run}>{busy ? "Starting…" : "Run"}</button>
      </>}>
        <p style={{ margin: "0 0 8px" }}>Asks {r.engines.map(engineName).join(", ")} 24 reputation questions about your brand, then Claude scores each answer.</p>
        <p style={{ margin: 0 }}><b>Cost:</b> up to ${r.estimate.toFixed(2)}, counted against this client&apos;s monthly budget.</p>
      </Dialog>
    </div>
  );
}

/** The two deep reputation cards in the Sentiment stat row. */
export function reputationStats(r: ReputationData) {
  const l = r.latest?.status === "done" ? r.latest : null;
  const delta = l && r.previous?.overall != null && l.overall != null ? l.overall - r.previous.overall : null;
  return [
    { label: "Deep reputation score", info: "deep", value: l?.overall == null ? "Not run" : `${l.overall}`, color: "#7c4ddb", helper: l ? `0 to 100, 50 is neutral${delta != null ? ` · ${delta >= 0 ? "+" : ""}${delta} vs last` : ""}` : "Weekly deep run" },
    { label: "Awareness", info: "aware", value: l?.awareness == null ? "Not run" : `${l.awareness.toFixed(0)}%`, color: "#0891b2", helper: l ? "Topics with a real answer" : "Weekly deep run" },
  ];
}

/* ------------------------------------------------------------------ in-app */
export function InAppSection({ d }: { d: InAppData }) {
  const none = <NotConnected what="App capture">These come from the apps themselves, which have no API. Nothing has been captured for this brand yet, so nothing is counted and no zeros are shown.</NotConnected>;
  return (
    <div className="aiv-g3">
      <Card title="Follow-up forms" helper="Questions ChatGPT asks before it answers, and the answer it pre-selects.">
        {d.forms.length ? <table className="aiv-mini"><thead><tr><th>Question</th><th>Pre-selected</th><th className="n">Seen</th></tr></thead>
          <tbody>{d.forms.slice(0, 12).map((f) => <tr key={f.question}><td>{f.question}<div className="mute">{f.options.join(" · ")}</div></td><td>{f.preselected ?? DASH}</td><td className="n">{f.count}</td></tr>)}</tbody></table> : none}
      </Card>
      <Card title="Shopping and ads" helper="Shopping results, merchants and advertisers shown in answers.">
        {d.shopping.length ? <table className="aiv-mini"><thead><tr><th>Item</th><th>Merchant</th><th>Price</th><th className="n">Seen</th></tr></thead>
          <tbody>{d.shopping.slice(0, 12).map((s, i) => <tr key={i}><td>{s.title ?? DASH} {s.kind === "ad" && <Tag tone="warn">Ad</Tag>}</td><td>{s.merchant ?? DASH}</td><td>{s.price ?? DASH}</td><td className="n">{s.count}</td></tr>)}</tbody></table> : none}
      </Card>
      <Card title="Local results" helper="The places AI lists for local searches, with rating and reviews.">
        {d.places.length ? <table className="aiv-mini"><thead><tr><th>Place</th><th className="n">Rating</th><th className="n">Reviews</th><th className="n">Seen</th></tr></thead>
          <tbody>{d.places.slice(0, 12).map((p) => <tr key={p.name}><td>{p.name} {p.isOwn && <Tag tone="you">You</Tag>}</td><td className="n">{p.rating ?? DASH}</td><td className="n">{p.reviews == null ? DASH : num(p.reviews)}</td><td className="n">{p.count}</td></tr>)}</tbody></table> : none}
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ AI bot visits */
export function BotSection({ b, canEdit }: { b: BotsData; canEdit: boolean }) {
  const toast = useToast(); const router = useRouter(); const [busy, start] = useTransition();
  if (!b.connected) return <NotConnected what="Cloudflare">AI bot visits are machines, not people, so they are counted apart from visitors. Add a Cloudflare API token and zone ID in <Link href="/integrations">Integrations</Link> to see which AI crawlers fetch your pages, which requests hit 404s and which bots read robots.txt.</NotConnected>;
  const refresh = canEdit && <button type="button" className="aiv-btn sm" disabled={busy} onClick={() => start(async () => { toast(await botRefreshAction()); router.refresh(); })}>{busy ? "Starting…" : "Import last 30 days"} <small>free</small></button>;
  if (!b.total) return <EmptyState title="No AI bot visits imported yet" action={refresh || undefined}>Cloudflare is connected. Visits are imported each night; the first import covers the last 30 days.</EmptyState>;
  type BotRow = BotsData["byBot"][number]; type NfRow = BotsData["notFound"][number]; type PgRow = BotsData["topPages"][number];
  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, alignItems: "center", fontSize: 12, color: "var(--a-mute)", marginBottom: 8 }}>
        <SourceLabel>Cloudflare</SourceLabel> Last {b.days} days · latest day {b.lastDay ?? DASH} {refresh}
      </div>
      <StatRow items={[
        { label: "Bot requests", value: num(b.total), color: "#111827", source: "Cloudflare" },
        { label: "Live fetch", info: "live", value: num(b.live), color: CAT_COLOR.live, helper: "An assistant opened a page for a person" },
        { label: "Search crawl", value: num(b.search), color: CAT_COLOR.search, helper: "Indexing for AI search" },
        { label: "Training crawl", value: num(b.training), color: CAT_COLOR.training, helper: "Collecting data to train models" },
        { label: "404s served to bots", value: num(b.notFound.reduce((s, x) => s + x.requests, 0)), color: "#dc4a4a", helper: `${b.notFound.length} addresses` },
      ]} />
      <div className="aiv-g2">
        <Card title="Bot requests per day" helper="By kind of visit"><LineFig data={b.daily.map((x) => ({ date: x.day, live: x.live, search: x.search, training: x.training }))} series={(["live", "search", "training"] as const).map((k) => ({ key: k, label: CAT_LABEL[k], color: CAT_COLOR[k] }))} label="Bot requests per day" /></Card>
        <Card title="By AI platform" helper="All kinds of visit"><div className="aiv-bl">{b.byPlatform.map((p) => <div key={p.platform}><div className="rw"><span>{p.platform}</span><span>{num(p.requests)}</span></div><div className="tr"><i style={{ width: `${(p.requests / Math.max(...b.byPlatform.map((x) => x.requests), 1)) * 100}%` }} /></div></div>)}</div></Card>
      </div>
      <div className="aiv-card flush mt"><div className="aiv-ct">By bot</div>
        <DataTable rows={b.byBot} rowKey={(r) => r.bot} csvName="ai-bots" searchable={false} defaultSort={{ key: "r", dir: "desc" }} columns={[
          { key: "b", label: "Bot", fixed: true, asc: true, value: (r) => r.bot },
          { key: "p", label: "Platform", asc: true, value: (r) => r.platform },
          { key: "c", label: "Kind", asc: true, value: (r) => CAT_LABEL[r.category], cell: (r) => <Tag>{CAT_LABEL[r.category]}</Tag> },
          { key: "r", label: "Requests", num: true, value: (r) => r.requests, cell: (r) => num(r.requests) },
          { key: "g", label: "Pages", num: true, value: (r) => r.pages },
          { key: "l", label: "Last seen", value: (r) => r.lastDay },
        ] as Column<BotRow>[]} /></div>
      <div className="aiv-g2">
        <div className="aiv-card flush mt"><div className="aiv-ct">404s served to AI bots</div><div className="aiv-cs">Addresses bots asked for that do not exist, with the closest working page to redirect to</div>
          <DataTable rows={b.notFound} rowKey={(r) => r.path} csvName="ai-bot-404s" searchPlaceholder="Search addresses" defaultSort={{ key: "r", dir: "desc" }} empty="No 404s served to AI bots in this period." columns={[
            { key: "p", label: "Address", fixed: true, asc: true, value: (r) => r.path },
            { key: "r", label: "Requests", num: true, value: (r) => r.requests },
            { key: "b", label: "Bots", value: (r) => r.bots.join(", ") },
            { key: "s", label: "Redirect to", value: (r) => r.suggest ?? "", cell: (r) => r.suggest ?? <span className="mute">No close page</span> },
          ] as Column<NfRow>[]} /></div>
        <div className="aiv-card flush mt"><div className="aiv-ct">Most read pages</div><div className="aiv-cs">Pages AI bots fetched most, and how many of those were live fetches</div>
          <DataTable rows={b.topPages} rowKey={(r) => r.path} csvName="ai-bot-pages" searchPlaceholder="Search pages" defaultSort={{ key: "r", dir: "desc" }} columns={[
            { key: "p", label: "Page", fixed: true, asc: true, value: (r) => r.path },
            { key: "r", label: "Requests", num: true, value: (r) => r.requests },
            { key: "l", label: "Live fetch", num: true, value: (r) => r.live },
            { key: "b", label: "Bots", num: true, value: (r) => r.bots },
          ] as Column<PgRow>[]} /></div>
      </div>
      <div className="aiv-card mt"><div className="aiv-ct">robots.txt and sitemap reads</div><div className="aiv-cs">Which bots read your crawl rules and sitemap</div>
        {b.files.length ? <table className="aiv-mini"><thead><tr><th>Bot</th><th className="n">robots.txt</th><th className="n">Sitemap</th><th>Last seen</th></tr></thead>
          <tbody>{b.files.map((f) => <tr key={f.bot}><td>{f.bot}</td><td className="n">{f.robots}</td><td className="n">{f.sitemap}</td><td>{f.lastDay ?? DASH}</td></tr>)}</tbody></table> : <p className="aiv-hp">No AI bot read robots.txt or the sitemap in this period.</p>}
      </div>
    </>
  );
}
