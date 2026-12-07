import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { TabHeader } from "@/components/dashboard/tab-header";
import { LocationsTable } from "@/components/gbp/locations-table";
import { getSession } from "@/lib/analytics/client-context";
import { loadLocations } from "@/lib/google/gbp-locations";
import { createClient } from "@/lib/supabase/server";

/** Every Business Profile location the user can open (all clients of the organization), searchable and filterable. */
export default async function LocationsPage() {
  const { client } = await getSession();
  if (!client) return null;
  const rows = await loadLocations(await createClient());
  return (
    <>
      <TabHeader source="gbp" title="Locations"
        description={`Every Google Business Profile location you can open · ${rows.length} location${rows.length === 1 ? "" : "s"}. Open one for its statistics, posts, search impressions, reviews, media and geogrids.`} />
      <Link href="/business-profile" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-foreground"><ArrowLeft className="size-4" />Business Profile overview</Link>
      <LocationsTable rows={rows.map((r) => ({
        id: r.id, clientName: r.clientName, name: r.name, address: r.address, state: r.state, category: r.category, categories: r.categories,
        tags: r.tags, accounts: r.accounts, enabled: r.enabled, verified: r.verified, tracked: r.tracked, keywords: r.keywords,
      }))} />
    </>
  );
}
