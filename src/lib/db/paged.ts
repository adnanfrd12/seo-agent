/**
 * Reads every row of a query, 1,000 at a time. The database API returns at most 1,000 rows per request whatever
 * `.limit()` asks for, so large reads (e.g. Clarity's per-page metrics) silently lost most of their rows.
 * `build(from, to)` must return the same query each time with `.range(from, to)` applied (and a stable order).
 *
 * The first page is read alone (most reads fit in it); after a full page the next pages are read a few at a time
 * in parallel, so 11 pages cost about 4 round trips instead of 11. Rows keep their order.
 */
const PAGE = 1000;
const AT_ONCE = 4;

export async function pagedRows<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 50_000): Promise<{ data: T[]; error: unknown }> {
  const first = await build(0, PAGE - 1);
  if (first.error) return { data: [], error: first.error };
  const out: T[] = [...(first.data ?? [])];
  if ((first.data?.length ?? 0) < PAGE) return { data: out, error: null };
  for (let from = PAGE; from < max; from += PAGE * AT_ONCE) {
    const starts = Array.from({ length: AT_ONCE }, (_, i) => from + i * PAGE).filter((s) => s < max);
    const pages = await Promise.all(starts.map((s) => build(s, s + PAGE - 1)));
    for (const p of pages) {
      if (p.error) return { data: out, error: p.error };
      out.push(...(p.data ?? []));
      if ((p.data?.length ?? 0) < PAGE) return { data: out, error: null };
    }
  }
  return { data: out, error: null };
}
