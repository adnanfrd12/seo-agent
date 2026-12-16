import type { Metadata } from "next";
import Link from "next/link";
import { AivShell } from "@/components/aiv/trackers/shell";
import { FilterBar } from "@/components/aiv/report/filters";
import { ReportBody } from "@/components/aiv/report/report-body";
import { RunBanner, type RunBannerData } from "@/components/aiv/report/run-banner";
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
  const engines: { key: string; connected: boolean; failing?: string }[] = ctx.engines.map((e) => ({ key: e.key, connected: e.connected && !e.off }));
  {
    // Failing: an engine whose last 5 answers failed for the same reason, or whose newest call was refused for its key, its model or its credit (nothing succeeds until a person acts)
    const { data: recent } = await ctx.admin.from("aiv_jobs").select("engine, status, last_error, finished_at").eq("client_id", ctx.client.id).eq("kind", "tracker_answer").in("status", ["done", "dead", "failed"]).not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(400);
    const by = new Map<string, { status: string; error: string | null }[]>();
    for (const j of recent ?? []) { const l = by.get(j.engine ?? "") ?? []; if (l.length < 5) l.push({ status: j.status, error: j.last_error }); by.set(j.engine ?? "", l); }
    for (const e of engines) {
      const l = by.get(e.key);
      if (!e.connected || !l?.length) continue;
      const bad = (x: { status: string }) => x.status !== "done";
      const hard = /rejected the API key|no credit or quota|no longer exists|web search not allowed/i.test(l[0].error ?? "");
      if (bad(l[0]) && (hard || (l.length >= 5 && l.every(bad) && new Set(l.map((x) => (x.error ?? "").slice(0, 40))).size === 1))) e.failing = (l[0].error ?? "Its last answers failed.").slice(0, 160);
    }
  }
  const f: ReportFilters = { tracker, engine, days, topic: q.topic || null, tag: q.tag || null, list: q.list || null, region: q.region || null };
  const rangeLabel = rangeLabelFor(90, ctx.client.timezone || "UTC");

  const head = (meta: React.ReactNode, options?: ReportData["options"]) => <PageHead title="AI visibility report" back={{ href: "/ai-visibility/trackers", label: "Reports" }} meta={meta} filters={<FilterBar days={days} rangeLabel={rangeLabel} topic={f.topic} tag={f.tag} list={f.list} region={f.region} options={options ?? { topics: [], tags: [], lists: [], regions: [] }} />} />;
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
  // the latest run of this tracker (or of any tracker): how much of what was expected came back, and why the rest did not
  let banner: RunBannerData | null = null;
  let latest: { answers: number; total: number; failed: number } | null = null;
  {
    let sq = ctx.admin.from("aiv_snapshots").select("id, total, answers, failed, finished_at").eq("brand_id", ctx.brand.id).order("started_at", { ascending: false }).limit(1);
    if (tracker) sq = sq.eq("tracker_id", tracker);
    const { data: last } = await sq;
    const sn = last?.[0];
    if (sn && sn.failed > 0) {
      const { data: bad } = await ctx.admin.from("aiv_jobs").select("engine, last_error").eq("snapshot_id", sn.id).eq("kind", "tracker_answer").in("status", ["dead", "failed"]).limit(5000);
      const by = new Map<string, { count: number; reasons: Map<string, number> }>();
      let retryPrice = 0;
      for (const j of bad ?? []) {
        if (/^Stopped by /.test(j.last_error ?? "")) continue;
        const k = j.engine ?? "other";
        const e = by.get(k) ?? { count: 0, reasons: new Map() };
        e.count++; const r = (j.last_error ?? "No reason was stored.").slice(0, 200); e.reasons.set(r, (e.reasons.get(r) ?? 0) + 1); by.set(k, e);
        retryPrice += ctx.engines.find((x) => x.key === k)?.price ?? 0;
      }
      banner = {
        snapshotId: sn.id, total: sn.total, answers: sn.answers, failed: sn.failed, open: !sn.finished_at, retryPrice,
        reasons: [...by.entries()].sort((a, b) => b[1].count - a[1].count).map(([k, v]) => ({ engine: ENGINE[k]?.name ?? k, count: v.count, reason: [...v.reasons.entries()].sort((a, b) => b[1] - a[1])[0][0] })),
      };
    }
    latest = sn ?? null;
  }
  const meta = <>Tracker <b>{d.meta.trackerName}</b> · Engines <b>{d.meta.engines} of {d.meta.enginesTotal}</b> · Prompts <b>{d.meta.prompts}</b> · Snapshots <b>{d.meta.snapshots}</b> · Answers <b>{d.meta.answers.toLocaleString("en-US")}</b>{latest && <> · Latest run <b>{latest.answers.toLocaleString("en-US")} of {latest.total.toLocaleString("en-US")}</b> expected{latest.failed > 0 && <> · <Link href="/ai-visibility/runs#history">{latest.failed.toLocaleString("en-US")} failed</Link></>}</>} · Updated <b>{d.meta.updated ?? "not yet"}</b></>;

  const eng = engine ? ctx.engines.find((e) => e.key === engine) : null;
  if (eng && !(eng.connected && !eng.off)) {
    return shell(<>{head(meta, d.options)}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>{eng.name} is not connected</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{eng.app ? "This engine has no public API. It needs an app capture source." : "Add its key in Integrations to include it in runs and in this report."}</p>
      <Link className="aiv-btn" href="/ai-visibility/runs">See connections</Link></div></>);
  }
  if (!d.meta.answers) {
    const t = trackers.find((x) => x.id === tracker) ?? trackers.find((x) => x.status === "active") ?? trackers[0];
    return shell(<>{head(meta, d.options)}{banner && <RunBanner d={banner} canEdit={ctx.canEdit} />}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>{banner ? "Nothing was collected yet" : "No runs yet"}</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{t.running ? "A run is going now. The report fills in as answers arrive." : banner ? "The latest run did not store any answer. The reasons are above. Fix them, then use Retry failed." : "This tracker has not collected answers in this period. Run it once to fill the report."}</p>
      <Link className="aiv-btn pri" href="/ai-visibility/trackers">Open reports</Link></div></>);
  }
  return shell(<>{head(meta, d.options)}{banner && <RunBanner d={banner} canEdit={ctx.canEdit} />}<ReportBody d={d} engines={engines} canEdit={ctx.canEdit} bots={bots} inApp={inApp} rep={rep} /></>);
}
