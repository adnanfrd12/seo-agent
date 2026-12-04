import { notFound } from "next/navigation";
import { ReportView } from "@/components/rank-tracker/report-view";
import { getSession } from "@/lib/analytics/client-context";
import { loadDetail } from "@/lib/rank-tracker/load";
import { createClient } from "@/lib/supabase/server";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client } = await getSession();
  if (!client) return null;
  const d = await loadDetail(await createClient(), client.id, id);
  if (!d) notFound();
  return <ReportView d={d} canEdit={["owner", "admin"].includes(client.role)} />;
}
