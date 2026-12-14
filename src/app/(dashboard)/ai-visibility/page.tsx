import type { Metadata } from "next";
import Link from "next/link";
import { AivShell } from "@/components/aiv/trackers/shell";
import { FilterBar } from "@/components/aiv/report/filters";
import { ReportBody } from "@/components/aiv/report/report-body";
import { Aiv, ErrorState, PageHead } from "@/components/aiv/ui";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { ENGINE } from "@/lib/aiv/engines";
import { loadBots } from "@/lib/aiv/bots";
import { loadInApp } from "@/lib/aiv/inapp";
import { loadReport, type ReportData, type ReportFilters } from "@/lib/aiv/report";
import { loadReputation } from "@/lib/aiv/reputation";
import { rangeLabel as rangeLabelFor } from "@/lib/aiv/ranges";
import { loadTrackers } from "@/lib/aiv/trackers";

export const metadata: Metadata = { title: "AI visibility report" };
export const maxDuration = 120;

type SP = Promise<{ tracker?: string; engine?: string; days?: string; topic?: string; tag?: string; list?: string; region?: string }>;

export default async function ReportPage({ searchParams }: { searchParams: SP }) {
  const q = await searchParams;
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;

  const trackers = await loadTrackers(ctx);
  const days = ([7, 30, 90, 180] as const).find((d) => String(d) === q.days) ?? 90;
  const tracker = trackers.find((t) => t.id === q.tracker)?.id ?? null;
  const engine = q.engine && ENGINE[q.engine] ? q.engine : null;
  const engines = ctx.engines.map((e) => ({ key: e.key, connected: e.connected && !e.off }));
  const f: ReportFilters = { tracker, engine, days, topic: q.topic || null, tag: q.tag || null, list: q.list || null, region: q.region || null };
  const rangeLabel = rangeLabelFor(90, ctx.client.timezone || "UTC");

  const head = (meta: React.ReactNode, options?: ReportData["options"]) => <PageHead title="AI visibility report" meta={meta} filters={<FilterBar days={days} rangeLabel={rangeLabel} topic={f.topic} tag={f.tag} list={f.list} region={f.region} options={options ?? { topics: [], tags: [], lists: [], regions: [] }} />} />;
  const shell = (children: React.ReactNode) => <AivShell ctx={ctx} screen="Report" trackers={trackers} current={tracker} picker>{children}</AivShell>;

  if (!trackers.length) {
    return shell(<>
      {head(<>Brand <b>{ctx.brand.brand_name}</b></>)}
      <div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
        <h2 style={{ fontSize: 18 }}>No trackers yet</h2>
        <p className="mute" style={{ margin: "6px auto 12px" }}>A tracker asks AI engines your prompts and records where your brand shows up. Create one to fill this report.</p>
        {ctx.canEdit ? <Link className="aiv-btn pri" href="/ai-visibility/trackers/new">New tracker</Link> : <p className="aiv-hp">Ask an owner or admin to create one.</p>}
      </div>
    </>);
  }

  // the three extra reads run next to the main report read; each fails soft to its empty state
  const [d, bots, inApp, rep] = await Promise.all([
    loadReport(ctx, f, trackers.map((t) => ({ id: t.id, name: t.name, engines: t.engines, days: t.days }))),
    loadBots(ctx.admin, ctx.client.id, ctx.cfg, Math.min(days, 30)).catch(() => ({ connected: false, days: 30, total: 0, live: 0, search: 0, training: 0, lastDay: null, byPlatform: [], byBot: [], notFound: [], topPages: [], files: [], daily: [] })),
    loadInApp(ctx.admin, ctx.client.id, ctx.brand.id, days).catch(() => ({ forms: [], shopping: [], places: [] })),
    loadReputation(ctx.admin, ctx.client.id, ctx.brand.id, ctx.cfg).catch(() => ({ latest: null, previous: null, estimate: 0, engines: [], dropped: [], canRerunAt: null })),
  ]);
  const meta = <>Tracker <b>{d.meta.trackerName}</b> · Engines <b>{d.meta.engines} of {d.meta.enginesTotal}</b> · Prompts <b>{d.meta.prompts}</b> · Snapshots <b>{d.meta.snapshots}</b> · Answers <b>{d.meta.answers.toLocaleString("en-US")}</b> · Updated <b>{d.meta.updated ?? "not yet"}</b></>;

  const eng = engine ? ctx.engines.find((e) => e.key === engine) : null;
  if (eng && !(eng.connected && !eng.off)) {
    return shell(<>{head(meta, d.options)}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>{eng.name} is not connected</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{eng.app ? "This engine has no public API. It needs an app capture source." : "Add its key in Integrations to include it in runs and in this report."}</p>
      <Link className="aiv-btn" href="/ai-visibility/runs">See connections</Link></div></>);
  }
  if (!d.meta.answers) {
    const t = trackers.find((x) => x.id === tracker) ?? trackers.find((x) => x.status === "active") ?? trackers[0];
    return shell(<>{head(meta, d.options)}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>No runs yet</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{t.running ? "A run is going now. The report fills in as answers arrive." : "This tracker has not collected answers in this period. Run it once to fill the report."}</p>
      <Link className="aiv-btn pri" href="/ai-visibility/trackers">Open trackers</Link></div></>);
  }
  return shell(<>{head(meta, d.options)}<ReportBody d={d} engines={engines} canEdit={ctx.canEdit} bots={bots} inApp={inApp} rep={rep} /></>);
}
