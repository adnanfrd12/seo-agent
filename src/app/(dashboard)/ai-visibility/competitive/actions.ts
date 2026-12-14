"use server";

import { after } from "next/server";
import { revalidatePath } from "@/lib/revalidate";
import { aivContext, SetupError, type AivContext } from "@/lib/aiv/context";
import { loadCompetitive, type ActionStatus } from "@/lib/aiv/competitive";
import { usd } from "@/lib/aiv/engines";
import { runWorker } from "@/lib/aiv/jobs";
import { MARKET_PLATFORMS, MARKET_LABEL, marketEstimate } from "@/lib/aiv/market";
import { queuePageReads } from "@/lib/aiv/pages";
import { budgetBlock, budgetOf } from "@/lib/aiv/pricing";
import { enqueue } from "@/lib/aiv/queue";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
type R<T = object> = ({ ok: true } & T) | Fail;
const PATH = "/ai-visibility/competitive";
const STATUSES = ["suggested", "planned", "in_progress", "done", "dismissed"] as const;

async function editor(): Promise<AivContext | Fail> {
  try {
    const ctx = await aivContext();
    if (!ctx) return { ok: false, error: "No client selected." };
    if (!ctx.canEdit) return { ok: false, error: "Only owners and admins can change the plan or start research." };
    return ctx;
  } catch (e) { return fail(e); }
}
function fail(e: unknown): Fail {
  if (e instanceof SetupError) return { ok: false, error: e.message };
  const msg = e instanceof Error ? e.message : String(e);
  if (/aiv_[a-z_]+.*(does not exist|schema cache)/.test(msg)) return { ok: false, error: "AI Visibility storage isn't up to date: apply the newest aiv migration in Supabase." };
  console.error("aiv-competitive", e);
  return { ok: false, error: "Something went wrong. Try again." };
}
const isFail = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as Fail).ok === false;
const drain = () => after(async () => { try { await runWorker(createAdminClient(), 240_000); } catch { /* the clock picks the rest up */ } });

/** Sets an action's status. Done stores the date and a baseline: the share of answers naming you and them on its prompts. */
export async function setActionStatusAction(competitor: string, actionKey: string, status: ActionStatus): Promise<R<{ message: string }>> {
  if (!STATUSES.includes(status) || !actionKey || !competitor) return { ok: false, error: "Unknown action." };
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    const d = await loadCompetitive(ctx, competitor);
    const a = d.plan.find((x) => x.id === actionKey);
    if (!a || !d.selected) return { ok: false, error: "That action is no longer in the plan. Reload the page." };
    const now = new Date().toISOString();
    const row = {
      client_id: ctx.client.id, brand_id: ctx.brand.id, competitor: d.selected.toLowerCase(), action_key: a.id, type: a.type, title: a.action,
      status, target_prompt_ids: a.promptIds, updated_by: ctx.user.id,
      done_at: status === "done" ? (a.status === "done" && a.doneAt ? a.doneAt : now) : null,
      baseline: status === "done" ? (a.status === "done" && a.baseline ? a.baseline : { ...a.current, at: now }) : null,
    };
    const { error } = await ctx.admin.from("aiv_plan_actions").upsert(row, { onConflict: "brand_id,competitor,action_key" });
    if (error) return fail(error);
    revalidatePath(PATH);
    const label = { suggested: "Suggested", planned: "Planned", in_progress: "In progress", done: "Done", dismissed: "Dismissed" }[status];
    return { ok: true, message: status === "done" ? `Marked done. Baseline saved: you ${a.current.you}% and ${d.selected} ${a.current.them}% of ${a.current.runs} answers on its prompts.` : `Set to ${label}.` };
  } catch (e) { return fail(e); }
}

/** Reads (or re-reads) every cited page of the competitor and your closest pages. Free: our own fetch, no paid scan. */
export async function rescanPagesAction(competitor: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    const d = await loadCompetitive(ctx, competitor);
    const pages = [...d.pages.map((p) => ({ url: p.url, role: "competitor" as const })), ...d.pages.flatMap((p) => (p.closest ? [{ url: p.closest.url, role: "owned" as const }] : []))].slice(0, 300);
    if (!pages.length) return { ok: false, error: "There are no cited pages of theirs to read yet." };
    const n = await queuePageReads(ctx.admin, ctx.client.id, ctx.brand.id, pages, true);
    drain();
    revalidatePath(PATH);
    return { ok: true, message: n ? `Reading ${n} page${n === 1 ? "" : "s"}. This is free and takes a minute or two; reload to see the results.` : "Those pages are already being read." };
  } catch (e) { return fail(e); }
}

/** What "Find more prompts" would cost, before the click. */
export async function marketEstimateAction(): Promise<R<{ estimate: number; line: string; connected: boolean }>> {
  const ctx = await aivContext().catch(() => null);
  if (!ctx) return { ok: false, error: "No client selected." };
  const connected = await dfsConfigured(ctx.client.id);
  const est = marketEstimate();
  return { ok: true, estimate: est, connected, line: `${MARKET_PLATFORMS.map((p) => MARKET_LABEL[p]).join(" and ")}: up to ${usd(est)} (about $0.10 a search plus $0.001 a row, up to 100 rows each).` };
}

/** Paid: searches DataForSEO's wider prompt database for questions where their site is cited and yours is not. */
export async function findMorePromptsAction(competitor: string): Promise<R<{ message: string }>> {
  const ctx = await editor(); if (isFail(ctx)) return ctx;
  try {
    if (!(await dfsConfigured(ctx.client.id))) return { ok: false, error: "DataForSEO is not connected. Add its login and password in Integrations." };
    const d = await loadCompetitive(ctx, competitor);
    if (!d.compDomain) return { ok: false, error: `No website is known for ${d.selected ?? "this competitor"}, so their site can't be searched.` };
    const est = marketEstimate();
    const block = budgetBlock(await budgetOf(ctx.admin, ctx.client.id), est);
    if (block) return { ok: false, error: block };
    const day = new Date().toISOString().slice(0, 13);
    const n = await enqueue(ctx.admin, MARKET_PLATFORMS.map((platform) => ({
      client_id: ctx.client.id, brand_id: ctx.brand.id, kind: "market_mentions", payload: { competitor_domain: d.compDomain, brand_domain: ctx.brand.domain, platform },
      idempotency_key: `market:${ctx.brand.id}:${d.compDomain}:${platform}:${day}`, max_attempts: 2, timeout_seconds: 150,
    })));
    if (!n) return { ok: false, error: "This search already ran in the last hour." };
    drain();
    revalidatePath(PATH);
    return { ok: true, message: `Searching the wider prompt database for ${d.compDomain} (up to ${usd(est)}). Reload in a minute to see the prompts.` };
  } catch (e) { return fail(e); }
}
