import { TabHeader } from "@/components/dashboard/tab-header";
import { ScanList } from "@/components/rank-tracker/scan-list";
import { getSession } from "@/lib/analytics/client-context";
import { loadList } from "@/lib/rank-tracker/load";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120; // a Local Brand Manager sync step waits on slow API pages

export default async function RankTrackerPage() {
  const { client } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const { ready, scans, groups } = await loadList(await createClient(), client.id);
  return (
    <>
      <TabHeader source={null} eyebrow="SEO Research" title="GMB Rank Tracker"
        description="Where the business ranks on Google Maps, the Local Pack and the Local Finder from every point of a grid around it, run by run."
        guide={[
          { term: "Maps avg (AGR)", text: "Average Google Maps position at the grid points where the business shows in the top 20, averaged over the keywords. Lower is better. Calculated from DataForSEO results." },
          { term: "ATGR", text: "Average over every point, counting a point where the business isn't in the top 20 as 21." },
          { term: "SoLV (share of local voice)", text: "The share of grid points where the business is in the top 3." },
          { term: "In the pack", text: "Local Pack list: the share of points where the business is one of the three businesses on the Google Search results page." },
          { term: "Sources", text: "Rankings: DataForSEO SERP API (Google Maps, Google Search local pack, Local Finder). Business details and the map: Google Maps Platform. Averages and shares are calculated here." },
        ]} />
      <ScanList scans={scans} groups={groups} canEdit={canEdit} ready={ready} />
    </>
  );
}
