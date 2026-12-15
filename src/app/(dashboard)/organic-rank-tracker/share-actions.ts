"use server";

import { createHash, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { ortContext } from "@/lib/ort/data";
import { revalidatePath } from "@/lib/revalidate";

type Out = { ok: true; url: string | null } | { ok: false; error: string };
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** The read-only link of a tracker: a random token whose hash is stored (and an encrypted copy so the owner can see the link again). Off means the same address shows nothing. */
export async function setShareAction(trackerId: string, on: boolean): Promise<Out> {
  const ctx = await ortContext();
  if (!ctx) return { ok: false, error: "No client selected." };
  if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can share a tracker." };
  const { data: t } = await ctx.admin.from("ort_trackers").select("id").eq("id", trackerId).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  if (!t) return { ok: false, error: "That tracker no longer exists." };
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const existing = (await ctx.admin.from("ort_shares").select("id, token_encrypted").eq("tracker_id", trackerId).is("revoked_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle()).data;
  if (!on) {
    await ctx.admin.from("ort_shares").update({ revoked_at: new Date().toISOString() }).eq("tracker_id", trackerId).is("revoked_at", null);
    revalidatePath("/organic-rank-tracker");
    return { ok: true, url: null };
  }
  if (existing) return { ok: true, url: `${origin}/ort-share/${decryptSecret(existing.token_encrypted)}` };
  const token = randomBytes(24).toString("base64url");
  const { error } = await ctx.admin.from("ort_shares").insert({ client_id: ctx.client.id, tracker_id: trackerId, token_hash: hash(token), token_encrypted: encryptSecret(token), created_by: ctx.user.id });
  if (error) return { ok: false, error: "Couldn't create the link. Try again." };
  revalidatePath("/organic-rank-tracker");
  return { ok: true, url: `${origin}/ort-share/${token}` };
}
