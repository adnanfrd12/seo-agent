import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NovaCtx, Preview } from "@/lib/nova/kit";
import { writeToolByName } from "@/lib/nova/tools";

/**
 * The paid (and free) refreshes of the dashboard's tools for the "Sync all platforms" menu. Each one reuses the
 * Nova write tool behind the same button on its page: `prepare` checks it can run (DataForSEO set up, website known,
 * nothing still fresh, today's budget) and states the cost from the code's own estimates; `execute` calls the page's
 * own server action, so role, budget and freshness checks apply unchanged.
 *
 * Tools that need a choice first (keyword research seeds, a competitor for a gap, a Maps grid keyword, Geo-Grid and
 * Rank Tracker scans, the SEO Toolkit) are not here: they can't run without that input.
 */
export type PaidDef = { key: string; label: string; page: string; tool: string; input: Record<string, unknown>; timing: string; paths: string[] };

export const PAID: PaidDef[] = [
  { key: "dfs_overview", label: "Backlinks & keywords overview", page: "Overview, Backlinks, Organic Keywords", tool: "run_seo_research", input: { kind: "overview" }, timing: "About 30 seconds", paths: ["/overview", "/backlinks", "/organic-keywords"] },
  { key: "dfs_deep_dive", label: "Backlink deep dive", page: "Backlinks", tool: "run_seo_research", input: { kind: "deep_dive" }, timing: "About 30 seconds", paths: ["/backlinks"] },
  { key: "dfs_competitors", label: "Competitor analysis", page: "Competitors", tool: "run_seo_research", input: { kind: "competitors" }, timing: "About 1 minute", paths: ["/competitors"] },
  { key: "dfs_competitor_extras", label: "Competitor link history & top pages", page: "Competitors", tool: "refresh_competitor_links_pages", input: {}, timing: "About 1 minute", paths: ["/competitors"] },
  { key: "dfs_link_changes", label: "New & lost backlinks", page: "Backlinks", tool: "run_seo_research", input: { kind: "link_changes" }, timing: "About 10 seconds", paths: ["/backlinks"] },
  { key: "dfs_broken_backlinks", label: "Broken backlinks", page: "Backlinks", tool: "run_seo_research", input: { kind: "broken_backlinks" }, timing: "About 10 seconds", paths: ["/backlinks"] },
  { key: "site_audit", label: "Site audit crawl", page: "Site Audit", tool: "start_site_audit", input: {}, timing: "Starts now, crawl takes a few minutes", paths: ["/site-audit"] },
  { key: "lighthouse", label: "Lighthouse (3 pages)", page: "Site Audit", tool: "run_site_checks", input: { kind: "lighthouse", pages: 3 }, timing: "Up to 2 minutes", paths: ["/site-audit"] },
  { key: "core_web_vitals", label: "Core Web Vitals (real users)", page: "Site Audit", tool: "run_site_checks", input: { kind: "core_web_vitals" }, timing: "About 20 seconds", paths: ["/site-audit"] },
  { key: "technical_checks", label: "Technical SEO checks", page: "Technical SEO", tool: "run_site_checks", input: { kind: "technical_checks" }, timing: "About 40 seconds", paths: ["/technical-seo"] },
  { key: "local_profile", label: "Business Profile & Google reviews", page: "Local SEO", tool: "run_local_seo", input: { kind: "profile_reviews" }, timing: "About 10 seconds, reviews follow", paths: ["/local-seo"] },
  { key: "local_posts", label: "Business Profile posts", page: "Local SEO", tool: "run_local_seo", input: { kind: "posts" }, timing: "Starts now, posts arrive in minutes", paths: ["/local-seo"] },
  { key: "platform_reviews", label: "Reviews on every platform", page: "Reviews", tool: "refresh_platform_reviews", input: { mode: "refresh" }, timing: "Up to 90 seconds", paths: ["/reviews"] },
  { key: "social", label: "Social media stats", page: "Social", tool: "refresh_social_stats", input: {}, timing: "Up to 2 minutes", paths: ["/social"] },
  { key: "ai_visibility", label: "AI visibility questions", page: "AI Visibility", tool: "run_ai_visibility_check", input: {}, timing: "A few minutes", paths: ["/ai-visibility", "/ai-visibility/classic"] },
  { key: "ai_brand_lookup", label: "AI brand lookup", page: "AI Visibility", tool: "refresh_ai_brand_lookup", input: {}, timing: "About 1 minute", paths: ["/ai-visibility", "/ai-visibility/classic"] },
  { key: "seosignalx", label: "SEOSignalX", page: "SEOSignalX", tool: "sync_seosignalx", input: {}, timing: "About 30 seconds", paths: ["/seosignalx"] },
];
export const PAID_KEYS = PAID.map((p) => p.key);

const num = (m: RegExpMatchArray | null) => (m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null);

/** The cost the tool's own preview states (its estimates are rounded up; the charge is usually lower). */
export function costOf(p: Preview): { usd: number | null; upTo: boolean } {
  const title = p.title, detail = p.detail ?? "";
  if (/\(free\)/i.test(title)) return { usd: 0, upTo: false };
  const t = num(title.match(/≈\s?\$(\d+(?:\.\d+)?)/));
  if (t != null) return { usd: t, upTo: /up to (?:about )?\$/i.test(detail) };
  if (/No paid calls expected/i.test(detail)) return { usd: 0, upTo: false };
  const upTo = num(detail.match(/up to (?:about )?\$(\d+(?:\.\d+)?)/i)) ?? num(detail.match(/at most about \$(\d+(?:\.\d+)?)/i));
  if (upTo != null) return { usd: upTo + (num(detail.match(/refreshed: about \$(\d+(?:\.\d+)?)/i)) ?? 0), upTo: true };
  const est = num(detail.match(/≈\s?\$(\d+(?:\.\d+)?)/)) ?? num(detail.match(/: about \$(\d+(?:\.\d+)?)\./));
  return { usd: est, upTo: false };
}

/** A minimal Nova context for prepare(): the tools used here read only `admin` and `client`. */
export function prepCtx(admin: SupabaseClient, client: { id: string; name: string; timezone: string | null; role: string }): NovaCtx {
  return {
    admin, db: admin, client: { id: client.id, name: client.name, timezone: client.timezone ?? "UTC", role: client.role },
    userId: "", conversationId: "", canEdit: ["owner", "admin"].includes(client.role), page: null,
    brief: async () => { throw new Error("not available"); },
  };
}

export type Prepared = { def: PaidDef; error: string | null; preview: Preview | null; usd: number | null; upTo: boolean };

/** Runs every tool's prepare() (no data changes, no charges) to learn what each refresh would do and cost now. */
export async function preparePaid(ctx: NovaCtx, keys: string[] = PAID_KEYS): Promise<Prepared[]> {
  const defs = PAID.filter((d) => keys.includes(d.key));
  return Promise.all(defs.map(async (def): Promise<Prepared> => {
    const tool = writeToolByName(def.tool);
    if (!tool) return { def, error: "This tool isn't available.", preview: null, usd: null, upTo: false };
    try {
      const input = tool.schema.parse(def.input);
      // a slow check mustn't hold up the Integrations page
      const r = await Promise.race([tool.prepare(ctx, input), new Promise<{ error: string }>((ok) => setTimeout(() => ok({ error: "Couldn't check this tool in time; open the menu again in a moment." }), 12_000))]);
      if ("error" in r) return { def, error: r.error, preview: null, usd: null, upTo: false };
      const c = costOf(r);
      return { def, error: null, preview: r, usd: c.usd, upTo: c.upTo };
    } catch (e) {
      return { def, error: e instanceof Error && e.message ? e.message.slice(0, 200) : "Couldn't check this tool.", preview: null, usd: null, upTo: false };
    }
  }));
}
