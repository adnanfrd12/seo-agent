"use server";

import { z } from "zod";
import { aivContext } from "@/lib/aiv/context";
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
