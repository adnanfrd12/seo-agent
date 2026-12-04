"use server";

import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import { refreshModule } from "@/lib/competitors/fetch";
import { loadCompetitors } from "@/lib/dataforseo/competitors";
import { resolveTarget } from "@/lib/dataforseo/research";
import { createAdminClient } from "@/lib/supabase/admin";

/** "Refresh now" on the Competitors screens: fetches whatever is older than its schedule (live endpoints, budget-checked). */
export async function refreshModuleNow(): Promise<{ ok: boolean; message: string }> {
  const { client } = await getSession();
  if (!client) return { ok: false, message: "No client selected." };
  if (!["owner", "admin"].includes(client.role)) return { ok: false, message: "Only owners and admins can refresh competitor data." };
  const db = createAdminClient();
  const target = await resolveTarget(db, client.id);
  if (!target) return { ok: false, message: "Set the client's website first." };
  const comp = await loadCompetitors(db, client.id);
  if (!comp.tracked.length) return { ok: false, message: "No competitors are tracked yet. Add them on the Overview screen." };
  const r = await refreshModule({ admin: db, clientId: client.id, source: "manual" }, target, comp.tracked, { deadline: Date.now() + 270_000 });
  revalidatePath("/competitors");
  const extra = r.errors.length ? ` ${r.errors.slice(0, 2).join("; ")}` : "";
  if (!r.fetched) return { ok: !r.errors.length, message: r.errors.length ? `Nothing new fetched.${extra}` : "Everything is still fresh; nothing was fetched (no cost)." };
  return { ok: true, message: `Fetched ${r.fetched} dataset${r.fetched > 1 ? "s" : ""} for $${r.cost.toFixed(2)}.${r.stoppedByBudget ? " Stopped at the daily budget; the rest comes with the next run." : ""}${extra}` };
}
