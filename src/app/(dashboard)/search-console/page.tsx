import { Suspense } from "react";
import { LongPageSections } from "@/components/dashboard/long-page";
import DashboardLoading from "../loading";
import { SECTIONS } from "./_sections";
import { GscSectionsHeader } from "./_gscx/screen";
import Link from "next/link";
import { ArrowDown, ArrowUp, Info } from "lucide-react";
import { keywordHref } from "@/lib/keyword-href";
import { Columns } from "@/components/charts/ai-charts";
import { PositionScatter, ShareDonut, StackedTimeBars } from "@/components/charts/analytics-charts";
import { MetricTrend } from "@/components/charts/metric-trend";
import { FilterSelect } from "@/components/dashboard/filter-select";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { EmptyState } from "@/components/dashboard/page-header";
import { BrandSplit, type BrandSplitData } from "@/components/dashboard/brand-split";
import { defaultBrandTerms } from "@/lib/brand";
import { Highlights } from "@/components/dashboard/highlights";
import { TabHeader } from "@/components/dashboard/tab-header";
import { movement, pickHighlights } from "@/lib/overview/highlights";
import { RangeSelector } from "@/components/dashboard/range-selector";
import { SearchBox } from "@/components/dashboard/search-box";
import { DataTable } from "@/components/tables/data-table";
import { ResearchTable } from "@/components/research/research-table";
import { getSession } from "@/lib/analytics/client-context";
import { fmtDecimal, fmtInt, fmtPercent, toNum } from "@/lib/analytics/format";
import { resolveRange } from "@/lib/analytics/range";
import { dailySeries, type TrendData } from "@/lib/analytics/trend";
import { first, type SearchParams } from "@/lib/analytics/url";
import { resourceOptions, resourceScope } from "@/lib/analytics/resource-scope";
import { appearanceLabel } from "@/lib/gsc-performance/labels";
import { loadPerformance } from "@/lib/gsc-performance/load";
import type { PerfFilters, PerfPeriod } from "@/lib/gsc-performance/types";
import { GscPerformance } from "@/components/gsc/performance";
import { shiftDays } from "@/lib/analytics/range";

const PATH = "/search-console";
const PAGE_SIZE = 10;
const SEARCH_TYPES = [
  { value: "web", label: "Web" }, { value: "image", label: "Image" }, { value: "video", label: "Video" },
  { value: "news", label: "News" }, { value: "discover", label: "Discover" }, { value: "googleNews", label: "Google News" },
] as const;

type Totals = { has_data: boolean } & Record<string, unknown>;
type Summary = { current: Totals; previous: Totals; mom: Totals; yoy: Totals; devices: string[]; countries: string[] };
type Table<T> = { total: number; rows: T[] };
type KeywordRow = { query: string; clicks: number; impressions: number; ctr: number | null; position: number | null; position_change: number | null };
type PageRow = { page: string; clicks: number; impressions: number; ctr: number | null; position: number | null };

const perfDay = (iso: string, year: boolean) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const perfLabel = (a: string, b: string) => `${perfDay(a, a.slice(0, 4) !== b.slice(0, 4))} – ${perfDay(b, true)}`;
const pick = (t: Totals | undefined, k: string) => (t?.has_data ? toNum(t[k]) : null);
const oneOf = <T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);


/**
 * Positive = moved up the results page (e.g. from 8.0 to 5.0 is +3.0), which is good. `relative` keeps the
 * sr-only label inside the table's scroller (otherwise it widens the whole page on phones).
 */
function PositionChange({ value }: { value: number | null }) {
  if (value === null || Math.abs(value) < 0.05) return <span className="text-muted">—</span>;
  const up = value > 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className={`relative inline-flex items-center justify-end gap-0.5 font-medium ${up ? "text-positive" : "text-negative"}`}
      title={up ? "Moved up in search results" : "Moved down in search results"}>
      <Icon className="size-3" aria-hidden />
      {Math.abs(value).toFixed(1)}
      <span className="sr-only">{up ? "positions up" : "positions down"}</span>
    </span>
  );
}

/**
 * Host + path (protocol dropped). The host stays visible because Search Console can report
 * http://www.example.com/ and https://example.com/ as separate pages. Links only to http(s).
 */
function PageLink({ url }: { url: string }) {
  let label = url;
  let safe = false;
  try {
    const u = new URL(url);
    safe = u.protocol === "https:" || u.protocol === "http:";
    label = `${u.host}${u.pathname}${u.search}${u.hash}`;
  } catch {
    // not a URL; show as text
  }
  return safe ? (
    <a href={url} target="_blank" rel="noopener noreferrer" title={url} className="break-all hover:text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground">
      {label}
    </a>
  ) : (
    <span className="break-all">{label}</span>
  );
}

async function Overview({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { client } = await getSession();
  if (!client) return null;
  const sp = await searchParams;
  const range = resolveRange(
    { range: first(sp.range), start: first(sp.start), end: first(sp.end) },
    client.timezone, client.defaultRangeDays,
  );
  const compare = first(sp.compare) === "1";

  const searchType = oneOf(first(sp.type), SEARCH_TYPES.map((t) => t.value), "web");
  const device = first(sp.device) || null;
  const country = first(sp.country) || null;
  const kwSearch = (first(sp.q) ?? "").slice(0, 200) || null;
  const pgSearch = (first(sp.url) ?? "").slice(0, 200) || null;

  const kwSort = oneOf(first(sp.kw_sort), ["query", "clicks", "impressions", "ctr", "position", "position_change"] as const, "clicks");
  const kwDir = oneOf(first(sp.kw_dir), ["asc", "desc"] as const, "desc");
  const kwPage = Math.max(1, Number(first(sp.kw_page)) || 1);
  const pgSort = oneOf(first(sp.pg_sort), ["page", "clicks", "impressions", "ctr", "position"] as const, "clicks");
  const pgDir = oneOf(first(sp.pg_dir), ["asc", "desc"] as const, "desc");
  const pgPage = Math.max(1, Number(first(sp.pg_page)) || 1);

  const scope = await resourceScope(client.id, sp);
  const supabase = scope.supabase; // RPCs scoped to the picked site (or all tracked ones)
  const resources = scope.gscPick ? [scope.gscPick] : scope.gsc;
  const siteOptions = resourceOptions(scope.gsc, "All sites (combined)");

  const title = "Google Search Console";
  if (scope.gsc.length === 0) {
    return (
      <>
        <TabHeader source="gsc" title={title} description="How people find your site on Google." />
        <EmptyState
          title="Search Console isn't connected"
          body="Connect your Google account and choose a Search Console site to start importing data."
          action={{ href: "/integrations", label: "Go to Integrations" }}
        />
      </>
    );
  }

  const args = { p_client_id: client.id, p_start: range.start, p_end: range.end };
  // Query/page detail is stored for web search (by device and country; see lib/sync/gsc.ts),
  // so the tables ignore a non-web search type rather than showing empty results.
  const tableArgs = { ...args, p_search_type: "web", p_device: device, p_country: country };
  // Brand terms depend on settings, but the other reports can load alongside them.
  const brandData = async () => {
    const { data: clientRow } = await supabase.from("clients").select("settings").eq("id", client.id).maybeSingle();
    const savedTerms = ((clientRow?.settings as { brand_terms?: string[] } | null)?.brand_terms ?? []).filter(Boolean);
    const brandTerms = savedTerms.length ? savedTerms : defaultBrandTerms(client.name, resources.map((r) => r.display_name));
    const brandRes = await supabase.rpc("get_gsc_brand_split", { ...args, p_terms: brandTerms });
    return { savedTerms, brandTerms, brandRes };
  };
  // the Performance section (Search Console's own report): the period, and the one before it when comparing
  const perfPeriod: PerfPeriod = {
    start: range.start, end: range.end, site: scope.gscPick?.id ? first(sp.site) ?? null : null,
    prevStart: compare ? shiftDays(range.start, -range.days) : null, prevEnd: compare ? shiftDays(range.start, -1) : null,
  };
  const perfFilters: PerfFilters = { query: null, page: null, country, device };
  const [summary, trend, keywords, pages, { savedTerms, brandTerms, brandRes }, bdRes, saRes, perf] = await Promise.all([
    supabase.rpc("get_gsc_summary", { ...args, p_search_type: searchType, p_device: device, p_country: country }),
    supabase.rpc("get_analytics_trends", {
      ...args, p_provider: "gsc", p_granularity: "day", p_compare: compare,
      p_search_type: searchType, p_device: device, p_country: country,
    }),
    supabase.rpc("get_gsc_keywords", {
      ...tableArgs, p_search: kwSearch, p_sort: kwSort, p_dir: kwDir, p_limit: PAGE_SIZE, p_offset: (kwPage - 1) * PAGE_SIZE,
    }),
    supabase.rpc("get_gsc_top_pages", {
      ...tableArgs, p_search: pgSearch, p_sort: pgSort, p_dir: pgDir, p_limit: PAGE_SIZE, p_offset: (pgPage - 1) * PAGE_SIZE,
    }),
    brandData(),
    supabase.rpc("get_gsc_breakdowns", args),
    supabase.rpc("get_gsc_search_appearance", args),
    loadPerformance(supabase, client.id, perfPeriod, "query", perfFilters),
  ]);

  const header = (
    <TabHeader
      source="gsc" title={title}
      description={`How people find your site on Google. Site: ${resources.map((r) => r.display_name).join(", ")} · dates in Pacific Time · last 2–3 days may change`}
      guide={[
          { term: "Clicks", text: "Times someone clicked your result in Google search." },
          { term: "Impressions", text: "Times your site appeared in results, whether or not it was clicked." },
          { term: "CTR (click-through rate)", text: "Clicks divided by impressions. A low CTR on a well-ranked page usually means the title or description isn't compelling." },
          { term: "Average position", text: "Where your pages typically appear (1 = top). Lower is better; position 1-10 is page one. It is an average, not a fixed rank." },
          { term: "Branded vs non-branded", text: "Branded searches include your name; non-branded searches are new customers discovering you." },
          { term: "Hidden queries", text: "Google hides rare (anonymized) queries, so keyword rows don't add up to the totals." },
          { term: "Delay", text: "Google reports search data 2-3 days late, and the latest days can still change." },
        ]}
    />
  );
  if ([summary, trend, keywords, pages].some((r) => r.error)) {
    return (
      <>
        {header}
        <p role="alert" className="rounded-lg bg-accent-soft p-3 text-sm text-negative">Could not load Search Console data. Please try again.</p>
      </>
    );
  }

  const s = summary.data as Summary;
  const t = trend.data as TrendData;
  const kw = keywords.data as Table<KeywordRow>;
  const pg = pages.data as Table<PageRow>;
  const tablesNarrowed = searchType !== "web";
  const filtersActive = searchType !== "web" || device !== null || country !== null;
  const resetPagers = ["kw_page", "pg_page"];
  const exportBase =
    `/api/export/gsc?start=${range.start}&end=${range.end}${scope.gscPick ? `&site=${scope.gscPick.id}` : ""}` +
    `${device ? `&device=${encodeURIComponent(device)}` : ""}` +
    `${country ? `&country=${encodeURIComponent(country)}` : ""}`;

  const filters = (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      {siteOptions && (
        <FilterSelect label="Site" name="site" value={scope.gscPick?.id ?? ""} path={PATH} sp={sp}
          resetKeys={resetPagers} options={siteOptions} />
      )}
      <FilterSelect label="Search type" name="type" value={searchType} path={PATH} sp={sp} resetKeys={resetPagers}
        options={SEARCH_TYPES.map((x) => ({ value: x.value, label: x.label }))} />
      <FilterSelect label="Device" name="device" value={device ?? ""} path={PATH} sp={sp} resetKeys={resetPagers}
        options={[{ value: "", label: "All devices" }, ...s.devices.map((d) => ({ value: d, label: cap(d) }))]} />
      <FilterSelect label="Country" name="country" value={country ?? ""} path={PATH} sp={sp} resetKeys={resetPagers}
        options={[{ value: "", label: "All countries" }, ...s.countries.map((c) => ({ value: c, label: c.toUpperCase() }))]} />
    </div>
  );

  if (!s.current.has_data) {
    return (
      <>
        {header}
        <RangeSelector path={PATH} sp={sp} range={range} />
        {filtersActive && filters}
        <EmptyState
          title="No Search Console data for this selection"
          body={filtersActive
            ? "Nothing matches these filters in this period. Try All devices / All countries or the Web search type."
            : "Either the initial import hasn't finished, or this date range has no stored data. Try a wider range, or run Sync Now."}
          action={{ href: "/integrations", label: "Open Integrations" }}
        />
      </>
    );
  }

  const cur = s.current, prev = s.previous, mom = s.mom, yoy = s.yoy;
  const kpis = [
    { label: "Total Clicks", k: "clicks", format: fmtInt, higher: true },
    { label: "Total Impressions", k: "impressions", format: fmtInt, higher: true },
    { label: "Average CTR", k: "ctr", format: (n: number | null | undefined) => fmtPercent(n, 2), higher: true, hint: "Total clicks ÷ total impressions." },
    { label: "Average Position", k: "position", format: fmtDecimal, higher: false, hint: "Impression-weighted average ranking position. Lower is better." },
  ];

  const risers = [...kw.rows].filter((r) => toNum(r.position_change) != null);
  const up = [...risers].sort((a, b) => toNum(b.position_change)! - toNum(a.position_change)!)[0];
  const down = [...risers].sort((a, b) => toNum(a.position_change)! - toNum(b.position_change)!)[0];
  const hl = pickHighlights([
    movement("Search clicks", pick(cur, "clicks"), pick(prev, "clicks"), { fmt: fmtInt, minBase: 20, actionWhenBad: "Open SEO Opportunities to see which keywords and pages lost clicks.", action: "Open SEO Opportunities to build on what is working.", href: "/opportunities" }),
    movement("Impressions", pick(cur, "impressions"), pick(prev, "impressions"), { fmt: fmtInt, minBase: 200, actionWhenBad: "Fewer impressions means fewer searches reached you: check the Keyword table for lost rankings." }),
    movement("Click-through rate", pick(cur, "ctr"), pick(prev, "ctr"), { fmt: (n) => fmtPercent(n, 2), minBase: 0.001, minPct: 10, actionWhenBad: "Rewrite titles and descriptions on pages that rank well but get few clicks." }),
    movement("Average position", pick(cur, "position"), pick(prev, "position"), { fmt: (n) => n.toFixed(1), lowerIsBetter: true, minPct: 5, actionWhenBad: "Rankings slipped: review recently changed pages and the declining keywords in SEO Opportunities.", href: "/opportunities" }),
    up && (toNum(up.position_change) ?? 0) >= 3 && { tone: "good" as const, title: `“${up.query}” climbed ${(toNum(up.position_change) ?? 0).toFixed(0)} positions`, detail: `Now averaging position ${fmtDecimal(toNum(up.position))} with ${fmtInt(up.clicks)} clicks.`, action: "Build on it: add internal links and fresh content to the page ranking for it." },
    down && (toNum(down.position_change) ?? 0) <= -3 && { tone: "bad" as const, title: `“${down.query}” dropped ${Math.abs(toNum(down.position_change) ?? 0).toFixed(0)} positions`, detail: `Now averaging position ${fmtDecimal(toNum(down.position))}.`, action: "Check the page that ranks for it: has it changed, or has a competitor overtaken it?" },
  ]);
  const brand = brandRes.error ? null : (brandRes.data as BrandSplitData | null);
  // device / country / new-query breakdowns (web search, all filters off); absent until migration 21 is applied
  type Bd = { value: string; clicks: number; impressions: number; ctr: number | null; position: number | null };
  const bd = bdRes.error ? null : (bdRes.data as { devices: Bd[]; countries: Bd[]; new_queries: { query: string; clicks: number; impressions: number; position: number | null }[]; recent_start: string });
  const bdRows = (list: Bd[]) => list.map((x) => ({ value: x.value.length <= 3 ? x.value.toUpperCase() : cap(x.value.toLowerCase()), clicks: Number(x.clicks), impressions: Number(x.impressions), ctr: x.ctr == null ? null : Number((Number(x.ctr) * 100).toFixed(2)), position: x.position == null ? null : Number(Number(x.position).toFixed(1)) }));
  // search appearance (rich results etc., web search); absent until migration 22 is applied
  type SaType = { appearance: string; clicks: number; impressions: number; ctr: number | null; position: number | null; days: number };
  const sa = saRes.error ? null : (saRes.data as { types: SaType[]; series: { date: string; appearance: string; impressions: number }[]; synced: boolean });
  const saTypes = sa?.types ?? [];
  const saKeys = saTypes.slice(0, 7).map((x) => ({ key: x.appearance, label: appearanceLabel(x.appearance) }));
  const saSeries = (() => {
    const byDate = new Map<string, Record<string, number>>();
    for (const p of sa?.series ?? []) {
      const row = byDate.get(p.date) ?? {};
      const k = saKeys.some((x) => x.key === p.appearance) ? p.appearance : "__other";
      row[k] = (row[k] ?? 0) + Number(p.impressions);
      byDate.set(p.date, row);
    }
    // every day of the range, so gaps read as zero instead of being squeezed out
    const out: ({ date: string } & Record<string, number | string | null>)[] = [];
    for (let d = range.start; d <= range.end; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      out.push({ date: d, ...(byDate.get(d) ?? {}) });
    }
    return out;
  })();
  if (saTypes.length > saKeys.length) saKeys.push({ key: "__other", label: "Other" });
  const saRows = saTypes.map((x) => ({
    appearance: appearanceLabel(x.appearance), code: x.appearance, clicks: Number(x.clicks), impressions: Number(x.impressions),
    ctr: x.ctr == null ? null : Number((Number(x.ctr) * 100).toFixed(2)), position: x.position == null ? null : Number(Number(x.position).toFixed(1)),
    days: Number(x.days),
  }));
  const rangeDays = saSeries.length;

  // average clicks per weekday over the period (Search Console dates)
  const wd = Array.from({ length: 7 }, () => ({ sum: 0, days: 0 }));
  for (const p of t.current) {
    const w = wd[(new Date(`${p.date}T00:00:00Z`).getUTCDay() + 6) % 7];
    w.sum += toNum(p.clicks) ?? 0;
    w.days += 1;
  }
  const wdAvg = wd.map((w) => (w.days ? Math.round((w.sum / w.days) * 10) / 10 : 0));
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, value: wdAvg[i], highlight: wdAvg[i] > 0 && wdAvg[i] === Math.max(...wdAvg) }));
  const bdCols = (label: string) => [
    { key: "value", label }, { key: "clicks", label: "Clicks", type: "int" as const }, { key: "impressions", label: "Impressions", type: "int" as const },
    { key: "ctr", label: "CTR %", type: "dec" as const }, { key: "position", label: "Avg position", type: "dec" as const },
  ];

  return (
    <>
      {header}
      <RangeSelector path={PATH} sp={sp} range={range} />
      {filters}

      <Highlights items={hl} />

      {/* Search Console's Performance report first (null until migration 20261214000047 is applied) */}
      {perf && (
        <GscPerformance initial={perf} period={perfPeriod} compare={compare} initialFilters={perfFilters}
          rangeLabel={perfLabel(perfPeriod.start, perfPeriod.end)} prevLabel={perfPeriod.prevStart && perfPeriod.prevEnd ? perfLabel(perfPeriod.prevStart, perfPeriod.prevEnd) : null} />
      )}

      <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-4">
        {kpis.map((m) => (
          <KpiCard
            key={m.k} label={m.label} hint={m.hint} source="GSC" format={m.format} higherIsBetter={m.higher}
            value={pick(cur, m.k)} previous={pick(prev, m.k)} mom={pick(mom, m.k)} yoy={pick(yoy, m.k)}
          />
        ))}
      </section>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <MetricTrend title="Search visibility" source="GSC" options={[
          { key: "clicks", label: "Clicks", data: dailySeries(t, "clicks", range) },
          { key: "impressions", label: "Impressions", data: dailySeries(t, "impressions", range) },
        ]} />
        <MetricTrend title="Click-through & ranking" source="GSC" options={[
          { key: "ctr", label: "CTR", format: "percent", data: dailySeries(t, "ctr", range, "ratio") },
          { key: "position", label: "Avg position", format: "decimal", reverseY: true, data: dailySeries(t, "position", range, "ratio") },
        ]} />
      </div>

      {brand && <div className="mt-6"><BrandSplit data={brand} terms={brandTerms} canEdit={["owner", "admin"].includes(client.role)} /></div>}

      <div className={`mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:[&>*:first-child]:col-span-2 ${bd ? "lg:[&>*:last-child:nth-child(odd)]:col-span-2 xl:grid-cols-4 xl:[&>*:last-child:nth-child(odd)]:col-span-1" : "xl:grid-cols-3"}`}>
        <PositionScatter title="Click-through vs position" sub="Keywords in the table below; low on the left needs a better title"
          points={kw.rows.filter((x) => toNum(x.position) != null && Number(x.impressions) > 0).map((x) => ({ label: x.query, position: toNum(x.position)!, ctr: toNum(x.ctr) ?? 0, impressions: Number(x.impressions), clicks: Number(x.clicks) }))} />
        <Columns title="Clicks by day of week" sub="Daily average; busiest day highlighted" valueLabel="Avg clicks" bins={weekdays} />
        {bd && (
            <Columns title="Where new queries rank" sub={`Queries first seen since ${bd.recent_start}, by average position`} valueLabel="Queries"
              bins={[["1–3", 0, 3.5], ["4–10", 3.5, 10.5], ["11–20", 10.5, 20.5], ["21–50", 20.5, 50.5], ["51+", 50.5, Infinity]].map(([label, lo, hi]) => ({
                label: String(label), value: bd.new_queries.filter((q) => q.position != null && Number(q.position) >= Number(lo) && Number(q.position) < Number(hi)).length, highlight: lo === 3.5 || lo === 0,
              }))} />
        )}
      </div>

      {bd && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="grid min-w-0 content-start gap-4">
              <ResearchTable title="By device · web search" rows={bdRows(bd.devices)} columns={bdCols("Device")} initialSort={{ key: "clicks", dir: "desc" }} pageSize={5} empty="No device data in this period." />
              <ShareDonut title="Clicks by device" sub="Web search" centerLabel="clicks" items={bd.devices.map((x) => ({ label: cap(x.value.toLowerCase()), value: Number(x.clicks) }))} />
            </div>
            <ResearchTable title="By country · web search" rows={bdRows(bd.countries)} columns={bdCols("Country")} initialSort={{ key: "clicks", dir: "desc" }} pageSize={8} csvName={`gsc-countries-${range.start}-${range.end}`} empty="No country data in this period." />
          </div>
          <ResearchTable title={`New search queries since ${bd.recent_start}`} rows={bd.new_queries.map((x) => ({ ...x, clicks: Number(x.clicks), impressions: Number(x.impressions), position: x.position == null ? null : Number(Number(x.position).toFixed(1)) }))}
            columns={[{ key: "query", label: "Query", type: "keyword" }, { key: "clicks", label: "Clicks", type: "int" }, { key: "impressions", label: "Impressions", type: "int" }, { key: "position", label: "Avg position", type: "dec" }]}
            searchKeys={["query"]} initialSort={{ key: "impressions", dir: "desc" }} pageSize={10} csvName={`gsc-new-queries-${range.end}`}
            empty="No new queries in the last 7 days of this range." />
        </div>
      )}

      <section aria-label="Search appearance" className="mt-6">
        {!sa ? (
          <p className="rounded-[10px] border border-dashed border-border p-4 text-sm text-muted">
            Search appearance needs the latest database update (migration 20261031000022) and one Search Console sync.
          </p>
        ) : saRows.length === 0 ? (
          <div className="rounded-[10px] border border-border bg-surface px-4 py-5 sm:px-5">
            <h2 className="text-[15px] font-semibold">Search appearance</h2>
            <p className="mt-1 text-sm text-muted">
              {sa.synced
                ? "Google reported no rich results (product or review snippets, videos, FAQ…) for this site in this period. Structured data on your pages can earn them."
                : "Appears after the next Search Console sync."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <StackedTimeBars title="Search appearance over time" sub="Impressions by result type · web search"
              keys={saKeys} data={saSeries} valueLabel="Impressions" bucket={rangeDays > 45 ? "week" : "day"} />
            <ResearchTable title="Search appearance · web search" rows={saRows}
              columns={[
                { key: "appearance", label: "Result type", hint: "How Google showed your page: product snippets, review stars, videos, FAQ and other rich results." },
                { key: "clicks", label: "Clicks", type: "int" }, { key: "impressions", label: "Impressions", type: "int" },
                { key: "ctr", label: "CTR %", type: "dec" }, { key: "position", label: "Avg position", type: "dec" },
                { key: "days", label: "Days shown", type: "int" },
              ]}
              initialSort={{ key: "impressions", dir: "desc" }} pageSize={8} csvName={`gsc-search-appearance-${range.start}-${range.end}`}
              note="Filters above don't apply here. Rows overlap, so they don't add up to the totals." />
          </div>
        )}
      </section>

      <div className="mt-6 space-y-6">
        {tablesNarrowed && (
          <p className="flex items-start gap-2 rounded-lg bg-surface p-3 text-sm text-muted ring-1 ring-border">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            Keyword and page tables always show Web search; the search type filter applies to the totals and charts above.
          </p>
        )}

        <div>
          <div className="mb-2 flex justify-end">
            <SearchBox path={PATH} sp={sp} name="q" resetKey="kw_page" placeholder="Filter queries…" label="query filter" />
          </div>
          <DataTable<KeywordRow>
            title="Keyword performance" path={PATH} sp={sp} prefix="kw" sort={kwSort} dir={kwDir} page={kwPage} pageSize={PAGE_SIZE}
            total={Number(kw.total)} rows={kw.rows}
            emptyText={kwSearch ? `No queries containing “${kwSearch}” in this period.` : "No queries for this period."}
            csvHref={`${exportBase}&kind=keywords&sort=${kwSort}&dir=${kwDir}${kwSearch ? `&search=${encodeURIComponent(kwSearch)}` : ""}`}
            columns={[
              { key: "query", label: "Search query", sort: "query", render: (r) => <Link href={keywordHref(r.query)} className="break-words underline decoration-border-strong underline-offset-2 hover:decoration-foreground">{r.query}</Link> },
              { key: "clicks", label: "Clicks", sort: "clicks", align: "right", render: (r) => fmtInt(r.clicks) },
              { key: "impr", label: "Impressions", sort: "impressions", align: "right", render: (r) => fmtInt(r.impressions) },
              { key: "ctr", label: "CTR", sort: "ctr", align: "right", render: (r) => fmtPercent(toNum(r.ctr), 2) },
              { key: "pos", label: "Avg position", sort: "position", align: "right", render: (r) => fmtDecimal(toNum(r.position)) },
              { key: "chg", label: "Position change", sort: "position_change", align: "right", render: (r) => <PositionChange value={toNum(r.position_change)} /> },
            ]}
          />
        </div>

        <div>
          <div className="mb-2 flex justify-end">
            <SearchBox path={PATH} sp={sp} name="url" resetKey="pg_page" placeholder="Filter page URLs…" label="page URL filter" />
          </div>
          <DataTable<PageRow>
            title="Top pages" path={PATH} sp={sp} prefix="pg" sort={pgSort} dir={pgDir} page={pgPage} pageSize={PAGE_SIZE}
            total={Number(pg.total)} rows={pg.rows}
            emptyText={pgSearch ? `No pages containing “${pgSearch}” in this period.` : "No pages for this period."}
            csvHref={`${exportBase}&kind=pages&sort=${pgSort}&dir=${pgDir}${pgSearch ? `&search=${encodeURIComponent(pgSearch)}` : ""}`}
            columns={[
              { key: "page", label: "Page URL", sort: "page", render: (r) => <PageLink url={r.page} /> },
              { key: "clicks", label: "Clicks", sort: "clicks", align: "right", render: (r) => fmtInt(r.clicks) },
              { key: "impr", label: "Impressions", sort: "impressions", align: "right", render: (r) => fmtInt(r.impressions) },
              { key: "ctr", label: "CTR", sort: "ctr", align: "right", render: (r) => fmtPercent(toNum(r.ctr), 2) },
              { key: "pos", label: "Avg position", sort: "position", align: "right", render: (r) => fmtDecimal(toNum(r.position)) },
            ]}
          />
        </div>
      </div>
    </>
  );
}

export const maxDuration = 120;

/**
 * The whole search-console section on one scrolling page: the overview first, then every report as a section (the sidebar's
 * sub-tabs jump to them). Each report streams in on its own, so the top shows without waiting for them.
 */
export default async function SearchConsolePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  return (
    <>
      <Suspense fallback={<DashboardLoading />}><Overview searchParams={Promise.resolve(sp)} /></Suspense>
      <Suspense fallback={null}><GscSectionsHeader sp={sp} /></Suspense>
      <LongPageSections base="/search-console" sp={sp} sections={SECTIONS} />
    </>
  );
}
