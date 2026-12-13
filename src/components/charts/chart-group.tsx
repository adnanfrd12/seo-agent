"use client";

import { createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";

/** How a page's daily charts are grouped. Charts outside a ChartGroup provider stay daily. */
export type ChartGroupBy = "day" | "week" | "month";

const Ctx = createContext<{ group: ChartGroupBy; setGroup: (g: ChartGroupBy) => void } | null>(null);

/** The grouping the charts on this page follow (null outside a ChartGroup provider). */
export function useChartGroup(): ChartGroupBy | null {
  return useContext(Ctx)?.group ?? null;
}

/** Every chart inside follows one Day / Week / Month choice, starting at `initial`. */
export function ChartGroup({ initial, children }: { initial: ChartGroupBy; children: React.ReactNode }) {
  const [group, setGroup] = useState<ChartGroupBy>(initial);
  return <Ctx.Provider value={{ group, setGroup }}>{children}</Ctx.Provider>;
}

/** The Day / Week / Month switch for the charts of the surrounding ChartGroup. */
export function ChartGroupSwitch({ className }: { className?: string }) {
  const ctx = useContext(Ctx);
  if (!ctx) return null;
  return (
    <div className={cn("flex items-center gap-2 text-xs text-muted", className)}>
      <span>Group charts by</span>
      <div role="radiogroup" aria-label="Group charts by" className="inline-flex gap-0.5 rounded-lg bg-surface-muted p-[3px]">
        {(["day", "week", "month"] as const).map((g) => (
          <button key={g} type="button" role="radio" aria-checked={ctx.group === g} onClick={() => ctx.setGroup(g)}
            className={cn("rounded-md px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent",
              ctx.group === g ? "bg-surface font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]" : "text-secondary hover:text-foreground")}>
            {g[0].toUpperCase() + g.slice(1)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The bucket a day falls in: the month's first day, or the first day of its 7-day block counted from `first`. */
export function bucketKey(date: string, group: ChartGroupBy, first: string): string {
  if (group === "month") return `${date.slice(0, 7)}-01`;
  if (group === "week") {
    const n = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000);
    return new Date(Date.parse(`${first}T00:00:00Z`) + Math.floor(n / 7) * 7 * 86_400_000).toISOString().slice(0, 10);
  }
  return date;
}

/** Label of a bucket: "Dec 2026", "Week of Dec 3" or "Dec 3". */
export function bucketLabel(key: string, group: ChartGroupBy | null): string {
  const d = new Date(`${key}T00:00:00Z`);
  if (group === "month") return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return group === "week" ? `Week of ${day}` : day;
}

/**
 * Daily points summed (counts) or averaged (rates) into weeks or months. Both the period and the comparison
 * period are added up per bucket; a bucket with no reported day stays empty.
 */
export function groupPoints<T extends { date: string; value: number | null; previous?: number | null }>(
  data: T[], group: ChartGroupBy | null, average = false,
): { date: string; value: number | null; previous?: number | null }[] {
  if (!group || group === "day" || data.length === 0) return data;
  const first = data[0].date;
  const out: { date: string; value: number | null; previous?: number | null; n: number; pn: number }[] = [];
  for (const d of data) {
    const k = bucketKey(d.date, group, first);
    let b = out[out.length - 1];
    if (!b || b.date !== k) { b = { date: k, value: null, previous: null, n: 0, pn: 0 }; out.push(b); }
    if (d.value != null) { b.value = (b.value ?? 0) + d.value; b.n++; }
    if (d.previous != null) { b.previous = (b.previous ?? 0) + d.previous; b.pn++; }
  }
  return out.map(({ date, value, previous, n, pn }) => ({
    date,
    value: average && value != null ? value / n : value,
    previous: average && previous != null ? previous / pn : previous,
  }));
}
