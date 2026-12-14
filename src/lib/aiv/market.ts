import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DfsError, dfsPost } from "@/lib/dataforseo/client";
import { registrableDomain } from "./extract";
import { budgetBlock, budgetOf, recordUsage } from "./pricing";
import { Blocked, type Job, type Outcome } from "./queue";

/**
 * The wider prompt database (competitive research source 4): DataForSEO LLM Mentions "search mentions". Real questions
 * where the competitor's site is cited and the brand's is not, across millions of ChatGPT and Google AI Overview
 * answers. Live only. It covers ChatGPT and Google AI Overview, and its ChatGPT data is US English only.
 * Price: not printed on the endpoint page; DataForSEO's example task cost $0.103 for a small answer, so the estimate is
 * about $0.10 a call plus $0.001 a row, and the real cost DataForSEO returns is what is recorded.
 */
export const MARKET_PLATFORMS = ["google", "chat_gpt"] as const;
export const MARKET_LABEL: Record<string, string> = { google: "Google AI Overview", chat_gpt: "ChatGPT" };
export const MARKET_ROWS = 100;
/** Estimate in dollars for one search across both platforms. */
export const marketEstimate = () => MARKET_PLATFORMS.length * (0.1 + MARKET_ROWS * 0.001);

const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);

export async function marketMentions(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const comp = String(job.payload.competitor_domain ?? "").trim();
  const own = String(job.payload.brand_domain ?? "").trim();
  const platform = String(job.payload.platform ?? "google");
  if (!job.brand_id || !comp) throw new Blocked("No competitor site to search for.");
  const budget = await budgetOf(admin, job.client_id);
  if (budgetBlock(budget, 0.1 + MARKET_ROWS * 0.001)) throw new Blocked("budget reached");

  const target: Record<string, unknown>[] = [{ domain: registrableDomain(comp) ?? comp, search_filter: "include", search_scope: "sources" }];
  if (own) target.push({ domain: registrableDomain(own) ?? own, search_filter: "exclude", search_scope: "sources" });
  let got: Awaited<ReturnType<typeof dfsPost>>;
  try {
    got = await dfsPost(job.client_id, "/ai_optimization/llm_mentions/search_mentions/live", {
      target, platform, location_code: 2840, language_code: "en", order_by: ["ai_search_volume,desc"], limit: MARKET_ROWS,
    }, { timeoutMs: 130_000, attempts: 1 });
  } catch (e) {
    // a login, credit or request problem will not fix itself on a retry
    if (e instanceof DfsError && e.kind !== "rate_limit" && e.kind !== "other") throw new Blocked(e.message);
    throw e;
  }
  const { result, cost } = got;
  await recordUsage(admin, { clientId: job.client_id, brandId: job.brand_id, provider: "dataforseo", model: "llm_mentions", engine: null, purpose: "research", jobId: job.id, usage: { input: 0, output: 0, cached: 0 }, cost, mode: "vendor" });

  const compDomain = registrableDomain(comp) ?? comp;
  const rows = arr(result?.items).map((i) => {
    const sources = arr(i.sources).map((s) => ({ url: String(s.url ?? ""), domain: String(s.domain ?? ""), title: s.title ? String(s.title) : null }));
    const monthly = arr(i.monthly_searches);
    const latest = monthly.length ? Number(monthly[monthly.length - 1].search_volume ?? 0) || null : null;
    return {
      client_id: job.client_id, brand_id: job.brand_id, competitor_domain: compDomain, platform: String(i.platform ?? platform),
      question: String(i.question ?? "").trim().slice(0, 1000), ai_search_volume: i.ai_search_volume == null ? null : Number(i.ai_search_volume),
      monthly_searches: latest, cited: sources.some((s) => registrableDomain(s.domain || s.url) === compDomain),
      sources: sources.slice(0, 20), fetched_at: new Date().toISOString(),
    };
  }).filter((r) => r.question);
  if (rows.length) {
    const { error } = await admin.from("aiv_market_mentions").upsert(rows, { onConflict: "brand_id,competitor_domain,platform,question" });
    if (error) throw new Error(`Couldn't store the prompts: ${error.message}`);
  }
  return { cost };
}
