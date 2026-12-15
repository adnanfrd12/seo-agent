import type { Metadata } from "next";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { OrtShell } from "@/components/ort/shell";
import { RunsClient, type RunLine } from "@/components/ort/runs-client";
import { configForClient } from "@/lib/org/config";
import { emailConfigured } from "@/lib/notify";
import { DEFAULT_CURVE, DEFAULT_THRESHOLDS } from "@/lib/ort/recs";
import { ortContext, OrtSetupError } from "@/lib/ort/data";
import { healthLines } from "@/lib/ort/health";

export const metadata: Metadata = { title: "Runs and connections · Organic Rank Tracker" };
export const maxDuration = 300;

export default async function Page() {
  let ctx;
  try { ctx = await ortContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof OrtSetupError ? e.message : "Organic Rank Tracker could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
  const [{ data: runs }, { data: imp }, { data: usage }, { data: rates }, { data: settings }, health, cfg, { data: res }, { data: ts }] = await Promise.all([
    ctx.admin.from("ort_runs").select("id, tracker_id, trigger, engines, requested_by, started_at, finished_at, status, checks_total, checks_done, checks_failed, checks_suspicious, estimated_cost, cost, error").eq("client_id", ctx.client.id).order("started_at", { ascending: false }).limit(40),
    ctx.admin.from("ort_import_runs").select("id, tracker_id, source, day, searches_read, searches_added, status").eq("client_id", ctx.client.id).order("created_at", { ascending: false }).limit(40),
    ctx.admin.from("aiv_usage").select("purpose, cost").eq("client_id", ctx.client.id).like("purpose", "ort_%").gte("created_at", monthStart).limit(100000),
    ctx.admin.from("ort_rates").select("key, provider, unit, price, checked_on").order("key"),
    ctx.admin.from("ort_settings").select("key, value, source, updated_at"),
    healthLines(ctx.admin, ctx.client.id),
    configForClient(ctx.client.id),
    ctx.admin.from("integration_resources").select("provider").eq("client_id", ctx.client.id).eq("is_selected", true),
    ctx.admin.from("ort_trackers").select("id, name").eq("client_id", ctx.client.id),
  ]);
  const names = new Map((ts ?? []).map((t) => [t.id as string, t.name as string]));
  const sum = (f: (p: string) => boolean) => (usage ?? []).filter((u) => f(u.purpose as string)).reduce((s, u) => s + Number(u.cost), 0);
  const day = new Date().getUTCDate(), days = new Date(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0).getDate();
  const spent = ctx.budget.spent;
  const lines: RunLine[] = (runs ?? []).map((r) => ({
    id: r.id as string, tracker: names.get(r.tracker_id as string) ?? "Deleted tracker", started: r.started_at as string, by: r.trigger === "schedule" ? "Schedule" : r.trigger === "recheck" ? "Recheck" : "Manual", engines: ((r.engines as { engine: string; device: string }[]) ?? []).map((e) => `${e.engine === "bing" ? "Bing" : "Google"} ${e.device}`).join(", "),
    total: r.checks_total as number, done: r.checks_done as number, failed: r.checks_failed as number, suspicious: r.checks_suspicious as number, tookSeconds: r.finished_at ? Math.round((new Date(r.finished_at as string).getTime() - new Date(r.started_at as string).getTime()) / 1000) : null,
    estimated: Number(r.estimated_cost), cost: Number(r.cost), status: r.status as string, error: r.error as string | null,
  }));
  const conn = [...new Set((res ?? []).map((r) => r.provider as string))];
  const s = Object.fromEntries((settings ?? []).map((x) => [x.key as string, x]));
  return (
    <OrtShell ctx={ctx} screen="Runs and connections">
      <RunsClient canEdit={ctx.canEdit} budget={ctx.budget.budget} spent={spent} left={ctx.budget.left} projected={day > 0 ? (spent / day) * days : 0}
        cards={{ checks: sum((p) => p === "ort_rank_check"), research: sum((p) => p === "ort_research" || p === "ort_keyword_metrics"), trending: sum((p) => p === "ort_trending" || p === "ort_page_compare"), ai: sum((p) => p === "ort_ai_analysis") }}
        connections={[
          { name: "DataForSEO", use: "Checks rankings, monthly searches and keyword research.", on: ctx.dfs },
          { name: "Google Search Console", use: "Free ranking and click imports.", on: conn.includes("gsc") },
          { name: "Bing Webmaster", use: "Free Bing ranking imports.", on: conn.includes("bing") },
          { name: "Google Analytics", use: "Visits and leads for the page that ranks.", on: conn.includes("ga4") },
          { name: "Email", use: "Weekly summaries and top 10 emails.", on: emailConfigured() },
          { name: "AI analysis (Claude)", use: "Analyse with AI.", on: cfg.has("ANTHROPIC_API_KEY") },
        ]}
        health={health} runs={lines}
        imports={(imp ?? []).map((i) => ({ id: i.id as string, day: i.day as string, tracker: names.get(i.tracker_id as string) ?? "-", source: i.source as string, read: i.searches_read as number, added: i.searches_added as number, status: i.status as string }))}
        rates={(rates ?? []).map((r) => ({ key: r.key as string, provider: r.provider as string, unit: r.unit as string, price: Number(r.price), checked: r.checked_on as string }))}
        curve={{ values: (s.click_curve?.value as number[]) ?? DEFAULT_CURVE, source: (s.click_curve?.source as string) ?? "Brief default" }}
        thresholds={{ values: { ...DEFAULT_THRESHOLDS, ...((s.rec_thresholds?.value as object) ?? {}) }, source: (s.rec_thresholds?.source as string) ?? "Brief default" }} />
    </OrtShell>
  );
}
