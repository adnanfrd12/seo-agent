import type { SupabaseClient } from "@supabase/supabase-js";
import { Star } from "lucide-react";
import { ShareDonut } from "@/components/charts/analytics-charts";
import { MetricTrend } from "@/components/charts/metric-trend";
import { TrendChart, type TrendPoint } from "@/components/charts/trend-chart";
import { BusinessInfo } from "@/components/gbp/business-info";
import { KeywordTrends, type KeywordTrendRow } from "@/components/gbp/keyword-trends";
import { MediaGrid } from "@/components/gbp/media-grid";
import { GbpPostsTable } from "@/components/gbp/posts-table";
import { loadAreaIndex, loadGbpPosts, postTitle, safeUrl } from "@/lib/google/gbp-posts-view";
import { siteDomain } from "@/lib/technical/security";
import { ReviewsPanel, type ReviewItem } from "@/components/gbp/reviews-panel";
import { fmtInt, fmtPercent } from "@/lib/analytics/format";
import { shiftDays } from "@/lib/analytics/range";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { allRows, bizInfo, derived, keywordTrends, loadDaily, type DailyCol, type DayTotals, type GbpResource } from "@/lib/google/gbp-view";
import { estimateCost, loadVolumes, normKw, staleKeywords } from "@/lib/google/keyword-volume";
import { SourceNote } from "@/components/dashboard/source";

const card = "rounded-[10px] border border-border bg-surface p-4";
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

type Review = {
  id: string; resource_id: string; rating: number | null; text: string | null; reviewer_name: string | null; reviewer_photo_url: string | null;
  reply_text: string | null; replied_at: string | null; reply_state?: string | null; reviewed_at: string | null; source?: string | null;
};

const REVIEW_COLS = "id, resource_id, rating, text, reviewer_name, reviewer_photo_url, reply_text, replied_at, reviewed_at";
/** Reviews of these resources; the reply state / source columns come with migration 20261128000033. */
async function loadReviews(supabase: SupabaseClient, ids: string[]) {
  const q = (cols: string) => allRows<Review>((a, b) => supabase.from("gbp_reviews").select(cols).in("resource_id", ids)
    .order("reviewed_at", { ascending: false, nullsFirst: false }).range(a, b) as unknown as PromiseLike<{ data: Review[] | null; error: unknown }>, 10000);
  const full = await q(`${REVIEW_COLS}, reply_state, source`);
  return full.length ? full : q(REVIEW_COLS);
}

/**
 * The reads behind GbpSections. The page starts them as soon as it knows the locations, in parallel with the
 * headline numbers, and passes the promise in (`pending`), so this section doesn't wait for the top of the page.
 */
export function loadGbpSectionsData(supabase: SupabaseClient, clientId: string, ids: string[], range: { start: string; end: string }, compare: boolean) {
  const len = days(range.start, range.end);
  const prevStart = shiftDays(range.start, -len), prevEnd = shiftDays(range.start, -1);
  return Promise.all([
    loadDaily(supabase, ids, range.start, range.end),
    compare ? loadDaily(supabase, ids, prevStart, prevEnd) : Promise.resolve(new Map<string, DayTotals>()),
    loadReviews(supabase, ids),
    loadGbpPosts(supabase, clientId, ids),
    allRows<{ month: string; keyword: string; impressions: number | null; impressions_threshold: number | null }>((a, b) =>
      supabase.from("gbp_keyword_metrics").select("month, keyword, impressions, impressions_threshold").in("resource_id", ids).order("month").range(a, b), 50000),
    loadVolumes(supabase, clientId),
    loadAreaIndex(supabase, clientId, siteDomain(supabase, clientId).catch(() => null)),
    dfsConfigured(clientId),
  ]);
}

/**
 * Everything the direct Google API adds to the Business Profile page, read from ONE source per location (Google when
 * it has fresh data, else Local Brand Manager): a chart per metric, how customers find the profile and on which
 * devices, business information, posts, reviews with replies, and keyword trends with search volume.
 */
export async function GbpSections({ supabase, clientId, resources, range, compare, canEdit, replyBlocked, pending }: {
  supabase: SupabaseClient; clientId: string; resources: GbpResource[]; range: { start: string; end: string }; compare: boolean;
  canEdit: boolean; replyBlocked: string | null; pending?: ReturnType<typeof loadGbpSectionsData>;
}) {
  const ids = resources.map((r) => r.id);
  if (!ids.length) return null;
  const len = days(range.start, range.end);
  const prevStart = shiftDays(range.start, -len);
  const names = new Map(resources.map((r) => [r.id, r.display_name]));

  const [daily, prevDaily, rv, gp, kwRows, volumes, areaIdx, volumeAvailable] = await (pending ?? loadGbpSectionsData(supabase, clientId, ids, range, compare));

  /* ------------------------------------------------------------ per-metric series */
  const lastDay = [...daily.keys()].sort().pop() ?? null;
  const end = lastDay && lastDay < range.end ? lastDay : range.end;
  const dates: string[] = [];
  for (let d = range.start; d <= end && dates.length < 800; d = shiftDays(d, 1)) dates.push(d);
  const reported = (k: DailyCol) => [...daily.values()].some((t) => t[k] != null);
  const value = (t: DayTotals | undefined, k: string) => (k in derived(t) ? derived(t)[k as keyof ReturnType<typeof derived>] : t?.[k as DailyCol] ?? 0);
  const series = (k: string): TrendPoint[] => dates.map((d, i) => ({
    date: d, value: value(daily.get(d), k), previous: compare ? value(prevDaily.get(shiftDays(prevStart, i)), k) : null,
  }));
  const sum = (k: string) => [...daily.values()].reduce((a, t) => a + Number(value(t, k)), 0);
  const charts = ([
    ["website_clicks", "Website clicks"], ["call_clicks", "Call button clicks"], ["direction_requests", "Direction requests"],
    ["conversations", "Chat conversations"], ["messaging_clicks", "Messaging clicks"], ["bookings", "Bookings"],
    ["food_orders", "Food orders"], ["food_menu_clicks", "Menu clicks"],
  ] as [DailyCol, string][]).filter(([k]) => ["website_clicks", "call_clicks", "direction_requests"].includes(k) || reported(k));
  const maps = sum("impressions_maps"), search = sum("impressions_search"), desktop = sum("impressions_desktop"), mobile = sum("impressions_mobile");

  /* ------------------------------------------------------------ reviews */
  const reviews = rv;
  const rated = reviews.filter((r) => r.rating != null);
  const avg = rated.length ? rated.reduce((a, r) => a + (r.rating ?? 0), 0) / rated.length : null;
  const dist = [5, 4, 3, 2, 1].map((s) => ({ s, n: rated.filter((r) => r.rating === s).length }));
  const inRange = reviews.filter((r) => r.reviewed_at && r.reviewed_at.slice(0, 10) >= range.start && r.reviewed_at.slice(0, 10) <= range.end);
  const replied = reviews.filter((r) => r.reply_text).length;
  const reviewSource = reviews.some((r) => r.source === "google") ? "Google API" : "Local Brand Manager";
  const items: ReviewItem[] = reviews.map((r) => ({
    id: r.id, rating: r.rating, text: r.text, reviewer: r.reviewer_name, photo: r.reviewer_photo_url, reply: r.reply_text, repliedAt: r.replied_at,
    replyState: r.reply_state ?? null, reviewedAt: r.reviewed_at, location: resources.length > 1 ? names.get(r.resource_id) ?? null : null,
  }));

  /* ------------------------------------------------------------ posts (Google API, else DataForSEO's public copy) */
  const posts = gp.posts, postSource = gp.source;
  const media = posts.flatMap((p) => p.media.map((m, i) => ({ key: `${p.id}-${i}`, url: safeUrl(m.url) ?? safeUrl(m.thumbnail), thumb: safeUrl(m.thumbnail) ?? safeUrl(m.url), format: m.format, at: p.postedAt, title: postTitle(p), link: safeUrl(p.searchUrl) })))
    .filter((m) => m.thumb);

  /* ------------------------------------------------------------ keywords */
  const kt = keywordTrends(kwRows);
  const missing = staleKeywords(kt.list.map((k) => k.keyword), volumes);
  const kwRowsOut: KeywordTrendRow[] = kt.list.map((k) => {
    const v = volumes.get(normKw(k.keyword));
    return {
      keyword: k.keyword, inPrevious: k.inPrevious, months: k.months.map((m) => (m.impressions == null && m.threshold == null ? null : { v: m.impressions, thr: m.threshold })),
      volume: v?.volume ?? null, volumeTrend: v?.trend ?? [], hasVolume: Boolean(v),
    };
  });

  const info = resources.length === 1 ? bizInfo(resources[0]) : null;

  return (
    <div className="mt-6 space-y-6">
      {daily.size > 0 && (
        <>
          <section aria-label="Metrics over time" className="grid gap-4 lg:grid-cols-2">
            <MetricTrend title="Profile views" options={[
              { key: "impressions", label: "All", data: series("impressions") },
              { key: "impressions_search", label: "Search", data: series("impressions_search") },
              { key: "impressions_maps", label: "Maps", data: series("impressions_maps") },
              { key: "impressions_mobile", label: "Mobile", data: series("impressions_mobile") },
              { key: "impressions_desktop", label: "Desktop", data: series("impressions_desktop") },
            ]} />
            {charts.map(([k, label]) => <TrendChart key={k} title={label} seriesLabel={label} data={series(k)} />)}
          </section>
          <section className="grid gap-4 lg:grid-cols-2" aria-label="How customers find you">
            <ShareDonut title="How customers find you" sub="Profile views by surface" centerLabel="views" keepOrder
              items={[{ label: "Google Search", value: search }, { label: "Google Maps", value: maps }]} />
            <ShareDonut title="Devices" sub="Profile views by device" centerLabel="views" keepOrder
              items={[{ label: "Mobile", value: mobile }, { label: "Desktop", value: desktop }]} />
          </section>
        </>
      )}

      {kt.list.length > 0 && (
        <section className={`${card} scroll-mt-20`} aria-labelledby="kw-trend-h" id="search-impressions">
          <h2 id="kw-trend-h" className="mb-1 text-base font-semibold">Search impressions</h2>
          <p className="mb-3 text-xs text-muted">
            The search keywords people used on Google Search and Maps when this profile showed up, with how many people saw it for each keyword per month ·{" "}
            {fmtInt(kt.list.length)} keywords over {kt.months.length} stored month{kt.months.length === 1 ? "" : "s"}, every month Google reported is kept
          </p>
          <KeywordTrends months={kt.months} rows={kwRowsOut} canEdit={canEdit} missing={missing} estimate={estimateCost(missing.length)} volumeAvailable={volumeAvailable} />
          <SourceNote src={[...new Set(resources.map((r) => (r.source === "lbm" ? "lbm" : "gbp"))), "dfs"]} />
        </section>
      )}

      {info && <BusinessInfo info={info} />}
      {!info && resources.length > 1 && (
        <div className="grid gap-4 lg:grid-cols-2">{resources.map((r) => <BusinessInfo key={r.id} info={bizInfo(r)} />)}</div>
      )}

      {posts.length ? <div id="posts" className="scroll-mt-20"><GbpPostsTable posts={posts} idx={areaIdx} source={postSource} /></div> : (
        <section className={card} aria-labelledby="posts-h" id="posts">
          <h2 id="posts-h" className="mb-2 text-base font-semibold">Posts</h2>
          <p className="text-sm text-muted">No posts stored yet. They are imported with the direct Google connection.</p>
          <SourceNote />
        </section>
      )}


      <section className={`${card} scroll-mt-20`} aria-labelledby="media-h" id="media">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="media-h" className="text-base font-semibold">Media</h2>
          <span className="text-xs text-muted">{fmtInt(media.length)} photo{media.length === 1 ? "" : "s"} and video{media.length === 1 ? "" : "s"} from your posts</span>
        </div>
        {media.length ? <MediaGrid items={media.map((m) => ({ ...m, thumb: m.thumb!, at: m.at ?? null }))} /> : <p className="text-sm text-muted">No photos stored yet.</p>}
        <p className="mt-3 text-xs text-muted">The full photo library (owner and customer photos with their views) needs Google&apos;s Business Profile media API, which Google has to approve for the project. Until then this shows the photos attached to posts.</p>
        <SourceNote />
      </section>

      <section className={`${card} scroll-mt-20`} aria-labelledby="reviews-h" id="reviews">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="reviews-h" className="text-base font-semibold">Google reviews</h2>
          <span className="text-xs text-muted">All reviews on record · source: {reviewSource}</span>
        </div>
        {reviews.length === 0 ? <p className="text-sm text-muted">No reviews stored yet.</p> : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div><p className="text-xs font-medium text-muted">Average rating</p>
                <p className="mt-1 flex items-center gap-1 text-[26px] font-semibold tracking-[-0.02em]">{avg?.toFixed(2) ?? "—"} <Star className="size-5 fill-current text-warn" aria-hidden /></p></div>
              <div><p className="text-xs font-medium text-muted">Total reviews</p><p className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{fmtInt(reviews.length)}</p></div>
              <div><p className="text-xs font-medium text-muted">New in this period</p><p className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{fmtInt(inRange.length)}</p></div>
              <div><p className="text-xs font-medium text-muted">Owner reply rate</p><p className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{fmtPercent(replied / reviews.length, 0)}</p>
                <p className="text-xs text-muted">{fmtInt(reviews.length - replied)} not replied</p></div>
            </div>
            <ul className="my-4 max-w-md space-y-1.5 text-sm" aria-label="Rating distribution">
              {dist.map((d) => (
                <li key={d.s} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 tabular-nums">{d.s}★</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted"><span className="block h-full rounded-full bg-warn" style={{ width: `${rated.length ? (d.n / rated.length) * 100 : 0}%` }} /></span>
                  <span className="w-16 shrink-0 text-right tabular-nums text-muted">{d.n}</span>
                </li>
              ))}
            </ul>
            <ReviewsPanel reviews={items} canEdit={canEdit} replyBlocked={replyBlocked} />
          </>
        )}
        <SourceNote />
      </section>

    </div>
  );
}

