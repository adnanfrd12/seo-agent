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

/**
 * Reads rows whose column is in a long list. A filter like `.in("keyword_id", ids)` travels in the request address, and an
 * address with more than a few hundred ids is refused ("Bad Request"), so the list goes out in chunks (200 by default, fewer
 * for long text values), a few chunks at a time, each chunk read page by page. Rows come back in chunk order.
 * `build(chunk, from, to)` must return the same query for the chunk with `.range(from, to)` applied (and a stable order).
 */
export async function pagedIn<T, V extends string | number = string>(values: V[], build: (chunk: V[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 200): Promise<{ data: T[]; error: unknown }> {
  const uniq = [...new Set(values)];
  const chunks: V[][] = [];
  for (let i = 0; i < uniq.length; i += size) chunks.push(uniq.slice(i, i + size));
  const out: T[] = [];
  for (let i = 0; i < chunks.length; i += AT_ONCE) {
    const res = await Promise.all(chunks.slice(i, i + AT_ONCE).map((c) => pagedRows<T>((a, b) => build(c, a, b))));
    for (const r of res) {
      if (r.error) return { data: out, error: r.error };
      out.push(...r.data);
    }
  }
  return { data: out, error: null };
}
