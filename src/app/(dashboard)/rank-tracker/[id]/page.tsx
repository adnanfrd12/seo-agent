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
  const [d, names] = await Promise.all([
    loadDetail(db, client.id, id),
    db.from("rt_scans").select("id, name").eq("client_id", client.id).order("name").limit(500),
  ]);
  if (!d) notFound();
  return <ScanView d={d} canEdit={["owner", "admin"].includes(client.role)} apiKey={await mapsKey(client.id)} scans={names.data ?? []} />;
}
