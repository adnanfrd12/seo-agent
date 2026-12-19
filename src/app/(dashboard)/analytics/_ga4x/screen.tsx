import { cache } from "react";
import Link from "next/link";
import { AiScreenTools } from "@/components/aiqw/screen-tools";
import { screenForPath } from "@/lib/aiqw/screens";
import { PageSection } from "@/components/dashboard/page-section";
import { SourceScope } from "@/components/dashboard/source";
import { EmptyState } from "@/components/dashboard/page-header";
import { FilterSelect } from "@/components/dashboard/filter-select";
import { SyncButton } from "@/components/ga4x/info";
import { getSession } from "@/lib/analytics/client-context";
import { withParams, type SearchParams } from "@/lib/analytics/url";
import { ga4xPage, type Ga4xView } from "@/lib/ga4x/load";
import { shortDate } from "@/lib/ga4x/model";
import { cn } from "@/lib/utils";
import { reimportGa4History, syncGa4xNow } from "../ga4x-actions";

export type OkView = Extract<Ga4xView, { state: "ok" }>;

const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60_000); return m < 2 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };

/** One read of the stored GA4 data per request (with or without user counts), shared by the sections loaded together. */
const gaShared = cache((sp: SearchParams, users: boolean) => ga4xPage(sp, { users }));

/**
 * One GA4 leads report as a section of the long /analytics page: heading, the report and its AI quick wins. The
 * property, period, leads switch and Sync now are shown once above the sections (`Ga4SectionsHeader`).
 */
export async function Ga4xScreen({ sp, path, title, description, users, children }: {
  sp: SearchParams; path: string; title: string; description: string; users?: boolean;
  children: (v: OkView) => React.ReactNode | Promise<React.ReactNode>;
}) {
  const id = path.split("#")[1] ?? path.split("/").pop() ?? "section";
  const v = await gaShared(sp, !!users);
  if (!v || v.state !== "ok") return (
    <PageSection id={id} title={title} description={description}>
      <p className="text-sm text-muted">No Google Analytics data is available for this report.</p>
    </PageSection>
  );
  return (
    <PageSection id={id} title={title} description={description}>
      {users && v.g.users?.error && <p className="mb-4 rounded-lg bg-negative-soft px-3 py-2 text-xs text-negative" title={v.g.users.error}>User counts couldn&apos;t be read.</p>}
      <SourceScope src="ga4">{await children(v)}</SourceScope>
      <AiScreenTools screen={screenForPath(`/analytics/${id}`)} />
    </PageSection>
  );
}

/** Above the reports: property, period, sync time, the qualified / all leads switch and Sync now (once for all). */
export async function Ga4SectionsHeader({ sp }: { sp: SearchParams }) {
  const v = await gaShared(sp, false);
  if (!v || v.state === "no_ga4") return null; // the overview above already says GA4 isn't connected
  const { client } = await getSession();
  const canEdit = !!client && ["owner", "admin"].includes(client.role);
  if (v.state !== "ok") {
    return (
      <div className="mt-12">
        <EmptyState title={v.state === "not_connected" ? "The GA4 connection needs attention" : "GA4 couldn't be read"}
          body={v.state === "not_connected" ? `${v.property ?? "The property"} is selected but its Google connection isn't active. Reconnect Google Analytics on the Integrations page.`
            : `${v.message} Try Sync now in a few minutes; if it keeps failing, reconnect Google Analytics on the Integrations page.`}
          action={{ href: "/integrations", label: "Open Integrations" }} />
      </div>
    );
  }
  const { g, period, qualified } = v;
  const path = "/analytics#reports";
  const props = v.propertyChoices.length > 1 ? [{ value: "", label: "Best match" }, ...v.propertyChoices.map((c) => ({ value: c.id, label: c.name }))] : null;
  return (
    <div id="reports" className="mt-12 scroll-mt-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">All GA4 lead reports</h2>
          <p className="mt-0.5 text-sm text-secondary">Every report below reads the same synced copy of your GA4 data. Use the sidebar to jump to one.</p>
        </div>
        {canEdit && <div className="flex flex-wrap items-center gap-2"><SyncButton action={reimportGa4History} label="Re-import history" busy="Queuing…" quiet confirm="Read all Google Analytics history again? It runs in the background and costs nothing." /><SyncButton action={syncGa4xNow} /></div>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md border border-border bg-surface px-2 py-1 font-medium">{g.meta.propertyName ?? "GA4 property"}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary">{shortDate(period.start)} – {shortDate(period.end)} vs {shortDate(period.pstart)} – {shortDate(period.pend)}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary" title={`Stored ${g.meta.start} to ${g.meta.end}`}>Synced {ago(g.meta.fetchedAt)} · data to {shortDate(g.meta.end)}</span>
        <span className="inline-flex overflow-hidden rounded-md border border-border" role="group" aria-label="Which leads to count">
          <Link href={withParams(path, sp, { leads: null })} scroll={false} aria-current={qualified ? "true" : undefined} className={cn("px-2 py-1", qualified ? "bg-foreground text-background" : "bg-surface text-secondary hover:bg-surface-muted")} title="Leads from bot-like traffic (day × country × browser slices with many visits and almost no engagement) are left out. Visit counts are always GA4’s own.">Qualified leads</Link>
          <Link href={withParams(path, sp, { leads: "all" })} scroll={false} aria-current={!qualified ? "true" : undefined} className={cn("px-2 py-1", !qualified ? "bg-foreground text-background" : "bg-surface text-secondary hover:bg-surface-muted")}>All leads</Link>
        </span>
        {g.botSlices.size > 0 && <span className="rounded-md bg-warn-soft px-2 py-1 text-warn" title="Visit counts always match GA4.">{g.botSlices.size} bot-like slice{g.botSlices.size > 1 ? "s" : ""}: their leads {qualified ? "left out" : "counted"}</span>}
        {props && <div className="ml-auto"><FilterSelect label="Property" name="property" value={typeof sp.property === "string" ? sp.property : ""} options={props} path={path} sp={sp} /></div>}
      </div>
      {Object.keys(g.meta.errors).length > 0 && (
        <p className="mt-3 rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-warn">Some GA4 reports failed on the last sync and show as empty: {Object.entries(g.meta.errors).map(([k, e]) => `${k} (${e.slice(0, 90)})`).join("; ")}.</p>
      )}
    </div>
  );
}
