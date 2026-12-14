"use server";

import { after } from "next/server";
import { z } from "zod";
import { cloudflareConnected, queueBotDays } from "@/lib/aiv/bots";
import { aivContext } from "@/lib/aiv/context";
import { runWorker } from "@/lib/aiv/jobs";
import { startReputation } from "@/lib/aiv/reputation";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "@/lib/revalidate";

/** Confirm or ignore a competitor the engines named (owners and admins). Ignored brands stay in the numbers but are marked. */
export async function competitorAction(name: string, action: "confirm" | "ignore" | "add"): Promise<string> {
  const p = z.object({ name: z.string().trim().min(1).max(200), action: z.enum(["confirm", "ignore", "add"]) }).safeParse({ name, action });
  if (!p.success) return "That brand could not be found.";
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return "No client selected.";
  if (!ctx.canEdit) return "Only owners and admins can change competitors.";
  const { admin, brand, client } = ctx;
  const { data: have } = await admin.from("aiv_competitors").select("id").eq("brand_id", brand.id).ilike("name", p.data.name).maybeSingle();
  const patch = p.data.action === "ignore" ? { is_ignored: true, is_confirmed: false } : { is_confirmed: true, is_ignored: false };
  if (have) await admin.from("aiv_competitors").update(patch).eq("id", have.id);
  else await admin.from("aiv_competitors").insert({ client_id: client.id, brand_id: brand.id, name: p.data.name, ...patch, appearance_count: 0 });
  revalidatePath("/ai-visibility");
  return p.data.action === "ignore" ? `${p.data.name} is ignored as a competitor.` : `${p.data.name} is confirmed as a competitor.`;
}

const drain = () => after(async () => { try { await runWorker(createAdminClient(), 240_000); } catch { /* the clock continues it */ } });

/** Starts a deep reputation run after the person saw its cost (owners and admins). */
export async function reputationAction(): Promise<string> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return "No client selected.";
  if (!ctx.canEdit) return "Only owners and admins can start a deep reputation run.";
  const r = await startReputation(ctx.admin, ctx.client.id, ctx.brand.id, "manual");
  if (!r.ok) return r.error;
  drain();
  revalidatePath("/ai-visibility");
  return `Deep reputation run started on ${r.engines.length} engine${r.engines.length === 1 ? "" : "s"}, up to $${r.estimate.toFixed(2)}. It takes a few minutes; reload to see progress.`;
}

/** Re-imports the last 30 days of AI bot visits from Cloudflare. Free: Cloudflare's own API. */
export async function botRefreshAction(): Promise<string> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return "No client selected.";
  if (!ctx.canEdit) return "Only owners and admins can refresh bot visits.";
  if (!cloudflareConnected(ctx.cfg)) return "Cloudflare is not connected. Add the API token and zone ID in Integrations.";
  const n = await queueBotDays(ctx.admin, ctx.client.id, 30, new Date().toISOString().slice(0, 16));
  drain();
  revalidatePath("/ai-visibility");
  return n ? `Importing ${n} day${n === 1 ? "" : "s"} of bot visits from Cloudflare. Reload in a minute.` : "An import is already running.";
}
