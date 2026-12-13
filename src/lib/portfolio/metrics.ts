/**
 * All-clients overview: the sources and metrics it shows. Shared by the server loader and the browser view.
 *
 * Each source stores per-day SUMS ("base" values); every metric is computed from summed base values, so a week,
 * a month or a whole period is exact (a click-through rate is total clicks / total impressions, never an
 * average of daily rates).
 */

export type Fmt = "int" | "pct" | "dec" | "dur";
export type Base = Record<string, number>;

export interface MetricDef {
  key: string;
  label: string;
  fmt: Fmt;
  /** lower is better (average position) */
  lower?: boolean;
  of: (b: Base) => number | null;
}

export interface SourceDef {
  id: SourceId;
  label: string;
  /** the client page a card opens */
  href: string;
  base: string[];
  metrics: MetricDef[];
}

export const SOURCE_IDS = ["gsc", "ga4", "gbp", "bing", "clarity"] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

const ratio = (a: number | undefined, b: number | undefined) => (b ? (a ?? 0) / b : null);

export const SOURCES: Record<SourceId, SourceDef> = {
  gsc: {
    id: "gsc", label: "Search Console", href: "/search-console", base: ["clicks", "impressions", "posw"],
    metrics: [
      { key: "clicks", label: "Clicks", fmt: "int", of: (b) => b.clicks ?? 0 },
      { key: "impressions", label: "Impressions", fmt: "int", of: (b) => b.impressions ?? 0 },
      { key: "ctr", label: "CTR", fmt: "pct", of: (b) => ratio(b.clicks, b.impressions) },
      { key: "position", label: "Position", fmt: "dec", lower: true, of: (b) => ratio(b.posw, b.impressions) },
    ],
  },
  ga4: {
    id: "ga4", label: "Analytics", href: "/analytics", base: ["sessions", "users", "engaged", "seconds", "key_events"],
    metrics: [
      { key: "sessions", label: "Sessions", fmt: "int", of: (b) => b.sessions ?? 0 },
      { key: "users", label: "Users", fmt: "int", of: (b) => b.users ?? 0 },
      { key: "engagement", label: "Engagement time", fmt: "dur", of: (b) => ratio(b.seconds, b.sessions) },
      { key: "key_events", label: "Key events", fmt: "int", of: (b) => b.key_events ?? 0 },
    ],
  },
  gbp: {
    id: "gbp", label: "Business Profile", href: "/business-profile", base: ["views", "calls", "website", "directions"],
    metrics: [
      { key: "views", label: "Views", fmt: "int", of: (b) => b.views ?? 0 },
      { key: "calls", label: "Calls", fmt: "int", of: (b) => b.calls ?? 0 },
      { key: "website", label: "Website clicks", fmt: "int", of: (b) => b.website ?? 0 },
      { key: "directions", label: "Directions", fmt: "int", of: (b) => b.directions ?? 0 },
    ],
  },
  bing: {
    id: "bing", label: "Bing", href: "/bing", base: ["clicks", "impressions"],
    metrics: [
      { key: "clicks", label: "Clicks", fmt: "int", of: (b) => b.clicks ?? 0 },
      { key: "impressions", label: "Impressions", fmt: "int", of: (b) => b.impressions ?? 0 },
      { key: "ctr", label: "CTR", fmt: "pct", of: (b) => ratio(b.clicks, b.impressions) },
    ],
  },
  clarity: {
    id: "clarity", label: "Clarity", href: "/clarity", base: ["sessions"],
    metrics: [{ key: "sessions", label: "Sessions", fmt: "int", of: (b) => b.sessions ?? 0 }],
  },
};

/** One client's days, current period and the comparison period, aligned by position (day i of each). */
export interface ClientSeries {
  id: string;
  name: string;
  /** whether the source is connected with something selected */
  connected: boolean;
  dates: string[];
  cur: (Base | null)[];
  prev: (Base | null)[];
}

export const RANGES = [
  { key: "7", label: "7 days", days: 7 },
  { key: "14", label: "14 days", days: 14 },
  { key: "28", label: "28 days", days: 28 },
  { key: "90", label: "3 months", days: 90 },
  { key: "180", label: "6 months", days: 180 },
  { key: "365", label: "12 months", days: 365 },
] as const;

/** "none": no comparison (no dotted line, no change against an earlier period). */
export type CompareMode = "previous" | "year" | "none";

/** Each tab opens on these unless the URL says otherwise. Business Profile is read month by month over a year. */
export const SOURCE_DEFAULTS: Record<SourceId, { range: string; gran: "day" | "week" | "month" }> = {
  gsc: { range: "90", gran: "day" }, ga4: { range: "90", gran: "day" }, gbp: { range: "365", gran: "month" },
  bing: { range: "90", gran: "day" }, clarity: { range: "90", gran: "day" },
};

export function sumBase(rows: (Base | null)[]): Base | null {
  let any = false;
  const out: Base = {};
  for (const r of rows) {
    if (!r) continue;
    any = true;
    for (const [k, v] of Object.entries(r)) out[k] = (out[k] ?? 0) + v;
  }
  return any ? out : null;
}

const nfInt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const nfCompact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export function fmtValue(v: number | null, f: Fmt, compact = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (f === "pct") return `${(v * 100).toFixed(v < 0.1 ? 2 : 1)}%`;
  if (f === "dec") return v.toFixed(1);
  if (f === "dur") { const s = Math.round(v); return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`; }
  return compact && Math.abs(v) >= 10_000 ? nfCompact.format(v) : nfInt.format(v);
}

/** Relative change (0.12 = +12%); for "lower is better" metrics a fall reads as an improvement in the UI. */
export const change = (cur: number | null, prev: number | null) => (cur == null || prev == null || prev === 0 ? null : (cur - prev) / Math.abs(prev));
