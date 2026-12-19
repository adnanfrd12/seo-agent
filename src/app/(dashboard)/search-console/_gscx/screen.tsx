import { cache } from "react";
import Link from "next/link";
import { AiScreenTools } from "@/components/aiqw/screen-tools";
import { screenForPath } from "@/lib/aiqw/screens";
import { PageSection } from "@/components/dashboard/page-section";
import { SourceScope } from "@/components/dashboard/source";
import { EmptyState } from "@/components/dashboard/page-header";
import { SyncButton } from "@/components/ga4x/info";
import { getSession } from "@/lib/analytics/client-context";
import { withParams, type SearchParams } from "@/lib/analytics/url";
import { gscPage, TYPES, type GscNeeds, type GscView } from "@/lib/gscx/load";
import { cn } from "@/lib/utils";
import { reimportGscHistory, syncGscxNow } from "../gscx-actions";

export type OkGsc = Extract<GscView, { state: "ok" }>;
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60_000); return m < 2 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const sd = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** One read of the stored Search Console data per request and set of cubes, shared by the sections loaded together. */
const gscShared = cache((sp: SearchParams, needs: string) => gscPage(sp, needs ? (JSON.parse(needs) as GscNeeds) : {}));
/** the header needs the site, period and search types only (the query cube is read for the brand settings) */
const HEADER_NEEDS = JSON.stringify({ cubes: ["q"], wins: false });

/**
 * One Search Console report as a section of the long /search-console page: heading, the report and its AI quick
 * wins. The site, period, search type and Sync now are shown once above the sections (`GscSectionsHeader`).
 */
export async function GscScreen({ sp, path, title, description, needs, children }: {
  sp: SearchParams; path: string; title: string; description: string; types?: boolean;
  /** the cubes / quick wins this screen uses (default: all) */
  needs?: GscNeeds;
  children: (v: OkGsc) => React.ReactNode | Promise<React.ReactNode>;
}) {
  const id = path.split("#")[1] ?? path.split("/").pop() ?? "section";
  const v = await gscShared(sp, needs ? JSON.stringify(needs) : "");
  if (!v || v.state !== "ok") return (
    <PageSection id={id} title={title} description={description}>
      <p className="text-sm text-muted">No Search Console data is available for this report.</p>
    </PageSection>
  );
  return (
    <PageSection id={id} title={title} description={description}>
      <SourceScope src="gsc">{await children(v)}</SourceScope>
      <AiScreenTools screen={screenForPath(`/search-console/${id}`)} />
    </PageSection>
  );
}

/** Above the reports: site, period, sync time, provisional days, search type and Sync now (once for all of them). */
export async function GscSectionsHeader({ sp }: { sp: SearchParams }) {
  const v = await gscShared(sp, HEADER_NEEDS);
  if (!v || v.state === "no_gsc") return null; // the overview above already says Search Console isn't connected
  const { client } = await getSession();
  const canEdit = !!client && ["owner", "admin"].includes(client.role);
  if (v.state !== "ok") {
    return (
      <div className="mt-12">
        <EmptyState title={v.state === "not_connected" ? "The Search Console connection needs attention" : "Search Console couldn't be read"}
          body={v.state === "not_connected" ? `${v.property ?? "The site"} is selected but its Google connection isn't active. Reconnect Search Console on the Integrations page.`
            : `${v.message} Try Sync now in a few minutes; if it keeps failing, reconnect Search Console on the Integrations page.`}
          action={{ href: "/integrations", label: "Open Integrations" }} />
      </div>
    );
  }
  const { g, period } = v;
  const provisional = g.meta.provisionalFrom && period.end >= g.meta.provisionalFrom;
  const path = "/search-console#reports";
  return (
    <div id="reports" className="mt-12 scroll-mt-4 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">All Search Console reports</h2>
          <p className="mt-0.5 text-sm text-secondary">Every report below reads the same synced copy of your Search Console data. Use the sidebar to jump to one.</p>
        </div>
        {canEdit && <div className="flex flex-wrap items-center gap-2"><SyncButton action={reimportGscHistory} label="Re-import history" busy="Queuing…" quiet confirm="Read all 16 months of Search Console history again? It runs in the background and costs nothing." /><SyncButton action={syncGscxNow} busy="Reading Search Console…" /></div>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-md border border-border bg-surface px-2 py-1 font-medium">{g.meta.site.replace(/^sc-domain:/, "")}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary">{sd(period.start)} – {sd(period.end)} vs {sd(period.pstart)} – {sd(period.pend)}</span>
        <span className="rounded-md border border-border bg-surface px-2 py-1 text-secondary" title="Search Console data is 2–3 days behind; it is never live.">Synced {ago(g.meta.fetchedAt)} · latest day {sd(g.meta.end)}</span>
        {provisional && <span className="rounded-md bg-warn-soft px-2 py-1 text-warn" title="The newest 2–3 days can still change.">Includes provisional days (from {sd(g.meta.provisionalFrom!)})</span>}
        <span className="inline-flex overflow-hidden rounded-md border border-border" role="group" aria-label="Search type">
          {TYPES.map(([k, l]) => {
            const has = g.meta.types.includes(k);
            return <Link key={k} href={withParams(path, sp, { type: k === "web" ? null : k })} scroll={false} aria-current={g.type === k ? "true" : undefined} title={has ? undefined : `No ${l} results for this site in the last 16 months`}
              className={cn("px-2 py-1", g.type === k ? "bg-foreground text-background" : has ? "bg-surface text-secondary hover:bg-surface-muted" : "bg-surface text-faint")}>{l}</Link>;
          })}
        </span>
      </div>
      {Object.keys(g.meta.errors).length > 0 && <p className="mt-3 rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-warn">Some Search Console reports failed on the last sync: {Object.entries(g.meta.errors).map(([k, e]) => `${k} (${e.slice(0, 90)})`).join("; ")}.</p>}
    </div>
  );
}
