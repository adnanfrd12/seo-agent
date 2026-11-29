import { toCsv } from "@/lib/analytics/csv";
import type { ScanView } from "@/lib/geogrid/shared";

/** Downloads scans as CSV: one row per grid point, with the scan's metrics on each row. */
export function scansCsv(scans: ScanView[], name: string) {
  const head = ["scan_date", "keyword", "business", "source", "grid", "radius_miles", "agr", "atgr", "top3_coverage_pct", "share_of_voice_pct", "found", "searched", "row", "col", "rank"];
  const rows = scans.flatMap((s) => s.ranks.flatMap((row, i) => row.map((r, j) => [
    s.scannedAt.slice(0, 10), s.keyword, s.business, s.source === "lbm" ? "Local Brand Manager" : "DataForSEO", `${s.size}x${s.size}`, s.radiusMiles ?? "",
    s.agr ?? "", s.atgr ?? "", s.solv ?? "", s.sov ?? "", s.found, s.searched, i + 1, j + 1, r ?? "20+",
  ])));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toCsv(head, rows)], { type: "text/csv" }));
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
