import type { Metadata } from "next";
import Link from "next/link";
import { AivShell } from "@/components/aiv/trackers/shell";
import { FilterBar } from "@/components/aiv/report/filters";
import { ReportBody } from "@/components/aiv/report/report-body";
import { RunPanel } from "@/components/aiv/report/run-panel";
import { Aiv, ErrorState, PageHead } from "@/components/aiv/ui";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadBots } from "@/lib/aiv/bots";
import { loadInApp } from "@/lib/aiv/inapp";
import { loadReport, type ReportData, type ReportFilters } from "@/lib/aiv/report";
import { loadReputation } from "@/lib/aiv/reputation";
import { loadRunPanel } from "@/lib/aiv/rerun";
import { ENGINE } from "@/lib/aiv/engines";
import { rangeLabel as rangeLabelFor } from "@/lib/aiv/ranges";
import { loadTrackers } from "@/lib/aiv/trackers";

export const metadata: Metadata = { title: "AI visibility report" };
export const maxDuration = 300; // the report reads every answer of the period page by page; no worker runs here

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
  const engines: { key: string; connected: boolean; ran: boolean; failing?: string }[] = ctx.engines.map((e) => ({ key: e.key, connected: e.connected && !e.off, ran: false }));
  // which engines have answers and which are failing: read beside the report, not before it
  const engineState = (async () => {
    {
      // Ran: the engine has at least one stored answer for this tracker (or any tracker of the client). One tiny read per engine.
      const has = await Promise.all(engines.map(async (e) => {
        let qy = ctx.admin.from("aiv_runs").select("id").eq("client_id", ctx.client.id).eq("engine", e.key);
        if (tracker) qy = qy.eq("tracker_id", tracker);
        const { data } = await qy.limit(1);
        return !!data?.length;
      }));
      engines.forEach((e, i) => { e.ran = has[i]; });
    }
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
  })().catch((e) => { console.error("aiv-engine-state", e instanceof Error ? e.message : e); engines.forEach((x) => { x.ran = true; }); });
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
  const [d, bots, inApp, rep, panel] = await Promise.all([
    loadReport(ctx, f, trackers.map((t) => ({ id: t.id, name: t.name, engines: t.engines, days: t.days }))),
    loadBots(ctx.admin, ctx.client.id, ctx.cfg, Math.min(days, 30)).catch(() => ({ connected: false, days: 30, total: 0, live: 0, search: 0, training: 0, lastDay: null, byPlatform: [], byBot: [], notFound: [], topPages: [], files: [], daily: [] })),
    loadInApp(ctx.admin, ctx.client.id, ctx.brand.id, days).catch(() => ({ forms: [], shopping: [], places: [] })),
    loadReputation(ctx.admin, ctx.client.id, ctx.brand.id, ctx.cfg).catch(() => ({ latest: null, previous: null, estimate: 0, engines: [], dropped: [], canRerunAt: null })),
    // the latest run of this tracker (or of any tracker): what came back, what failed and why, with Rerun (one read of its jobs, paged)
    loadRunPanel(ctx, tracker, trackers.map((t) => ({ id: t.id, name: t.name }))).catch((e) => { console.error("aiv-run-panel", e instanceof Error ? e.message : e); return null; }),
    engineState,
  ]);
  const latest = panel ? { answers: panel.answered + panel.notShown, total: panel.total, failed: panel.failed } : null;
  const banner = panel;
  const meta = <>Tracker <b>{d.meta.trackerName}</b> · Engines <b>{d.meta.engines} of {d.meta.enginesTotal}</b> · Prompts <b>{d.meta.prompts}</b> · Snapshots <b>{d.meta.snapshots}</b> · Answers <b>{d.meta.answers.toLocaleString("en-US")}</b>{d.meta.notShown.prompts > 0 && <> · No Google AI answer for <b>{d.meta.notShown.prompts.toLocaleString("en-US")}</b> prompt{d.meta.notShown.prompts === 1 ? "" : "s"}</>}{latest && <> · Latest run <b>{latest.answers.toLocaleString("en-US")} of {latest.total.toLocaleString("en-US")}</b> expected{latest.failed > 0 && <> · <Link href="/ai-visibility/runs#history">{latest.failed.toLocaleString("en-US")} failed</Link></>}</>} · Updated <b>{d.meta.updated ?? "not yet"}</b></>;

  const eng = engine ? ctx.engines.find((e) => e.key === engine) : null;
  const engRan = engine ? engines.find((e) => e.key === engine)?.ran : true;
  if (eng && eng.connected && !eng.off && !engRan) {
    const tn = trackers.find((x) => x.id === tracker)?.name;
    return shell(<>{head(meta, d.options)}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>No scan used {eng.name} yet</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{tn ? <>The tracker <b>{tn}</b> has not run with {eng.name}. Add {eng.name} to the tracker&apos;s engines and run it to fill this view.</> : <>No tracker has run with {eng.name}. Add it to a tracker&apos;s engines and run it to fill this view.</>}</p>
      <Link className="aiv-btn" href={`/ai-visibility${tracker ? `?tracker=${tracker}` : ""}`}>Show all engines</Link></div></>);
  }
  if (eng && !(eng.connected && !eng.off)) {
    return shell(<>{head(meta, d.options)}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>{eng.name} is not connected</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{eng.app ? "This engine has no public API. It needs an app capture source." : "Add its key in Integrations to include it in runs and in this report."}</p>
      <Link className="aiv-btn" href="/ai-visibility/runs">See connections</Link></div></>);
  }
  if (!d.meta.answers) {
    const t = trackers.find((x) => x.id === tracker) ?? trackers.find((x) => x.status === "active") ?? trackers[0];
    return shell(<>{head(meta, d.options)}{banner && <RunPanel d={banner} canEdit={ctx.canEdit} />}<div className="aiv-card" style={{ marginTop: 22, textAlign: "center", padding: "36px 16px" }}>
      <h2 style={{ fontSize: 18 }}>{banner ? "Nothing was collected yet" : "No runs yet"}</h2>
      <p className="mute" style={{ margin: "6px auto 12px" }}>{t.running ? "A run is going now. The report fills in as answers arrive." : banner?.groups.length ? "The latest run did not store any answer. The reasons are above. Fix them, then use Rerun." : banner ? "The latest run has no answers in this period yet." : "This tracker has not collected answers in this period. Run it once to fill the report."}</p>
      <Link className="aiv-btn pri" href="/ai-visibility/trackers">Open reports</Link></div></>);
  }
  return shell(<>{head(meta, d.options)}{banner && <RunPanel d={banner} canEdit={ctx.canEdit} />}<ReportBody d={d} engines={engines} canEdit={ctx.canEdit} bots={bots} inApp={inApp} rep={rep} /></>);
}
