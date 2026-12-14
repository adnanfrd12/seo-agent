export const RANGES: { value: 7 | 30 | 90 | 180; label: string }[] = [{ value: 7, label: "Last 7 days" }, { value: 30, label: "Last 30 days" }, { value: 90, label: "Last 90 days" }, { value: 180, label: "Last 180 days" }];

/** "Sep 15 to Dec 14, 2026": the default 90-day range written out, in the client's time zone. */
export function rangeLabel(days: number, timeZone: string): string {
  const now = Date.now();
  const f = (t: number, year: boolean) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone });
  return `${f(now - (days - 1) * 864e5, false)} to ${f(now, true)}`;
}
