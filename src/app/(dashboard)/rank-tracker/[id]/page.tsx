import { notFound } from "next/navigation";
import { ScanView } from "@/components/rank-tracker/scan-view";
import { getSession } from "@/lib/analytics/client-context";
import { mapsKey } from "@/lib/google/places";
import { loadDetail } from "@/lib/rank-tracker/load";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 120; // a Local Brand Manager sync step waits on slow API pages

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client } = await getSession();
  if (!client) return null;
  const db = await createClient();
  // everything at once; only the latest run of each keyword arrives with its grid, the screen fetches the older runs after it shows
  const [d, names, apiKey, org] = await Promise.all([
    loadDetail(db, client.id, id, { lite: true }),
    db.from("rt_scans").select("id, name").eq("client_id", client.id).order("name").limit(500),
    mapsKey(client.id),
    // the platform administrators' switch: may this organization change run dates?
    createAdminClient().from("organizations").select("allow_run_dates").eq("id", client.organizationId).maybeSingle(),
  ]);
  if (!d) notFound();
  return <ScanView d={d} canEdit={["owner", "admin"].includes(client.role)} apiKey={apiKey} scans={names.data ?? []} allowRunDates={!org.error && !!org.data?.allow_run_dates} />;
}
