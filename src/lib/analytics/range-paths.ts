/**
 * Pages whose numbers follow the date range: the top-bar date picker shows on them and the proxy restores
 * the range the user last picked when one is opened without it. Shared by the proxy and the top bar.
 */
const ROOTS = new Set(["/overview", "/analytics", "/search-console", "/business-profile", "/bing", "/opportunities", "/insights", "/strategy", "/blog", "/social"]);

/** GA4 and Search Console sub-tabs on a fixed window or live data, where the picker would change nothing. */
const FIXED = new Set([
  "/analytics/quick-wins", // always the last 30 days
  "/analytics/realtime", // live, last 30 minutes
  "/search-console/quick-wins", // always the last 28 days
  "/search-console/indexing", // URL Inspection state, not a date range
  "/search-console/sitemaps", // sitemaps and inspections
]);

/**
 * Pages that open on their own period instead of the one remembered from other pages (and don't change what is
 * remembered). Business Profile is read month by month over a year, compared with the year before.
 */
const OWN_DEFAULTS: Record<string, { range: string; compare: boolean }> = {
  "/business-profile": { range: "365", compare: true },
};
export function ownRangeDefaults(path: string): { range: string; compare: boolean } | null {
  return OWN_DEFAULTS[path] ?? null;
}

export function isRangePath(path: string): boolean {
  if (ROOTS.has(path)) return true;
  // a Business Profile location page follows the range too (its statistics); the locations list does not
  if (path.startsWith("/business-profile/locations/")) return true;
  return (path.startsWith("/analytics/") || path.startsWith("/search-console/")) && !FIXED.has(path);
}
