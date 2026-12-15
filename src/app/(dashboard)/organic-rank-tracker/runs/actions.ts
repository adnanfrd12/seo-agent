"use server";

import { after } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { runWorker } from "@/lib/aiv/jobs";
import { ortContext } from "@/lib/ort/data";
import { healthLines, selfTest, type HealthLine, type SelfTestLine } from "@/lib/ort/health";
import { startRun } from "@/lib/ort/runs";
import { revalidatePath } from "@/lib/revalidate";
import { createAdminClient } from "@/lib/supabase/admin";

type R<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const PATH = "/organic-rank-tracker/runs";
async function editor() {
  const ctx = await ortContext().catch(() => null);
  if (!ctx) return { error: "No client selected." } as const;
  if (!ctx.canEdit) return { error: "Only owners and admins can change this." } as const;
  return ctx;
}

/** The client's monthly budget in dollars: one budget shared with AI Visibility (owners and admins). */
export async function saveOrtBudgetAction(budget: number | null): Promise<R<{ message: string }>> {
  const p = z.number().min(0).max(100000).nullable().safeParse(budget);
  if (!p.success) return { ok: false, error: "Enter an amount in dollars, 0 or more." };
  const ctx = await editor(); if ("error" in ctx) return { ok: false, error: ctx.error };
  const { error } = await ctx.admin.from("aiv_settings").upsert({ client_id: ctx.client.id, monthly_budget: p.data, updated_by: ctx.user.id, updated_at: new Date().toISOString() });
  if (error) return { ok: false, error: "The budget could not be saved." };
  revalidatePath(PATH);
  return { ok: true, message: p.data == null ? "Budget cleared." : `Monthly budget set to $${p.data.toFixed(2)}.` };
}

export async function selfTestAction(): Promise<R<{ lines: SelfTestLine[]; health: HealthLine[] }>> {
  const ctx = await editor(); if ("error" in ctx) return { ok: false, error: ctx.error };
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const lines = await selfTest(ctx.admin, ctx.client.id, origin);
  return { ok: true, lines, health: await healthLines(ctx.admin, ctx.client.id) };
}

const thresholds = z.object({ min_impressions: z.number().int().min(1).max(100000), click_rate_factor: z.number().min(0.05).max(1), drop_places: z.number().int().min(1).max(50), priority_high: z.number().int().min(1), priority_medium: z.number().int().min(1) });
export async function saveThresholdsAction(v: z.input<typeof thresholds>): Promise<R> {
  const p = thresholds.safeParse(v); if (!p.success) return { ok: false, error: "Check the numbers and try again." };
  if (p.data.priority_medium >= p.data.priority_high) return { ok: false, error: "High priority must be above medium." };
  const ctx = await editor(); if ("error" in ctx) return { ok: false, error: ctx.error };
  await ctx.admin.from("ort_settings").upsert({ key: "rec_thresholds", value: p.data, source: `Edited by an admin on ${new Date().toISOString().slice(0, 10)}`, updated_at: new Date().toISOString() });
  revalidatePath(PATH);
  return { ok: true };
}

export async function saveCurveAction(text: string): Promise<R> {
  const nums = text.split(/[,\s]+/).filter(Boolean).map(Number);
  if (nums.length !== 20 || nums.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return { ok: false, error: "Enter 20 numbers between 0 and 100, one for each place from 1 to 20." };
  const ctx = await editor(); if ("error" in ctx) return { ok: false, error: ctx.error };
  await ctx.admin.from("ort_settings").upsert({ key: "click_curve", value: nums, source: `Edited by an admin on ${new Date().toISOString().slice(0, 10)}`, updated_at: new Date().toISOString() });
  revalidatePath(PATH);
  return { ok: true };
}

/** One recheck run for the failed checks of a run (brief 8.5). */
export async function retryFailedAction(runId: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if ("error" in ctx) return { ok: false, error: ctx.error };
  const { data: run } = await ctx.admin.from("ort_runs").select("id, tracker_id").eq("id", runId).eq("client_id", ctx.client.id).maybeSingle();
  if (!run) return { ok: false, error: "That run no longer exists." };
  const { data: failed } = await ctx.admin.from("ort_checks").select("keyword_id, engine, device").eq("run_id", runId).eq("status", "failed");
  if (!failed?.length) return { ok: false, error: "This run has no failed checks." };
  const pairs = [...new Map(failed.map((f) => [`${f.engine}:${f.device}`, { engine: f.engine as string, device: f.device as string }])).values()];
  try {
    const r = await startRun(ctx.admin, run.tracker_id, { trigger: "recheck", userId: ctx.user.id, keywordIds: [...new Set(failed.map((f) => f.keyword_id as string))], pairs: pairs as never });
    after(async () => { await runWorker(createAdminClient(), 250_000).catch(() => {}); });
    revalidatePath(PATH);
    return { ok: true, message: r.status === "blocked_by_budget" ? "The recheck was blocked by the budget." : "Rechecking the failed checks." };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not start the recheck." }; }
}
