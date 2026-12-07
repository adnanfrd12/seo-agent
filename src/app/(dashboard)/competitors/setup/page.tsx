import { EmptyState } from "@/components/dashboard/page-header";
import { TabHeader } from "@/components/dashboard/tab-header";
import { SetupWizard } from "@/components/competitors/setup-wizard";
import { getSession } from "@/lib/analytics/client-context";
import { CLAUDE_EST, loadSetup, MAX_CANDIDATES, MAX_PICKS, MAX_SETUP_KEYWORDS, SERP_EST, TRAFFIC_EST } from "@/lib/competitors/setup";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { COMP_SPECS } from "@/lib/dataforseo/competitors";
import { resolveTarget } from "@/lib/dataforseo/research";
import { createAdminClient } from "@/lib/supabase/admin";

// step 2 runs up to 25 live Google searches and one Claude call
export const maxDuration = 300;

export default async function CompetitorSetupPage() {
  const { client } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const header = <TabHeader source="dfs" eyebrow="Competitors" title="Set up competitors" description="Find your real competitors from your own searches, see the numbers behind each one, and choose the ones to track. Nothing about competitors is loaded until you do." guide={[
    { term: "Your business keywords", text: "Searches you already have data for. The AI keeps the ones a customer would type to find what you sell." },
    { term: "Who ranks", text: `Live Google results (top 20 and the map pack) for up to ${MAX_SETUP_KEYWORDS} keywords, where your business is.` },
    { term: "Possible competitors", text: `Up to ${MAX_CANDIDATES} websites that show up most, with how often and how high. Directories and social sites are left out.` },
    { term: "AI picks", text: `The AI stars the top 3-4 real competitors and says why. You decide; up to ${MAX_PICKS} are tracked.` },
  ]} />;
  const admin = createAdminClient();
  if (!(await dfsConfigured(client.id))) {
    return <>{header}<EmptyState title="DataForSEO isn't set up" body="An owner of this organization adds the DataForSEO API login and password in Settings → Integrations." action={{ href: "/integrations", label: "Open Integrations" }} /></>;
  }
  const target = await resolveTarget(admin, client.id);
  if (!target) return <>{header}<EmptyState title="No website yet" body="Connect Search Console, Bing or Business Profile so the website can be detected." action={{ href: "/integrations", label: "Open Integrations" }} /></>;
  const [state, { data: t }] = await Promise.all([
    loadSetup(admin, client.id),
    admin.from("research_targets").select("competitors, competitors_excluded").eq("client_id", client.id).maybeSingle(),
  ]);
  const excluded = new Set(((t?.competitors_excluded ?? []) as string[]).map((d) => d.toLowerCase()));
  const current = ((t?.competitors ?? []) as string[]).map((d) => d.toLowerCase()).filter((d) => !excluded.has(d));
  const loadPer = COMP_SPECS.domain_overview.est + COMP_SPECS.kw_gap.est + COMP_SPECS.kw_shared.est + COMP_SPECS.comp_pages.est + COMP_SPECS.comp_links.est;
  return (
    <>
      {header}
      <SetupWizard canEdit={canEdit} initial={state} current={current} domain={target.domain.replace(/^www\./, "").toLowerCase()} est={{
        claude: CLAUDE_EST, perKeyword: SERP_EST, discoveryBase: TRAFFIC_EST + CLAUDE_EST,
        loadBase: COMP_SPECS.competitors_auto.est + COMP_SPECS.domain_overview.est, loadPer, maxKeywords: MAX_SETUP_KEYWORDS, maxPicks: MAX_PICKS,
      }} />
    </>
  );
}
