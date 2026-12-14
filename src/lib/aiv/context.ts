import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSession } from "@/lib/analytics/client-context";
import { resolveTarget } from "@/lib/dataforseo/research";
import { configForClient } from "@/lib/org/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { ENGINES, type Badge } from "./engines";
import { budgetOf, perAnswerCost, type Budget } from "./pricing";
import { engineConnected } from "./providers";

/** One engine as the screens show it: connection read from Integrations, admin switch, price per answer in dollars. */
export interface EngineState { key: string; name: string; blurb: string; badge: Badge; color: string; price: number; connected: boolean; off: boolean; app: boolean }
export interface Brand { id: string; brand_name: string; brand_variants: string[]; domain: string; country: string; language: string; active_prompts_limit: number }

export class SetupError extends Error {}

/** The client's brand row (the brief's "project" is a client here); created from the client's name and website on first use. */
async function ensureBrand(admin: SupabaseClient, client: { id: string; name: string }): Promise<Brand> {
  const cols = "id, brand_name, brand_variants, domain, country, language, active_prompts_limit";
  const { data, error } = await admin.from("aiv_brands").select(cols).eq("client_id", client.id).is("deleted_at", null).order("created_at").limit(1).maybeSingle();
  if (error) throw new SetupError("AI Visibility storage isn't set up yet: apply migration 20261215000050_aiv_core.sql in Supabase.");
  if (data) return data as Brand;
  const domain = (await resolveTarget(admin, client.id).catch(() => null))?.domain ?? "";
  const { data: made, error: ie } = await admin.from("aiv_brands")
    .insert({ client_id: client.id, brand_name: client.name, domain, brand_variants: [client.name, ...(domain ? [domain] : [])] })
    .select(cols).single();
  if (ie || !made) {
    // a parallel request created it first
    const again = await admin.from("aiv_brands").select(cols).eq("client_id", client.id).is("deleted_at", null).limit(1).maybeSingle();
    if (again.data) return again.data as Brand;
    throw new SetupError("Couldn't set up AI Visibility for this client. Try again.");
  }
  return made as Brand;
}

/** Everything every AI Visibility screen needs: who, which client and brand, engine states, prices and the budget. */
export const aivContext = cache(async () => {
  const { user, client } = await getSession();
  if (!client) return null;
  const admin = createAdminClient();
  const [brand, cfg, sw, budget] = await Promise.all([
    ensureBrand(admin, client),
    configForClient(client.id),
    admin.from("aiv_switches").select("key, enabled").like("key", "engine:%"),
    budgetOf(admin, client.id).catch((): Budget => ({ spent: 0, budget: null, left: null })),
  ]);
  const off = new Set((sw.data ?? []).filter((s) => !s.enabled).map((s) => String(s.key).slice(7)));
  const prices = await perAnswerCost(admin, client.id, ENGINES.map((e) => e.key)).catch(() => Object.fromEntries(ENGINES.map((e) => [e.key, e.pricePerAnswer])));
  const engines: EngineState[] = ENGINES.map((e) => ({
    key: e.key, name: e.name, blurb: e.blurb, badge: e.badge, color: e.color, price: prices[e.key] ?? e.pricePerAnswer,
    connected: engineConnected(e.key, cfg), off: off.has(e.key), app: e.capture === "app",
  }));
  return { user, client, admin, brand, cfg, engines, budget, canEdit: client.role === "owner" || client.role === "admin" };
});
export type AivContext = NonNullable<Awaited<ReturnType<typeof aivContext>>>;

/** Short date and time in the client's time zone, e.g. "Dec 11, 19:43" (formatted on the server, so no hydration drift). */
export function when(iso: string | null | undefined, tz: string) {
  if (!iso) return null;
  return new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}
