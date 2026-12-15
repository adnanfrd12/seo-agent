/**
 * Estimates in dollars (brief sections 4 and 14). Prices come from the ort_rates table, never from code; the defaults below
 * only fill a missing row so a fresh database still estimates. The real cost is always the cost field of the task.
 */
export interface Rates { serp_standard_page: number; serp_priority_page: number; serp_live_page: number; [k: string]: number }
export const DEFAULT_RATES: Rates = { serp_standard_page: 0.0006, serp_priority_page: 0.0012, serp_live_page: 0.002 };
export type Priority = "standard" | "priority" | "live";

export const pagePrice = (rates: Rates, p: Priority) => rates[`serp_${p}_page`] ?? DEFAULT_RATES[`serp_${p}_page`];
export const pagesFor = (depth: number) => Math.max(1, Math.ceil(depth / 10));

/** One check: its pages at the queue price, plus the poisoned results fix (one more page price, Google only). */
export function checkPrice(rates: Rates, o: { depth: number; priority: Priority; engine: string; resolvePoisoned: boolean }) {
  const p = pagePrice(rates, o.priority);
  return pagesFor(o.depth) * p + (o.engine === "google" && o.resolvePoisoned ? p : 0);
}

export interface EngineLine { engine: string; device: string; keywords: number }
export interface Estimate { lines: { engine: string; device: string; keywords: number; perCheck: number; total: number }[]; secondLook: number; total: number }

/** The estimate of one run: a line per search engine and device, plus the second look (1% of checks with the fix on, 3% off, at the priority price). */
export function estimateRun(rates: Rates, o: { depth: number; priority: Priority; resolvePoisoned: boolean; recheck: boolean; lines: EngineLine[] }): Estimate {
  const lines = o.lines.map((l) => {
    const perCheck = checkPrice(rates, { depth: o.depth, priority: o.priority, engine: l.engine, resolvePoisoned: o.resolvePoisoned });
    return { ...l, perCheck, total: perCheck * l.keywords };
  });
  const checks = o.lines.reduce((s, l) => s + l.keywords, 0);
  const rate = o.resolvePoisoned ? 0.01 : 0.03;
  const second = o.recheck ? checks * rate * checkPrice(rates, { depth: o.depth, priority: "priority", engine: "google", resolvePoisoned: o.resolvePoisoned }) : 0;
  return { lines, secondLook: second, total: lines.reduce((s, l) => s + l.total, 0) + second };
}

/** Runs a month for a schedule: every N days, weekly, two-weekly or monthly. */
export function runsPerMonth(everyDays: number): number {
  return everyDays <= 0 ? 0 : Math.round((30 / everyDays) * 10) / 10;
}
