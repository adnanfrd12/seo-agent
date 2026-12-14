"use client";

import type { ReactNode } from "react";
import { Info } from "./info";

export interface Kpi {
  key: string; label: string; info?: string; value: ReactNode; delta?: ReactNode;
  helper: string; source: string; color: string;
}

/**
 * KPI cards (brief section 7, "Clear heading levels"): label + info in 15px semibold, the value in 30px with the
 * change beside it, then the helper and source lines small and faint. A coloured 3px top edge per metric. Rows
 * share heights through subgrid so labels, values and notes line up. Clickable cards put their metric in a chart.
 */
export function StatCards({ items, selected, onSelect, perRow }: { items: Kpi[]; selected?: string; onSelect?: (key: string) => void; perRow?: number }) {
  const n = perRow ?? Math.min(items.length, 5);
  return (
    <div className="aiv-kg" style={{ ["--n" as string]: n }} data-dense={n > 5 ? "" : undefined}>
      {items.map((k) => {
        const body = (
          <>
            <span className="aiv-kl"><i className="ed" style={{ background: k.color }} />{k.label}{k.info && <Info term={k.info} />}</span>
            <span className="aiv-kv">{k.value}{k.delta}</span>
            <span className="aiv-ks">{k.helper}</span>
            <span className="aiv-src">Source: {k.source}</span>
          </>
        );
        const style = { ["--kc" as string]: k.color };
        return onSelect
          // a div with the button role: the card holds the info button, and buttons cannot nest
          ? <div key={k.key} role="button" tabIndex={0} className="aiv-k" data-click style={style} aria-pressed={selected === k.key} title={`Show ${k.label} in the chart`}
              onClick={(e) => { if (!(e.target as Element).closest(".aiv-i")) onSelect(k.key); }}
              onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(k.key); } }}>{body}</div>
          : <div key={k.key} className="aiv-k" style={style}>{body}</div>;
      })}
    </div>
  );
}
