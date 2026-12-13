import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { TabHeader } from "@/components/dashboard/tab-header";
import { LocationsTable } from "@/components/gbp/locations-table";
import { getSession } from "@/lib/analytics/client-context";
import { first, type SearchParams } from "@/lib/analytics/url";
import { loadLocations } from "@/lib/google/gbp-locations";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

/**
 * The open client's Business Profile locations (the ones picked for it first; "Show not tracked" adds the rest of its
 * connected account). "All clients" lists every location the user can open, as before.
 */
export default async function LocationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { client } = await getSession();
  if (!client) return null;
  const all = first((await searchParams).scope) === "all";
  const every = await loadLocations(await createClient());
  const mine = every.filter((r) => r.clientId === client.id);
  const rows = all ? every : mine;
  const canEdit = ["owner", "admin"].includes(client.role);
  const tab = (on: boolean) => cn("rounded-md px-3 py-1 text-sm", on ? "bg-accent-soft font-medium text-accent" : "text-secondary hover:bg-surface-muted");
  return (
    <>
      <TabHeader source="gbp" title="Locations"
        description={all
          ? `Every Google Business Profile location you can open, across all clients · ${every.length} location${every.length === 1 ? "" : "s"}.`
          : `${client.name}'s Google Business Profile locations. Track the ones that belong to this client once; the others stay hidden (nothing is deleted).`} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href="/business-profile" className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-foreground"><ArrowLeft className="size-4" />Business Profile overview</Link>
        <nav aria-label="Which locations" className="inline-flex rounded-lg border border-border p-0.5">
          <Link href="/business-profile/locations" aria-current={!all ? "page" : undefined} className={tab(!all)}>{client.name} ({mine.filter((r) => r.tracked).length})</Link>
          <Link href="/business-profile/locations?scope=all" aria-current={all ? "page" : undefined} className={tab(all)}>All clients ({every.length})</Link>
        </nav>
      </div>
      <LocationsTable key={all ? "all" : "mine"} canEdit={canEdit} showClient={all} rows={rows.map((r) => ({
        id: r.id, clientName: r.clientName, name: r.name, address: r.address, state: r.state, category: r.category, categories: r.categories,
        tags: r.tags, accounts: r.accounts, enabled: r.enabled, verified: r.verified, tracked: r.tracked, keywords: r.keywords, mine: r.clientId === client.id,
      }))} />
    </>
  );
}
