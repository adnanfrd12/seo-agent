import "server-only";
import type { Handler } from "@/lib/aiv/queue";
import { competitorBackfill, importMerge, keywordMetrics, maintenance } from "./jobs";
import { aiAnalysisJob, pageCompareJob, recommendationsJob, reportEmailJob, trendingMarketJob, trendingSiteJob } from "./jobs-more";
import { noop, serpCollect, serpPoll, serpPost } from "./runs";
import { featureAnalysisJob, featuresBackfillJob } from "./features-jobs";

/** The ORT job kinds, merged into the shared worker's table (src/lib/aiv/jobs.ts). Later stages add their kinds here. */
export const ORT_HANDLERS: Record<string, Handler> = {
  ort_noop: async () => noop(),
  ort_serp_post: serpPost,
  ort_serp_poll: serpPoll,
  ort_serp_collect: serpCollect,
  ort_maintenance: maintenance,
  ort_keyword_metrics: keywordMetrics,
  ort_competitor_backfill: competitorBackfill,
  ort_import_merge: importMerge,
  ort_import_auto_add: importMerge,
  ort_recommendations: recommendationsJob,
  ort_trending_site: trendingSiteJob,
  ort_trending_market: trendingMarketJob,
  ort_page_compare: pageCompareJob,
  ort_ai_analysis: aiAnalysisJob,
  ort_report_email: reportEmailJob,
  ort_features_backfill: featuresBackfillJob,
  ort_feature_analysis: featureAnalysisJob,
};
