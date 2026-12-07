"use server";

import { z } from "zod";
import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import { bareDomain, discoverCompetitors, loadSetup, MAX_PICKS, pickKeywords, saveSetup, type SetupState } from "@/lib/competitors/setup";
import { BudgetError } from "@/lib/dataforseo/budget";
import { resolveTarget } from "@/lib/dataforseo/research";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { ok: true; message: string; state?: SetupState } | { ok: false; error: string };

async function editor() {
  const { client } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  if (!["owner", "admin"].includes(client.role)) return { error: "Only owners and admins can set up competitors." } as const;
  const db = createAdminClient();
  const target = await resolveTarget(db, client.id);
  if (!target) return { error: "Set the client's website first (connect Search Console, Bing or Business Profile)." } as const;
  return { client, db, target } as const;
}
const fail = (e: unknown): Result => ({ ok: false, error: e instanceof BudgetError || e instanceof Error ? e.message : "Something went wrong. Try again." });
const usd = (n: number) => `$${n.toFixed(2)}`;

/** Step 1: the client's keywords, and Claude's pick of the ones that describe the business. */
export async function analyseKeywords(): Promise<Result> {
  const a = await editor();
  if ("error" in a) return { ok: false, error: a.error! };
  try {
    const { state, cost } = await pickKeywords(a.db, a.client.id, a.target.domain.replace(/^www\./, ""));
    return { ok: true, message: `${state.keywords.filter((k) => k.picked).length} keywords chosen from ${state.keywords.length} (${usd(cost)}).`, state };
  } catch (e) { return fail(e); }
}

/** Steps 2-4: who ranks for the chosen keywords, and the AI's ranking of them. */
export async function findCompetitors(keywords: string[]): Promise<Result> {
  const p = z.array(z.string().trim().min(2).max(80)).min(1).max(40).safeParse(keywords);
  if (!p.success) return { ok: false, error: "Choose between 1 and 25 keywords." };
  const a = await editor();
  if ("error" in a) return { ok: false, error: a.error! };
  try {
    const { state, cost } = await discoverCompetitors(a.db, a.client.id, p.data);
    return { ok: true, message: `${state.candidates.length} possible competitors found (${usd(cost)}).`, state };
  } catch (e) { return fail(e); }
}

/** Step 5: the competitors to track. Their data is loaded only for these. */
export async function saveChosen(domains: string[]): Promise<Result> {
  const list = [...new Set(domains.map(bareDomain).filter((d) => d.length > 3 && d.includes(".")))];
  if (!list.length) return { ok: false, error: "Choose at least one competitor." };
  if (list.length > MAX_PICKS) return { ok: false, error: `Choose up to ${MAX_PICKS} competitors.` };
  const a = await editor();
  if ("error" in a) return { ok: false, error: a.error! };
  const self = a.target.domain.replace(/^www\./, "").toLowerCase();
  if (list.includes(self)) return { ok: false, error: "That's the client's own website." };
  const { data: t } = await a.db.from("research_targets").select("competitors_excluded").eq("client_id", a.client.id).maybeSingle();
  const excluded = ((t?.competitors_excluded ?? []) as string[]).filter((d) => !list.includes(bareDomain(d)));
  const { error } = await a.db.from("research_targets").update({ competitors: list, competitor_mode: "manual", competitors_excluded: excluded }).eq("client_id", a.client.id);
  if (error) return { ok: false, error: "Could not save; try again." };
  const s = await loadSetup(a.db, a.client.id);
  if (s) await saveSetup(a.db, a.client.id, { ...s, savedAt: new Date().toISOString(), saved: list });
  for (const p of ["/competitors", "/backlinks", "/overview", "/integrations"]) revalidatePath(p);
  return { ok: true, message: `Saved ${list.length} competitor${list.length > 1 ? "s" : ""}: ${list.join(", ")}.` };
}
