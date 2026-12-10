import { Suspense } from "react";
import { SectionSkeleton } from "@/components/dashboard/section-skeleton";
import { memo } from "@/lib/memo";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CompareBars, ShareDonut } from "@/components/charts/analytics-charts";
import { MetricTrend } from "@/components/charts/metric-trend";
import { FilterSelect } from "@/components/dashboard/filter-select";
import { AlertsPanel } from "@/components/overview/alerts-panel";
import { Onboarding } from "@/components/overview/onboarding";
import { ChangesPanel, CompetitorSnapshot, FreshnessChips, HealthPanel, Hero, KpiBand, NextActions, TopAndOpportunities, type NextAction } from "@/components/overview/command-center";
import { ExportMenu } from "@/components/report/export-menu";
import { getSession } from "@/lib/analytics/client-context";
import { resolveRange } from "@/lib/analytics/range";
import { RESOURCE_PARAM, resourceOptions, resourceScope } from "@/lib/analytics/resource-scope";
import { dailySeries } from "@/lib/analytics/trend";
import { first, type SearchParams } from "@/lib/analytics/url";
import { loadAlerts } from "@/lib/alerts";
import { loadCompetitorOverview } from "@/lib/dataforseo/competitors";
import { computeGrowth, computeHealth } from "@/lib/overview/score";
import { loadDataStatus } from "@/lib/overview/status";
import { loadReportData, type ReportData } from "@/lib/report/data";
import { SourceScope } from "@/components/dashboard/source";
import { createClient } from "@/lib/supabase/server";

const PATH = "/overview";

/** AI recommendations first (highest priority, not yet done), then rules over the stored data. */
function buildNextActions(d: ReportData, comp: Awaited<ReturnType<typeof loadCompetitorOverview>> | null): NextAction[] {
  const out: NextAction[] = [];
  const rank = { high: 0, medium: 1, low: 2 } as const;
  const open = (d.ai?.recommendations ?? []).filter((x) => !["implemented", "dismissed"].includes(x.implementation_status));
  for (const r of open.sort((a, b) => (rank[a.priority as keyof typeof rank] ?? 3) - (rank[b.priority as keyof typeof rank] ?? 3)).slice(0, 3)) {
    out.push({ title: r.title, why: r.summary.slice(0, 160), priority: (r.priority as NextAction["priority"]) ?? "medium", href: "/insights", source: "AI" });
  }
  const rules: NextAction[] = [];
  if (d.research?.spike) rules.push({ title: "Review the suspicious backlink jump", why: `${d.research.spike.newDomains.toLocaleString("en-US")} new referring domains in ${d.research.spike.month}: check anchors and spam scores, then consider disavowing.`, priority: "high", href: "/backlinks", source: "Data" });
  if (comp?.threats[0]) rules.push({ title: `Respond to ${comp.threats[0].domain} gaining ground`, why: `Their ranking keywords grew from ${comp.threats[0].keywordsFrom} to ${comp.threats[0].keywordsTo}. See the keyword gaps they cover.`, priority: "medium", href: "/competitors", source: "Data" });
  const qw = d.research?.quickWins[0];
  if (qw) rules.push({ title: `Push "${String(qw.keyword)}" onto page one`, why: `It ranks #${String(qw.position)} with ${String(qw.volume)} monthly searches: improve the page title, content and internal links.`, priority: "medium", href: "/organic-keywords", source: "Data" });
  if (d.gbpReviews && d.gbpReviews.replyRate !== null && d.gbpReviews.replyRate < 0.5) rules.push({ title: "Reply to your Google reviews", why: `Only ${(d.gbpReviews.replyRate * 100).toFixed(0)}% of ${d.gbpReviews.total} reviews have an owner reply.`, priority: "medium", href: "/business-profile", source: "Data" });
  if ((d.opportunities?.decaying_pages.length ?? 0) > 0) rules.push({ title: "Refresh pages losing clicks", why: `${d.opportunities!.decaying_pages.length} pages are getting fewer clicks than the previous period.`, priority: "medium", href: "/opportunities", source: "Data" });
  for (const r of rules) if (out.length < 5 && !out.some((o) => o.title === r.title)) out.push(r);
  return out.slice(0, 5);
}

const fmtDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<><Hero clientName="Overview" rangeLabel="SEO performance" growth={null} /><SectionSkeleton label="Loading overview metrics" blocks={2} /></>}>
      <OverviewReport searchParams={searchParams} />
    </Suspense>
  );
}

async function OverviewReport({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { client, user } = await getSession();
  if (!client) return null;
  const sp = await searchParams;
  // the executive report defaults to the last complete calendar month
  const range = resolveRange(
    { range: first(sp.range) ?? (first(sp.start) ? undefined : "month"), start: first(sp.start), end: first(sp.end) },
    client.timezone, client.defaultRangeDays,
  );
  const compare = first(sp.compare) === "1";
  const scopePromise = resourceScope(client.id, sp);
  const hasResourceFilter = Object.values(RESOURCE_PARAM).some((param) => first(sp[param]));
  const base = await createClient();
  const selected = hasResourceFilter ? await scopePromise : null;
  const db = selected?.supabase ?? base;
  const key = `overview|${user.id}|${client.id}|${range.start}|${range.end}|${compare}|${selected?.ga4Pick?.id ?? ""}|${selected?.gscPick?.id ?? ""}|${selected?.gbpPick?.id ?? ""}|${selected?.bingPick?.id ?? ""}`;
  const headline = memo(key, 180_000, () => loadReportData(db, client.id, range, compare, "headline"));
  const alertsPromise = memo(`alerts|${user.id}|${client.id}`, 180_000, () => loadAlerts(base, client.id)).catch(() => []);
  const status = memo(`status|${user.id}|${client.id}`, 60_000, () => loadDataStatus(base, client.id)).catch(() => []);
  const competitor = memo(`overview-competitors|${user.id}|${client.id}`, 180_000, () => loadCompetitorOverview(base, client.id)).catch(() => null);
  const details = memo(`details|${key}`, 180_000, () => loadReportData(db, client.id, range, compare, "overview", headline)).catch(() => null);
  const [data, scope] = await Promise.all([headline.catch(() => null), scopePromise]);
  const propertyOptions = resourceOptions(scope.ga4, "All properties (combined)");
  const siteOptions = resourceOptions(scope.gsc, "All sites (combined)");
  if (!data) return <p role="alert" className="rounded-lg bg-negative-soft p-3 text-sm text-negative">Could not load the overview. Please try again.</p>;
  const growth = computeGrowth(data);

  // export links carry the exact period and property/site so the report matches this screen
  const qs = new URLSearchParams({ start: range.start, end: range.end });
  if (scope.ga4Pick) qs.set("property", scope.ga4Pick.id);
  if (scope.gscPick) qs.set("site", scope.gscPick.id);
  const reportHref = (type: "full" | "executive", print = false) =>
    `/report?${qs.toString()}&type=${type}${print ? "&print=1" : ""}`;
  // server-rendered PDF file (falls back to the print view if Chromium isn't available)
  const pdfHref = (type: "full" | "executive") => `/api/report/pdf?${qs.toString()}&type=${type}`;
  const fileBase = `${client.name.replace(/[^w-]+/g, "-").slice(0, 40) || "report"}-${range.start}_${range.end}`;
  // the on-screen full report keeps the same period, properties and comparison
  const onScreen = new URLSearchParams(qs);
  if (compare) onScreen.set("compare", "1");

  const trend = [
    ...(data.connected.ga4 ? [
      { key: "sessions", label: "Sessions", data: dailySeries(data.ga4Trend, "sessions", range) },
      { key: "users", label: "Users", data: dailySeries(data.ga4Trend, "users", range) },
    ] : []),
    ...(data.connected.gsc ? [
      { key: "clicks", label: "Search clicks", data: dailySeries(data.gscTrend, "clicks", range) },
      { key: "impressions", label: "Impressions", data: dailySeries(data.gscTrend, "impressions", range) },
    ] : []),
  ];

  // every provider this overview reads, for the source line under each panel
  const ovSrc = [data.connected.ga4 && "ga4", data.connected.gsc && "gsc", data.connected.gbp && "gbp", data.bing?.totals.current?.has_data && "bing"].filter((s): s is string => !!s);
  return (
    <SourceScope src={ovSrc}><div className="space-y-6">
      <Hero clientName={client.name} rangeLabel={`${fmtDay(range.start)} – ${fmtDay(range.end)}`} growth={growth} alertLink={<Suspense fallback={null}>{alertsPromise.then((alerts) => {
          const count = alerts.filter((a) => !a.seen_at).length;
          return count > 0 ? <li><Link href="#alerts" className="font-medium text-foreground underline underline-offset-2">{count} new alert{count > 1 ? "s" : ""} to review</Link></li> : null;
        })}</Suspense>}
        competitor={<Suspense fallback={null}><OverviewCompetitorComparison competitor={competitor} /></Suspense>}
        actions={<ExportMenu fullPdf={pdfHref("full")} execPdf={pdfHref("executive")} fullPrint={reportHref("full", true)} execPrint={reportHref("executive", true)} reportPage={`/overview/report?${onScreen.toString()}`} fileBase={fileBase} />} />

      {(propertyOptions || siteOptions) && (
        <div className="flex flex-wrap items-end gap-3">
          {propertyOptions && <FilterSelect label="GA4 property" name="property" value={scope.ga4Pick?.id ?? ""} path={PATH} sp={sp} options={propertyOptions} />}
          {siteOptions && <FilterSelect label="Search Console site" name="site" value={scope.gscPick?.id ?? ""} path={PATH} sp={sp} options={siteOptions} />}
        </div>
      )}
      <Suspense fallback={null}>{status.then((sources) => <><FreshnessChips status={sources} /><Onboarding status={sources} /></>)}</Suspense>
      <KpiBand d={data} />
      {trend.length > 0 && <MetricTrend title="Traffic and search" source={[data.connected.ga4 && "ga4", data.connected.gsc && "gsc"].filter(Boolean).join("+")} options={trend} />}
      <Suspense fallback={<SectionSkeleton label="Loading recommendations and detailed analytics" blocks={2} />}>
        <OverviewDetails details={details} competitor={competitor} status={status} />
      </Suspense>
      <div id="alerts" tabIndex={-1} className="scroll-mt-6"><Suspense fallback={null}>{alertsPromise.then((alerts) => <AlertsPanel alerts={alerts} />)}</Suspense></div>
      <Link href={`/overview/report?${onScreen.toString()}`}
        className="group flex items-center justify-between gap-4 rounded-[10px] border border-border bg-surface px-4 py-4 transition-colors hover:border-border-strong sm:px-5">
        <span>
          <span className="block text-[15px] font-semibold">Full report</span>
          <span className="mt-0.5 block text-[13px] text-secondary">Every metric, as in the PDF.</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-faint transition-colors group-hover:text-foreground" aria-hidden />
      </Link>
    </div></SourceScope>
  );
}

type CompetitorOverview = Awaited<ReturnType<typeof loadCompetitorOverview>>;

async function OverviewCompetitorComparison({ competitor }: { competitor: Promise<CompetitorOverview | null> }) {
  const data = await competitor;
  const latest = new Map(data?.snapshots.map((s) => [s.domain, s]));
  const me = [...latest.values()].find((s) => s.is_self);
  const strongest = [...latest.values()].filter((s) => !s.is_self).sort((a, b) => (b.traffic ?? 0) - (a.traffic ?? 0))[0];
  if (!me || !strongest) return null;
  return <li className="flex flex-wrap items-baseline gap-x-2"><span className="w-12 shrink-0 text-muted">vs</span><span className="text-foreground">{strongest.domain}</span><span className="text-muted">you rank for {me.keywords?.toLocaleString("en-US") ?? "—"} keywords, they rank for {strongest.keywords?.toLocaleString("en-US") ?? "—"} (DataForSEO estimate)</span></li>;
}

async function OverviewDetails({ details, competitor, status }: {
  details: Promise<ReportData | null>;
  competitor: Promise<CompetitorOverview | null>;
  status: Promise<Awaited<ReturnType<typeof loadDataStatus>>>;
}) {
  const [data, comp] = await Promise.all([details, competitor]);
  if (!data) return <p role="alert" className="text-sm text-negative">Could not load the detailed analytics. Please refresh to try again.</p>;
  const nextActions = buildNextActions(data, comp);
  return (
    <SourceScope src={[data.connected.ga4 && "ga4", data.connected.gsc && "gsc", data.connected.gbp && "gbp", data.bing?.totals.current?.has_data && "bing", data.research && "dfs"].filter((s): s is string => !!s)}>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-3">
          <ChangesPanel d={data} />
          {data.channels.length > 0 && (
            <SourceScope src="ga4"><CompareBars fill title="Sessions by channel" sub="Top 4 GA4 channels · vs the previous period" valueLabel="Sessions"
              rows={data.channels.slice(0, 4).map((c) => ({ label: c.channel, current: Number(c.sessions), previous: c.prevSessions == null ? null : Number(c.prevSessions) }))} /></SourceScope>
          )}
        </div>
        <div className="lg:col-span-2"><NextActions items={nextActions} /></div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <CompetitorSnapshot comp={comp} />
          {data.devices.length > 0 && <SourceScope src="ga4"><ShareDonut title="Sessions by device" sub="Google Analytics 4 · this period" centerLabel="sessions" items={data.devices.map((x) => ({ label: x.value, value: Number(x.sessions) }))} /></SourceScope>}
        </div>
        <Suspense fallback={<SectionSkeleton label="Loading health checks" />}>
          {status.then((sources) => <HealthPanel checks={computeHealth(data, { staleSources: sources.filter((s) => s.health === "stale" || s.health === "error").map((s) => s.label) })} />)}
        </Suspense>
      </div>
      <TopAndOpportunities d={data} />
    </SourceScope>
  );
}
