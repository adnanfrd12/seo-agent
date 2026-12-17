/** Filters for keyword lists (trending searches and the tracker's keyword list). Pure, so it is tested without a browser. */
export interface SearchFilter {
  has: string;        // comma separated: keep a search that contains any of these
  not: string;        // comma separated: drop a search that contains any of these
  source: "all" | "gsc" | "bing";
  show: "all" | "rising" | "new" | "tracked";
  posMin: string; posMax: string; clicksMin: string; imprMin: string;
  hidden: boolean;    // true: only hidden searches; false: hidden ones are left out
}
export interface Filterable { keyword: string; source: string; rising: boolean; hidden: boolean; position: number | null; clicks: number | null; impressions: number | null }

/** "a, b c" -> ["a", "b c"]: each part is matched as written, inside the search. */
export const terms = (s: string) => s.toLowerCase().split(",").map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean);
const n = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

export function filterSearches<T extends Filterable>(rows: T[], f: SearchFilter, tracked: Set<string>): T[] {
  const has = terms(f.has), not = terms(f.not);
  const pMin = n(f.posMin), pMax = n(f.posMax), cMin = n(f.clicksMin), iMin = n(f.imprMin);
  return rows.filter((r) => {
    if (r.hidden !== f.hidden) return false;
    if (has.length && !has.some((t) => r.keyword.includes(t))) return false;
    if (not.length && not.some((t) => r.keyword.includes(t))) return false;
    if (f.source !== "all" && r.source !== f.source) return false;
    if (f.show === "rising" && !r.rising) return false;
    if (f.show === "new" && tracked.has(r.keyword)) return false;
    if (f.show === "tracked" && !tracked.has(r.keyword)) return false;
    if ((pMin != null || pMax != null) && r.position == null) return false;
    if (pMin != null && r.position! < pMin) return false;
    if (pMax != null && r.position! > pMax) return false;
    if (cMin != null && (r.clicks ?? 0) < cMin) return false;
    if (iMin != null && (r.impressions ?? 0) < iMin) return false;
    return true;
  });
}
