"use server";

import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import { aiUnavailable } from "@/lib/ai/claude";
import { brandNamesFor, llmTopics, refreshBrandLookup, refreshLlmMentions } from "@/lib/ai/llm-mentions";
import { ENGINE_KEYS, ENGINES, enginesFrom, MAX_PROMPTS, promptEstimate, runAiChecks, type EngineKey } from "@/lib/ai/visibility";
import { localIdentity } from "@/lib/dataforseo/local";
import { resolveTarget, type Row } from "@/lib/dataforseo/research";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { ok: true; message: string } | { ok: false; error: string };

async function guard() {
  const { client } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  if (!["owner", "admin"].includes(client.role)) return { error: "Only owners and admins can change AI visibility settings." } as const;
  return { client, db: createAdminClient() } as const;
}

/** Adds questions customers might ask an AI assistant (one per line). */
export async function addAiPrompts(input: string): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const list = [...new Set(input.split(/\n+/).map((p) => p.trim().replace(/\s+/g, " ")).filter((p) => p.length >= 8 && p.length <= 300))];
  if (!list.length) return { ok: false, error: "Enter at least one question of 8 or more characters, one per line." };
  const { count, error: cErr } = await g.db.from("ai_prompts").select("id", { count: "exact", head: true }).eq("client_id", g.client.id);
  if (cErr) return { ok: false, error: "AI visibility isn't set up yet: apply the latest database migration (20261030000020)." };
  const room = MAX_PROMPTS - (count ?? 0);
  if (room <= 0) return { ok: false, error: `You can track up to ${MAX_PROMPTS} questions. Remove some first.` };
  const rows = list.slice(0, room).map((prompt) => ({ client_id: g.client.id, prompt }));
  const { error } = await g.db.from("ai_prompts").upsert(rows, { onConflict: "client_id,prompt", ignoreDuplicates: true });
  if (error) return { ok: false, error: "Could not save the questions." };
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  const { data: c } = await g.db.from("clients").select("settings").eq("id", g.client.id).maybeSingle();
  return { ok: true, message: `Added ${rows.length} question${rows.length > 1 ? "s" : ""}. They are checked automatically in the next daily run, or use "Check now" (about $${(rows.length * promptEstimate(enginesFrom(c?.settings))).toFixed(2)}).` };
}

export async function removeAiPrompt(id: string): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const { error } = await g.db.from("ai_prompts").delete().eq("id", id).eq("client_id", g.client.id);
  if (error) return { ok: false, error: "Could not remove the question." };
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  return { ok: true, message: "Removed." };
}

/** Whether checks use live web search (more realistic, about 5 cents a question) or Claude's own knowledge (under 1 cent). */
export async function setAiSearch(on: boolean): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const { data } = await g.db.from("clients").select("settings").eq("id", g.client.id).maybeSingle();
  const { error } = await g.db.from("clients").update({ settings: { ...((data?.settings as Record<string, unknown>) ?? {}), ai_search: on } }).eq("id", g.client.id);
  if (error) return { ok: false, error: "Could not save." };
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  return { ok: true, message: on ? "Live web search is on." : "Live web search is off (cheaper, uses Claude's own knowledge)." };
}

/** Which assistants each question is asked to (at least one). */
export async function setAiEngines(engines: string[]): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const list = ENGINE_KEYS.filter((e) => engines.includes(e));
  if (!list.length) return { ok: false, error: "Keep at least one assistant switched on." };
  const { data } = await g.db.from("clients").select("settings").eq("id", g.client.id).maybeSingle();
  const { error } = await g.db.from("clients").update({ settings: { ...((data?.settings as Record<string, unknown>) ?? {}), ai_engines: list } }).eq("id", g.client.id);
  if (error) return { ok: false, error: "Could not save." };
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  return { ok: true, message: `Checking ${list.map((e: EngineKey) => ENGINES[e].label).join(", ")} (about $${promptEstimate(list).toFixed(2)} per question).` };
}

export async function runAiVisibilityNow(force: boolean): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const aiOff = await aiUnavailable(g.client.id);
  if (aiOff) return { ok: false, error: aiOff };
  const target = await resolveTarget(g.db, g.client.id);
  if (!target) return { ok: false, error: "Set the client's website first (connect Search Console, Bing or Business Profile)." };
  const { data } = await g.db.from("clients").select("settings").eq("id", g.client.id).maybeSingle();
  const search = (data?.settings as { ai_search?: boolean } | null)?.ai_search !== false;
  const started = Date.now();
  const r = await runAiChecks(g.db, g.client.id, target.domain, { force, search, deadline: Date.now() + 200_000, source: "manual" });
  // the AI market view for the client's topics (weekly; skipped while fresh)
  if (Date.now() < started + 230_000) {
    const [{ data: kw }, { data: prof }, me, { data: qs }] = await Promise.all([
      g.db.from("dfs_cache").select("data").eq("client_id", g.client.id).eq("endpoint", "ranked_keywords").order("fetched_at", { ascending: false }).limit(1).maybeSingle(),
      g.db.from("dfs_cache").select("data").eq("client_id", g.client.id).eq("endpoint", "gbp_profile").eq("params_hash", "self").limit(1).maybeSingle(),
      localIdentity(g.db, g.client.id),
      g.db.from("ai_prompts").select("prompt").eq("client_id", g.client.id),
    ]);
    const ranked = ((kw?.data ?? []) as Row[]).filter((k) => typeof k.keyword === "string").map((k) => ({ keyword: k.keyword as string, volume: Number(k.volume ?? 0) }));
    await refreshLlmMentions({ admin: g.db, clientId: g.client.id, source: "manual" }, target, llmTopics((qs ?? []).map((q) => String(q.prompt)), ranked, me?.city ?? null, (prof?.data as { category?: string } | null)?.category ?? null), force);
  }
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  if (r.checked === 0 && r.errors.length) return { ok: false, error: r.errors[0] };
  const warn = r.errors.length ? ` Some answers failed: ${[...new Set(r.errors)].slice(0, 2).join("; ")}.` : "";
  const bits = [r.checked ? `Checked ${r.checked} question${r.checked > 1 ? "s" : ""} ($${r.cost.toFixed(2)})` : "Nothing needed checking", r.skipped ? `${r.skipped} already checked this week` : "", r.stopped === "time" ? "ran out of time; press again to continue" : ""].filter(Boolean);
  return { ok: true, message: `${bits.join(". ")}.${warn}` };
}

/** The brand lookup (DataForSEO LLM Mentions for the brand and up to three competitor brands). Skipped while under a week old. */
export async function refreshBrandLookupNow(): Promise<Result> {
  const g = await guard();
  if ("error" in g) return { ok: false, error: String(g.error) };
  const target = await resolveTarget(g.db, g.client.id);
  if (!target) return { ok: false, error: "Set the client's website first (connect Search Console, Bing or Business Profile)." };
  const brands = await brandNamesFor(g.db, g.client.id, target.domain.replace(/^www\./, ""));
  const r = await refreshBrandLookup({ admin: g.db, clientId: g.client.id, source: "manual" }, target, brands);
  revalidatePath("/ai-visibility");
  revalidatePath("/ai-visibility/classic");
  if (r.error && !r.fetched) return { ok: false, error: r.error };
  return { ok: true, message: r.fetched ? `Brand lookup updated for ${brands.join(", ")} ($${r.cost.toFixed(2)}).` : "The brand lookup is less than a week old; nothing was fetched." };
}
