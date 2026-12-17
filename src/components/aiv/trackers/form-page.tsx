import { notFound } from "next/navigation";
import { AivShell } from "./shell";
import { RunNow } from "./run-now";
import { TrackerForm } from "./tracker-form";
import { Aiv, ErrorState } from "../ui";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadLists, loadTracker, loadTrackers } from "@/lib/aiv/trackers";
import { checkCostPerAnswer } from "@/lib/aiv/pricing";

/** The create and edit pages share this: the form with every engine, saved lists and the budget left. */
export async function TrackerFormPage({ id }: { id: string | null }) {
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  if (!ctx.canEdit) return <Aiv><ErrorState title="Only owners and admins can create or change trackers." /></Aiv>;
  const [tracker, lists, trackers, checkPer] = await Promise.all([loadTracker(ctx, id), loadLists(ctx), loadTrackers(ctx), checkCostPerAnswer(ctx.admin, ctx.client.id).catch(() => 0.0006)]);
  if (!tracker) notFound();
  const row = id ? trackers.find((t) => t.id === id) ?? null : null;
  return (
    <AivShell ctx={ctx} screen={id ? "Edit tracker" : "New tracker"} trackers={trackers} current={id}>
      {row && <RunNow trackerId={row.id} costPerRun={row.costPerRun} running={row.running} prompts={row.prompts} answers={row.prompts * row.runnable.length} checkPer={checkPer} scheduleText={row.status === "paused" ? `${row.scheduleText} (paused)` : row.scheduleText} />}
      <TrackerForm initial={tracker} lists={lists} engines={ctx.engines} budgetLeft={ctx.budget.left} limit={ctx.brand.active_prompts_limit} checkPer={checkPer} />
    </AivShell>
  );
}
