import type { Metadata } from "next";
import { Aiv } from "@/components/aiv/ui";
import { PageHeader } from "@/components/dashboard/page-header";
import { BeforeAfter, type Note } from "@/components/before-after/before-after";
import { getSession } from "@/lib/analytics/client-context";
import { addDays, readIncidents, type GoogleUpdate } from "@/lib/before-after/compare";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Before / after" };

/** Google's own list of ranking updates, read once a day */
async function googleUpdates(): Promise<GoogleUpdate[]> {
  try {
    const r = await fetch("https://status.search.google.com/incidents.json", { next: { revalidate: 86400 } });
    return r.ok ? readIncidents(await r.json()) : [];
  } catch { return []; }
}

export default async function Page() {
  const { client } = await getSession();
  if (!client) return <PageHeader title="Before / after" description="Pick a client first." />;
  const admin = createAdminClient();
  const [{ data: notes }, { data: last }, updates] = await Promise.all([
    admin.from("gsc_change_notes").select("id, day, title, page").eq("client_id", client.id).order("day", { ascending: false }).limit(200),
    admin.from("gsc_query_metrics").select("metric_date").eq("client_id", client.id).order("metric_date", { ascending: false }).limit(1).maybeSingle(),
    googleUpdates(),
  ]);
  const lastDay = (last?.metric_date as string | undefined) ?? null;
  const { data: pages } = lastDay ? await admin.rpc("gsc_top_pages", { p_client: client.id, p_resources: null, p_since: addDays(lastDay, -90) }) : { data: [] };
  return (
    <>
      <PageHeader title="Before / after" description="Did a change help or hurt? Pick the day you changed something, or a Google update, and see how every search moved in the days before against the days after. Read from your Search Console data, so it costs nothing." />
      <Aiv>
        {lastDay
          ? <BeforeAfter notes={(notes ?? []) as Note[]} updates={updates} pages={((pages ?? []) as { page: string }[]).map((p) => p.page)} lastDay={lastDay} canEdit={["owner", "admin"].includes(client.role)} />
          : <div className="aiv-card"><div className="aiv-state"><b>No Search Console data yet</b><span>Connect Search Console on the Integrations page. The comparison works as soon as the first sync is in.</span></div></div>}
      </Aiv>
    </>
  );
}
