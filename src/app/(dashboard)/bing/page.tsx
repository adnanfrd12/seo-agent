import { Suspense } from "react";
import { SectionSkeleton } from "@/components/dashboard/section-skeleton";
import { createClient } from "@/lib/supabase/server";
import { ExplainIssue } from "@/components/dashboard/explain-issue";
import { Columns } from "@/components/charts/ai-charts";
import { AiScreenTools } from "@/components/aiqw/screen-tools";
import { KeywordLink } from "@/components/research/keyword-link";
import { PositionScatter, ShareDonut } from "@/components/charts/analytics-charts";
import { MetricTrend } from "@/components/charts/metric-trend";
import { BingPerformance } from "@/components/bing/performance";
import { FilterSelect } from "@/components/dashboard/filter-select";
import { KpiCard, StatCard } from "@/components/dashboard/kpi-card";
import { EmptyState } from "@/components/dashboard/page-header";
import { Highlights } from "@/components/dashboard/highlights";
import { TabHeader } from "@/components/dashboard/tab-header";
import { movement, pickHighlights } from "@/lib/overview/highlights";
import { RangeSelector } from "@/components/dashboard/range-selector";
import { getSession } from "@/lib/analytics/client-context";
import { fmtDecimal, fmtInt, fmtPercent, toNum } from "@/lib/analytics/format";
import { resolveRange } from "@/lib/analytics/range";
import { resourceOptions, resourceScope } from "@/lib/analytics/resource-scope";
import { dailySeries, type TrendData } from "@/lib/analytics/trend";
import { first, type SearchParams } from "@/lib/analytics/url";
import { bingDate, bingDateTime } from "@/lib/bing/api";
import { memo } from "@/lib/memo";

const PATH = "/bing";
const TITLE = "Bing Webmaster Tools";
type Totals = { has_data: boolean } & Record<string, unknown>;
type Row = { clicks: number; impressions: number; ctr: number | null; position: number | null };
type Crawl = Record<string, number | string | null> & { metric_date: string };
type Summary = {
  current: Totals; previous: Totals; mom: Totals; yoy: Totals;
  daily: TrendData["current"]; daily_previous: TrendData["previous"];
  queries: (Row & { query: string })[]; pages: (Row & { page: string })[];
  page_queries: { page: string; query: string; clicks: number; impressions: number; position: number | null }[];
  crawl: Crawl[]; coverage: { first: string | null; last: string | null } | null;
};
type Feed = { Url: string; Type: string; Status: string; UrlCount: number; LastCrawled: string; Submitted: string; Compressed: boolean };
type BingMeta = {
  feeds?: Feed[] | null; crawl_issues?: { Url?: string; Issues?: number; HttpCode?: number; InLinks?: number }[] | null;
  url_submission_quota?: { DailyQuota: number; MonthlyQuota: number } | null; content_submission_quota?: { DailyQuota: number; MonthlyQuota: number } | null;
  crawl_settings?: { CrawlBoostAvailable: boolean; CrawlBoostEnabled: boolean; CrawlRate: number[] } | null;
  blocked_urls?: { Url?: string; EntityType?: number; RequestType?: number; Date?: string }[] | null;
  query_parameters?: { Parameter?: string; IsEnabled?: boolean }[] | null;
  home_index?: { AnchorCount?: number; DiscoveryDate?: string; LastCrawledDate?: string; DocumentSize?: number; TotalChildUrlCount?: number } | null;
  inbound_links?: { Url?: string; Count?: number }[] | null;
  connected_pages?: unknown[] | null; country_region_settings?: unknown[] | null; deep_link_blocks?: unknown[] | null;
  page_preview_blocks?: unknown[] | null; fetched_urls?: unknown[] | null;
};
type Volume = Record<string, { week: string | null; impressions: number; broad: number }[]>;

const card = "rounded-[10px] border border-border bg-surface p-4";
const POS_BINS: [string, number, number][] = [["1–3", 0, 3.5], ["4–10", 3.5, 10.5], ["11–20", 10.5, 20.5], ["21–50", 20.5, 50.5], ["51+", 50.5, Infinity]];
const pick = (t: Totals | undefined, k: string) => (t?.has_data ? toNum(t[k]) : null);
const host = (u: string) => { try { const x = new URL(u); return `${x.host}${x.pathname}${x.search}`; } catch { return u; } };
const safe = (u: string) => /^https?:\/\//.test(u);

function Table<T>({ title, rows, cols, empty, max = 25 }: {
  title: string; rows: T[]; empty: string; max?: number;
  cols: { label: string; right?: boolean; render: (r: T) => React.ReactNode }[];
}) {
  const head = (
    <thead className="sticky top-0 bg-surface"><tr className="text-left text-xs text-muted">
      {cols.map((c) => <th key={c.label} className={`px-3 py-2 font-medium ${c.right ? "text-right" : ""}`}>{c.label}</th>)}
    </tr></thead>
  );
  const body = (list: T[]) => (
    <tbody>{list.map((r, i) => (
      <tr key={i} className="border-t border-border">{cols.map((c) => <td key={c.label} className={`px-3 py-1.5 ${c.right ? "text-right tabular-nums" : ""}`}>{c.render(r)}</td>)}</tr>
    ))}</tbody>
  );
  return (
    <section className={card} aria-label={title}>
      <div className="mb-2 flex items-baseline justify-between gap-2"><h2 className="text-sm font-semibold">{title}</h2><span className="text-xs text-muted">{fmtInt(rows.length)} rows</span></div>
      {rows.length === 0 ? <p className="py-6 text-center text-sm text-muted">{empty}</p> : (
        <>
          <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-sm">{head}{body(rows.slice(0, max))}</table></div>
          {rows.length > max && (
            <details className="mt-2">
              <summary className="cursor-pointer text-sm font-medium text-accent">Show all {fmtInt(rows.length)}</summary>
              <div className="mt-2 max-h-[32rem] overflow-auto"><table className="w-full min-w-[34rem] text-sm">{head}{body(rows.slice(max))}</table></div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

export default function BingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<><TabHeader source="bing" title={TITLE} description="Your Bing search performance and site health." /><SectionSkeleton label="Loading Bing reports" blocks={2} /></>}>
      <BingReport searchParams={searchParams} />
    </Suspense>
  );
}

async function BingReport({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { client, user } = await getSession();
  if (!client) return null;
  const sp = await searchParams;
  const range = resolveRange({ range: first(sp.range), start: first(sp.start), end: first(sp.end) }, client.timezone, client.defaultRangeDays);
  const compare = first(sp.compare) === "1";
  const loadSummary = (supabase: Awaited<ReturnType<typeof createClient>>, siteId?: string) =>
    memo(`bing-summary|${user.id}|${client.id}|${range.start}|${range.end}|${siteId ?? "all"}`, 60_000, async () => {
      const { data, error } = await supabase.rpc("get_bing_summary", { p_client_id: client.id, p_start: range.start, p_end: range.end });
      if (error) throw error;
      return data as Summary;
    }).catch(() => null);
  // Without a selected site, the RPC resolves the same site scope as the filter metadata.
  const scopePromise = resourceScope(client.id, sp);
  const unfilteredSummary = first(sp.bsite) ? null : createClient().then((base) => loadSummary(base));
  const connection = createClient().then((base) =>
    memo(`bing-connection|${user.id}|${client.id}`, 60_000, async () => {
      const { data, error } = await base.from("integration_connections").select("last_error")
        .eq("client_id", client.id).eq("provider", "bing").maybeSingle();
      if (error) throw error;
      return data;
    }),
  ).catch(() => null);
  const scope = await scopePromise;
  if (scope.bing.length === 0) {
    return (
      <>
        <TabHeader source="bing" title={TITLE} description="Your Bing search performance and site health." />
        <EmptyState title="Bing isn't connected" body="Connect Bing Webmaster Tools with an API key and choose this client's site on the Integrations page."
          action={{ href: "/integrations", label: "Go to Integrations" }} />
      </>
    );
  }
  const supabase = scope.supabase;
  const sites = scope.bingPick ? [scope.bingPick] : scope.bing;
  const summary = unfilteredSummary ?? loadSummary(supabase, scope.bingPick?.id);
  const resourcesPromise = memo(`bing-resources|${user.id}|${client.id}|${sites.map((s) => s.id).join(",")}`, 60_000, async () => {
    const { data, error } = await supabase.from("integration_resources")
      .select("id, display_name, external_id, metadata").in("id", sites.map((s) => s.id));
    if (error) throw error;
    return data;
  }).catch(() => []);
  const siteOptions = resourceOptions(scope.bing, "All sites (combined)");
  const header = (
    <TabHeader source="bing" title={TITLE}
      description={`Your Bing search performance and site health. Site: ${scope.label(scope.bing, scope.bingPick)} · dates in UTC`}
      guide={[
          { term: "Clicks and impressions", text: "How often your site appeared in Bing results (impressions) and how often it was clicked." },
          { term: "Average position", text: "Where you typically appear in Bing (1 = top). It is an impression-weighted average of Bing's weekly figures." },
          { term: "Index and crawl", text: "Pages Bing has stored (index) and how often it visits (crawl). Crawl errors mean pages Bing couldn't read." },
          { term: "Weekly data", text: "Bing reports queries and pages in weekly buckets, so they are less exact than daily Google data." },
        ]} />
  );
  const filters = siteOptions && (
    <div className="mb-5 flex flex-wrap items-end gap-3"><FilterSelect label="Site" name="bsite" value={scope.bingPick?.id ?? ""} path={PATH} sp={sp} options={siteOptions} /></div>
  );
  return (
    <>
      {header}
      <RangeSelector path={PATH} sp={sp} range={range} />
      {filters}
      <Suspense fallback={null}>{connection.then((conn) => conn?.last_error ? <p role="alert" className="mb-4 rounded-lg bg-accent-soft p-3 text-sm text-negative">{conn.last_error}</p> : null)}</Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading Bing metrics and tables" blocks={2} />}>
        <BingReportData summary={summary} resourcesPromise={resourcesPromise} range={range} compare={compare} />
      </Suspense>
    </>
  );
}

async function BingReportData({ summary, resourcesPromise, range, compare }: {
  summary: Promise<Summary | null>;
  resourcesPromise: Promise<{ id: string; display_name: string | null; external_id: string; metadata: unknown }[] | null>;
  range: ReturnType<typeof resolveRange>;
  compare: boolean;
}) {
  const s = await summary;
  if (!s) return <p role="alert" className="rounded-lg bg-accent-soft p-3 text-sm text-negative">Could not load Bing data (has migration 20261027000015 been applied?).</p>;
  const t: TrendData = { current: s.daily, previous: compare ? s.daily_previous : [] };
  const coverage = s.coverage?.first ? `Bing data stored from ${s.coverage.first} to ${s.coverage.last}.` : "";

  /* --------------------------------------------------------------- crawl */
  const crawl = s.crawl;
  const latest = crawl.at(-1);
  const sumC = (k: string) => crawl.reduce((a, c) => a + (Number(c[k]) || 0), 0);
  const crawlTrend: TrendData = { current: crawl.map((c) => ({ ...c, date: c.metric_date })), previous: [] };
  const codes = [["2xx (OK)", "code_2xx"], ["301 redirects", "code_301"], ["302 redirects", "code_302"], ["4xx errors", "code_4xx"], ["5xx errors", "code_5xx"],
    ["Other codes", "all_other_codes"], ["Blocked by robots.txt", "blocked_by_robots"], ["DNS failures", "dns_failures"], ["Timeouts", "connection_timeout"], ["Malware", "contains_malware"]] as const;

  const crawlErrPct = latest && Number(latest.crawled_pages) > 0 ? (Number(latest.crawl_errors) / Number(latest.crawled_pages)) * 100 : null;
  const hl = pickHighlights([
    movement("Bing clicks", pick(s.current, "clicks"), pick(s.previous, "clicks"), { fmt: fmtInt, minBase: 10, actionWhenBad: "Check the Queries table for terms that lost visibility." }),
    movement("Bing impressions", pick(s.current, "impressions"), pick(s.previous, "impressions"), { fmt: fmtInt, minBase: 100 }),
    movement("Average position", pick(s.current, "position"), pick(s.previous, "position"), { fmt: (n) => n.toFixed(1), lowerIsBetter: true, minPct: 5 }),
    crawlErrPct != null && crawlErrPct >= 5 && { tone: "bad" as const, title: `${crawlErrPct.toFixed(0)}% of pages Bing crawled had errors`, detail: "Pages Bing can't read can't rank.", action: "Open Crawl health below and fix broken pages (4xx) or server errors (5xx)." },
  ]);
  const pq = new Map<string, Summary["page_queries"]>();
  for (const r of s.page_queries) {
    const rows = pq.get(r.page);
    if (rows) rows.push(r);
    else pq.set(r.page, [r]);
  }

  return (
    <>
      {!s.current.has_data ? (
        <EmptyState title="No Bing search data for this period" body={`${coverage} The first import may still be running, or try a different range.`}
          action={{ href: "/integrations", label: "Open Integrations" }} />
      ) : (
        <>
          <Highlights items={hl} />
          <BingPerformance start={range.start} end={range.end} compare={compare} current={s.current as Record<string, unknown>} previous={s.previous as Record<string, unknown>}
            daily={s.daily} dailyPrev={s.daily_previous} queries={s.queries} pages={s.pages} pageQueries={s.page_queries} />
          <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-4">
            {([
              { label: "Bing clicks", k: "clicks", format: fmtInt, higher: true },
              { label: "Bing impressions", k: "impressions", format: fmtInt, higher: true },
              { label: "Click-through rate", k: "ctr", format: (n: number | null | undefined) => fmtPercent(n, 2), higher: true, hint: "Clicks ÷ impressions." },
              { label: "Average position", k: "position", format: fmtDecimal, higher: false, hint: "Impression-weighted average of Bing's weekly query positions. Lower is better." },
            ]).map((m) => (
              <KpiCard key={m.k} label={m.label} hint={m.hint} source="Bing" format={m.format} higherIsBetter={m.higher}
                value={pick(s.current, m.k)} previous={pick(s.previous, m.k)} mom={pick(s.mom, m.k)} yoy={pick(s.yoy, m.k)} />
            ))}
          </section>
          <p className="mt-2 text-xs text-muted" title="Bing reports queries and pages in weekly buckets; weeks starting inside the range are included.">{coverage} Queries and pages are weekly figures.</p>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <MetricTrend title="Bing search performance" source="Bing" options={[
              { key: "clicks", label: "Clicks", data: dailySeries(t, "clicks", range) },
              { key: "impressions", label: "Impressions", data: dailySeries(t, "impressions", range) },
              { key: "ctr", label: "CTR", format: "percent", data: dailySeries(t, "ctr", range, "ratio") },
            ]} />
            <MetricTrend title="Crawl & index" source="Bing" options={[
              { key: "in_index", label: "Indexed pages", data: dailySeries(crawlTrend, "in_index", range, "ratio") },
              { key: "crawled_pages", label: "Crawled", data: dailySeries(crawlTrend, "crawled_pages", range) },
              { key: "crawl_errors", label: "Crawl errors", data: dailySeries(crawlTrend, "crawl_errors", range) },
              { key: "in_links", label: "Inbound links", data: dailySeries(crawlTrend, "in_links", range, "ratio") },
            ]} />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <PositionScatter title="Click-through vs position" sub="Bing queries in this period; low on the left needs a better title"
              points={s.queries.filter((q) => toNum(q.position) != null && Number(q.impressions) > 0).map((q) => ({ label: q.query, position: toNum(q.position)!, ctr: toNum(q.ctr) ?? 0, impressions: Number(q.impressions), clicks: Number(q.clicks) }))} />
            <Columns title="Where Bing queries rank" sub="By average position; page one highlighted" valueLabel="Queries"
              bins={POS_BINS.map(([label, lo, hi]) => ({ label, value: s.queries.filter((q) => { const p = toNum(q.position); return p != null && p >= lo && p < hi; }).length, highlight: hi <= 10.5 }))} />
          </div>
        </>
      )}

      <div className="mt-6 space-y-6">
        <Table title="Search queries" rows={s.queries} empty="No query data for this period."
          cols={[
            { label: "Query", render: (r) => <KeywordLink q={r.query} /> },
            { label: "Clicks", right: true, render: (r) => fmtInt(r.clicks) },
            { label: "Impressions", right: true, render: (r) => fmtInt(r.impressions) },
            { label: "CTR", right: true, render: (r) => fmtPercent(toNum(r.ctr), 2) },
            { label: "Avg position", right: true, render: (r) => fmtDecimal(toNum(r.position)) },
          ]} />

        <Table title="Pages" rows={s.pages} empty="No page data for this period."
          cols={[
            { label: "Page", render: (r) => (
              <div>
                {safe(r.page) ? <a href={r.page} target="_blank" rel="noopener noreferrer" className="break-all hover:text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground">{host(r.page)}</a> : <span className="break-all">{r.page}</span>}
                {pq.has(r.page) && (
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-accent">{pq.get(r.page)!.length} queries for this page</summary>
                    <ul className="mt-1 space-y-0.5">{pq.get(r.page)!.slice(0, 50).map((q) => (
                      <li key={q.query} className="flex justify-between gap-3"><span className="break-words">{q.query}</span>
                        <span className="shrink-0 tabular-nums text-muted">{fmtInt(q.clicks)} clicks · {fmtInt(q.impressions)} impr · pos {fmtDecimal(toNum(q.position))}</span></li>
                    ))}</ul>
                  </details>
                )}
              </div>
            ) },
            { label: "Clicks", right: true, render: (r) => fmtInt(r.clicks) },
            { label: "Impressions", right: true, render: (r) => fmtInt(r.impressions) },
            { label: "CTR", right: true, render: (r) => fmtPercent(toNum(r.ctr), 2) },
            { label: "Avg position", right: true, render: (r) => fmtDecimal(toNum(r.position)) },
          ]} />

        {crawl.length > 0 && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <section className={`${card} lg:col-span-2`} aria-label="Crawl health">
              <h2 className="mb-3 text-sm font-semibold">Crawl health ({crawl.length} days in range)</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[["Pages in Bing's index", latest?.in_index], ["Inbound links", latest?.in_links], ["Pages crawled", sumC("crawled_pages")], ["Crawl errors", sumC("crawl_errors")]].map(([l, v]) => (
                  <div key={String(l)} className="rounded-lg bg-surface-muted p-3"><p className="text-xs font-medium text-muted">{l}</p><p className="mt-1 text-[26px] font-semibold tabular-nums tracking-[-0.02em]">{fmtInt(toNum(v))}</p></div>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted">Index and links as of {latest?.metric_date}; crawls, errors and responses are range totals.</p>
              <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {codes.map(([label, k]) => <li key={k} className="flex justify-between border-b border-border/60 py-1"><span>{label}</span><span className="tabular-nums">{fmtInt(sumC(k))}</span></li>)}
              </ul>
            </section>
            <div className="grid min-w-0 content-start gap-4">
              <ShareDonut title="HTTP responses" sub="Share of crawl responses in the period" centerLabel="responses" keepOrder top={codes.length}
                items={codes.map(([label, k]) => ({ label, value: sumC(k) }))} />
              <StatCard label="Crawl error rate" value={crawlErrPct == null ? "—" : `${crawlErrPct.toFixed(1)}%`} tone={crawlErrPct == null ? undefined : crawlErrPct >= 5 ? "bad" : "good"}
                sub={`Crawl errors ÷ pages crawled on ${latest?.metric_date ?? "the latest day"}`} />
            </div>
          </div>
        )}

        <Suspense fallback={<SectionSkeleton label="Loading Bing site details" />}>
          <BingSiteDetails resourcesPromise={resourcesPromise} />
        </Suspense>
      </div>
      <AiScreenTools screen="bing" />
    </>
  );
}

async function BingSiteDetails({ resourcesPromise }: { resourcesPromise: Parameters<typeof BingReportData>[0]["resourcesPromise"] }) {
  const resources = (await resourcesPromise ?? []) as { id: string; display_name: string | null; external_id: string; metadata: { bing?: BingMeta; keyword_volume?: Volume } | null }[];
  return (
    <>
        {resources.map((r) => {
          const b = r.metadata?.bing ?? {};
          const vol = r.metadata?.keyword_volume ?? {};
          const settings = b.crawl_settings;
          return (
            <div key={r.id} className="space-y-6">
              <h2 className="text-base font-semibold">{r.display_name ?? r.external_id}: site details</h2>
              <Table title="Sitemaps & feeds" rows={b.feeds ?? []} empty="No sitemaps submitted to Bing."
                cols={[
                  { label: "Sitemap", render: (f) => <span className="break-all">{f.Url}</span> },
                  { label: "Type", render: (f) => f.Type },
                  { label: "Status", render: (f) => <span className={f.Status === "Success" ? "text-positive" : "text-negative"}>{f.Status}</span> },
                  { label: "URLs", right: true, render: (f) => fmtInt(f.UrlCount) },
                  { label: "Last crawled", render: (f) => bingDate(f.LastCrawled) ?? "—" },
                ]} />
              <Table title="Crawl issues" rows={b.crawl_issues ?? []} empty="Bing reports no crawl issues."
                cols={[
                  { label: "URL", render: (i) => i.Url
                    ? <ExplainIssue title={`Bing crawl issue: ${i.Url}`} detail={[`HTTP code: ${i.HttpCode ?? "—"}`, `Bing issue flags: ${i.Issues ?? "—"}`, `Inbound links: ${i.InLinks ?? 0}`].join("\n")}
                        className="w-auto break-all text-left underline decoration-border-strong decoration-dotted underline-offset-2 hover:text-accent">{i.Url}</ExplainIssue>
                    : "—" },
                  { label: "HTTP code", right: true, render: (i) => i.HttpCode ?? "—" },
                  { label: "Issue flags", right: true, render: (i) => i.Issues ?? "—" },
                  { label: "Inbound links", right: true, render: (i) => fmtInt(i.InLinks ?? null) },
                ]} />
              <Table title="Pages with inbound links" rows={b.inbound_links ?? []} empty="Bing lists no pages with inbound links."
                cols={[{ label: "Page", render: (l) => <span className="break-all">{l.Url}</span> }, { label: "Links", right: true, render: (l) => fmtInt(l.Count ?? null) }]} />
              {Object.keys(vol).length > 0 && (
                <Table title="Bing search volume for top queries (US, weekly)" rows={Object.entries(vol)} empty=""
                  cols={[
                    { label: "Query", render: ([q]) => q },
                    { label: "Latest week", render: ([, v]) => v.at(-1)?.week ?? "—" },
                    { label: "Exact impressions", right: true, render: ([, v]) => fmtInt(v.at(-1)?.impressions ?? null) },
                    { label: "Broad impressions", right: true, render: ([, v]) => fmtInt(v.at(-1)?.broad ?? null) },
                    { label: "Avg / week", right: true, render: ([, v]) => fmtInt(v.length ? Math.round(v.reduce((a, x) => a + x.impressions, 0) / v.length) : null) },
                  ]} />
              )}
              <div className={`grid grid-cols-1 gap-4 ${settings?.CrawlRate?.length ? "lg:grid-cols-2" : ""}`}>
                {settings?.CrawlRate?.length ? (
                  <Columns title="Crawl rate by hour" sub="Hours in UTC; busiest highlighted" valueLabel="Rate"
                    bins={settings.CrawlRate.map((v, h) => ({ label: String(h), value: v, highlight: v === Math.max(...settings.CrawlRate) }))} />
                ) : null}
                <section className={card} aria-label="Bing settings">
                  <h3 className="mb-2 text-sm font-semibold">Index, quotas and settings</h3>
                  <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                    {b.home_index && <>
                      <dt className="text-muted">Homepage first discovered</dt><dd>{bingDate(b.home_index.DiscoveryDate) ?? "—"}</dd>
                      <dt className="text-muted">Homepage last crawled</dt><dd>{bingDateTime(b.home_index.LastCrawledDate)?.replace("T", " ").slice(0, 16) ?? "—"}</dd>
                      <dt className="text-muted">Homepage anchors (links found)</dt><dd>{fmtInt(b.home_index.AnchorCount ?? null)}</dd>
                    </>}
                    {b.url_submission_quota && <><dt className="text-muted">URL submission quota</dt><dd>{fmtInt(b.url_submission_quota.DailyQuota)} / day · {fmtInt(b.url_submission_quota.MonthlyQuota)} / month</dd></>}
                    {b.content_submission_quota && <><dt className="text-muted">Content submission quota</dt><dd>{fmtInt(b.content_submission_quota.DailyQuota)} / day · {fmtInt(b.content_submission_quota.MonthlyQuota)} / month</dd></>}
                    {settings && <>
                      <dt className="text-muted">Crawl boost</dt><dd>{settings.CrawlBoostEnabled ? "Enabled" : settings.CrawlBoostAvailable ? "Available, not enabled" : "Not available"}</dd>
                      <dt className="text-muted">Crawl rate by hour (UTC)</dt><dd className="font-mono text-xs">{settings.CrawlRate?.join(" ")}</dd>
                    </>}
                    <dt className="text-muted">Blocked URLs</dt><dd>{(b.blocked_urls ?? []).length ? (b.blocked_urls ?? []).map((u) => u.Url).join(", ") : "None"}</dd>
                    <dt className="text-muted">URL parameters ignored</dt><dd>{(b.query_parameters ?? []).length ? (b.query_parameters ?? []).map((q) => `${q.Parameter}${q.IsEnabled ? "" : " (off)"}`).join(", ") : "None"}</dd>
                    <dt className="text-muted">Other settings</dt>
                    <dd>{[["connected pages", b.connected_pages], ["country/region settings", b.country_region_settings], ["deep-link blocks", b.deep_link_blocks],
                      ["page-preview blocks", b.page_preview_blocks], ["fetched URLs", b.fetched_urls]].map(([l, v]) => `${(v as unknown[] | null)?.length ?? 0} ${l}`).join(" · ")}</dd>
                  </dl>
                </section>
              </div>
            </div>
          );
        })}
    </>
  );
}
