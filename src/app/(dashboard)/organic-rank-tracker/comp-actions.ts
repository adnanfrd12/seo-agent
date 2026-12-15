"use server";

import { ortContext } from "@/lib/ort/data";
import { revalidatePath } from "@/lib/revalidate";

/** "Ignore" on a site in "Other sites in your results": it stops being offered until "Show ignored sites" is used. */
export async function ignoreSiteAction(trackerId: string, domain: string, ignore: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await ortContext(); if (!ctx) return { ok: false, error: "No client selected." };
  if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change this." };
  const { data: t } = await ctx.admin.from("ort_trackers").select("id").eq("id", trackerId).eq("client_id", ctx.client.id).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const d = domain.toLowerCase().replace(/^www\./, "");
  if (ignore) await ctx.admin.from("ort_competitors").upsert({ client_id: ctx.client.id, tracker_id: trackerId, domain: d, status: "ignored" }, { onConflict: "tracker_id,domain" });
  else await ctx.admin.from("ort_competitors").delete().eq("tracker_id", trackerId).eq("domain", d).eq("status", "ignored");
  revalidatePath(`/organic-rank-tracker/${trackerId}`);
  return { ok: true };
}
