/**
 * Google Business Rank Tracker: pure helpers shared by the server (runs, cron) and the browser (form, map, report).
 * Distances are kept in meters; the unit is only how they are shown and typed.
 */
import { metrics as gridMetrics, NOT_FOUND } from "@/lib/geogrid/shared";

export type Unit = "m" | "km" | "mi";
export type Shape = "square" | "circle" | "area";
export type Mode = "radius" | "spacing";
export type List = "maps" | "pack" | "finder";
export type Priority = "normal" | "high";
export type Freq = "once" | "daily" | "weekly" | "twice_monthly" | "monthly" | "custom";
export type RunStatus = "queued" | "running" | "complete" | "partial" | "failed" | "cancelled";

export const UNIT_M: Record<Unit, number> = { m: 1, km: 1000, mi: 1609.344 };
export const UNIT_LABEL: Record<Unit, string> = { m: "m", km: "km", mi: "mi" };
export const GRID_SIZES = [3, 5, 7, 9, 11, 13, 15, 17, 19, 21] as const;
export const MAX_POINTS = 441;
export const MAX_KEYWORDS = 1000;
/** one run's searches (keywords x points x lists): beyond this a run takes too long to set up */
export const MAX_RUN_SEARCHES = 200_000;
export const LISTS: { id: List; label: string; short: string; help: string }[] = [
  { id: "finder", label: "Local Finder", short: "Finder", help: "Google's \"More places\" list behind the local pack, top 20. It ranks like a normal Google search: its top 3 is the local pack. Recommended." },
  { id: "maps", label: "Google Maps", short: "Maps", help: "The Google Maps app's list, read 100 deep. It only lists businesses inside the map area around each point." },
  { id: "pack", label: "Local Pack", short: "Pack", help: "The three businesses on the Google Search results page. Shows if you're in the pack at each point." },
];
export const FREQS: { id: Freq; label: string }[] = [
  { id: "once", label: "One time" }, { id: "daily", label: "Daily" }, { id: "weekly", label: "Weekly" },
  { id: "twice_monthly", label: "Twice per month" }, { id: "monthly", label: "Monthly" }, { id: "custom", label: "Every N days" },
];
export const freqLabel = (f: Freq | undefined) => FREQS.find((x) => x.id === f)?.label ?? "One time";

/**
 * DataForSEO SERP API prices per search (Standard queue), from dataforseo.com/pricing (Dec 2026): $0.0006 per SERP,
 * Priority queue x2. A Maps SERP is billed per 100 results; Local Finder and Organic (Local Pack) SERPs per 10, so the
 * Local Finder top 20 is two SERPs. Estimates only: every run records the cost DataForSEO actually reports.
 */
export const PRICE_PER_SERP = 0.0006;
export const PRIORITY_X: Record<Priority, number> = { normal: 1, high: 2 };
/** Results read per search. Maps reads 100 (the same price as 20), so a rank past 20 is still the real rank. */
export const DEPTH: Record<List, number> = { maps: 100, pack: 10, finder: 20 };
/** How many of a search's listings are stored with the point (the point popup and the competitor table). */
export const TOP_KEPT = 20;
export const SERPS: Record<List, number> = { maps: 1, pack: 1, finder: 2 };
export const pricePerCheck = (list: List, p: Priority) => PRICE_PER_SERP * SERPS[list] * PRIORITY_X[p];
/** Local Finder first: it ranks like a normal Google search (its top 3 is the local pack). */
export const LIST_ORDER: List[] = ["finder", "maps", "pack"];
export const mainList = (lists: List[] | null | undefined): List => LIST_ORDER.find((l) => lists?.includes(l)) ?? "finder";

/* ------------------------------------------------------------------ zoom */
/** DataForSEO's zoom range per list ("latitude,longitude,zoom"): Maps 3z-21z, Local Finder 4z-18z. */
export const ZOOM_RANGE: Record<Exclude<List, "pack">, [number, number]> = { maps: [3, 21], finder: [4, 18] };
/** Half the width of the map window DataForSEO searches, in screen pixels. */
const WINDOW_PX = 300;
/** A grid of one point (or every point on the business) still needs a window: at least this many meters. */
const MIN_REACH_M = 250;
/**
 * The zoom for one list, worked out from the grid: the widest zoom-in at which the map window around every enabled
 * point still reaches the business. d = the largest distance from an enabled point to the business;
 * z = floor(log2(156543.03392 * cos(lat) * 300 / d)), clamped to the list's range. A fixed zoom (the old 12z floor)
 * left the outer points of a wide grid with the business outside the window: a false "20+".
 */
export function zoomFor(points: { lat: number; lng: number; on?: boolean }[], center: { lat: number; lng: number }, list: List): number {
  const r = ZOOM_RANGE[list === "maps" ? "maps" : "finder"];
  const d = Math.max(MIN_REACH_M, ...points.filter((p) => p.on !== false).map((p) => distanceM(p, center)));
  const z = Math.floor(Math.log2((156543.03392 * Math.cos((center.lat * Math.PI) / 180) * WINDOW_PX) / d));
  return Math.min(r[1], Math.max(r[0], Number.isFinite(z) ? z : r[0]));
}
/** The zoom of every list a run searches (the Local Pack is a Google Search: it takes a radius, not a zoom). */
export function zoomsFor(points: { lat: number; lng: number; on?: boolean }[], center: { lat: number; lng: number }): Record<"maps" | "finder", number> {
  return { maps: zoomFor(points, center, "maps"), finder: zoomFor(points, center, "finder") };
}
/** Runs made before the zoom was worked out from the grid used one zoom per scan, 12z-16z (Finder) or 12z-17z (Maps). */
const legacyZoom = (list: List, zoom: number) => Math.round(Math.min(list === "finder" ? 16 : 17, Math.max(12, zoom || 14)));
/** The zoom a run searched (or searches) one list at: the run's own saved zoom, or the old rule for older runs. */
export function runZoom(cfg: { zoom?: number | null; zooms?: Partial<Record<List, number>> | null } | null | undefined, list: List): number {
  const z = cfg?.zooms?.[list];
  return typeof z === "number" && z > 0 ? z : legacyZoom(list, Number(cfg?.zoom ?? 14));
}
/** The "latitude,longitude,zoom" (Maps, Local Finder) or "latitude,longitude,radius" (Google Search) of one search. */
export function coordinate(list: List, lat: number, lng: number, zoom: number): string {
  return list === "pack" ? `${lat},${lng},200` : `${lat},${lng},${Math.round(zoom)}z`;
}
/** above this estimate a run asks for confirmation */
export const CONFIRM_ABOVE = 1;

export interface GridPoint { lat: number; lng: number; on: boolean; row: number | null; col: number | null; custom?: boolean }

export interface GridConfig {
  lat: number; lng: number; shape: Shape; size: number; mode: Mode; radiusM: number; spacingM: number; polygon?: [number, number][] | null;
}

/** Radius (centre to edge) and spacing (between neighbours) from whichever the user typed. */
export function distances(size: number, mode: Mode, value: number): { radiusM: number; spacingM: number; coverageM: number } {
  const half = (size - 1) / 2;
  const radiusM = mode === "radius" ? value : value * half;
  const spacingM = mode === "radius" ? (half ? value / half : 0) : value;
  return { radiusM, spacingM, coverageM: radiusM * 2 };
}

export const toM = (v: number, u: Unit) => v * UNIT_M[u];
export const fromM = (m: number, u: Unit) => m / UNIT_M[u];
/** "1.5 mi", "800 m", "2.4 km" */
export function fmtDist(m: number, u: Unit): string {
  if (u === "m" || (u === "km" && m < 1000)) return `${Math.round(m).toLocaleString()} m`;
  const v = fromM(m, u);
  return `${v >= 10 ? v.toFixed(1).replace(/\.0$/, "") : v.toFixed(2).replace(/\.?0+$/, "")} ${UNIT_LABEL[u]}`;
}

const M_PER_DEG_LAT = 111_320;
export function offset(lat: number, lng: number, dxM: number, dyM: number) {
  return { lat: Number((lat + dyM / M_PER_DEG_LAT).toFixed(7)), lng: Number((lng + dxM / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180))).toFixed(7)) };
}
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Ray casting: is the point inside the polygon ([lat, lng] vertices)? */
export function inPolygon(p: { lat: number; lng: number }, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > p.lat) !== (yj > p.lat) && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The grid: size x size points `spacingM` apart around the centre, row by row from the north-west. A circle keeps the
 * points within the radius; a drawn area keeps the points inside the polygon (its grid is centred on the polygon).
 */
export function buildGrid(c: GridConfig): GridPoint[] {
  const half = (c.size - 1) / 2;
  const out: GridPoint[] = [];
  for (let r = 0; r < c.size; r++) for (let col = 0; col < c.size; col++) {
    const dx = (col - half) * c.spacingM, dy = (half - r) * c.spacingM;
    if (c.shape === "circle" && Math.hypot(dx, dy) > c.radiusM * 1.0001) continue;
    const p = offset(c.lat, c.lng, dx, dy);
    if (c.shape === "area" && c.polygon && c.polygon.length >= 3 && !inPolygon(p, c.polygon)) continue;
    out.push({ ...p, on: true, row: r, col });
  }
  return out;
}

export function polygonCenter(poly: [number, number][]) {
  const lats = poly.map((p) => p[0]), lngs = poly.map((p) => p[1]);
  return { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
}
/** Spacing that covers a drawn polygon with a size x size grid. */
export function polygonSpacing(poly: [number, number][], size: number) {
  const c = polygonCenter(poly);
  const ext = Math.max(...poly.map(([lat, lng]) => Math.max(Math.abs(lat - c.lat) * M_PER_DEG_LAT, Math.abs(lng - c.lng) * M_PER_DEG_LAT * Math.cos((c.lat * Math.PI) / 180))));
  return size > 1 ? (ext * 2) / (size - 1) : ext;
}

export const activePoints = (pts: GridPoint[]) => pts.filter((p) => p.on).length;

export function estimateCost(points: number, keywords: number, lists: List[], p: Priority) {
  const checks = points * keywords;
  const per = lists.reduce((a, l) => a + pricePerCheck(l, p), 0);
  return { checks, perList: checks, searches: checks * lists.length, cost: checks * per };
}

/* ------------------------------------------------------------------ metrics */
export interface PointMetrics {
  agr: number | null; atgr: number | null; solv: number | null; sov: number | null;
  found: number; searched: number; top3: number; top10: number; top20: number; none: number;
}
/** ranks per point: a number = position, null = not in the top 20, -1 (or undefined) = not searched / failed (left out). */
export function pointMetrics(ranks: (number | null)[]): PointMetrics {
  const searchedRanks = ranks.filter((r) => r !== -1 && r !== undefined) as (number | null)[];
  const m = gridMetrics([searchedRanks]);
  const ok = searchedRanks.filter((r): r is number => typeof r === "number" && r >= 1 && r <= 20);
  return {
    agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched,
    top3: ok.filter((r) => r <= 3).length, top10: ok.filter((r) => r <= 10).length, top20: ok.length, none: m.searched - ok.length,
  };
}
export { NOT_FOUND };

/** Dot colours, matched to the LBM geogrid: one colour per rank 1-8, red for 9-20, slate for not found. White numbers. */
export function dotColor(rank: number | null | undefined): { bg: string; text: string; ring?: string } {
  if (rank === WAITING) return { bg: "#e2e8f0", text: "#64748b", ring: "#94a3b8" }; // the run in progress has no answer here yet
  if (rank === -1) return { bg: "#ffffff", text: "#dc2626", ring: "#dc2626" }; // the search failed: an error, never a rank
  if (rank === undefined) return { bg: "#cbd5e1", text: "#475569" };
  if (rank == null || rank > 20) return { bg: "#5f6b80", text: "#ffffff" };
  const r = Math.max(1, Math.round(rank));
  if (r === 1) return { bg: "#018300", text: "#ffffff" };
  if (r === 2) return { bg: "#02b301", text: "#ffffff" };
  if (r === 3) return { bg: "#87b305", text: "#ffffff" };
  if (r === 4) return { bg: "#cccb06", text: "#ffffff" };
  if (r === 5) return { bg: "#f5c00a", text: "#ffffff" };
  if (r === 6) return { bg: "#fd9f1e", text: "#ffffff" };
  if (r === 7) return { bg: "#fe7e02", text: "#ffffff" };
  if (r === 8) return { bg: "#e65004", text: "#ffffff" };
  return { bg: "#e2474b", text: "#ffffff" };
}
export const DOT_LEGEND: { label: string; rank: number | null }[] = [
  { label: "1", rank: 1 }, { label: "2", rank: 2 }, { label: "3", rank: 3 }, { label: "4", rank: 4 }, { label: "5", rank: 5 },
  { label: "6", rank: 6 }, { label: "7", rank: 7 }, { label: "8", rank: 8 }, { label: "9–20", rank: 9 }, { label: "20+", rank: null },
  { label: "E error, retry available", rank: -1 },
];
export const dotText = (r: number | null | undefined) => (r === WAITING ? "" : r === -1 ? "E" : r === undefined ? "–" : r == null || r > 20 ? "20+" : String(r));
/** a rank pill colour for averages */
export function avgTone(v: number | null): string {
  if (v == null) return "bg-surface-muted text-muted";
  return v <= 3 ? "bg-[#02b301] text-white" : v <= 5 ? "bg-[#f5c00a] text-white" : v <= 7 ? "bg-[#fe7e02] text-white" : v <= 8 ? "bg-[#e65004] text-white" : v <= 20 ? "bg-[#e2474b] text-white" : "bg-[#5f6b80] text-white";
}

/* ------------------------------------------------------------------ schedule */
export interface Schedule { freq: Freq; time?: string; days?: number[]; dom?: number; every?: number; start?: string; timezone?: string; enabled?: boolean }

/** The UTC instant of a wall-clock date and time in a time zone. */
export function zonedUtc(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = tzOffsetMin(new Date(guess), tz);
  const first = guess - off * 60_000;
  const off2 = tzOffsetMin(new Date(first), tz);
  return new Date(guess - off2 * 60_000);
}
/** Minutes the time zone is ahead of UTC at that instant. */
export function tzOffsetMin(at: Date, tz: string): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
  } catch { return 0; }
}
/** "2026-12-05" of an instant in a time zone */
export function zonedDate(at: Date, tz: string): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at); } catch { return at.toISOString().slice(0, 10); }
}
const addDays = (date: string, n: number) => { const t = new Date(`${date}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The next run after `after`, or null for a one-time or disabled schedule. */
export function nextRun(s: Schedule, after: Date, lastRun?: Date | null): Date | null {
  if (!s || s.freq === "once" || s.enabled === false) return null;
  const tz = s.timezone || "UTC", time = /^\d{2}:\d{2}$/.test(s.time ?? "") ? s.time! : "09:00";
  let day = s.start && s.start > zonedDate(after, tz) ? s.start : zonedDate(after, tz);
  for (let i = 0; i < 800; i++, day = addDays(day, 1)) {
    const at = zonedUtc(day, time, tz);
    if (at <= after) continue;
    const [y, m, d] = day.split("-").map(Number);
    let ok = false;
    switch (s.freq) {
      case "daily": ok = !s.days?.length || s.days.includes(dow(day)); break;
      case "weekly": ok = dow(day) === (s.days?.[0] ?? 1); break;
      case "twice_monthly": { const a = Math.min(s.dom ?? 1, 28); ok = d === a || d === Math.min(a + 14, dim(y, m)); break; }
      case "monthly": ok = d === Math.min(s.dom ?? 1, dim(y, m)); break;
      case "custom": {
        const every = Math.max(1, Math.min(365, s.every ?? 7));
        if (!lastRun) { ok = true; break; }
        ok = at.getTime() - lastRun.getTime() >= (every - 0.5) * 86_400_000;
        break;
      }
    }
    if (ok) return at;
  }
  return null;
}

/* ------------------------------------------------------------------ progressive report */
export interface RunRef { id: string; at: string }
export interface Period { key: string; label: string; from: string; to: string }

/** Monthly (or weekly) periods from `from` to `to` (YYYY-MM-DD, inclusive). */
export function periods(from: string, to: string, kind: "month" | "week"): Period[] {
  const out: Period[] = [];
  if (!from || !to || from > to) return out;
  if (kind === "month") {
    let [y, m] = from.split("-").map(Number);
    for (let i = 0; i < 60; i++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      if (`${key}-01` > to) break;
      const start = `${key}-01`, end = `${key}-${String(dim(y, m)).padStart(2, "0")}`;
      out.push({ key, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }), from: start < from ? from : start, to: end > to ? to : end });
      m++; if (m > 12) { m = 1; y++; }
    }
  } else {
    let d = from;
    for (let i = 0; i < 160 && d <= to; i++) {
      const end = addDays(d, 6);
      out.push({ key: d, label: `Week of ${new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`, from: d, to: end > to ? to : end });
      d = addDays(d, 7);
    }
  }
  return out;
}

/** For each period, the run nearest to the anchor day (e.g. the 3rd of each month), unless the user picked one. */
export function pickRuns(ps: Period[], runs: RunRef[], anchorDay: number, picks: Record<string, string> = {}): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const p of ps) {
    const inside = runs.filter((r) => r.at.slice(0, 10) >= p.from && r.at.slice(0, 10) <= p.to);
    if (picks[p.key] && runs.some((r) => r.id === picks[p.key])) { out[p.key] = picks[p.key]; continue; }
    if (!inside.length) { out[p.key] = null; continue; }
    const anchor = p.key.length === 7 ? `${p.key}-${String(Math.min(anchorDay, 28)).padStart(2, "0")}` : p.from;
    const target = new Date(`${anchor}T12:00:00Z`).getTime();
    out[p.key] = [...inside].sort((a, b) => Math.abs(new Date(a.at).getTime() - target) - Math.abs(new Date(b.at).getTime() - target) || b.at.localeCompare(a.at))[0].id;
  }
  return out;
}

/** Point by point, only when two runs used the same points (else null). Positive = moved up. */
export function pointDelta(a: { lat: number; lng: number }[], ra: (number | null)[], b: { lat: number; lng: number }[], rb: (number | null)[]) {
  if (a.length !== b.length || a.some((p, i) => distanceM(p, b[i]) > 15)) return null;
  return rb.map((now, i) => {
    const was = ra[i];
    if (was === -1 || now === -1 || was === undefined || now === undefined) return null;
    // a Maps rank past 20 reads as "20+", the same as not found
    const cap = (r: number | null) => (r == null || r > 20 ? NOT_FOUND : r);
    return cap(was) - cap(now);
  });
}

/** Normalised business name: never used to decide a match, only to flag a possible duplicate listing (near miss). */
export const normName = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(llc|inc|ltd|co|the)\b/g, " ").replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------------ retries */
/** A point is searched at most this many times before it is shown as an error. */
export const MAX_ATTEMPTS = 6;
export type FailAction = "retry" | "stop" | "no_results" | "fail";
/**
 * What to do with a DataForSEO status code for one point. Rate limits, timeouts and server errors are retried; payment
 * problems stop the whole run (every further search would fail too); 40102 "no search results" is Google's real answer.
 */
export function failAction(code: number | null | undefined): FailAction {
  if (code == null) return "retry"; // network error, no answer at all
  if ([40200, 40203, 40210, 40100, 40101, 40201].includes(code)) return "stop";
  if (code === 40102) return "no_results";
  if ([40202, 40209, 50401, 50000, 40103, 40601, 40602].includes(code) || code >= 50000 || (code >= 500 && code < 600)) return "retry";
  return "fail";
}
/** Full-jitter exponential backoff: base 2 s, at most 120 s. `rand` is 0..1 (Math.random). */
export const backoffMs = (attempt: number, rand: number) => Math.round(rand * Math.min(120_000, 2_000 * 2 ** Math.max(0, attempt - 1)));
/**
 * A point's state after a failed try: wait and send again, or (after MAX_ATTEMPTS tries, or a code not worth retrying)
 * an error point. An error point is stored as failed: its rank in the results is -1, never "20+".
 */
export function retryState(prevAttempts: number, code: number | null, rand: number, nowMs: number): { status: "pending" | "failed"; attempts: number; nextAt: string | null } {
  const attempts = prevAttempts + 1;
  if (failAction(code) !== "retry" || attempts >= MAX_ATTEMPTS) return { status: "failed", attempts, nextAt: null };
  return { status: "pending", attempts, nextAt: new Date(nowMs + backoffMs(attempts, rand)).toISOString() };
}
/** How a closed run reads: failed when more than half of its searches failed (or none answered), partial with any failure. */
export function runOutcome(done: number, failed: number): "complete" | "partial" | "failed" {
  if (done === 0 || failed > (done + failed) / 2) return "failed";
  return failed > 0 ? "partial" : "complete";
}
/** The rank a finished search puts in the results: -1 for an error point (left out of every average). */
export const resultRank = (t: { status: string; rank: number | null } | undefined) => (!t || t.status !== "done" ? -1 : t.rank ?? null);
/** a point of the run in progress that has no answer yet (only on the live map, never stored) */
export const WAITING = -2;
/** the live map of a run in progress: a rank, null (not in the top 20), -1 (failed) or WAITING, in the order of the run's points */
export function liveRanks(points: { idx: number }[], tasks: { point_idx: number; status: string; rank: number | null }[]): (number | null)[] {
  const by = new Map(tasks.map((t) => [t.point_idx, t]));
  return points.map((p) => { const t = by.get(p.idx); return !t ? -1 : t.status === "done" ? t.rank ?? null : t.status === "failed" ? -1 : WAITING; });
}

/* ------------------------------------------------------------------ search from here */
/**
 * Google's coordinate-based "uule" location: URL-safe base64 (no padding) of a short text, sent as `uule=a+<encoded>`.
 * With gl=us it makes google.com answer as if searched at that spot, from any country.
 */
export function uule(lat: number, lng: number, nowMs: number): string {
  const text = `role:1\nproducer:12\nprovenance:0\ntimestamp:${Math.round(nowMs * 1000)}\nlatlng{\nlatitude_e7:${Math.round(lat * 1e7)}\nlongitude_e7:${Math.round(lng * 1e7)}\n}\nradius:-1\n`;
  return b64url(text);
}
function b64url(ascii: string): string {
  const b64 = typeof btoa === "function" ? btoa(ascii) : Buffer.from(ascii, "latin1").toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** Google Search from a grid point (the "+" after "a" stays a raw plus sign). */
export const searchHereUrl = (keyword: string, lat: number, lng: number, nowMs: number) =>
  `https://www.google.com/search?q=${encodeURIComponent(keyword)}&gl=us&hl=en&pws=0&uule=a+${uule(lat, lng, nowMs)}`;
/** Google Maps centred on a grid point at the run's zoom (the user then presses "Search this area"). */
export const mapsHereUrl = (keyword: string, lat: number, lng: number, zoom: number) =>
  `https://www.google.com/maps/search/${keyword.trim().split(/\s+/).map(encodeURIComponent).join("+")}/@${lat},${lng},${zoom}z?hl=en&gl=US`;

/* ------------------------------------------------------------------ trend */
export interface TrendRun { at: string; value: number | null; partial: boolean }
export interface TrendPoint { at: string; value: number; prev: number | null; partial: boolean }
/** One point per run with a value, oldest first, each with the value of the run before (for the hover text). */
export function trendPoints(runs: TrendRun[]): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (const r of [...runs].sort((a, b) => a.at.localeCompare(b.at))) {
    if (r.value == null) continue;
    out.push({ at: r.at, value: r.value, prev: out.length ? out[out.length - 1].value : null, partial: r.partial });
  }
  return out;
}
/** "improved by 0.29" (lower ranks are better; higher SoLV is better) */
export function trendChange(metric: "agr" | "atgr" | "solv", now: number, prev: number | null): string {
  if (prev == null) return "first run";
  const d = now - prev;
  if (Math.abs(d) < 0.005) return "no change";
  const better = metric === "solv" ? d > 0 : d < 0;
  return `${better ? "improved" : "worse"} by ${metric === "solv" ? `${Math.abs(d).toFixed(0)}%` : Math.abs(d).toFixed(2)}`;
}
