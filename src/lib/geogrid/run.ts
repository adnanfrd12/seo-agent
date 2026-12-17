import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertBudget, recordSpend } from "@/lib/dataforseo/budget";
import { dfsPost } from "@/lib/dataforseo/client";
import { localIdentity, type Identity } from "@/lib/dataforseo/local";
import { arr, num, obj, str, type Ctx } from "@/lib/dataforseo/research";
import { coordinate, zoomFor } from "@/lib/rank-tracker/shared";
import { estimate, gridPoints, metrics, NOT_FOUND, SCAN_WORKERS, type Ranks, type ScanView } from "./shared";

/**
 * Geo-Grid Scans (server): one Google local search (DataForSEO Local Finder, top 20) per grid point around the client's
 * Business Profile, stored with the top 20 businesses at every point so any of them can be viewed later for free.
 */
export interface TopEntry { title: string; cid: string | null; place_id?: string | null; rank: number; address?: string | null; rating?: number | null; reviews?: number | null }
export interface ScanPoint { row: number; col: number; lat: number; lng: number; rank: number | null; top: TopEntry[] }
export interface Target { name: string; cid: string | null; placeId?: string | null }

const CONCURRENCY = SCAN_WORKERS;
/** stop starting searches after this (the page action and the cron have 300 s) */
const TIME_LIMIT_MS = 230_000;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * Rank of a business in one point's results. A business with a Google ID is matched by that ID only (CID, then Place
 * ID): another location of the same brand is never counted as it. Only a competitor typed by name, with no ID known,
 * is matched by its name.
 */
export function rankIn(top: TopEntry[], t: Target): number | null {
  if (t.cid || t.placeId) {
    const hit = (t.cid ? top.find((e) => e.cid === t.cid) : undefined) ?? (t.placeId ? top.find((e) => e.place_id === t.placeId) : undefined);
    return hit ? hit.rank : null;
  }
  const hit = t.name ? top.find((e) => norm(e.title) === norm(t.name)) : undefined;
  return hit ? hit.rank : null;
}
/** Whether a result is the client's own listing: by its Google IDs only, never by name or website. */
export function isListing(item: Record<string, unknown>, me: { cid: string | null; placeId: string | null }): boolean {
  return !!((me.cid && str(item.cid) === me.cid) || (me.placeId && str(item.place_id) === me.placeId));
}
export function ranksFor(points: ScanPoint[], size: number, t: Target): Ranks {
  const out: Ranks = Array.from({ length: size }, () => Array<number | null>(size).fill(null));
  for (const p of points) out[p.row][p.col] = rankIn(p.top, t);
  return out;
}

export class ScanError extends Error {}

/** The organic local results of a Local Finder / Maps response, in order (sponsored listings left out). */
export function organic(items: Record<string, unknown>[]) {
  return items.filter((x) => (x.type === "local_pack" || x.type === "maps_search") && x.is_paid !== true);
}

/**
 * The address line of a Local Finder result, read from its description
 * ("Sponsored \n766A Industrial Boulevard · (281) 240-6409 \nClosed · Opens 9 AM Mon" -> "766A Industrial Boulevard").
 */
export function addressOf(description: unknown): string | null {
  if (typeof description !== "string") return null;
  const lines = description.split(/\n/).map((l) => l.trim()).filter((l) => l && !/^sponsored$/i.test(l));
  for (const line of lines) {
    if (/^(open|closed|opens|closes|temporarily|permanently|delivery|in-store|curbside|online|onsite)/i.test(line)) continue;
    const parts = line.split(/\s*·\s*/).filter((x) => x && !/^\(?\+?\d[\d\s().-]{6,}$/.test(x) && !/years? in business/i.test(x));
    const addr = parts.find((x) => /\d/.test(x) || /\b(st|rd|ave|blvd|dr|ln|way|hwy|pkwy|ct|suite|boulevard|street|road|avenue|drive|freeway|fwy)\b/i.test(x)) ?? parts[0];
    if (addr) return addr.slice(0, 120);
  }
  return null;
}

/** Runs and stores one scan. `target` null = the client's own Business Profile. */
export async function runScan(ctx: Ctx, input: {
  keyword: string; size: number; radiusMiles: number; target?: Target | null; tag?: string | null; source: "manual" | "monthly"; userId?: string | null; me?: Identity | null;
}): Promise<{ id: string; metrics: ReturnType<typeof metrics>; cost: number }> {
  const me = input.me ?? await localIdentity(ctx.admin, ctx.clientId);
  if (!me || me.lat == null || me.lng == null) throw new ScanError("The business location isn't known: connect Google Business Profile first.");
  const keyword = input.keyword.trim().slice(0, 120);
  if (!keyword) throw new ScanError("Enter a keyword.");
  const self = !input.target;
  if (self && !me.cid && !me.placeId) throw new ScanError("The business's Google listing ID isn't known, so its rank can't be matched exactly. Reconnect Google Business Profile, then scan again.");
  const target: Target = input.target ?? { name: me.name, cid: me.cid, placeId: me.placeId };
  const pts = gridPoints(me.lat, me.lng, input.size, input.radiusMiles);
  // Local Finder takes "latitude,longitude,zoom" (4z-18z): the zoom at which every point's map still reaches the business
  const zoom = zoomFor(pts, { lat: me.lat, lng: me.lng }, "finder");
  await assertBudget(ctx.admin, ctx.clientId, estimate(input.size), ctx.source);

  let cost = 0, failed = 0;
  const points: ScanPoint[] = [];
  const isMe = (i: Record<string, unknown>) => isListing(i, me);
  const started = Date.now();
  let next = 0, skipped = 0;
  // a pool of workers: each takes the next point as soon as its last search returns (Local Finder calls take
  // 5-25 s each, so waiting for whole batches would let the slowest call of each batch set the pace)
  const worker = async () => {
    while (next < pts.length) {
      const p = pts[next++];
      if (Date.now() - started > TIME_LIMIT_MS) { skipped++; continue; }
      let r: Awaited<ReturnType<typeof dfsPost>> | null = null;
      try {
        // Local Finder (Google's full "more places" list) for a searcher standing at the point: always the top 20.
        // (Maps search with a zoom only lists what fits in its map window: 0-5 results per point at 15z.)
        r = await dfsPost(ctx.clientId, "/serp/google/local_finder/live/advanced", { keyword, location_coordinate: coordinate("finder", p.lat, p.lng, zoom), language_code: "en", depth: 20 });
      } catch { failed++; }
      cost += r?.cost ?? 0;
      // organic listings only: sponsored ones (is_paid) take positions in the list but aren't map rankings,
      // so the organic results are numbered 1, 2, 3... on their own (as rank trackers do)
      const items = organic(arr(r?.result?.items));
      const top: TopEntry[] = items.slice(0, 20).map((x, k) => ({
        title: String(x.title ?? ""),
        // the client's own listing is tagged with its CID even when DataForSEO matched it by place id or website
        cid: str(x.cid) ?? (self && isMe(x) ? me.cid : null),
        place_id: str(x.place_id),
        rank: k + 1,
        address: str(x.address) ?? addressOf(x.description),
        rating: num(obj(x.rating).value),
        reviews: num(obj(x.rating).votes_count),
      }));
      const mine = self ? items.findIndex(isMe) : -1;
      points.push({ ...p, rank: self ? (mine >= 0 && mine < 20 ? mine + 1 : null) : rankIn(top, target), top });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pts.length) }, worker));
  points.sort((a, b) => a.row - b.row || a.col - b.col);
  await recordSpend(ctx.admin, ctx.clientId, "maps_grid", cost, ctx.source);
  if (failed === pts.length) throw new ScanError("Google Maps searches failed (DataForSEO). Nothing was saved; try again in a few minutes.");
  // a half-finished grid would read as "not found" at the missing points: don't save it
  if (skipped) throw new ScanError(`DataForSEO was slow: ${pts.length - skipped} of ${pts.length} points were searched before the time limit, so the scan wasn't saved (${cost.toFixed(3)} USD was spent). Try again, or use a smaller grid.`);
  if (failed > pts.length / 4) throw new ScanError(`${failed} of ${pts.length} searches failed (DataForSEO), so the scan wasn't saved. Try again in a few minutes.`);

  const ranks: Ranks = Array.from({ length: input.size }, () => Array<number | null>(input.size).fill(null));
  for (const p of points) ranks[p.row][p.col] = p.rank;
  const m = metrics(ranks);
  const { data, error } = await ctx.admin.from("geogrid_scans").insert({
    client_id: ctx.clientId, keyword, business_name: target.name || "Your business", business_cid: target.cid, is_self: self,
    grid_size: input.size, radius_miles: input.radiusMiles, center_lat: me.lat, center_lng: me.lng, ranks, points,
    agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched, cost,
    tag: input.tag?.trim().slice(0, 60) || null, source: input.source, created_by: input.userId ?? null,
  }).select("id").single();
  if (error) throw new ScanError(/geogrid_scans/.test(error.message) ? "Scan storage isn't set up yet: apply migration 20261130000041_geogrid_scans.sql." : error.message);
  return { id: data.id as string, metrics: m, cost };
}

/* ------------------------------------------------------------------ reading */
type DbScan = {
  id: string; keyword: string; business_name: string; is_self: boolean; grid_size: number; radius_miles: number; center_lat: number; center_lng: number;
  ranks: Ranks; agr: number | null; atgr: number | null; solv: number | null; sov: number | null; found: number; searched: number;
  scanned_at: string; tag: string | null; source: string; cost: number;
};
type LbmScan = {
  id: string; search_term: string; scanned_at: string | null; state: string | null; agr: number | null; atgr: number | null; solv: number | null;
  grid_size: number | null; point_distance: number | null; distance_measure: string | null; ranks: unknown; public_url: string | null;
};

const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

/** Local Brand Manager ranks: numbers, "X" / "20+" = not in the top 20. */
function lbmRanks(v: unknown): Ranks {
  if (!Array.isArray(v)) return [];
  return v.map((row) => (Array.isArray(row) ? row.map((x) => { const k = Number(x); return Number.isFinite(k) && k >= 1 && k <= 20 ? k : null; }) : []));
}

const OWN_COLS = "id, keyword, business_name, is_self, grid_size, radius_miles, center_lat, center_lng, ranks, agr, atgr, solv, sov, found, searched, scanned_at, tag, source, cost";
const LBM_COLS = "id, search_term, scanned_at, state, agr, atgr, solv, grid_size, point_distance, distance_measure, ranks, public_url";

/** Every scan of the client: this tab's own (DataForSEO) and Local Brand Manager's, newest first. */
export async function loadScans(db: SupabaseClient, clientId: string): Promise<{ scans: ScanView[]; ready: boolean; businessName: string | null; businessAddress: string | null; hasLocation: boolean }> {
  const [own, lbm, me, res] = await Promise.all([
    db.from("geogrid_scans").select(OWN_COLS).eq("client_id", clientId).order("scanned_at", { ascending: false }).limit(1000),
    db.from("gbp_geogrids").select(LBM_COLS).eq("client_id", clientId).order("scanned_at", { ascending: false }).limit(1000),
    localIdentity(db, clientId).catch(() => null),
    db.from("integration_resources").select("metadata").eq("client_id", clientId).eq("provider", "gbp").eq("is_selected", true).limit(1).maybeSingle(),
  ]);
  return buildScans(own, lbm, me, res);
}

/**
 * The latest scan of the business for each keyword, newest first, up to `limit` (the Business Profile card). It finds
 * them from the scan list without the ranks, then reads the full rows of those scans only; the result is the same as
 * picking them from loadScans, which it falls back to if a chosen Local Brand Manager scan turns out to have no grid.
 */
export async function loadLatestScans(db: SupabaseClient, clientId: string, limit = 3): Promise<ScanView[]> {
  const [own, lbm, me] = await Promise.all([
    db.from("geogrid_scans").select("id, keyword, scanned_at").eq("client_id", clientId).eq("is_self", true).order("scanned_at", { ascending: false }).limit(1000),
    db.from("gbp_geogrids").select("id, search_term, scanned_at, state").eq("client_id", clientId).order("scanned_at", { ascending: false }).limit(1000),
    localIdentity(db, clientId).catch(() => null),
  ]);
  const cands = [
    ...((own.error ? [] : own.data ?? []) as { id: string; keyword: string; scanned_at: string }[]).map((s) => ({ src: "own" as const, id: s.id, kw: s.keyword, at: s.scanned_at })),
    ...((lbm.error ? [] : lbm.data ?? []) as { id: string; search_term: string; scanned_at: string | null; state: string | null }[])
      .filter((g) => g.state !== "error" && g.scanned_at).map((g) => ({ src: "lbm" as const, id: g.id, kw: g.search_term, at: g.scanned_at! })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const picked: typeof cands = [];
  const seen = new Set<string>();
  for (const c of cands) { const k = c.kw.toLowerCase(); if (!seen.has(k)) { seen.add(k); picked.push(c); if (picked.length === limit) break; } }
  if (!picked.length) return [];
  const ids = (src: "own" | "lbm") => picked.filter((c) => c.src === src).map((c) => c.id);
  const none = Promise.resolve({ data: [], error: null });
  const [ownFull, lbmFull] = await Promise.all([
    ids("own").length ? db.from("geogrid_scans").select(OWN_COLS).in("id", ids("own")) : none,
    ids("lbm").length ? db.from("gbp_geogrids").select(LBM_COLS).in("id", ids("lbm")) : none,
  ]);
  const { scans } = buildScans(ownFull, lbmFull, me, { data: null });
  // a Local Brand Manager scan without a grid is skipped by loadScans, which then shows that keyword's older scan
  if (scans.length < picked.length) {
    const all = (await loadScans(db, clientId)).scans;
    const latest = new Map<string, ScanView>();
    for (const s of all) if (s.isSelf && !latest.has(s.keyword.toLowerCase())) latest.set(s.keyword.toLowerCase(), s);
    return [...latest.values()].slice(0, limit);
  }
  return scans;
}

type Read = { data: unknown; error?: unknown };
function buildScans(own: Read, lbm: Read, me: Awaited<ReturnType<typeof localIdentity>> | null, res: { data: { metadata?: unknown } | null }) {
  const meta = (res.data?.metadata ?? {}) as { address?: unknown; lbm_location?: { address?: unknown } };
  const businessAddress = typeof meta.address === "string" ? meta.address : typeof meta.lbm_location?.address === "string" ? meta.lbm_location.address : null;
  const center = me?.lat != null && me.lng != null ? { lat: me.lat, lng: me.lng } : null;
  const scans: ScanView[] = ((own.error ? [] : (own.data ?? []) as DbScan[])).map((s) => ({
    id: s.id, source: "dataforseo", keyword: s.keyword, business: s.business_name, isSelf: s.is_self, size: s.grid_size, radiusMiles: n(s.radius_miles),
    center: { lat: s.center_lat, lng: s.center_lng }, ranks: s.ranks ?? [], agr: n(s.agr), atgr: n(s.atgr), solv: n(s.solv), sov: n(s.sov),
    found: s.found, searched: s.searched, scannedAt: s.scanned_at, tag: s.tag, auto: s.source === "monthly", cost: Number(s.cost ?? 0), publicUrl: null,
  }));
  for (const g of (lbm.error ? [] : (lbm.data ?? []) as LbmScan[])) {
    if (g.state === "error" || !g.scanned_at) continue;
    const ranks = lbmRanks(g.ranks);
    if (!ranks.length) continue;
    const m = metrics(ranks);
    const size = g.grid_size ?? ranks.length, step = n(g.point_distance);
    // Local Brand Manager reports the point spacing in meters (or km / miles) and SoLV as a fraction (0.86 = 86 %)
    const unit = (g.distance_measure ?? "meters").toLowerCase();
    const miles = step == null ? null : unit.startsWith("k") ? step * 0.621371 : unit.startsWith("mi") ? step : step / 1609.34;
    scans.push({
      id: `lbm-${g.id}`, source: "lbm", keyword: g.search_term, business: me?.name || "Your business", isSelf: true, size,
      radiusMiles: miles == null ? null : Number((miles * ((size - 1) / 2)).toFixed(2)), center, ranks,
      agr: n(g.agr) ?? m.agr, atgr: n(g.atgr) ?? m.atgr, solv: n(g.solv) != null ? Number((n(g.solv)! * 100).toFixed(2)) : m.solv, sov: m.sov, found: m.found, searched: m.searched,
      scannedAt: g.scanned_at, tag: null, auto: true, cost: 0, publicUrl: g.public_url && /^https:\/\//.test(g.public_url) ? g.public_url : null,
    });
  }
  scans.sort((a, b) => b.scannedAt.localeCompare(a.scannedAt));
  return { scans, ready: !own.error, businessName: me?.name ?? null, businessAddress, hasLocation: center != null };
}

/** One stored scan with every point and its top 20 (for the enlarged view and other businesses' grids). */
export async function loadScanPoints(db: SupabaseClient, clientId: string, id: string): Promise<ScanPoint[] | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db.from("geogrid_scans").select("points").eq("client_id", clientId).eq("id", id).maybeSingle();
  return data ? ((data.points ?? []) as ScanPoint[]) : null;
}

/** Businesses seen in a scan's results, most points first, with their ranks grid. */
export function competitorsIn(points: ScanPoint[], size: number, limit = 15) {
  const seen = new Map<string, { name: string; cid: string | null; points: number; best: number }>();
  for (const p of points) for (const e of p.top) {
    const k = e.cid ?? norm(e.title);
    const cur = seen.get(k) ?? { name: e.title, cid: e.cid, points: 0, best: NOT_FOUND };
    cur.points++; cur.best = Math.min(cur.best, e.rank); seen.set(k, cur);
  }
  return [...seen.values()].sort((a, b) => b.points - a.points || a.best - b.best).slice(0, limit)
    .map((c) => ({ ...c, ranks: ranksFor(points, size, c), metrics: metrics(ranksFor(points, size, c)) }));
}

/* ------------------------------------------------------------------ monthly schedules */
export interface Schedule { id: string; keyword: string; size: number; radiusMiles: number; active: boolean; lastRunAt: string | null; lastError: string | null }

export async function loadSchedules(db: SupabaseClient, clientId: string): Promise<Schedule[]> {
  const { data, error } = await db.from("geogrid_schedules").select("id, keyword, grid_size, radius_miles, active, last_run_at, last_error").eq("client_id", clientId).order("created_at");
  if (error) return [];
  return (data ?? []).map((s) => ({ id: s.id, keyword: s.keyword, size: s.grid_size, radiusMiles: Number(s.radius_miles), active: s.active, lastRunAt: s.last_run_at, lastError: s.last_error }));
}

/** Adds or updates the monthly re-scan of a keyword. `ranNow` marks today's scan as this month's run. */
export async function upsertSchedule(admin: SupabaseClient, clientId: string, s: { keyword: string; size: number; radiusMiles: number; userId?: string | null; ranNow?: boolean }) {
  const row: Record<string, unknown> = { client_id: clientId, keyword: s.keyword.trim().toLowerCase(), grid_size: s.size, radius_miles: s.radiusMiles, active: true, created_by: s.userId ?? null };
  if (s.ranNow) { row.last_run_at = new Date().toISOString(); row.last_error = null; }
  const { error } = await admin.from("geogrid_schedules").upsert(row, { onConflict: "client_id,keyword" });
  if (error) throw new ScanError(/geogrid_schedules/.test(error.message) ? "Apply migration 20261130000041_geogrid_scans.sql first." : error.message);
}
