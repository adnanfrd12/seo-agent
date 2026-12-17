import Link from "next/link";
import { pagedRows } from "@/lib/db/paged";
import { ortContext } from "@/lib/ort/data";
import { TrendingView, type TrendRow } from "./trending-view";

type Raw = { kind: string; keyword: string; source: string; growth_pct: number | null; impressions: number | null; clicks: number | null; position: number | null; search_volume: number | null; topic: string | null; rising?: boolean | null };
const COLS = "id, kind, keyword, source, growth_pct, impressions, prev_impressions, clicks, position, search_volume, topic, fetched_at";

/** Trending searches (brief 4C): every search for the site (free, filterable, bulk add) and rising in the market (Google Trends through DataForSEO). */
export async function Trending({ trackerId }: { trackerId: string }) {
  const ctx = await ortContext();
  if (!ctx) return null;
  const { data: t } = await ctx.admin.from("ort_trackers").select("id, trending_enabled, gsc_enabled, bing_enabled, location_code").eq("id", trackerId).maybeSingle();
  if (!t) return null;
  if (!t.trending_enabled) return <div className="aiv-state"><b>Off for this tracker</b><span>Switch trending searches on in the <Link className="aiv-lk" href={`/organic-rank-tracker/${trackerId}/edit`}>tracker form</Link>.</span></div>;
  // paged reads: one request returns at most 1,000 rows. The rising flag is read when the column exists (migration 76).
  const site = async () => {
    const r = await pagedRows<Raw>((a, b) => ctx.admin.from("ort_trending").select(`${COLS}, rising`).eq("tracker_id", trackerId).eq("kind", "site").order("id").range(a, b), 5000);
    return r.error ? pagedRows<Raw>((a, b) => ctx.admin.from("ort_trending").select(COLS).eq("tracker_id", trackerId).eq("kind", "site").order("id").range(a, b), 5000) : r;
  };
  const [{ data: siteRows }, { data: market }, { data: kws }, hiddenRes] = await Promise.all([
    site(),
    ctx.admin.from("ort_trending").select(COLS).eq("tracker_id", trackerId).eq("kind", "market").order("growth_pct", { ascending: false, nullsFirst: true }).limit(200),
    pagedRows<{ keyword: string }>((a, b) => ctx.admin.from("ort_keywords").select("id, keyword").eq("tracker_id", trackerId).is("removed_at", null).order("id").range(a, b), 200_000),
    pagedRows<{ keyword: string }>((a, b) => ctx.admin.from("ort_trending_hidden").select("id, keyword").eq("tracker_id", trackerId).order("id").range(a, b), 20_000),
  ]);
  const hidden = new Set((hiddenRes.error ? [] : hiddenRes.data).map((h) => h.keyword));
  const map = (r: Raw): TrendRow => ({
    kind: r.kind as "site" | "market", keyword: r.keyword, source: r.source, growth: r.growth_pct == null ? null : Number(r.growth_pct),
    impressions: r.impressions, clicks: r.clicks, position: r.position == null ? null : Number(r.position), volume: r.search_volume, topic: r.topic,
    rising: r.kind === "market" ? true : r.rising ?? true, hidden: hidden.has(r.keyword),
  });
  // rising first (biggest growth first, new ones on top), then the most impressions
  const rank = (r: TrendRow) => (r.rising ? (r.growth == null ? 1e9 : r.growth) : -1e9);
  const rows = [...siteRows.map(map).sort((a, b) => rank(b) - rank(a) || (b.impressions ?? 0) - (a.impressions ?? 0)), ...((market ?? []) as Raw[]).map(map)];
  return <TrendingView trackerId={trackerId} rows={rows} mine={kws.map((k) => k.keyword)} canEdit={ctx.canEdit} hiddenReady={!hiddenRes.error} needs={!t.gsc_enabled && !t.bing_enabled ? "Switch on Search Console or Bing Webmaster in the tracker form to see the searches your site shows up for." : null} />;
}
