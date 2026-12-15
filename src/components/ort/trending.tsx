import Link from "next/link";
import { ortContext } from "@/lib/ort/data";
import { TrendingView, type TrendRow } from "./trending-view";

/** Trending searches (brief 4C): rising for the site (free) and rising in the market (Google Trends through DataForSEO). */
export async function Trending({ trackerId }: { trackerId: string }) {
  const ctx = await ortContext();
  if (!ctx) return null;
  const { data: t } = await ctx.admin.from("ort_trackers").select("id, trending_enabled, gsc_enabled, bing_enabled, location_code").eq("id", trackerId).maybeSingle();
  if (!t) return null;
  const [{ data: rows }, { data: kws }] = await Promise.all([
    ctx.admin.from("ort_trending").select("kind, keyword, source, growth_pct, impressions, prev_impressions, clicks, position, search_volume, topic, fetched_at").eq("tracker_id", trackerId).order("growth_pct", { ascending: false, nullsFirst: true }).limit(200),
    ctx.admin.from("ort_keywords").select("keyword").eq("tracker_id", trackerId).is("removed_at", null).limit(100000),
  ]);
  if (!t.trending_enabled) return <div className="aiv-state"><b>Off for this tracker</b><span>Switch trending searches on in the <Link className="aiv-lk" href={`/organic-rank-tracker/${trackerId}/edit`}>tracker form</Link>.</span></div>;
  const mapped: TrendRow[] = (rows ?? []).map((r) => ({ kind: r.kind as "site" | "market", keyword: r.keyword as string, source: r.source as string, growth: r.growth_pct == null ? null : Number(r.growth_pct), impressions: r.impressions as number | null, clicks: r.clicks as number | null, position: r.position == null ? null : Number(r.position), volume: r.search_volume as number | null, topic: r.topic as string | null }));
  return <TrendingView trackerId={trackerId} rows={mapped} mine={(kws ?? []).map((k) => k.keyword as string)} canEdit={ctx.canEdit} needs={!t.gsc_enabled && !t.bing_enabled ? "Switch on Search Console or Bing Webmaster in the tracker form to see searches rising for your site." : null} />;
}
