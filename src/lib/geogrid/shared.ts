/**
 * Geo-Grid Scans: pure helpers shared by the server (scans, cron) and the browser (gallery, compare).
 * A scan is a size x size grid of Google Maps searches around a centre; each point has the business's rank
 * (1-20) or null when it isn't in the top 20.
 */
export const GRID_SIZES = [5, 7, 9, 11, 13] as const;
export const RADII_MILES = [1, 2, 3, 5, 10, 15, 25] as const;
export const POINT_EST = 0.0025; // DataForSEO Google Maps live search, per point
export const NOT_FOUND = 21;
export const MONTH_DAYS = 30;
/** searches run at the same time during a scan */
export const SCAN_WORKERS = 20;
/** rough duration of a scan in seconds (Local Finder searches take 5-25 s each), for the form and the cron */
export const scanSeconds = (size: number) => Math.ceil((size * size) / SCAN_WORKERS) * 14 + 10;

export type Ranks = (number | null)[][];

export interface ScanView {
  id: string; source: "dataforseo" | "lbm"; keyword: string; business: string; isSelf: boolean;
  size: number; radiusMiles: number | null; center: { lat: number; lng: number } | null; ranks: Ranks;
  agr: number | null; atgr: number | null; solv: number | null; sov: number | null; found: number; searched: number;
  scannedAt: string; tag: string | null; auto: boolean; cost: number; publicUrl: string | null;
}

export interface Metrics { agr: number | null; atgr: number | null; solv: number | null; sov: number | null; found: number; searched: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * AGR: average rank where the business appears. ATGR: average over every point (not found = 21).
 * SoLV: % of points in the top 3. SoV: weighted visibility, rank 1 = 100 % ... rank 20 = 5 %, not found = 0.
 */
export function metrics(ranks: Ranks): Metrics {
  const all = ranks.flat();
  const found = all.filter((r): r is number => typeof r === "number" && r >= 1 && r <= 20);
  const n = all.length;
  return {
    agr: found.length ? r2(found.reduce((a, b) => a + b, 0) / found.length) : null,
    atgr: n ? r2(all.reduce<number>((a, r) => a + (typeof r === "number" && r <= 20 ? r : NOT_FOUND), 0) / n) : null,
    solv: n ? r2((found.filter((r) => r <= 3).length / n) * 100) : null,
    sov: n ? r2((found.reduce((a, r) => a + (NOT_FOUND - r) / 20, 0) / n) * 100) : null,
    found: found.length, searched: n,
  };
}

/** Points of a size x size grid whose outer ring is `radiusMiles` from the centre, row by row from the north-west. */
export function gridPoints(lat: number, lng: number, size: number, radiusMiles: number) {
  const half = (size - 1) / 2, step = half ? radiusMiles / half : 0;
  const dLat = step / 69.05, dLng = step / (69.17 * Math.cos((lat * Math.PI) / 180));
  const out: { row: number; col: number; lat: number; lng: number }[] = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) out.push({ row: r, col: c, lat: Number((lat + (half - r) * dLat).toFixed(6)), lng: Number((lng + (c - half) * dLng).toFixed(6)) });
  return out;
}

export const estimate = (size: number) => size * size * POINT_EST;

/** Rank colour band: 1-3 best, 4-10, 11-20, not found. */
export function band(rank: number | null): "top3" | "top10" | "top20" | "none" {
  if (rank == null || rank > 20) return "none";
  return rank <= 3 ? "top3" : rank <= 10 ? "top10" : "top20";
}

/** Dot colours by rank (1 / 2-3 / 4-7 / 8-10 / 11-15 / 16-20 / not in the top 20). */
export function rankColor(rank: number | null): { bg: string; text: string; border: string } {
  if (rank == null || rank > 20) return { bg: "#64748b", text: "#ffffff", border: "#475569" };
  return rank === 1 ? { bg: "#16a34a", text: "#ffffff", border: "#15803d" }
    : rank <= 3 ? { bg: "#22c55e", text: "#ffffff", border: "#16a34a" }
      : rank <= 7 ? { bg: "#84cc16", text: "#000000", border: "#65a30d" }
        : rank <= 10 ? { bg: "#eab308", text: "#000000", border: "#ca8a04" }
          : rank <= 15 ? { bg: "#f97316", text: "#ffffff", border: "#ea580c" }
            : { bg: "#ef4444", text: "#ffffff", border: "#dc2626" };
}
export const RANK_LEGEND: { label: string; rank: number | null }[] = [
  { label: "1", rank: 1 }, { label: "2–3", rank: 2 }, { label: "4–7", rank: 4 }, { label: "8–10", rank: 8 },
  { label: "11–15", rank: 11 }, { label: "16–20", rank: 16 }, { label: "Not in top 20", rank: null },
];

/** What a rank at one point means for the business. */
export function rankStatus(rank: number | null): { text: string; tone: "top" | "page1" | "low" | "none" } {
  if (rank == null || rank > 20) return { text: "Not in the top 20 here", tone: "none" };
  return rank <= 3 ? { text: "Top 3 Map Pack Spot!", tone: "top" } : rank <= 7 ? { text: "Page 1 Local Result", tone: "page1" } : { text: "Lower Local Ranking", tone: "low" };
}

/** Per point old -> new (same grid size only); positive `change` = moved up (a smaller rank number). */
export function delta(before: Ranks, after: Ranks) {
  if (before.length !== after.length || before.some((row, i) => row.length !== after[i]?.length)) return null;
  return after.map((row, i) => row.map((now, j) => {
    const was = before[i][j];
    const a = was ?? NOT_FOUND, b = now ?? NOT_FOUND;
    return { was, now, change: a - b };
  }));
}

/** Calculated takeaways for a comparison (oldest -> newest). */
export function takeaways(scans: ScanView[]): string[] {
  if (scans.length < 2) return [];
  const [first, last] = [scans[0], scans[scans.length - 1]];
  const out: string[] = [];
  const f = (n: number | null, d = 2) => (n == null ? "—" : n.toFixed(d));
  if (first.solv != null && last.solv != null) {
    out.push(last.solv >= first.solv
      ? `Top-3 coverage grew from ${f(first.solv, 1)}% to ${f(last.solv, 1)}% of the grid.`
      : `Top-3 coverage shrank from ${f(first.solv, 1)}% to ${f(last.solv, 1)}% of the grid.`);
  }
  if (first.agr != null && last.agr != null) {
    out.push(last.agr <= first.agr
      ? `Average grid rank improved from ${f(first.agr)} to ${f(last.agr)}.`
      : `Average grid rank slipped from ${f(first.agr)} to ${f(last.agr)}.`);
  }
  if (last.found !== first.found) out.push(`Visible at ${last.found} of ${last.searched} points, ${last.found > first.found ? "up" : "down"} from ${first.found}.`);
  const d = delta(first.ranks, last.ranks);
  if (d) {
    const cells = d.flat();
    const up = cells.filter((c) => c.change > 0).length, down = cells.filter((c) => c.change < 0).length;
    out.push(`${up} point${up === 1 ? "" : "s"} improved, ${down} dropped, ${cells.length - up - down} unchanged.`);
    // which side of the grid moved most (north / south / east / west half)
    const n = d.length, half = Math.floor(n / 2);
    const side = (pick: (i: number, j: number) => boolean) => { let s = 0; d.forEach((row, i) => row.forEach((c, j) => { if (pick(i, j)) s += c.change; })); return s; };
    const sides = [["north", side((i) => i < half)], ["south", side((i) => i > half)], ["west", side((_, j) => j < half)], ["east", side((_, j) => j > half)]] as const;
    const best = [...sides].sort((a, b) => b[1] - a[1])[0], worst = [...sides].sort((a, b) => a[1] - b[1])[0];
    if (best[1] > 0) out.push(`Biggest gains on the ${best[0]} side of the grid.`);
    if (worst[1] < 0) out.push(`Weakest on the ${worst[0]} side: posts, photos and reviews that mention places there can help.`);
  } else out.push("The scans use different grid sizes, so points can't be compared one by one.");
  return out;
}
