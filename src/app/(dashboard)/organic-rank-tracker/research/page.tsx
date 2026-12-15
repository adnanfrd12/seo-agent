import type { Metadata } from "next";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { OrtShell } from "@/components/ort/shell";
import { ResearchClient } from "@/components/ort/research-client";
import { ortContext, OrtSetupError } from "@/lib/ort/data";
import { listsAction, researchHistoryAction } from "../research-actions";

export const metadata: Metadata = { title: "Keyword research · Organic Rank Tracker" };
export const maxDuration = 300;

export default async function Page() {
  let ctx;
  try { ctx = await ortContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof OrtSetupError ? e.message : "Organic Rank Tracker could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const [{ data: ts }, history, lists] = await Promise.all([
    ctx.admin.from("ort_trackers").select("id, name, domain, gsc_enabled, bing_enabled, location_code, language_code, ort_competitors(domain, status)").eq("client_id", ctx.client.id).is("deleted_at", null).order("created_at"),
    researchHistoryAction(), listsAction(),
  ]);
  const trackers = (ts ?? []).map((t) => ({ id: t.id as string, name: t.name as string, domain: t.domain as string, gsc: t.gsc_enabled as boolean, bing: t.bing_enabled as boolean, locationCode: t.location_code as number | null, language: t.language_code as string, competitors: ((t as unknown as { ort_competitors: { domain: string; status: string }[] }).ort_competitors ?? []).filter((c) => c.status === "tracked").map((c) => c.domain) }));
  return <OrtShell ctx={ctx} screen="Keyword research"><ResearchClient trackers={trackers} history={history} lists={lists} canEdit={ctx.canEdit} dfs={ctx.dfs} /></OrtShell>;
}
