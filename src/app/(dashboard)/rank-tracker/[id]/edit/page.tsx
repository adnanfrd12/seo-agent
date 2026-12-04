import { notFound } from "next/navigation";
import { ScanForm } from "@/components/rank-tracker/scan-form";
import { getSession } from "@/lib/analytics/client-context";
import { mapsKey } from "@/lib/google/places";
import { loadDetail } from "@/lib/rank-tracker/load";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export default async function EditScanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client } = await getSession();
  if (!client) return null;
  const d = await loadDetail(await createClient(), client.id, id);
  if (!d) notFound();
  return <ScanForm apiKey={await mapsKey(client.id)} scan={d.scan} keywords={d.keywords} groups={d.groups} canEdit={["owner", "admin"].includes(client.role)} />;
}
