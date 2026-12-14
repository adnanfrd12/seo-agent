"use server";

import { z } from "zod";
import { aivContext } from "@/lib/aiv/context";
import { ENGINE, usd } from "@/lib/aiv/engines";
import { gscCandidates, type Candidate } from "@/lib/aiv/prompt-research";
import { answer, RateLimited } from "@/lib/aiv/providers";
import { budgetBlock, priceCall, ratesFor, recordUsage } from "@/lib/aiv/pricing";
import { revalidatePath } from "@/lib/revalidate";

type Result = { ok: true; message: string } | { ok: false; message: string };
const clean = (t: string) => t.replace(/\s+/g, " ").trim();

async function editor(): Promise<{ ctx: NonNullable<Awaited<ReturnType<typeof aivContext>>> | null; err: string }> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ctx: null, err: "No client selected." };
  if (!ctx.canEdit) return { ctx: null, err: "Only owners and admins can change prompt lists." };
  return { ctx, err: "" };
}

/** Adds prompts to a list (an existing one, or a new one by name). Duplicates are skipped without regard to case. */
export async function saveToListAction(input: { listId?: string; newName?: string; items: { text: string; source: string; ai?: number | null }[] }): Promise<Result & { listId?: string }> {
  const p = z.object({ listId: z.string().uuid().optional(), newName: z.string().trim().min(1).max(120).optional(), items: z.array(z.object({ text: z.string().min(3).max(500), source: z.string().max(60), ai: z.number().nullable().optional() })).min(1).max(2000) }).safeParse(input);
  if (!p.success) return { ok: false, message: "Choose a list or name a new one, and add at least one prompt." };
  if (!p.data.listId && !p.data.newName) return { ok: false, message: "Choose a list or name a new one." };
  const e = await editor();
  if (!e.ctx) return { ok: false, message: e.err };
  const { admin, client, user } = e.ctx;
  let listId = p.data.listId;
  if (listId) {
    const { data: own } = await admin.from("aiv_prompt_lists").select("id").eq("id", listId).eq("client_id", client.id).is("deleted_at", null).maybeSingle();
    if (!own) return { ok: false, message: "That list was not found." };
  } else {
    const { data: made, error } = await admin.from("aiv_prompt_lists").insert({ client_id: client.id, name: p.data.newName!, created_by: user.id }).select("id").single();
    if (error || !made) return { ok: false, message: "The list could not be created." };
    listId = made.id;
  }
  const { data: have } = await admin.from("aiv_prompt_list_items").select("text").eq("list_id", listId).limit(10000);
  const seen = new Set((have ?? []).map((x) => clean(x.text).toLowerCase()));
  const rows = [];
  for (const it of p.data.items) {
    const t = clean(it.text); const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({ client_id: client.id, list_id: listId, text: t, sources: [it.source], ai_volume: it.ai ?? null });
  }
  if (!rows.length) return { ok: true, listId, message: "Every prompt was already in that list." };
  const { error } = await admin.from("aiv_prompt_list_items").insert(rows);
  if (error) return { ok: false, message: "The prompts could not be saved." };
  await admin.from("aiv_prompt_lists").update({ updated_at: new Date().toISOString() }).eq("id", listId);
  revalidatePath("/ai-visibility/prompts");
  return { ok: true, listId, message: `${rows.length} prompt${rows.length === 1 ? "" : "s"} saved${p.data.items.length > rows.length ? `, ${p.data.items.length - rows.length} already there` : ""}.` };
}

export async function removeItemsAction(listId: string, itemIds: string[]): Promise<Result> {
  const p = z.object({ listId: z.string().uuid(), itemIds: z.array(z.string().uuid()).min(1).max(2000) }).safeParse({ listId, itemIds });
  if (!p.success) return { ok: false, message: "Nothing to remove." };
  const e = await editor();
  if (!e.ctx) return { ok: false, message: e.err };
  const { admin, client } = e.ctx;
  const { error } = await admin.from("aiv_prompt_list_items").delete().eq("list_id", p.data.listId).eq("client_id", client.id).in("id", p.data.itemIds);
  if (error) return { ok: false, message: "Those prompts could not be removed." };
  revalidatePath("/ai-visibility/prompts");
  return { ok: true, message: `${p.data.itemIds.length} removed from the list.` };
}

export async function renameListAction(listId: string, name: string): Promise<Result> {
  const p = z.object({ listId: z.string().uuid(), name: z.string().trim().min(1).max(120) }).safeParse({ listId, name });
  if (!p.success) return { ok: false, message: "Give the list a name." };
  const e = await editor();
  if (!e.ctx) return { ok: false, message: e.err };
  const { error } = await e.ctx.admin.from("aiv_prompt_lists").update({ name: p.data.name, updated_at: new Date().toISOString() }).eq("id", p.data.listId).eq("client_id", e.ctx.client.id);
  if (error) return { ok: false, message: "That could not be saved." };
  revalidatePath("/ai-visibility/prompts");
  return { ok: true, message: "List renamed." };
}

/** Soft delete: the list leaves every screen, its prompts stay in any tracker that already uses them. */
export async function deleteListAction(listId: string): Promise<Result> {
  const p = z.string().uuid().safeParse(listId);
  if (!p.success) return { ok: false, message: "That list was not found." };
  const e = await editor();
  if (!e.ctx) return { ok: false, message: e.err };
  const { error } = await e.ctx.admin.from("aiv_prompt_lists").update({ deleted_at: new Date().toISOString() }).eq("id", p.data).eq("client_id", e.ctx.client.id);
  if (error) return { ok: false, message: "That could not be deleted." };
  revalidatePath("/ai-visibility/prompts");
  return { ok: true, message: "List deleted. Trackers that use its prompts keep them." };
}

/** Free: the brand's own question-like Search Console queries. */
export async function searchConsoleAction(months: number): Promise<{ ok: boolean; message: string; rows: Candidate[] }> {
  const p = z.number().int().min(3).max(16).safeParse(months);
  if (!p.success) return { ok: false, message: "Choose 3 to 16 months.", rows: [] };
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, message: "No client selected.", rows: [] };
  const r = await gscCandidates(p.data);
  if (!r.connected) return { ok: false, message: "Search Console is not connected for this client, or has no data yet.", rows: [] };
  return { ok: true, message: r.rows.length ? `${r.rows.length} queries read like questions.` : "No question-like queries yet.", rows: r.rows };
}

const ASK_MODELS = ["claude", "chatgpt", "gemini", "perplexity"] as const;
/** What Ask AI will cost, before anything is sent: models x the price of one answer. */
export async function askEstimateAction(models: string[]): Promise<{ cost: number; line: string; blocked: string | null }> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { cost: 0, line: "", blocked: "No client selected." };
  const chosen = models.filter((m) => (ASK_MODELS as readonly string[]).includes(m));
  const cost = chosen.reduce((s, m) => s + (ctx.engines.find((x) => x.key === m)?.price ?? 0) * 2, 0);
  return { cost, line: `${chosen.length} model${chosen.length === 1 ? "" : "s"} × 2 answers, about ${usd(cost)}`, blocked: budgetBlock(ctx.budget, cost) };
}

/** Paid. Asks the chosen models for the questions real buyers put to AI assistants about the seed; the caller must confirm the cost first. */
export async function askAiAction(input: { seed: string; models: string[]; confirmed: boolean }): Promise<{ ok: boolean; message: string; rows: Candidate[]; cost: number }> {
  const p = z.object({ seed: z.string().trim().min(3).max(200), models: z.array(z.string()).min(1).max(4), confirmed: z.literal(true) }).safeParse(input);
  if (!p.success) return { ok: false, message: "Enter a seed and confirm the cost first.", rows: [], cost: 0 };
  const e = await editor();
  if (!e.ctx) return { ok: false, message: e.err, rows: [], cost: 0 };
  const { ctx } = e;
  const models = p.data.models.filter((m) => (ASK_MODELS as readonly string[]).includes(m) && ctx.engines.find((x) => x.key === m && x.connected && !x.off));
  if (!models.length) return { ok: false, message: "None of the chosen models is connected.", rows: [], cost: 0 };
  const est = await askEstimateAction(models);
  if (est.blocked) return { ok: false, message: est.blocked, rows: [], cost: 0 };
  const prompt = `List 15 questions that real people type or say to an AI assistant when they research "${p.data.seed}" before choosing a provider in ${ctx.brand.country}. Mix questions about price, quality, comparison, local options and how to choose. One question per line, no numbering, no commentary.`;
  const out: Candidate[] = []; let spent = 0; const notes: string[] = [];
  for (const m of models) {
    try {
      const r = await answer(m, { prompt, country: ctx.brand.country, language: ctx.brand.language }, ctx.cfg);
      const priced = priceCall({ engine: m, usage: r.usage, vendorCost: r.vendorCost, searchCalls: r.searchCalls, rate: (await ratesFor(ctx.admin, [r.model])).get(r.model) ?? null });
      spent += priced.cost;
      await recordUsage(ctx.admin, { clientId: ctx.client.id, brandId: ctx.brand.id, provider: ENGINE[m]?.capture === "serp" ? "dataforseo" : m, model: r.model, engine: m, purpose: "research", usage: r.usage, cost: priced.cost, mode: priced.mode });
      for (const line of r.text.split("\n")) { const t = clean(line.replace(/^[-*\d.)\s]+/, "")); if (t.length >= 8 && t.length <= 300 && /\?$|^(best|top|how|what|which|where|who|is|are|can|should)/i.test(t)) out.push({ text: t, source: `Ask AI · ${ENGINE[m]?.name ?? m}` }); }
    } catch (err) {
      notes.push(`${ENGINE[m]?.name ?? m}: ${err instanceof RateLimited ? "slowed down by the provider, try again in a minute" : "did not answer"}`);
    }
  }
  const seen = new Set<string>();
  const rows = out.filter((r) => { const k = r.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  return { ok: rows.length > 0, message: rows.length ? `${rows.length} prompts suggested.${notes.length ? ` ${notes.join("; ")}.` : ""}` : `No prompts came back. ${notes.join("; ")}`, rows, cost: spent };
}
