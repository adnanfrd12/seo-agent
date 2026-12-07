import { EmptyState } from "@/components/dashboard/page-header";
import { TabHeader } from "@/components/dashboard/tab-header";
import { RefreshNow } from "@/components/competitors/refresh";
import { Dot } from "@/components/competitors/ui";
import { ScreenTasks } from "@/components/ga4x/ui";
import { SourceScope } from "@/components/dashboard/source";
import { getSession } from "@/lib/analytics/client-context";
import { moduleEstimate } from "@/lib/competitors/fetch";
import { loadModule, type Module } from "@/lib/competitors/model";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { loadCompetitors } from "@/lib/dataforseo/competitors";
import { marketLabel } from "@/lib/dataforseo/locations";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { refreshModuleNow } from "../cm-actions";

const short = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "–");

/** The frame of every Competitors screen: title, the five sites with their colours, data dates and Refresh now. */
export async function CmScreen({ title, description, screen, children, actions }: {
  title: string; description: string; screen: string | null; children: (m: Module, canEdit: boolean) => React.ReactNode | Promise<React.ReactNode>;
  /** extra header buttons, left of Refresh now */
  actions?: (m: Module, canEdit: boolean) => React.ReactNode;
}) {
  const { client } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const header = (actions?: React.ReactNode) => <TabHeader source="dfs" eyebrow="Competitors" title={title} description={description} actions={actions} />;
  if (!(await dfsConfigured(client.id))) {
    return <>{header()}<EmptyState title="DataForSEO isn't set up" body="An owner of this organization adds the DataForSEO API login and password in Settings → Integrations." action={{ href: "/integrations", label: "Open Integrations" }} /></>;
  }
  const supabase = await createClient();
  const comp = await loadCompetitors(supabase, client.id);
  const m = await loadModule(supabase, createAdminClient(), client.id, comp);
  if (!m) return <>{header()}<EmptyState title="No website to analyse yet" body="Connect Search Console, Bing or Business Profile so the website can be detected." action={{ href: "/integrations", label: "Open Integrations" }} /></>;
  if (m.sites.length < 2) {
    return <>{header()}<EmptyState title="Set up your competitors first" body="Nothing about competitors is loaded until you choose them. The setup finds the businesses that rank for your own keywords, shows the numbers behind each one, stars the AI's top picks and lets you choose up to 4." action={{ href: "/competitors/setup", label: "Set up competitors" }} /></>;
  }
  const wins = screen ? m.wins.filter((w) => w.screen.includes(screen) || screen === "overview").map((w, i) => ({ ...w, rank: i + 1 })) : [];
  return (
    <>
      {header(actions || canEdit ? <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">{actions?.(m, canEdit)}{canEdit && <RefreshNow action={refreshModuleNow} estimate={moduleEstimate(m.sites.length)} />}</div> : undefined)}
      <div className="-mt-3 mb-5 flex flex-wrap items-center gap-2 text-xs">
        {m.sites.map((s) => <span key={s.domain} className="inline-flex items-center rounded-md border border-border bg-surface px-2 py-1 font-medium"><Dot color={s.color} />{s.name}{s.own ? " (you)" : ""}</span>)}
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary">{marketLabel(m.target.location_code)} · {m.target.language_code}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary" title="DataForSEO data is collected on a schedule and stored; these screens read the stored copy. Nothing here is live.">Rankings checked {short(m.lastCheck)} · links {short(m.fetched.cm_rd)} · history {short(m.fetched.cm_hist)}</span>
      </div>
      <SourceScope src="dfs">
        {await children(m, canEdit)}
        {screen && <ScreenTasks screen={title} wins={wins} unit="visits/mo (est.)" href="/competitors/quick-wins" />}
      </SourceScope>
    </>
  );
}
