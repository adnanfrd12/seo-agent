/** The Search Console overview's Performance section: shared between the server read and the browser. */

export type PerfDim = "query" | "page" | "country" | "device" | "date" | "appearance";
export const PERF_DIMS: readonly PerfDim[] = ["query", "page", "country", "device", "appearance", "date"];

export interface PerfFilters { query: string | null; page: string | null; country: string | null; device: string | null }

/** [clicks, impressions, position x impressions] */
export type Sums = [number, number, number];
/** [date, clicks, impressions, position x impressions] */
export type DayRow = [string, number, number, number];
/** [key, clicks, impressions, pos x impr, previous clicks, previous impressions, previous pos x impr] (previous null when the key wasn't seen then) */
export type DimRow = [string, number, number, number, number | null, number | null, number | null];

export interface PerfData {
  totals: { cur: Sums; prev: Sums | null; daily: DayRow[]; daily_prev: DayRow[] } | null;
  rows: DimRow[] | null;
  totals_unavailable: boolean;
  rows_unavailable: boolean;
}

export interface PerfPeriod { start: string; end: string; prevStart: string | null; prevEnd: string | null; site: string | null }
