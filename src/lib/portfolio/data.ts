import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pagedRows } from "@/lib/db/paged";
import { shiftDays } from "@/lib/analytics/range";
import { type Base, type ClientSeries, type CompareMode, type SourceId } from "./metrics";

/**
 * All-clients overview: per-day totals of one source for many clients, from the data already stored (no
 * provider calls, free). Only the selected property / site / location of each client counts, as on its own pages.
 *
 * Callers pass only clients the signed-in user can open (getSession().clients); reads use the service role,
 * which skips the per-row access checks that made reading 50+ clients slow.
 */

type Win = { start: string; end: string };

export function windows(start: string, end: string, mode: CompareMode): { cur: Win; prev: Win; days: number } {
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  // year over year: the same calendar dates a year earlier
  // "none" reads no earlier period: the previous window is still worked out but never shown
  const back = (iso: string) => (mode === "year" ? `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`.replace(/-02-29$/, "-02-28") : shiftDays(iso, -days));
  return { cur: { start, end }, prev: { start: back(start), end: mode === "year" ? back(end) : shiftDays(start, -1) }, days };
}

const datesOf = (w: Win) => {
  const out: string[] = [];
  for (let d = w.start; d <= w.end; d = shiftDays(d, 1)) out.push(d);
  return out;
};

/** Runs `fn` over `items`, at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

type DayMap = Map<string, Map<string, Base>>; // client -> date -> base

function add(m: DayMap, client: string, date: string, b: Base) {
  let days = m.get(client);
  if (!days) m.set(client, (days = new Map()));
  const prev = days.get(date);
  if (!prev) { days.set(date, { ...b }); return; }
  for (const [k, v] of Object.entries(b)) prev[k] = (prev[k] ?? 0) + v;
}

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);

/** Selected resources of these clients for a provider (the ids whose rows count) and the clients that have one. */
async function selected(admin: SupabaseClient, ids: string[], provider: string) {
  const { data } = await pagedRows<{ id: string; client_id: string }>((f, t) => admin.from("integration_resources")
    .select("id, client_id").in("client_id", ids).eq("provider", provider).eq("is_selected", true).order("id").range(f, t));
  return { keep: new Set(data.map((r) => r.id)), clients: new Set(data.map((r) => r.client_id)) };
}

/** Rows of a per-resource daily table between two dates, only selected resources. */
async function tableDays(admin: SupabaseClient, keep: Set<string>, table: string, cols: string, from: string, to: string,
  map: (r: Record<string, unknown>) => Base): Promise<DayMap> {
  const out: DayMap = new Map();
  if (!keep.size) return out;
  const { data, error } = await pagedRows<Record<string, unknown>>((f, t) => {
    let q = admin.from(table).select(`client_id, resource_id, metric_date, ${cols}`).in("resource_id", [...keep]).gte("metric_date", from).lte("metric_date", to);
    if (table === "clarity_behavior_metrics") q = q.eq("metric", "Traffic").eq("dimension", "total");
    // the column list is built at run time, so the typed row shape can't be inferred
    return q.order("id").range(f, t) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>;
  }, 200_000);
  if (error) throw new Error(`Couldn't read ${table}`);
  for (const r of data) add(out, String(r.client_id), String(r.metric_date), map(r));
  return out;
}

/** Search Console: the dashboards' own daily RPC per client (web search, selected site). */
async function gscDays(admin: SupabaseClient, withSite: string[], spans: Win[]): Promise<DayMap> {
  const out: DayMap = new Map();
  const jobs = withSite.flatMap((c) => spans.map((w) => ({ c, w })));
  await pool(jobs, 12, async ({ c, w }) => {
    const { data, error } = await admin.rpc("get_analytics_trends", {
      p_client_id: c, p_provider: "gsc", p_start: w.start, p_end: w.end, p_granularity: "day", p_compare: false, p_search_type: "web",
    });
    if (error) return;
    for (const r of ((data as { current?: Record<string, unknown>[] } | null)?.current ?? [])) {
      const impressions = n(r.impressions);
      add(out, c, String(r.date), { clicks: n(r.clicks), impressions, posw: n(r.position) * impressions });
    }
  });
  return out;
}

/** Spans to read: one when the comparison period touches the current one, else two. */
function spansOf(cur: Win, prev: Win): Win[] {
  return shiftDays(prev.end, 1) === cur.start ? [{ start: prev.start, end: cur.end }] : [prev, cur];
}

export async function loadPortfolio(admin: SupabaseClient, clients: { id: string; name: string }[], source: SourceId, start: string, end: string, mode: CompareMode): Promise<{ series: ClientSeries[]; days: number }> {
  const { cur, prev, days } = windows(start, end, mode);
  const ids = clients.map((c) => c.id);
  if (!ids.length) return { series: [], days };
  const spans = spansOf(cur, prev);
  const from = spans[0].start, to = spans[spans.length - 1].end;

  const sel = await selected(admin, ids, source);
  let dm: DayMap;
  if (source === "gsc") dm = await gscDays(admin, [...sel.clients], spans);
  else if (source === "ga4") {
    dm = await tableDays(admin, sel.keep, "ga4_daily_metrics", "sessions, users, engaged_sessions, engagement_seconds, key_events", from, to,
      (r) => ({ sessions: n(r.sessions), users: n(r.users), engaged: n(r.engaged_sessions), seconds: n(r.engagement_seconds), key_events: n(r.key_events) }));
  } else if (source === "gbp") {
    dm = await tableDays(admin, sel.keep, "gbp_daily_metrics",
      "impressions_desktop_maps, impressions_desktop_search, impressions_mobile_maps, impressions_mobile_search, call_clicks, website_clicks, direction_requests", from, to,
      (r) => ({ views: n(r.impressions_desktop_maps) + n(r.impressions_desktop_search) + n(r.impressions_mobile_maps) + n(r.impressions_mobile_search), calls: n(r.call_clicks), website: n(r.website_clicks), directions: n(r.direction_requests) }));
  } else if (source === "bing") {
    dm = await tableDays(admin, sel.keep, "bing_daily_metrics", "clicks, impressions", from, to, (r) => ({ clicks: n(r.clicks), impressions: n(r.impressions) }));
  } else {
    dm = await tableDays(admin, sel.keep, "clarity_behavior_metrics", "tsc:raw->totalSessionCount", from, to, (r) => ({ sessions: n(r.tsc) }));
  }

  const connected = sel.clients;

  const curDates = datesOf(cur), prevDates = datesOf(prev);
  const series: ClientSeries[] = clients.map((c) => {
    const d = dm.get(c.id);
    return {
      id: c.id, name: c.name, connected: connected.has(c.id),
      dates: curDates,
      cur: curDates.map((x) => d?.get(x) ?? null),
      // aligned by position: day i of the comparison period sits under day i of this one
      prev: curDates.map((_, i) => (prevDates[i] ? d?.get(prevDates[i]) ?? null : null)),
    };
  });
  return { series, days };
}
