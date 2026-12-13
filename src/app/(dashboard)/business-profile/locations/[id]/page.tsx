import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown, ExternalLink, Globe, Image as ImageIcon, LayoutGrid, MapPin, MessageSquareText, Phone, Star } from "lucide-react";
import { ShareDonut } from "@/components/charts/analytics-charts";
import { MetricTrend } from "@/components/charts/metric-trend";
import type { TrendPoint } from "@/components/charts/trend-chart";
import { SourceNote, SourceScope } from "@/components/dashboard/source";
import { BusinessInfo } from "@/components/gbp/business-info";
import { KeywordTrends, type KeywordTrendRow } from "@/components/gbp/keyword-trends";
import { CopyValue, SyncLocation } from "@/components/gbp/location-bits";
import { MediaGrid } from "@/components/gbp/media-grid";
import { GbpPerformancePanel } from "@/components/gbp/performance-panel";
import { GbpPostsTable } from "@/components/gbp/posts-table";
import { ReviewsPanel, type ReviewItem } from "@/components/gbp/reviews-panel";
import { getSession } from "@/lib/analytics/client-context";
import { fmtInt } from "@/lib/analytics/format";
import { resolveRange, shiftDays } from "@/lib/analytics/range";
import { first, type SearchParams } from "@/lib/analytics/url";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { loadLocation } from "@/lib/google/gbp-locations";
import { loadAreaIndex, loadGbpPosts, postImage, postTitle, safeUrl } from "@/lib/google/gbp-posts-view";
import { replyStatus } from "@/lib/google/gbp-reply";
import { allRows, bizInfo, derived, effectiveResources, keywordTrends, loadDaily, perfDays, type DayTotals, type GbpResource } from "@/lib/google/gbp-view";
import { estimateCost, loadVolumes, normKw, staleKeywords } from "@/lib/google/keyword-volume";
import { createClient } from "@/lib/supabase/server";
import { siteDomain } from "@/lib/technical/security";
import { cn } from "@/lib/utils";
import { LbmSections } from "../../lbm-sections";

export const maxDuration = 60;

const TABS = [
  { key: "dashboard", label: "Dashboard" }, { key: "posts", label: "Posts" }, { key: "keywords", label: "Search impressions" },
  { key: "reviews", label: "Reviews" }, { key: "media", label: "Media" }, { key: "geogrids", label: "Geogrids" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const card = "rounded-[10px] border border-border bg-surface p-4";
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const fmtDay = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const pct = (cur: number, prev: number) => (prev > 0 ? (cur - prev) / prev : null);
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

/** Current against previous, side by side, for each customer action (grouped bars). */
function ContactBars({ items }: { items: { label: string; cur: number; prev: number; tone: string }[] }) {
  const max = Math.max(1, ...items.flatMap((i) => [i.cur, i.prev]));
  return (
    <div>
      <div className="flex h-56 items-end justify-around gap-6 border-b border-border px-2">
        {items.map((i) => (
          <div key={i.label} className="flex h-full flex-1 items-end justify-center gap-2">
            {[{ v: i.cur, soft: false, k: "This period" }, { v: i.prev, soft: true, k: "Previous period" }].map((b) => (
              <div key={b.k} className="flex h-full w-10 flex-col justify-end" title={`${i.label}, ${b.k.toLowerCase()}: ${fmtInt(b.v)}`}>
                <span className="mb-1 text-center text-[11px] tabular-nums text-secondary">{fmtInt(b.v)}</span>
                <span className={cn("block rounded-t-md", i.tone, b.soft && "opacity-35")} style={{ height: `${(b.v / max) * 100}%`, minHeight: b.v ? 3 : 0 }} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-around gap-6 text-center text-xs text-secondary">{items.map((i) => <span key={i.label} className="flex-1">{i.label}</span>)}</div>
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
  const tab: Tab = (TABS.find((t) => t.key === first(sp.tab))?.key ?? "dashboard") as Tab;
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
  const tabHref = (k: Tab) => {
    const q = new URLSearchParams();
    for (const key of ["range", "start", "end", "compare"]) { const v = first(sp[key]); if (v) q.set(key, v); }
    if (k !== "dashboard") q.set("tab", k);
    const s = q.toString();
    return `/business-profile/locations/${id}${s ? `?${s}` : ""}`;
  };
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
      <nav aria-label="Location sections" className="mt-4 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <Link key={t.key} href={tabHref(t.key)} aria-current={tab === t.key ? "page" : undefined}
            className={cn("whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === t.key ? "border-accent font-medium text-accent" : "border-transparent text-secondary hover:text-foreground")}>{t.label}</Link>
        ))}
      </nav>
    </>
  );

  if (!ids.length) {
    return <>{header}<p className="mt-6 rounded-lg bg-surface-muted p-4 text-sm text-secondary">This location isn&apos;t synced yet: select it in Integrations → Google Business Profile, then sync.</p></>;
  }

  /* ------------------------------------------------------------ shared loads per tab */
  const loadReviews = () => allRows<Review>((a, b) => supabase.from("gbp_reviews").select("id, resource_id, rating, text, reviewer_name, reviewer_photo_url, reply_text, replied_at, reply_state, reviewed_at, source")
    .in("resource_id", ids).order("reviewed_at", { ascending: false, nullsFirst: false }).range(a, b) as unknown as PromiseLike<{ data: Review[] | null; error: unknown }>, 10000);
  const reviewItems = (rv: Review[]): ReviewItem[] => rv.map((x) => ({
    id: x.id, rating: x.rating, text: x.text, reviewer: x.reviewer_name, photo: x.reviewer_photo_url, reply: x.reply_text, repliedAt: x.replied_at,
    replyState: x.reply_state ?? null, reviewedAt: x.reviewed_at, location: null,
  }));

  let body: React.ReactNode = null;

  if (tab === "dashboard") {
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
      { k: "impressions_maps", label: "Map impressions", icon: MapPin },
      { k: "impressions_search", label: "Search impressions", icon: Globe },
      { k: "website_clicks", label: "Website clicks", icon: Globe },
      { k: "direction_requests", label: "Direction requests", icon: MapPin },
      { k: "call_clicks", label: "Call clicks", icon: Phone },
    ].map((m) => ({ ...m, cur: total(daily, m.k), prev: total(prevDaily, m.k) }));
    const surf = (m: Map<string, DayTotals>) => [
      { label: "Desktop Maps", value: total(m, "impressions_desktop_maps") }, { label: "Mobile Maps", value: total(m, "impressions_mobile_maps") },
      { label: "Desktop Search", value: total(m, "impressions_desktop_search") }, { label: "Mobile Search", value: total(m, "impressions_mobile_search") },
    ];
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
                {kpis.map((m) => {
                  const c = pct(m.cur, m.prev);
                  const Icon = m.icon;
                  return (
                    <div key={m.k} className={cn(card, "border-l-4", c == null ? "border-l-border-strong" : c >= 0 ? "border-l-positive" : "border-l-negative")}>
                      <p className="flex items-center justify-between text-xs font-medium text-secondary">{m.label}<Icon className="size-3.5 text-muted" aria-hidden /></p>
                      <p className="mt-1 flex items-baseline gap-2">
                        <span className="text-[26px] font-semibold tabular-nums tracking-[-0.02em]">{fmtInt(m.cur)}</span>
                        {c != null && <span className={cn("text-xs font-medium", c >= 0 ? "text-positive" : "text-negative")}>{c >= 0 ? "+" : ""}{Math.round(c * 100)}%</span>}
                      </p>
                      <p className="text-[11px] text-muted">previous {fmtInt(m.prev)}</p>
                    </div>
                  );
                })}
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
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <section className={card} aria-labelledby="contacts-h">
                  <h3 id="contacts-h" className="text-sm font-semibold">Business contacts</h3>
                  <p className="mb-4 text-xs text-muted">How customers interact with your listing · solid = this period, light = previous</p>
                  <ContactBars items={[
                    { label: "Direction requests", cur: kpis[3].cur, prev: kpis[3].prev, tone: "bg-accent" },
                    { label: "Call clicks", cur: kpis[4].cur, prev: kpis[4].prev, tone: "bg-positive" },
                    { label: "Website clicks", cur: kpis[2].cur, prev: kpis[2].prev, tone: "bg-series" },
                  ]} />
                  <p className="mt-3 text-center text-[11px] text-muted">{cmp}</p>
                </section>
                <section className={card} aria-labelledby="find-h">
                  <h3 id="find-h" className="text-sm font-semibold">How customers find your listing</h3>
                  <p className="mb-2 text-xs text-muted">Breakdown by device and surface: previous period, then this period</p>
                  <div className="grid gap-3 2xl:grid-cols-2">
                    <ShareDonut title="Previous period" centerLabel="views" keepOrder items={surf(prevDaily)} />
                    <ShareDonut title="This period" centerLabel="views" keepOrder items={surf(daily)} />
                  </div>
                </section>
              </div>
            </>
          )}
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <section className={card} aria-labelledby="dposts-h">
              <div className="mb-3 flex items-center justify-between"><h3 id="dposts-h" className="text-sm font-semibold">Posts</h3><Link href={tabHref("posts")} className="text-xs font-medium text-accent hover:underline">View all posts ({fmtInt(gp.posts.length)})</Link></div>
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
              <div className="mb-3 flex items-center justify-between"><h3 id="drev-h" className="text-sm font-semibold">Reviews</h3><Link href={tabHref("reviews")} className="text-xs font-medium text-accent hover:underline">View all reviews ({fmtInt(rv.length)})</Link></div>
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
            <div className="mb-3 flex items-center justify-between"><h3 id="dgeo-h" className="flex items-center gap-1.5 text-sm font-semibold"><LayoutGrid className="size-4 text-muted" />Geogrids</h3><Link href={tabHref("geogrids")} className="text-xs font-medium text-accent hover:underline">View all geogrids</Link></div>
            {latest.size ? (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[...latest.values()].slice(0, 18).map((g) => (
                <li key={g.id}><Link href={tabHref("geogrids")} className="flex items-center gap-2 rounded-lg p-1 hover:bg-surface-muted">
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

  if (tab === "posts" || tab === "media") {
    const [gp, areaIdx] = await Promise.all([
      loadGbpPosts(supabase, loc.clientId, ids),
      tab === "posts" ? siteDomain(supabase, loc.clientId).catch(() => null).then((host) => loadAreaIndex(supabase, loc.clientId, host)) : Promise.resolve(null),
    ]);
    if (tab === "posts") {
      body = <div className="mt-5">{gp.posts.length ? <GbpPostsTable posts={gp.posts} idx={areaIdx!} source={gp.source} /> : <p className={cn(card, "text-sm text-muted")}>No posts stored for this location.</p>}</div>;
    } else {
      const media = gp.posts.flatMap((p) => p.media.map((m, i) => ({ key: `${p.id}-${i}`, url: safeUrl(m.url) ?? safeUrl(m.thumbnail), thumb: safeUrl(m.thumbnail) ?? safeUrl(m.url), format: m.format, at: p.postedAt, title: postTitle(p), link: safeUrl(p.searchUrl) })))
        .filter((m) => m.thumb);
      body = (
        <section className={cn(card, "mt-5")} aria-labelledby="media-h">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="media-h" className="text-base font-semibold">Media</h2>
            <span className="text-xs text-muted">{fmtInt(media.length)} photo{media.length === 1 ? "" : "s"} and video{media.length === 1 ? "" : "s"} from this location&apos;s posts</span>
          </div>
          {media.length ? <MediaGrid items={media.map((m) => ({ ...m, thumb: m.thumb!, at: m.at ?? null }))} /> : <p className="text-sm text-muted">No photos stored for this location.</p>}
          <p className="mt-3 text-xs text-muted">The full photo library (owner and customer photos with their views) comes from Google&apos;s Business Profile media API, which needs Google to approve API access for the project; Local Brand Manager&apos;s API doesn&apos;t provide it. Until then this shows the photos attached to posts.</p>
          <SourceNote src={src} />
        </section>
      );
    }
  }

  if (tab === "keywords") {
    const [kwRows, volumes] = await Promise.all([
      allRows<{ month: string; keyword: string; impressions: number | null; impressions_threshold: number | null }>((a, b) =>
        supabase.from("gbp_keyword_metrics").select("month, keyword, impressions, impressions_threshold").in("resource_id", ids).order("month").range(a, b), 50000),
      loadVolumes(supabase, loc.clientId),
    ]);
    const kt = keywordTrends(kwRows);
    const missing = staleKeywords(kt.list.map((k) => k.keyword), volumes);
    const rows: KeywordTrendRow[] = kt.list.map((k) => {
      const v = volumes.get(normKw(k.keyword));
      return { keyword: k.keyword, inPrevious: k.inPrevious, months: k.months.map((m) => (m.impressions == null && m.threshold == null ? null : { v: m.impressions, thr: m.threshold })), volume: v?.volume ?? null, volumeTrend: v?.trend ?? [], hasVolume: Boolean(v) };
    });
    body = (
      <section className={cn(card, "mt-5")} aria-labelledby="kw-h">
        <h2 id="kw-h" className="mb-1 text-base font-semibold">Search impressions</h2>
        <p className="mb-3 text-xs text-muted">The search keywords people used on Google Search and Maps when this location showed up, per month · {fmtInt(kt.list.length)} keywords over {kt.months.length} month{kt.months.length === 1 ? "" : "s"}</p>
        {kt.list.length ? <KeywordTrends months={kt.months} rows={rows} canEdit={canEdit} missing={missing} estimate={estimateCost(missing.length)} volumeAvailable={await dfsConfigured(loc.clientId)} />
          : <p className="text-sm text-muted">No search keywords stored for this location.</p>}
        <SourceNote src={[...src, "dfs"]} />
      </section>
    );
  }

  if (tab === "reviews") {
    const [rv, blocked] = await Promise.all([loadReviews(), replyStatus(loc.clientId)]);
    const rated = rv.filter((x) => x.rating != null);
    const avg = rated.length ? rated.reduce((a, x) => a + (x.rating ?? 0), 0) / rated.length : null;
    const replied = rv.filter((x) => x.reply_text).length;
    body = (
      <section className={cn(card, "mt-5")} aria-labelledby="rv-h">
        <h2 id="rv-h" className="mb-3 text-base font-semibold">Reviews</h2>
        {rv.length ? (
          <>
            <div className="mb-4 grid gap-4 sm:grid-cols-3">
              <div><p className="text-xs font-medium text-muted">Average rating</p><p className="mt-1 flex items-center gap-1 text-[26px] font-semibold">{avg?.toFixed(2) ?? "—"}<Star className="size-5 fill-current text-warn" aria-hidden /></p></div>
              <div><p className="text-xs font-medium text-muted">Total reviews</p><p className="mt-1 text-[26px] font-semibold">{fmtInt(rv.length)}</p></div>
              <div><p className="text-xs font-medium text-muted">Replied</p><p className="mt-1 text-[26px] font-semibold">{fmtInt(replied)}</p><p className="text-xs text-muted">{fmtInt(rv.length - replied)} not replied</p></div>
            </div>
            <ReviewsPanel reviews={reviewItems(rv)} canEdit={canEdit} replyBlocked={own ? blocked : "Switch to this location's client to reply from the dashboard."} />
          </>
        ) : <p className="text-sm text-muted">No reviews stored for this location.</p>}
        <SourceNote src={src} />
      </section>
    );
  }

  if (tab === "geogrids") {
    // Geogrids are the GMB Rank Tracker's scans of this listing (matched by Place ID), plus any Local Brand Manager scans
    const { data: scanData } = r.placeId
      ? await supabase.from("rt_scans").select("id, name, grid_size, unit, radius_m, schedule, created_at").eq("client_id", loc.clientId).eq("business->>place_id", r.placeId).order("created_at", { ascending: false }).limit(200)
      : { data: [] };
    const scans = (scanData ?? []) as { id: string; name: string; grid_size: number; unit: string; radius_m: number; schedule: { freq?: string } | null; created_at: string }[];
    const scanIds = scans.map((x) => x.id);
    const [{ data: kwData }, { data: runData }] = scanIds.length ? await Promise.all([
      supabase.from("rt_keywords").select("scan_id, keyword").in("scan_id", scanIds).limit(5000),
      supabase.from("rt_runs").select("scan_id, status, created_at, finished_at").in("scan_id", scanIds).order("created_at", { ascending: false }).limit(2000),
    ]) : [{ data: [] }, { data: [] }];
    const kwOf = new Map<string, string[]>();
    for (const k of (kwData ?? []) as { scan_id: string; keyword: string }[]) kwOf.set(k.scan_id, [...(kwOf.get(k.scan_id) ?? []), k.keyword]);
    const lastRun = new Map<string, { status: string; at: string }>(), runCount = new Map<string, number>();
    for (const x of (runData ?? []) as { scan_id: string; status: string; created_at: string; finished_at: string | null }[]) {
      runCount.set(x.scan_id, (runCount.get(x.scan_id) ?? 0) + 1);
      if (!lastRun.has(x.scan_id)) lastRun.set(x.scan_id, { status: x.status, at: x.finished_at ?? x.created_at });
    }
    const dist = (m: number, u: string) => (u === "mi" ? `${(m / 1609.344).toFixed(1).replace(/\.0$/, "")} mi` : m >= 1000 ? `${(m / 1000).toFixed(1).replace(/\.0$/, "")} km` : `${Math.round(m)} m`);
    body = (
      <>
        <section className={cn(card, "mt-5")} aria-labelledby="rtg-h">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="rtg-h" className="flex items-center gap-1.5 text-base font-semibold"><LayoutGrid className="size-4 text-muted" />Geogrids</h2>
            {own && <Link href="/rank-tracker/new" className="text-xs font-medium text-accent hover:underline">New scan in GMB Rank Tracker</Link>}
          </div>
          {scans.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-border text-left text-xs text-muted"><th className="py-2 pr-3 font-medium">Scan</th><th className="py-2 pr-3 font-medium">Keywords</th><th className="py-2 pr-3 font-medium">Grid</th><th className="py-2 pr-3 font-medium">Schedule</th><th className="py-2 pr-3 font-medium">Runs</th><th className="py-2 font-medium">Last run</th></tr></thead>
                <tbody>{scans.map((x) => {
                  const kws = kwOf.get(x.id) ?? [], last = lastRun.get(x.id);
                  return (
                    <tr key={x.id} className="border-b border-hairline last:border-0">
                      <td className="py-2 pr-3">{own ? <Link href={`/rank-tracker/${x.id}`} className="font-medium text-accent hover:underline">{x.name}</Link> : <span className="font-medium">{x.name}</span>}</td>
                      <td className="py-2 pr-3 text-secondary" title={kws.join(", ")}>{kws.length ? `${kws.slice(0, 3).join(", ")}${kws.length > 3 ? ` +${kws.length - 3}` : ""}` : "—"}</td>
                      <td className="py-2 pr-3 tabular-nums">{x.grid_size}×{x.grid_size} · {dist(Number(x.radius_m), x.unit)}</td>
                      <td className="py-2 pr-3 capitalize">{x.schedule?.freq ?? "once"}</td>
                      <td className="py-2 pr-3 tabular-nums">{fmtInt(runCount.get(x.id) ?? 0)}</td>
                      <td className="py-2 tabular-nums">{last ? `${fmtDay(last.at.slice(0, 10))} · ${last.status}` : "Not run yet"}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted">No GMB Rank Tracker scans for this listing yet{r.placeId ? "" : " (it has no Place ID to match scans on)"}.{own ? " Create one in the GMB Rank Tracker." : ""}</p>}
          {!own && scans.length > 0 && <p className="mt-2 text-xs text-muted">Switch to this location&apos;s client to open the scans.</p>}
        </section>
        {lbmIds.length > 0 && <SourceScope src="lbm"><LbmSections supabase={supabase} resourceIds={lbmIds} /></SourceScope>}
      </>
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
