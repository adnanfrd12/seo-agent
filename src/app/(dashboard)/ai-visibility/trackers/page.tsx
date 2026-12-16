import type { Metadata } from "next";
import { AivShell } from "@/components/aiv/trackers/shell";
import { TrackerList } from "@/components/aiv/trackers/tracker-list";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadLatestRuns, loadTrackers } from "@/lib/aiv/trackers";

export const metadata: Metadata = { title: "Reports · AI Visibility" };
export const maxDuration = 300; // a run started here drains its first answers in the background of the request

export default async function TrackersPage() {
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const trackers = await loadTrackers(ctx);
  const latest = await loadLatestRuns(ctx, trackers.map((t) => t.id)).catch(() => new Map());
  const rows = trackers.map((t) => ({
    id: t.id, name: t.name, prompts: t.prompts, engines: t.runnable.length, enginesTotal: ctx.engines.length, days: t.days, status: t.status,
    last: t.last, next: t.next, costPerRun: t.costPerRun, costPerMonth: t.costPerMonth, running: t.running, latest: latest.get(t.id) ?? null,
  }));
  return (
    <AivShell ctx={ctx} screen="Reports" trackers={trackers}>
      <TrackerList rows={rows} canEdit={ctx.canEdit} />
    </AivShell>
  );
}
