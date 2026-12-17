import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pagedRows } from "@/lib/db/paged";
import { ENGINE, usd } from "./engines";
import type { Usage } from "./providers";

/**
 * Cost in US dollars (brief section 13). Order of trust: the provider's own cost > the rate card (input / output /
 * cached per 1k tokens, plus a fee per search call) > the engine's flat price per answer from config > unpriced.
 * A provider cost of 0 when tokens were used is rejected. Unknown is never treated as free: it is stored as
 * "unpriced" with cost 0 and listed for an admin on Runs and connections.
 */
export type PricingMode = "vendor" | "split" | "blended" | "flat" | "unpriced";
export interface Rate { input_per_1k: number | null; output_per_1k: number | null; cached_per_1k: number | null; request_fee: number | null }

export function priceCall(o: { engine?: string | null; usage: Usage; vendorCost: number | null; searchCalls: number; rate: Rate | null }): { cost: number; mode: PricingMode } {
  const tokens = o.usage.input + o.usage.output;
  if (o.vendorCost != null && o.vendorCost > 0) return { cost: o.vendorCost, mode: "vendor" };
  if (o.vendorCost === 0 && tokens === 0 && o.engine && ENGINE[o.engine]?.capture === "serp") return { cost: 0, mode: "vendor" };
  const r = o.rate;
  if (r && r.input_per_1k != null && r.output_per_1k != null) {
    const fresh = Math.max(0, o.usage.input - o.usage.cached);
    const cost = (fresh * r.input_per_1k + o.usage.cached * (r.cached_per_1k ?? r.input_per_1k) + o.usage.output * r.output_per_1k) / 1000 + o.searchCalls * (r.request_fee ?? 0);
    return { cost, mode: "split" };
  }
  const flat = o.engine ? ENGINE[o.engine]?.pricePerAnswer : undefined;
  if (flat != null) return { cost: flat, mode: "flat" };
  return { cost: 0, mode: "unpriced" };
}

/** Rate card rows for the models in use (cached per call; small table). */
export async function ratesFor(admin: SupabaseClient, models: string[]): Promise<Map<string, Rate>> {
  if (!models.length) return new Map();
  const { data } = await admin.from("aiv_rates").select("model, input_per_1k, output_per_1k, cached_per_1k, request_fee").in("model", [...new Set(models)]);
  return new Map((data ?? []).map((r) => [r.model as string, { input_per_1k: num(r.input_per_1k), output_per_1k: num(r.output_per_1k), cached_per_1k: num(r.cached_per_1k), request_fee: num(r.request_fee) }]));
}
const num = (v: unknown) => (v == null ? null : Number(v));

export async function recordUsage(admin: SupabaseClient, row: {
  clientId: string; brandId: string | null; provider: string; model: string | null; engine: string | null; purpose: string;
  runId?: string | null; jobId?: string | null; usage: Usage; cost: number; mode: PricingMode;
  /** Which module the cost belongs to (the column defaults to the AI Visibility module) and the provider task it pays for (unique: one row per task). */
  module?: string; providerTaskId?: string | null;
}) {
  const { error } = await admin.from("aiv_usage").insert({
    client_id: row.clientId, brand_id: row.brandId, provider: row.provider, model: row.model, engine: row.engine, purpose: row.purpose,
    run_id: row.runId ?? null, job_id: row.jobId ?? null, tokens_in: row.usage.input, tokens_out: row.usage.output, tokens_cached: row.usage.cached,
    cost: row.cost, pricing_mode: row.mode, ...(row.module ? { module: row.module } : {}), ...(row.providerTaskId ? { provider_task_id: row.providerTaskId } : {}),
  });
  if (error) console.error("[aiv] usage row failed", error.message);
}

export interface Budget { spent: number; budget: number | null; left: number | null }

export async function budgetOf(admin: SupabaseClient, clientId: string): Promise<Budget> {
  const [{ data: spent }, { data: st }] = await Promise.all([
    admin.rpc("aiv_month_spend", { p_client: clientId }),
    admin.from("aiv_settings").select("monthly_budget").eq("client_id", clientId).maybeSingle(),
  ]);
  const s = Number(spent ?? 0);
  const b = st?.monthly_budget == null ? null : Number(st.monthly_budget);
  return { spent: s, budget: b, left: b == null ? null : Math.max(0, b - s) };
}

/** Blocks an action that would pass the monthly budget, with a plain message naming the cost and what is left. */
export function budgetBlock(b: Budget, cost: number): string | null {
  if (b.budget == null || b.left == null) return null;
  if (cost <= b.left + 1e-9) return null;
  return `This would cost about ${usd(cost)}, but only ${usd(b.left)} of this month's ${usd(b.budget)} AI Visibility budget is left.`;
}

/**
 * Average real cost of one answer per engine over the last 30 days (usage rows with purpose "answer" or the
 * extraction that follows it), falling back to the configured price per answer.
 */
export async function perAnswerCost(admin: SupabaseClient, clientId: string, engines: string[]): Promise<Record<string, number>> {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data } = await pagedRows<{ engine: string; cost: number; run_id: string | null }>((from, to) => admin.from("aiv_usage").select("id, engine, cost, run_id").eq("client_id", clientId).in("engine", engines).gte("created_at", since)
    .in("purpose", ["answer", "extract"]).neq("pricing_mode", "unpriced").order("id").range(from, to) as unknown as PromiseLike<{ data: { engine: string; cost: number; run_id: string | null }[] | null; error: unknown }>, 200_000);
  const by = new Map<string, { cost: number; runs: Set<string> }>();
  for (const r of data ?? []) {
    const e = String(r.engine);
    const g = by.get(e) ?? { cost: 0, runs: new Set<string>() };
    g.cost += Number(r.cost); if (r.run_id) g.runs.add(String(r.run_id));
    by.set(e, g);
  }
  return Object.fromEntries(engines.map((e) => {
    const g = by.get(e);
    return [e, g && g.runs.size >= 5 ? g.cost / g.runs.size : (ENGINE[e]?.pricePerAnswer ?? 0)];
  }));
}

/**
 * What the brand, position and sentiment check (one Claude Haiku call per answer) costs per answer: the average of the last
 * 30 days of "extract" usage, or 0.0006 (what it has cost so far) before there are 20 of them. It is part of every answer:
 * the same call finds the brands and their order, so it cannot be turned off without losing positions and competitors.
 */
export async function checkCostPerAnswer(admin: SupabaseClient, clientId: string): Promise<number> {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data } = await admin.from("aiv_usage").select("cost").eq("client_id", clientId).eq("purpose", "extract").gte("created_at", since).order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []).map((r) => Number(r.cost)).filter((x) => Number.isFinite(x));
  return rows.length >= 20 ? rows.reduce((a, b) => a + b, 0) / rows.length : 0.0006;
}

/** "48 prompts × 6 engines = 288 answers, about $4.30" */
export function estimateLine(prompts: number, engines: string[], per: Record<string, number>) {
  const answers = prompts * engines.length;
  const cost = engines.reduce((sum, e) => sum + (per[e] ?? 0) * prompts, 0);
  return { answers, cost, text: `${prompts.toLocaleString("en-US")} ${prompts === 1 ? "prompt" : "prompts"} × ${engines.length} ${engines.length === 1 ? "engine" : "engines"} = ${answers.toLocaleString("en-US")} ${answers === 1 ? "answer" : "answers"}, about ${usd(cost)}` };
}
