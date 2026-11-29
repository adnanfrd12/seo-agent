import { TabHeader } from "@/components/dashboard/tab-header";
import { GeoGridWorkspace } from "@/components/geogrid/workspace";
import { getSession } from "@/lib/analytics/client-context";
import { competitorsIn, loadScanPoints, loadScans, loadSchedules } from "@/lib/geogrid/run";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300; // a 13 x 13 scan (169 Google Maps searches) runs in the Pull Scan action

export default async function GeoGridPage() {
  const { client } = await getSession();
  if (!client) return null;
  const canEdit = ["owner", "admin"].includes(client.role);
  const supabase = await createClient();
  const [{ scans, ready, businessName, businessAddress, hasLocation }, schedules, gbpKw, rankKw] = await Promise.all([
    loadScans(supabase, client.id),
    loadSchedules(supabase, client.id),
    supabase.from("gbp_keyword_metrics").select("keyword, impressions").eq("client_id", client.id).order("month", { ascending: false }).order("impressions", { ascending: false, nullsFirst: false }).limit(60),
    supabase.from("rank_keywords").select("keyword").eq("client_id", client.id).limit(40),
  ]);

  // keyword ideas: scanned before, then what people search to find the profile, then tracked keywords
  const suggestions = [...new Set([
    ...scans.map((s) => s.keyword.toLowerCase()),
    ...(gbpKw.data ?? []).map((r) => String(r.keyword).toLowerCase()),
    ...(rankKw.data ?? []).map((r) => String(r.keyword).toLowerCase()),
  ])].filter(Boolean).slice(0, 40);

  // competitors to scan: the businesses seen most in the latest own scan (free, from stored results)
  const latest = scans.find((s) => s.source === "dataforseo" && s.isSelf);
  const pts = latest ? await loadScanPoints(supabase, client.id, latest.id) : null;
  const rivals = pts ? competitorsIn(pts, latest!.size, 12).filter((r) => r.name && r.name !== businessName).map((r) => ({ name: r.name, cid: r.cid })) : [];

  return (
    <>
      <TabHeader source={null} eyebrow="Local SEO" title="Geo-Grid Scans"
        description="Where the business ranks on Google Maps from every point of a grid around it, scan by scan: compare any scans, see the rank change at each point and the trend over time."
        guide={[
          { term: "AGR (average grid rank)", text: "The average Google Maps position at the points where the business shows in the top 20. Lower is better." },
          { term: "ATGR", text: "The average over every point, counting a point where it isn't in the top 20 as 21." },
          { term: "Top-3 coverage", text: "The share of grid points where the business is in the map pack (positions 1-3)." },
          { term: "Share of voice", text: "Weighted visibility over the grid: position 1 counts 100%, position 20 counts 5%, not found 0%." },
          { term: "Sources", text: "DataForSEO scans are run here (Pull Scan or the monthly re-scan). Local Brand Manager scans are imported from LBM." },
        ]} />
      <GeoGridWorkspace scans={scans} schedules={schedules} canEdit={canEdit} ready={ready} hasLocation={hasLocation}
        businessName={businessName} businessAddress={businessAddress} suggestions={suggestions} rivals={rivals} today={new Date().toISOString().slice(0, 10)} />
    </>
  );
}
