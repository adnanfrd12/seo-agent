"use server";

import { z } from "zod";
import { aivContext } from "@/lib/aiv/context";
import { isPlatformAdmin } from "@/lib/org/permissions";
import { revalidatePath } from "@/lib/revalidate";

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
