import { NextResponse } from "next/server";
import { getSession } from "@/lib/analytics/client-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Read-only speed check for owners and admins: runs the queries the slow pages run, once with the signed-in user
 * (row-level security applies) and once with the service role (it doesn't), from the server region, and returns how
 * long each took. Nothing is written.
 */
export async function GET() {
  const t0 = Date.now();
  const { client } = await getSession();
  const session = Date.now() - t0;
  if (!client || !["owner", "admin"].includes(client.role)) return NextResponse.json({ error: "Owners and admins only." }, { status: 403 });
  const user = await createClient();
  const admin = createAdminClient();
  const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const end = new Date(Date.now() - 864e5).toISOString().slice(0, 10), start = new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
  const time = async (label: string, run: () => PromiseLike<{ error?: unknown; data?: unknown; count?: number | null }>) => {
    const t = Date.now();
    try {
      const r = await run();
      const n = Array.isArray(r.data) ? r.data.length : r.count ?? (r.data ? 1 : 0);
      return { label, ms: Date.now() - t, rows: n, error: r.error ? String((r.error as { message?: string }).message ?? r.error) : null };
    } catch (e) { return { label, ms: Date.now() - t, rows: 0, error: e instanceof Error ? e.message : String(e) }; }
  };
  const id = client.id;
  const both = (label: string, q: (db: typeof user) => PromiseLike<{ error?: unknown; data?: unknown; count?: number | null }>) => [
    () => time(`${label} · user`, () => q(user)), () => time(`${label} · service`, () => q(admin)),
  ];
  const checks = [
    ...both("1 row (clients)", (db) => db.from("clients").select("id").eq("id", id)),
    ...both("clarity count 90d", (db) => db.from("clarity_behavior_metrics").select("id", { count: "exact", head: true }).eq("client_id", id).gte("metric_date", since)),
    ...both("clarity 1000 rows", (db) => db.from("clarity_behavior_metrics").select("metric_date, dimension, value, metric, count").eq("client_id", id).gte("metric_date", since).order("metric_date", { ascending: false }).order("id").range(0, 999)),
    ...both("gbp summary rpc", (db) => db.rpc("get_gbp_summary", { p_client_id: id, p_start: start, p_end: end, p_resource_id: null })),
    ...both("gbp trends rpc", (db) => db.rpc("get_analytics_trends", { p_client_id: id, p_start: start, p_end: end, p_provider: "gbp", p_granularity: "day", p_compare: true })),
    ...both("integration status rpc", (db) => db.rpc("get_integration_status", { p_client_id: id })),
    ...both("seo overview rpc", (db) => db.rpc("get_seo_overview", { p_client_id: id, p_start: start, p_end: end })),
    ...both("gbp reviews", (db) => db.from("gbp_reviews").select("id, rating").eq("client_id", id).limit(1000)),
  ];
  const results = [];
  // one at a time, so each time is the query's own
  for (const c of checks) results.push(await c());
  return NextResponse.json({ region: process.env.VERCEL_REGION ?? "local", client: client.name, sessionMs: session, results },
    { headers: { "Cache-Control": "no-store" } });
}
