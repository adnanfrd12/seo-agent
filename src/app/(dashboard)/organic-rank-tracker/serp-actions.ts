"use server";

import { after } from "next/server";
import { enqueue } from "@/lib/aiv/queue";
import { runWorker } from "@/lib/aiv/jobs";
import { budgetBlock, budgetOf } from "@/lib/aiv/pricing";
import { configForClient } from "@/lib/org/config";
import { ortContext } from "@/lib/ort/data";
import type { FeatureItem } from "@/lib/ort/features";
import type { FeaturePlan } from "@/lib/ort/features-jobs";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
const kick = () => after(async () => { await runWorker(createAdminClient(), 250_000).catch((e) => console.error("ort-kick", e instanceof Error ? e.message : e)); });
/** a rough price for the AI read of one tracker's features (about 15,000 words in, 6,000 out) */
export async function featurePrice(): Promise<number> { return Math.round(((20_000 / 1e6) * 4 + (6_000 / 1e6) * 20) * 100) / 100; }

async function own(trackerId: string) {
  const ctx = await ortContext(); if (!ctx) return null;
  const { data: t } = await ctx.admin.from("ort_trackers").select("id, client_id, engines, devices").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  return t ? { ctx, t } : null;
}

export interface FeatureRow { keywordId: string; keyword: string; pos: number | null; mine: boolean; items: FeatureItem[] }
/** Every keyword where Google showed this feature at the last check, with its items (free: read from stored pages). */
export async function featureItemsAction(trackerId: string, type: string, engine: string, device: string): Promise<{ ok: true; rows: FeatureRow[] } | Fail> {
  const o = await own(trackerId); if (!o) return { ok: false, error: "That tracker no longer exists." };
  const { data, error } = await o.ctx.admin.rpc("ort_feature_items", { p_tracker: trackerId, p_engine: engine, p_device: device, p_type: String(type).slice(0, 60) });
  if (error) return { ok: false, error: "The items could not be loaded. Try again." };
  return { ok: true, rows: ((data ?? []) as { keyword_id: string; keyword: string; pos: number | null; mine: boolean; items: FeatureItem[] | null }[]).map((r) => ({ keywordId: r.keyword_id, keyword: r.keyword, pos: r.pos, mine: r.mine, items: r.items ?? [] })) };
}

export interface FeatureAnalysis { id: string; status: string; result: FeaturePlan | null; error: string | null; cost: number; at: string }
export async function featureAnalysisAction(trackerId: string): Promise<FeatureAnalysis | null> {
  const o = await own(trackerId); if (!o) return null;
  const { data: a } = await o.ctx.admin.from("ort_feature_analyses").select("id, status, result, error, cost, created_at").eq("tracker_id", trackerId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return a ? { id: a.id as string, status: a.status as string, result: a.result as FeaturePlan | null, error: a.error as string | null, cost: Number(a.cost), at: a.created_at as string } : null;
}

export async function requestFeatureAnalysisAction(trackerId: string, engine: string, device: string): Promise<{ ok: true } | Fail> {
  try {
    const o = await own(trackerId); if (!o) return { ok: false, error: "That tracker no longer exists." };
    const { ctx } = o;
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can run this." };
    const cfg = await configForClient(ctx.client.id);
    if (!cfg.has("ANTHROPIC_API_KEY")) return { ok: false, error: "Connect AI in Integrations first." };
    const block = budgetBlock(await budgetOf(ctx.admin, ctx.client.id), await featurePrice());
    if (block) return { ok: false, error: block };
    const { data: ins, error } = await ctx.admin.from("ort_feature_analyses").insert({ client_id: ctx.client.id, tracker_id: trackerId, engine, device, requested_by: ctx.user.id, status: "queued" }).select("id").maybeSingle();
    if (error || !ins) return { ok: false, error: "The AI is already reading this tracker. Wait for it to finish." };
    await enqueue(ctx.admin, [{ client_id: ctx.client.id, kind: "ort_feature_analysis", payload: { analysis_id: ins.id }, idempotency_key: `ort-feat-ai:${ins.id}`, max_attempts: 1, timeout_seconds: 290 }]);
    kick();
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Something went wrong. Try again." }; }
}
