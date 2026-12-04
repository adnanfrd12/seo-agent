import { ScanForm } from "@/components/rank-tracker/scan-form";
import { getSession } from "@/lib/analytics/client-context";
import { mapsKey } from "@/lib/google/places";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export default async function NewScanPage() {
  const { client } = await getSession();
  if (!client) return null;
  const { data: groups } = await (await createClient()).from("rt_groups").select("id, name").eq("client_id", client.id).order("name");
  return <ScanForm apiKey={await mapsKey(client.id)} groups={groups ?? []} canEdit={["owner", "admin"].includes(client.role)} />;
}
