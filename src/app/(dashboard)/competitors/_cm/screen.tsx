import { cache, Suspense } from "react";
import { PageSection } from "@/components/dashboard/page-section";
import { RefreshNow } from "@/components/competitors/refresh";
import { Dot } from "@/components/competitors/ui";
import { ScreenTasks } from "@/components/ga4x/ui";
import { SourceScope } from "@/components/dashboard/source";
import { getSession } from "@/lib/analytics/client-context";
import { moduleEstimate } from "@/lib/competitors/fetch";
import { loadModule, type Module } from "@/lib/competitors/model";
import { dfsConfiguredIn } from "@/lib/dataforseo/client";
import { orgConfig } from "@/lib/org/config";
import { loadCompetitors } from "@/lib/dataforseo/competitors";
import { marketLabel } from "@/lib/dataforseo/locations";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { memo } from "@/lib/memo";
import { refreshModuleNow } from "../cm-actions";

const short = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "–");

export const competitorsConfigured = cache((organizationId: string) => orgConfig(organizationId).then(dfsConfiguredIn).catch(() => false));
export const readCompetitors = cache(loadCompetitors);

/**
 * The stored competitor data, read once per request for every section loaded together. null when there is nothing
 * to show yet (DataForSEO not set up, no website, or fewer than one competitor): the overview above says why.
 */
const sharedModule = cache((userId: string, clientId: string, organizationId: string): Promise<Module | null> => {
  return memo(`competitor-reports|${userId}|${clientId}`, 60_000, async () => {
    const supabase = await createClient();
    const [configured, comp] = await Promise.all([competitorsConfigured(organizationId), readCompetitors(supabase, clientId)]);
    if (!configured) return null;
    const m = await loadModule(supabase, createAdminClient(), clientId, comp);
    return m && m.sites.length >= 2 ? m : null;
  });
});

/**
 * One competitor report as a section of the long /competitors page: heading, its extra buttons, the report and its
 * quick wins. The five sites, data dates and Refresh now are shown once above the sections (`CmSectionsHeader`).
 */
export async function CmScreen({ id, title, description, screen, children, actions }: {
  id: string; title: string; description: string; screen: string | null; children: (m: Module, canEdit: boolean) => React.ReactNode | Promise<React.ReactNode>;
  /** extra buttons for this report */
  actions?: (m: Module, canEdit: boolean) => React.ReactNode;
}) {
  const { client, user } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const m = await sharedModule(user.id, client.id, client.organizationId);
  if (!m) return (
    <PageSection id={id} title={title} description={description}>
      <p className="text-sm text-muted">No competitor data is available for this report.</p>
    </PageSection>
  );
  const extra = actions?.(m, canEdit);
  return (
    <PageSection id={id} title={title} description={description}>
      {extra && <div className="-mt-2 mb-4 flex flex-wrap items-center justify-end gap-2 print:hidden">{extra}</div>}
      <SourceScope src="dfs">
        {await children(m, canEdit)}
        {screen && <ReportTasks model={m} title={title} screen={screen} />}
      </SourceScope>
    </PageSection>
  );
}

function ReportTasks({ model, title, screen }: { model: Module; title: string; screen: string }) {
  const wins = model.wins.filter((w) => w.screen.includes(screen) || screen === "overview").map((w, i) => ({ ...w, rank: i + 1 }));
  return <ScreenTasks screen={title} wins={wins} unit="visits/mo (est.)" href="/competitors#quick-wins" />;
}

async function RankingsTasks() {
  const { client, user } = await getSession();
  if (!client) return null;
  const model = await sharedModule(user.id, client.id, client.organizationId);
  return model && <ReportTasks model={model} title="Rankings" screen="rankings" />;
}

export function RankingsRecommendations() {
  return <Suspense fallback={null}><RankingsTasks /></Suspense>;
}

/** Above the reports: the sites compared, market, data dates and Refresh now (once for all of them). */
export async function CmSectionsHeader() {
  const { client, user } = await getSession();
  if (!client) return null;
  const m = await sharedModule(user.id, client.id, client.organizationId);
  if (!m) return null; // the overview above already explains what is missing
  const canEdit = ["owner", "admin"].includes(client.role);
  return (
    <div id="reports" className="mt-12 scroll-mt-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">All competitor reports</h2>
          <p className="mt-0.5 text-sm text-secondary">Every report below reads the same stored DataForSEO data. Use the sidebar to jump to one.</p>
        </div>
        {canEdit && <div className="print:hidden"><RefreshNow action={refreshModuleNow} estimate={moduleEstimate(m.sites.length)} /></div>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {m.sites.map((s) => <span key={s.domain} className="inline-flex items-center rounded-md border border-border bg-surface px-2 py-1 font-medium"><Dot color={s.color} />{s.name}{s.own ? " (you)" : ""}</span>)}
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary">{marketLabel(m.target.location_code)} · {m.target.language_code}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary" title="DataForSEO data is collected on a schedule and stored; these screens read the stored copy. Nothing here is live.">Rankings checked {short(m.lastCheck)} · links {short(m.fetched.cm_rd)} · history {short(m.fetched.cm_hist)}</span>
      </div>
    </div>
  );
}
