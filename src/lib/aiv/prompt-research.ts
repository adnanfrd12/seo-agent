import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { AivContext } from "./context";

export interface ListRow { id: string; name: string; prompts: number; aiVolume: number; trackers: number; updated: string }
export interface ListItem { id: string; text: string; ai: number | null; google: number | null; sources: string[] }
export interface Candidate { text: string; source: string; clicks?: number; impressions?: number; position?: number }

/** Every saved list of this client with its size, total AI volume and the trackers that use any of its prompts. */
export async function loadListRows(ctx: AivContext): Promise<ListRow[]> {
  const { admin, client } = ctx;
  const { data: ls } = await admin.from("aiv_prompt_lists").select("id, name, updated_at").eq("client_id", client.id).is("deleted_at", null).order("created_at");
  if (!ls?.length) return [];
  const [{ data: items }, { data: used }] = await Promise.all([
    admin.from("aiv_prompt_list_items").select("id, list_id, ai_volume").in("list_id", ls.map((l) => l.id)).limit(20000),
    admin.from("aiv_prompts").select("list_item_id, tracker_id").eq("client_id", client.id).not("list_item_id", "is", null).is("deleted_at", null).limit(20000),
  ]);
  const listOf = new Map((items ?? []).map((i) => [i.id, i.list_id]));
  const trackersBy = new Map<string, Set<string>>();
  for (const u of used ?? []) { const l = listOf.get(u.list_item_id as string); if (!l) continue; const s = trackersBy.get(l) ?? new Set<string>(); s.add(u.tracker_id); trackersBy.set(l, s); }
  return ls.map((l) => {
    const mine = (items ?? []).filter((i) => i.list_id === l.id);
    return { id: l.id, name: l.name, prompts: mine.length, aiVolume: mine.reduce((s, i) => s + (i.ai_volume ?? 0), 0), trackers: trackersBy.get(l.id)?.size ?? 0, updated: String(l.updated_at).slice(0, 10) };
  });
}

export async function loadListItems(ctx: AivContext, listId: string): Promise<ListItem[]> {
  const { admin, client } = ctx;
  const { data } = await admin.from("aiv_prompt_list_items").select("id, text, ai_volume, search_volume, sources").eq("client_id", client.id).eq("list_id", listId).order("created_at").limit(5000);
  return (data ?? []).map((i) => ({ id: i.id, text: i.text, ai: i.ai_volume, google: i.search_volume, sources: Array.isArray(i.sources) ? (i.sources as string[]) : [] }));
}

const QUESTION = /^(who|what|when|where|why|how|which|can|does|do|is|are|should|will|best|top|vs|compare|cost|price)\b/i;

/**
 * The brand's own Search Console queries that read like questions to an AI assistant: they start with a question word,
 * have five or more words, or show impressions with few clicks. Read through the user's own session so the same
 * access rules as the Search Console screen apply.
 */
export async function gscCandidates(months: number): Promise<{ rows: Candidate[]; connected: boolean }> {
  const supabase = await createClient();
  const end = new Date(); const start = new Date(end.getTime() - months * 30 * 864e5);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const { data, error } = await supabase.rpc("get_gsc_keywords", { p_client_id: await clientId(), p_start: iso(start), p_end: iso(end), p_search_type: "web", p_device: null, p_country: null, p_search: null, p_sort: "impressions", p_dir: "desc", p_limit: 500, p_offset: 0 });
  if (error || !data) return { rows: [], connected: false };
  const rows = ((data as { rows?: { query: string; clicks: number; impressions: number; position: number | null }[] }).rows ?? [])
    .filter((r) => QUESTION.test(r.query) || r.query.trim().split(/\s+/).length >= 5 || (r.impressions >= 20 && r.clicks <= 1))
    .map((r) => ({ text: r.query, source: "Search Console", clicks: Number(r.clicks), impressions: Number(r.impressions), position: r.position == null ? undefined : Number(r.position) }));
  return { rows, connected: true };
}
async function clientId(): Promise<string> {
  const { getSession } = await import("@/lib/analytics/client-context");
  const { client } = await getSession();
  return client!.id;
}
