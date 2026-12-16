import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown, ExternalLink, Globe, Image as ImageIcon, LayoutGrid, MapPin, MessageSquareText, Phone, Star } from "lucide-react";
import { MetricTrend } from "@/components/charts/metric-trend";
import type { TrendPoint } from "@/components/charts/trend-chart";
import { SourceScope } from "@/components/dashboard/source";
import { BusinessInfo } from "@/components/gbp/business-info";
import { CopyValue, SyncLocation } from "@/components/gbp/location-bits";
import { GbpPerformancePanel } from "@/components/gbp/performance-panel";
import { LocStatCard } from "@/components/gbp/stat-card";
import { getSession } from "@/lib/analytics/client-context";
import { fmtInt } from "@/lib/analytics/format";
import { resolveRange, shiftDays } from "@/lib/analytics/range";
import { first, type SearchParams } from "@/lib/analytics/url";
import { loadLocation } from "@/lib/google/gbp-locations";
import { loadGbpPosts, postImage, postTitle, safeUrl } from "@/lib/google/gbp-posts-view";
import { allRows, bizInfo, derived, effectiveResources, loadDaily, perfDays, type DayTotals, type GbpResource } from "@/lib/google/gbp-view";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const maxDuration = 60;

const card = "rounded-[10px] border border-border bg-surface p-4";
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const fmtDay = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
/** Grid point spacing as LBM shows it: 1000 meters -> "1km", 0.5 miles -> "0.5mi" */
function spacing(d: number, unit: string | null) {
  const u = (unit ?? "").toLowerCase();
  if (u.startsWith("meter")) return d >= 1000 ? `${+(d / 1000).toFixed(2)}km` : `${d}m`;
  if (u.startsWith("kilo")) return `${d}km`;
  if (u.startsWith("mile")) return `${d}mi`;
  return `${d} ${unit ?? ""}`.trim();
}
/** whole hours since a time (server render: the page is dynamic) */
function hoursSince(iso: string) { return Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000)); }
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

type Review = { id: string; resource_id: string; rating: number | null; text: string | null; reviewer_name: string | null; reviewer_photo_url: string | null;
  reply_text: string | null; replied_at: string | null; reply_state?: string | null; reviewed_at: string | null; source?: string | null };
type Geogrid = { id: string; search_term: string; scanned_at: string | null; state: string | null; solv: number | null; atgr: number | null; grid_size: number | null; point_distance: number | null; distance_measure: string | null; ranks: (number | string)[][] | null };

/** Colour of a geogrid point: top 3, 4-10, further down / not found (the dashboard's tokens). */
const cell = (v: number | string) => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return "bg-negative";
  return n <= 3 ? "bg-positive" : n <= 10 ? "bg-warn" : "bg-negative";
};

function MiniGrid({ ranks }: { ranks: (number | string)[][] }) {
  const n = ranks.length;
  return (
    <div className="grid size-12 shrink-0 overflow-hidden rounded-md border border-border" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }} aria-hidden>
      {ranks.flatMap((row, i) => row.map((v, j) => <span key={`${i}-${j}`} className={cell(v)} />))}
    </div>
  );
}

/**
 * One Business Profile location, like its page in Local Brand Manager: the listing (map, Place ID, status, links),
 * its details, and tabs for the statistics dashboard, posts, search impressions, reviews, media and geogrids.
 * Everything is read from what the Google API / Local Brand Manager syncs stored for this location.
 */
export default async function LocationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { client } = await getSession();
  if (!client) return null;
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const supabase = await createClient();
  const loc = await loadLocation(supabase, id);
  if (!loc) notFound();
  const range = resolveRange({ range: first(sp.range), start: first(sp.start), end: first(sp.end) }, client.timezone, client.defaultRangeDays);
  const len = days(range.start, range.end);
  const prevStart = shiftDays(range.start, -len), prevEnd = shiftDays(range.start, -1);
  const own = loc.clientId === client.id;
  const canEdit = own && ["owner", "admin"].includes(client.role);

  // one source per location (Google API once it has fresh data, else Local Brand Manager), as on the overview
  const eff = await effectiveResources(supabase, loc.clientId);
  const mine = eff.effective.filter((r) => r.locationId === loc.locationId);
  const resources: GbpResource[] = mine.length ? mine : eff.all.filter((r) => r.locationId === loc.locationId);
  const ids = resources.map((r) => r.id);
  const lbmIds = eff.all.filter((r) => r.source === "lbm" && r.locationId === loc.locationId).map((r) => r.id);
  const src = [...new Set(resources.map((r) => (r.source === "lbm" ? "lbm" : "gbp")))];

  const r = loc.row, md = loc.metadata, l = loc.lbm ?? {};
  const states = Array.isArray(l.states) ? (l.states as string[]) : [];
  const lat = typeof l.lat === "number" ? l.lat : null, lng = typeof l.lng === "number" ? l.lng : null;
  const mapsUrl = safeUrl(str(l.gmb_url)) ?? safeUrl(str(md.maps_uri));
  const reviewUrl = r.placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(r.placeId)}` : null;
  const website = str(l.website_url) ?? str(md.website);
  const { data: conn } = await supabase.from("integration_connections").select("provider, account_email, last_synced_at").eq("client_id", loc.clientId)
    .in("provider", ["gbp", "lbm"]).eq("status", "connected").order("last_synced_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  const syncedWith = r.accounts[0] ?? (conn as { account_email?: string | null } | null)?.account_email ?? null;
  const lastSync = (conn as { last_synced_at?: string | null } | null)?.last_synced_at ?? null;
  const ago = lastSync ? hoursSince(lastSync) : null;
  // posts, search impressions, reviews, media and geogrids are sections of the Business Profile overview
  const overviewHref = (anchor: string) => `/business-profile?location=${id}#${anchor}`;
  const info = resources[0] ? bizInfo(resources[0]) : null;

  /* ------------------------------------------------------------ header */
  const header = (
    <>
      <Link href="/business-profile/locations" className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-foreground"><ArrowLeft className="size-4" />All locations</Link>
      <section className={cn(card, "flex flex-col gap-4 md:flex-row")} aria-label="Location">
        {lat != null && lng != null ? (
          <iframe title={`Map of ${r.name}`} src={`https://maps.google.com/maps?q=${lat},${lng}&z=13&output=embed`} loading="lazy" referrerPolicy="no-referrer"
            className="h-40 w-full shrink-0 rounded-lg border border-border md:w-56" />
        ) : (
          <div className="grid h-40 w-full shrink-0 place-items-center rounded-lg border border-border bg-surface-muted md:w-56"><MapPin className="size-8 text-muted" aria-hidden /></div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-[-0.02em]">{r.name}</h1>
              {r.address && (mapsUrl ? <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-accent hover:underline">{r.address}</a> : <p className="text-sm text-secondary">{r.address}</p>)}
              {r.clientName && <p className="mt-0.5 text-xs text-muted">Client: {r.clientName}</p>}
            </div>
            <div className="flex flex-col items-end gap-1 text-right">
              {syncedWith && <p className="flex items-center gap-1.5 text-sm text-secondary"><span className="font-semibold text-foreground">G</span>Synced with <span className="font-medium text-accent">{syncedWith}</span></p>}
              <div className="flex items-center gap-2">
                {ago != null && <span className="text-xs text-muted">{ago < 1 ? "under an hour ago" : ago < 48 ? `${ago} hours ago` : `${Math.round(ago / 24)} days ago`}</span>}
                <SyncLocation enabled={canEdit} title={own ? (canEdit ? "Sync this client's Business Profile now (free)" : "Only owners and admins can sync") : "Switch to this location's client to sync it"} />
              </div>
            </div>
          </div>
          <div className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            <div className="min-w-0"><p className="text-xs text-muted">Place ID</p>{r.placeId ? <CopyValue value={r.placeId} label="Place ID" /> : <p>—</p>}</div>
            <div><p className="text-xs text-muted">Status</p>
              <div className="mt-0.5 flex flex-wrap gap-1.5">
                {states.includes("published") && <span className="rounded-full bg-positive-soft px-2 py-0.5 text-[11px] font-medium text-positive">Published</span>}
                {r.verified != null && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", r.verified ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn")}>{r.verified ? "Verified" : "Unverified"}</span>}
                {r.enabled === false && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">Disabled</span>}
                {!states.length && r.verified == null && <span className="text-muted">—</span>}
              </div>
            </div>
            <div><p className="text-xs text-muted">Links</p>
              <div className="mt-0.5 flex flex-wrap gap-3">
                {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-secondary hover:text-foreground"><MapPin className="size-3.5" />Map</a>}
                {reviewUrl && <a href={reviewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-secondary hover:text-foreground"><MessageSquareText className="size-3.5" />Review</a>}
                {website && safeUrl(website.replace(/^http:/, "https:")) && <a href={website.replace(/^http:/, "https:")} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-secondary hover:text-foreground"><Globe className="size-3.5" />Website</a>}
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );

  if (!ids.length) {
    return <>{header}<p className="mt-6 rounded-lg bg-surface-muted p-4 text-sm text-secondary">This location isn&apos;t synced yet: select it in Integrations → Google Business Profile, then sync.</p></>;
  }

  /* ------------------------------------------------------------ shared loads per tab */
  const loadReviews = () => allRows<Review>((a, b) => supabase.from("gbp_reviews").select("id, resource_id, rating, text, reviewer_name, reviewer_photo_url, reply_text, replied_at, reply_state, reviewed_at, source")
    .in("resource_id", ids).order("reviewed_at", { ascending: false, nullsFirst: false }).range(a, b) as unknown as PromiseLike<{ data: Review[] | null; error: unknown }>, 10000);

  let body: React.ReactNode = null;

  {
    const [daily, prevDaily, gp, rv, gg] = await Promise.all([
      loadDaily(supabase, ids, range.start, range.end), loadDaily(supabase, ids, prevStart, prevEnd),
      loadGbpPosts(supabase, loc.clientId, ids), loadReviews(),
      lbmIds.length ? supabase.from("gbp_geogrids").select("id, search_term, scanned_at, state, solv, atgr, grid_size, point_distance, distance_measure, ranks").in("resource_id", lbmIds).order("scanned_at", { ascending: false }).limit(600) : Promise.resolve({ data: [] }),
    ]);
    const lastDay = [...daily.keys()].sort().pop() ?? null;
    const end = lastDay && lastDay < range.end ? lastDay : range.end;
    const dates: string[] = [];
    for (let d = range.start; d <= end && dates.length < 800; d = shiftDays(d, 1)) dates.push(d);
    const val = (t: DayTotals | undefined, k: string) => {
      const dv = derived(t) as Record<string, number>;
      return k in dv ? dv[k] : Number(t?.[k as keyof DayTotals] ?? 0);
    };
    const total = (m: Map<string, DayTotals>, k: string) => [...m.values()].reduce((a, t) => a + val(t, k), 0);
    const series = (k: string): TrendPoint[] => dates.map((d, i) => ({ date: d, value: val(daily.get(d), k), previous: val(prevDaily.get(shiftDays(prevStart, i)), k) }));
    const kpis = [
      { k: "impressions_maps", label: "Map impressions", icon: MapPin, hint: "Times the listing was shown on Google Maps." },
      { k: "impressions_search", label: "Search impressions", icon: Globe, hint: "Times the listing was shown on Google Search." },
      { k: "website_clicks", label: "Website clicks", icon: Globe, hint: "Clicks on the website link of the listing." },
      { k: "direction_requests", label: "Direction requests", icon: MapPin, hint: "Taps on Directions." },
      { k: "call_clicks", label: "Call clicks", icon: Phone, hint: "Taps on the call button. Not the same as completed calls." },
    ].map((m) => ({ ...m, cur: total(daily, m.k), prev: total(prevDaily, m.k) }));
    const posts = gp.posts.slice(0, 3);
    const reviews = rv.slice(0, 3);
    const grids = ((gg.data ?? []) as Geogrid[]);
    const latest = new Map<string, Geogrid>();
    for (const g of grids) if (g.state !== "error" && g.ranks?.length && !latest.has(g.search_term)) latest.set(g.search_term, g);
    const cmp = `${fmtDay(range.start)} - ${fmtDay(end)} vs ${fmtDay(prevStart)} - ${fmtDay(prevEnd)}`;
    const hours = info?.hours ?? [];
    const areas = info?.serviceArea ?? [];

    body = (
      <div className="mt-5 space-y-5">
        <details className={cn(card, "group")}>
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-accent">View location details <ChevronDown className="size-4 transition-transform group-open:rotate-180" /></summary>
          <dl className="mt-4 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-xs text-muted">Categories</dt><dd className="font-medium">{r.categories.join(", ") || "—"}</dd></div>
            <div><dt className="text-xs text-muted">Phone</dt><dd>{str(l.phone_number) ?? str(md.phone) ?? "—"}</dd></div>
            <div><dt className="text-xs text-muted">Store code</dt><dd>{str(l.store_code) ?? info?.storeCode ?? "—"}</dd></div>
            <div><dt className="text-xs text-muted">Time zone (dashboard)</dt><dd>{loc.clientTimezone ?? "—"}</dd></div>
            <div><dt className="text-xs text-muted">Baseline start</dt><dd>{fmtDay(str(l.enabled_at))}</dd></div>
            <div><dt className="text-xs text-muted">Website</dt><dd className="break-all">{website ? <a href={website} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{website}</a> : "—"}</dd></div>
            <div className="sm:col-span-2 lg:col-span-3"><dt className="text-xs text-muted">Description</dt><dd>{str(l.description) ?? info?.description ?? "—"}</dd></div>
            {areas.length > 0 && <div className="sm:col-span-2 lg:col-span-3"><dt className="text-xs text-muted">Service area</dt><dd>{areas.join(", ")}</dd></div>}
            {hours.length > 0 && <div className="sm:col-span-2 lg:col-span-3"><dt className="text-xs text-muted">Opening hours</dt><dd className="flex flex-wrap gap-x-4 gap-y-1">{hours.map((h, i) => <span key={i}>{h.day.charAt(0) + h.day.slice(1, 3).toLowerCase()} {h.open}-{h.close}</span>)}</dd></div>}
          </dl>
        </details>

        <section aria-labelledby="stats-h">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="stats-h" className="text-base font-semibold">Statistics</h2>
            <span className="text-xs text-muted">{cmp} · change the dates in the top bar{lastDay && lastDay < range.end ? ` · Google has reported through ${fmtDay(lastDay)}` : ""}</span>
          </div>
          {daily.size === 0 ? <p className={cn(card, "text-sm text-muted")}>No statistics stored for this location in this period.</p> : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
                {kpis.map((m) => (
                  <LocStatCard key={m.k} label={m.label} icon={m.icon} value={m.cur} previous={m.prev} source={src.join("+")}
                    hint={m.hint} />
                ))}
              </div>
              <div className="mt-4">
                <GbpPerformancePanel daily={perfDays(daily)} prevDaily={perfDays(prevDaily)} start={range.start} end={range.end} compare
                  prevLabel={`${fmtDay(prevStart)} – ${fmtDay(prevEnd)}`} />
              </div>
              <div className="mt-4">
                <MetricTrend title="Location listing stats" options={[
                  { key: "impressions_maps", label: "Map impressions", data: series("impressions_maps") },
                  { key: "impressions_search", label: "Search impressions", data: series("impressions_search") },
                  { key: "impressions", label: "All views", data: series("impressions") },
                ]} />
              </div>
            </>
          )}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <section className={card} aria-labelledby="dposts-h">
              <div className="mb-3 flex items-center justify-between"><h3 id="dposts-h" className="text-sm font-semibold">Posts</h3><Link href={overviewHref("posts")} className="text-xs font-medium text-accent hover:underline">View all posts ({fmtInt(gp.posts.length)})</Link></div>
              {posts.length ? (
                <ul className="space-y-3">{posts.map((p) => {
                  const img = postImage(p);
                  return (
                    <li key={p.id} className="flex gap-3">
                      {img ? <img src={img} alt="" className="size-16 shrink-0 rounded-md border border-border object-cover" /> : <span className="grid size-16 shrink-0 place-items-center rounded-md bg-surface-muted"><ImageIcon className="size-5 text-muted" /></span>}
                      <div className="min-w-0 text-sm"><p className="line-clamp-2">{postTitle(p)}</p><p className="mt-0.5 text-xs text-muted">{fmtDay(p.postedAt)}{p.ctaType ? ` · ${p.ctaType.replace(/_/g, " ").toLowerCase()}` : ""}</p></div>
                    </li>
                  );
                })}</ul>
              ) : <p className="text-sm text-muted">No posts stored for this location.</p>}
            </section>
            <section className={card} aria-labelledby="drev-h">
              <div className="mb-3 flex items-center justify-between"><h3 id="drev-h" className="text-sm font-semibold">Reviews</h3><Link href={overviewHref("reviews")} className="text-xs font-medium text-accent hover:underline">View all reviews ({fmtInt(rv.length)})</Link></div>
              {reviews.length ? (
                <ul className="space-y-3">{reviews.map((x) => (
                  <li key={x.id} className="flex gap-3 text-sm">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent">{(x.reviewer_name ?? "?").charAt(0).toUpperCase()}</span>
                    <div className="min-w-0"><p className="font-medium">{x.reviewer_name ?? "Google user"} <span className="text-xs font-normal text-muted">· {fmtDay(x.reviewed_at)}</span></p>
                      <p className="flex gap-0.5" aria-label={`${x.rating ?? 0} stars`}>{[1, 2, 3, 4, 5].map((s) => <Star key={s} className={cn("size-3.5", s <= (x.rating ?? 0) ? "fill-current text-warn" : "text-border-strong")} aria-hidden />)}</p>
                      {x.text && <p className="mt-0.5 line-clamp-2 text-secondary">{x.text}</p>}</div>
                  </li>
                ))}</ul>
              ) : <p className="text-sm text-muted">No reviews stored for this location.</p>}
            </section>
          </div>
          <section className={card} aria-labelledby="dgeo-h">
            <div className="mb-3 flex items-center justify-between"><h3 id="dgeo-h" className="flex items-center gap-1.5 text-sm font-semibold"><LayoutGrid className="size-4 text-muted" />Geogrids</h3><Link href={overviewHref("geogrids")} className="text-xs font-medium text-accent hover:underline">View all geogrids</Link></div>
            {latest.size ? (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[...latest.values()].slice(0, 18).map((g) => (
                <li key={g.id}><Link href={overviewHref("geogrids")} className="flex items-center gap-2 rounded-lg p-1 hover:bg-surface-muted">
                  <MiniGrid ranks={g.ranks!} />
                  <span className="min-w-0 text-xs"><span className="block truncate font-medium" title={g.search_term}>&quot;{g.search_term}&quot;</span>
                    <span className="text-muted">{g.grid_size ? `${g.grid_size}×${g.grid_size}` : ""}{g.point_distance ? `, ${spacing(g.point_distance, g.distance_measure)}` : ""}</span></span>
                </Link></li>
              ))}</ul>
            ) : <p className="text-sm text-muted">No geogrid scans stored for this location.</p>}
            <p className="mt-3 flex gap-3 text-[11px] text-muted"><span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-positive" />Top 3</span><span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-warn" />4-10</span><span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-negative" />11+ / not found</span></p>
          </section>
        </div>
        {info && <BusinessInfo info={info} />}
      </div>
    );
  }

  return (
    <SourceScope src={src.join("+")}>
      {header}
      {body}
      {mapsUrl && <p className="mt-6 text-xs text-muted"><a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">Open this listing on Google Maps <ExternalLink className="size-3" /></a></p>}
    </SourceScope>
  );
}
