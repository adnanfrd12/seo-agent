import { NextResponse, type NextRequest } from "next/server";
import { collect, settle, verify, type RunConfig } from "@/lib/rank-tracker/engine";
import type { List } from "@/lib/rank-tracker/shared";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * DataForSEO calls this when one Rank Tracker search is finished (pingback_url set when the task was posted).
 * `t` is our task id, signed with the server secret, so only links we handed out are accepted. The result itself is
 * fetched from DataForSEO with the organization's own login (never trusted from the request).
 */
export async function GET(request: NextRequest) {
  const t = request.nextUrl.searchParams.get("t") ?? "", s = request.nextUrl.searchParams.get("s") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(t) || !verify(t, s)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data: task } = await admin.from("rt_tasks").select("id, run_id, client_id, keyword, list, lat, lng, dfs_id, attempts, updated_at, status").eq("id", t).maybeSingle();
  if (!task || task.status !== "posted") return NextResponse.json({ ok: true });
  const { data: run } = await admin.from("rt_runs").select("config").eq("id", task.run_id).maybeSingle();
  if (!run) return NextResponse.json({ ok: true });
  await collect(admin, { ...task, list: task.list as List }, run.config as RunConfig);
  await settle(admin, task.run_id);
  return NextResponse.json({ ok: true });
}
