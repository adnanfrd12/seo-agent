import { enqueue } from "@/lib/aiv/queue";
import { ortContext } from "@/lib/ort/data";
import { trackerPairs } from "@/lib/ort/runs";
import { featureAnalysisAction, featurePrice } from "@/app/(dashboard)/organic-rank-tracker/serp-actions";
import { SerpClient, type Overview } from "./serp-client";

/** The Google results page of your keywords: who ranks in the top 10, and what else Google shows (free: read from stored pages). */
export async function SerpView({ trackerId }: { trackerId: string }) {
  const ctx = await ortContext();
  if (!ctx) return null;
  const { data: t } = await ctx.admin.from("ort_trackers").select("*").eq("id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
  if (!t) return null;
  const pair = trackerPairs(t)[0] ?? { engine: "google", device: "desktop" };
  const [{ data: ov }, analysis, price] = await Promise.all([
    ctx.admin.rpc("ort_serp_overview", { p_tracker: trackerId, p_engine: pair.engine, p_device: pair.device }),
    featureAnalysisAction(trackerId),
    featurePrice(),
  ]);
  const o = (ov ?? { searches: 0, read: 0, domains: [], features: [] }) as Overview;
  // pages saved before features were kept: read them again from DataForSEO (free, within 30 days), once per tracker
  if (o.read < o.searches) await enqueue(ctx.admin, [{ client_id: t.client_id, kind: "ort_features_backfill", payload: { tracker_id: trackerId }, idempotency_key: `ort-features:${trackerId}:start`, max_attempts: 3, timeout_seconds: 120 }]).catch(() => {});
  return <SerpClient trackerId={trackerId} domain={t.domain} engine={pair.engine} device={pair.device} o={o} analysis={analysis} price={price} canEdit={ctx.canEdit} />;
}
