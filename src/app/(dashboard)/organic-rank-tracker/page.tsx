import type { Metadata } from "next";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { OrtShell } from "@/components/ort/shell";
import { TrackerList } from "@/components/ort/tracker-list";
import { loadTrackerRows, ortContext, OrtSetupError } from "@/lib/ort/data";
import { loadRates } from "@/lib/ort/runs";
import type { RunTracker } from "@/components/ort/run-box";

export const metadata: Metadata = { title: "Organic Rank Tracker" };
export const maxDuration = 300; // a run started from this page drains its first checks in the background of the request

export default async function Page() {
  let ctx;
  try { ctx = await ortContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof OrtSetupError ? e.message : "Organic Rank Tracker could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const [rows, rates, { data: full }] = await Promise.all([
    loadTrackerRows(ctx), loadRates(ctx.admin),
    ctx.admin.from("ort_trackers").select("id, depth, priority, resolve_poisoned, recheck_poisoned, competitors_enabled").eq("client_id", ctx.client.id).is("deleted_at", null),
  ]);
  const by = new Map((full ?? []).map((t) => [t.id as string, t]));
  const items = rows.map((r) => {
    const t = by.get(r.id)!;
    const run: RunTracker = { id: r.id, name: r.name, keywords: r.selfTracked, pairs: r.pairs, depth: t.depth, priority: t.priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, competitors: t.competitors_enabled, monthLeft: ctx.budget.left };
    return { ...r, run };
  });
  return <OrtShell ctx={ctx} screen="Trackers"><TrackerList rows={items} rates={rates} canEdit={ctx.canEdit} spent={ctx.budget.spent} budget={ctx.budget.budget} /></OrtShell>;
}
