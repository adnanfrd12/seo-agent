/**
 * Development-only database timing: set DB_TIMING=1 to log every Supabase request (time, method, table or RPC,
 * rows returned). Off by default and in production, so it costs nothing there.
 */
export function timedFetch(): typeof fetch | undefined {
  if (process.env.DB_TIMING !== "1") return undefined;
  return async (input, init) => {
    const t0 = performance.now();
    const res = await fetch(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
    const range = res.headers.get("content-range") ?? "";
    console.log(`[db] ${Math.round(performance.now() - t0)}ms ${init?.method ?? "GET"} ${path} ${range}`);
    return res;
  };
}
