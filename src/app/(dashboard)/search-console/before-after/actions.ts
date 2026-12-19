"use server";

import { getSession } from "@/lib/analytics/client-context";
import { addDays, daysBetween, summary, toRows, windows, type Raw, type Row } from "@/lib/before-after/compare";
import { revalidatePath } from "@/lib/revalidate";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

async function who() {
  const { user, client } = await getSession();
  if (!client) return null;
  return { user, client, canEdit: ["owner", "admin"].includes(client.role), admin: createAdminClient() };
}

export interface Comparison { ok: true; b1: string; b2: string; a1: string; a2: string; skipped: string | null; lastDay: string; afterDays: number; days: number; rows: Row[]; sum: ReturnType<typeof summary> }

/** One comparison: the days before `start` against the days after `end` (or after `start` for your own change). Free. */
export async function compareAction(start: string, end: string | null, days: number, page: string | null): Promise<Comparison | Fail> {
  const s = await who(); if (!s) return { ok: false, error: "No client selected." };
  if (!ISO.test(start) || (end && !ISO.test(end))) return { ok: false, error: "Pick a date." };
  const w = windows(start, end && end > start ? end : null, [7, 14, 28].includes(days) ? days : 7);
  const { data: last } = await s.admin.from("gsc_query_metrics").select("metric_date").eq("client_id", s.client.id).order("metric_date", { ascending: false }).limit(1).maybeSingle();
  if (!last) return { ok: false, error: "No Search Console data is stored for this client yet." };
  const lastDay = last.metric_date as string;
  const afterDays = Math.max(0, Math.min(days, daysBetween(w.a1, lastDay) + 1));
  const { data, error } = await s.admin.rpc("gsc_before_after", { p_client: s.client.id, p_resources: null, p_b1: w.b1, p_b2: w.b2, p_a1: w.a1, p_a2: afterDays ? w.a2 : addDays(w.a1, -1), p_page: page || null });
  if (error) return { ok: false, error: "The comparison could not be read. Try again." };
  const rows = toRows((data ?? []) as Raw[]);
  return { ok: true, ...w, lastDay, afterDays, days, rows: afterDays ? rows : [], sum: summary(afterDays ? rows : []) };
}

export async function addNoteAction(day: string, title: string, page: string | null): Promise<{ ok: true; id: string } | Fail> {
  const s = await who(); if (!s) return { ok: false, error: "No client selected." };
  if (!s.canEdit) return { ok: false, error: "Only owners and admins can add changes." };
  const t = title.trim().slice(0, 200);
  if (!ISO.test(day) || !t) return { ok: false, error: "Add the date and what you changed." };
  const { data, error } = await s.admin.from("gsc_change_notes").insert({ client_id: s.client.id, day, title: t, page: page?.trim() || null, created_by: s.user.id }).select("id").maybeSingle();
  if (error || !data) return { ok: false, error: "The change could not be saved." };
  revalidatePath("/search-console/before-after");
  return { ok: true, id: data.id as string };
}

export async function deleteNoteAction(id: string): Promise<{ ok: true } | Fail> {
  const s = await who(); if (!s) return { ok: false, error: "No client selected." };
  if (!s.canEdit) return { ok: false, error: "Only owners and admins can remove changes." };
  await s.admin.from("gsc_change_notes").delete().eq("id", id).eq("client_id", s.client.id);
  revalidatePath("/search-console/before-after");
  return { ok: true };
}
