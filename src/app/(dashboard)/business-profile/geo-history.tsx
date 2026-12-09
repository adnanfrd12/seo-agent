"use client";

import { useState } from "react";

/** id, search term, scanned (formatted), AGR, ATGR, SoLV, report link, scan failed */
export type GeoHistoryRow = [string, string, string, string, string, string, string | null, boolean];

/**
 * Every stored geogrid scan, behind "Show all N scans". The rows (often a thousand) are drawn only when the list is
 * opened, so they don't weigh down the page.
 */
export function GeoHistory({ rows }: { rows: GeoHistoryRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-4" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium text-accent">Show all {rows.length.toLocaleString("en-US")} scans (history)</summary>
      {open && (
        <div className="mt-2 max-h-[30rem] overflow-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-left text-xs text-muted">{["Search term", "Scanned", "AGR", "ATGR", "SoLV", ""].map((h, i) => <th key={i} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {rows.map(([id, term, scanned, agr, atgr, solv, url, failed]) => (
                <tr key={id} className="border-t border-border">
                  <td className="px-2 py-1">{term}</td><td className="px-2 py-1">{scanned}</td>
                  <td className="px-2 py-1 tabular-nums">{agr}</td><td className="px-2 py-1 tabular-nums">{atgr}</td>
                  <td className="px-2 py-1 tabular-nums">{solv}</td>
                  <td className="px-2 py-1">{url && <a href={url} target="_blank" rel="noopener noreferrer" className="text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground">view</a>}{failed && <span className="text-negative">scan failed</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
