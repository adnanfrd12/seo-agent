import type { Metadata } from "next";
import { AivShell } from "@/components/aiv/trackers/shell";
import { JumpRow } from "@/components/aiv/jump-row";
import { ConnectionsTable, EngineTest, HistoryTable, SpendPanel } from "@/components/aiv/runs/runs-view";
import { Aiv, ErrorState, PageHead, Section } from "@/components/aiv/ui";
import { Suspense } from "react";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadRuns } from "@/lib/aiv/runs";
import { loadTrackers } from "@/lib/aiv/trackers";
import { isPlatformAdmin } from "@/lib/org/permissions";

export const metadata: Metadata = { title: "AI visibility: runs and connections" };

export default async function RunsPage() {
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const [trackers, d, platformAdmin] = await Promise.all([loadTrackers(ctx), loadRuns(ctx), isPlatformAdmin(ctx.admin, ctx.user.id)]);
  const live = d.connections.filter((c) => c.connected).length;
  return (
    <AivShell ctx={ctx} screen="Runs and connections" trackers={trackers}>
      <PageHead title="Runs and connections" meta={<>Sources <b>{live} of {d.connections.length} connected</b> · Runs <b>{d.history.length}</b> shown · Spent this month <b>${d.budget.spent.toFixed(2)}</b></>} />
      <Suspense fallback={null}><JumpRow sections={[{ id: "connections", label: "Connections" }, { id: "test", label: "Test engines" }, { id: "history", label: "Run history" }, { id: "spend", label: "Spend and budget" }]} /></Suspense>
      <Section id="connections" title="Connections" desc="Every engine and data source, what it feeds and what it cost this month."><ConnectionsTable rows={d.connections} platformAdmin={platformAdmin} switches={d.switches} /></Section>
      <Section id="test" title="Test engines" desc="Check that every connected engine answers, before a big run."><EngineTest canEdit={ctx.canEdit} /></Section>
      <Section id="history" title="Run history" desc="The last 50 runs. Open a row for its per-engine log."><HistoryTable rows={d.history} /></Section>
      <Section id="spend" title="Spend and budget" desc="All costs are in US dollars, priced when each call was made."><SpendPanel d={d} canEdit={ctx.canEdit} platformAdmin={platformAdmin} /></Section>
    </AivShell>
  );
}
