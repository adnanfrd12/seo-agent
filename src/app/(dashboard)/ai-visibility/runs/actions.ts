"use server";

import { z } from "zod";
import { aivContext } from "@/lib/aiv/context";
import { isPlatformAdmin } from "@/lib/org/permissions";
import { revalidatePath } from "@/lib/revalidate";
import { ENGINE } from "@/lib/aiv/engines";
import { priceCall, ratesFor, recordUsage } from "@/lib/aiv/pricing";
import { answer, plainReason } from "@/lib/aiv/providers";

type Result = { ok: true; message: string } | { ok: false; message: string };

/** The client's monthly AI Visibility budget in dollars (owners and admins). Empty clears it. */
export async function saveBudgetAction(input: { budget: number | null }): Promise<Result> {
  const p = z.object({ budget: z.number().min(0).max(100000).nullable() }).safeParse(input);
  if (!p.success) return { ok: false, message: "Enter an amount in dollars, 0 or more." };
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, message: "No client selected." };
  if (!ctx.canEdit) return { ok: false, message: "Only owners and admins can change the budget." };
  const { error } = await ctx.admin.from("aiv_settings").upsert({ client_id: ctx.client.id, monthly_budget: p.data.budget, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: "The budget could not be saved." };
  revalidatePath("/ai-visibility/runs");
  return { ok: true, message: p.data.budget == null ? "Budget cleared." : `Monthly budget set to $${p.data.budget.toFixed(2)}.` };
}

/** Stops or resumes all runs for this client without touching its trackers. */
export async function pauseClientAction(paused: boolean): Promise<Result> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, message: "No client selected." };
  if (!ctx.canEdit) return { ok: false, message: "Only owners and admins can pause runs." };
  const { error } = await ctx.admin.from("aiv_settings").upsert({ client_id: ctx.client.id, paused, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: "That could not be saved." };
  revalidatePath("/ai-visibility/runs");
  return { ok: true, message: paused ? "All runs for this client are paused." : "Runs resumed." };
}

/** Platform admins only: one engine off for every client, or all claiming off. */
export async function setSwitchAction(key: string, enabled: boolean): Promise<Result> {
  const p = z.object({ key: z.string().regex(/^(engine:[a-z0-9_]+|claiming)$/), enabled: z.boolean() }).safeParse({ key, enabled });
  if (!p.success) return { ok: false, message: "Unknown switch." };
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, message: "No client selected." };
  if (!(await isPlatformAdmin(ctx.admin, ctx.user.id))) return { ok: false, message: "Only platform admins can change these switches." };
  const { error } = await ctx.admin.from("aiv_switches").upsert({ key: p.data.key, enabled: p.data.enabled, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: "That could not be saved." };
  revalidatePath("/ai-visibility", "layout");
  return { ok: true, message: `${p.data.key === "claiming" ? "Running" : p.data.key.slice(7)} is ${p.data.enabled ? "on" : "off"} for every client.` };
}

export interface EngineLog { engine: string; done: number; failed: number; cost: number; lastError: string | null }

/** One run's per-engine log: answers that finished, answers that failed for good, dollars spent and the last error. */
export async function snapshotLogAction(snapshotId: string): Promise<EngineLog[]> {
  const p = z.string().uuid().safeParse(snapshotId);
  if (!p.success) return [];
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return [];
  const { data: snap } = await ctx.admin.from("aiv_snapshots").select("id").eq("id", p.data).eq("brand_id", ctx.brand.id).maybeSingle();
  if (!snap) return [];
  const { data } = await ctx.admin.from("aiv_jobs").select("engine, status, cost, last_error").eq("snapshot_id", p.data).eq("kind", "tracker_answer").limit(20000);
  const by = new Map<string, EngineLog>();
  for (const j of data ?? []) {
    const k = j.engine ?? "other";
    const e = by.get(k) ?? { engine: k, done: 0, failed: 0, cost: 0, lastError: null };
    if (j.status === "done") e.done++; else if (j.status === "dead" || j.status === "failed") { e.failed++; e.lastError = j.last_error ?? e.lastError; }
    e.cost += Number(j.cost); by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.done - a.done);
}

const TEST_PROMPT = "Where can I buy kitchen cabinets in Cleveland, Ohio?";
export interface EngineTest { engine: string; name: string; ok: boolean; seconds: number; model: string | null; sources: number; searches: number; cost: number; reason: string | null; detail: string | null }

/** What the engine test costs before anything is sent: one short prompt for every connected, switched-on engine. */
export async function testEstimateAction(): Promise<{ cost: number; engines: number }> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { cost: 0, engines: 0 };
  const on = ctx.engines.filter((e) => e.connected && !e.off);
  return { cost: on.reduce((s, e) => s + e.price, 0), engines: on.length };
}

/** Paid, owners and admins. Sends one fixed prompt to every connected engine through the same provider code the tracker uses and reports what came back. */
export async function testEnginesAction(input: { confirmed: boolean; engine?: string }): Promise<{ ok: boolean; message: string; rows: EngineTest[]; cost: number }> {
  if (input.confirmed !== true) return { ok: false, message: "Confirm the price first.", rows: [], cost: 0 };
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, message: "No client selected.", rows: [], cost: 0 };
  if (!ctx.canEdit) return { ok: false, message: "Only owners and admins can test engines.", rows: [], cost: 0 };
  const on = ctx.engines.filter((e) => e.connected && !e.off && (!input.engine || e.key === input.engine));
  if (!on.length) return { ok: false, message: "No engine is connected and switched on.", rows: [], cost: 0 };
  const rows = await Promise.all(on.map(async (e): Promise<EngineTest> => {
    const name = ENGINE[e.key]?.name ?? e.key;
    const t0 = Date.now();
    try {
      const r = await answer(e.key, { prompt: TEST_PROMPT, country: ctx.brand.country, language: ctx.brand.language }, ctx.cfg);
      const priced = priceCall({ engine: e.key, usage: r.usage, vendorCost: r.vendorCost, searchCalls: r.searchCalls, rate: (await ratesFor(ctx.admin, [r.model])).get(r.model) ?? null });
      await recordUsage(ctx.admin, { clientId: ctx.client.id, brandId: ctx.brand.id, provider: ENGINE[e.key]?.capture === "serp" ? "dataforseo" : e.key, model: r.model, engine: e.key, purpose: "engine_test", usage: r.usage, cost: priced.cost, mode: priced.mode });
      const empty = !r.text.trim();
      return { engine: e.key, name, ok: !empty, seconds: Math.round((Date.now() - t0) / 100) / 10, model: r.model, sources: r.sources.length, searches: r.searchQueries.length, cost: priced.cost, reason: empty ? `${name} answered with no text.` : null, detail: null };
    } catch (err) {
      return { engine: e.key, name, ok: false, seconds: Math.round((Date.now() - t0) / 100) / 10, model: null, sources: 0, searches: 0, cost: 0, reason: plainReason(err, name), detail: err instanceof Error ? err.message.slice(0, 200) : null };
    }
  }));
  const cost = rows.reduce((s, r) => s + r.cost, 0);
  revalidatePath("/ai-visibility/runs");
  const bad = rows.filter((r) => !r.ok).length;
  return { ok: true, message: bad ? `${rows.length - bad} of ${rows.length} engines work, ${bad} failed.` : `All ${rows.length} engines work.`, rows, cost };
}
