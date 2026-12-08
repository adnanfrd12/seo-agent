import { notFound } from "next/navigation";
import { ScanView } from "@/components/rank-tracker/scan-view";
import { getSession } from "@/lib/analytics/client-context";
import { mapsKey } from "@/lib/google/places";
import { loadDetail } from "@/lib/rank-tracker/load";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120; // a Local Brand Manager sync step waits on slow API pages

export default async function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client } = await getSession();
  if (!client) return null;
  const db = await createClient();
  // everything at once; only the latest run of each keyword arrives with its grid, the screen fetches the older runs after it shows
  const [d, names, apiKey] = await Promise.all([
    loadDetail(db, client.id, id, { lite: true }),
    db.from("rt_scans").select("id, name").eq("client_id", client.id).order("name").limit(500),
    mapsKey(client.id),
  ]);
  if (!d) notFound();
  return <ScanView d={d} canEdit={["owner", "admin"].includes(client.role)} apiKey={apiKey} scans={names.data ?? []} />;
}
