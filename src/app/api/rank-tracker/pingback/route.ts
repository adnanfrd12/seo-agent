import { NextResponse, type NextRequest } from "next/server";
import { collect, settle, verify, type RunConfig } from "@/lib/rank-tracker/engine";
import type { List } from "@/lib/rank-tracker/shared";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
/** A run is recounted at most once every 10 seconds: a 169-point run sends 169 pingbacks within a minute or two. */
const SETTLE_EVERY_MS = 10_000;

/**
 * DataForSEO calls this when one Rank Tracker search is finished (pingback_url set when the task was posted).
 * `t` is our task id, signed with the server secret, so only links we handed out are accepted. The result itself is
 * fetched from DataForSEO with the organization's own login (never trusted from the request).
 */
export async function GET(request: NextRequest) {
  const t = request.nextUrl.searchParams.get("t") ?? "", s = request.nextUrl.searchParams.get("s") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(t) || !verify(t, s)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data: task } = await admin.from("rt_tasks").select("id, run_id, client_id, keyword, list, lat, lng, dfs_id, attempts, updated_at, posts, posted_at, boost, status").eq("id", t).maybeSingle();
  if (!task || task.status !== "posted") return NextResponse.json({ ok: true });
  const { data: run } = await admin.from("rt_runs").select("config").eq("id", task.run_id).maybeSingle();
  if (!run) return NextResponse.json({ ok: true });
  await collect(admin, { ...task, list: task.list as List }, run.config as RunConfig);
  // one recount per run every 10 s (a conditional update, so two pingbacks at once can't both win); a recount skipped
  // here is done by the next pingback or by the sweep, which closes the run when every search is in
  const now = Date.now();
  const { data: mine } = await admin.from("rt_runs").update({ settled_at: new Date(now).toISOString() }).eq("id", task.run_id)
    .or(`settled_at.is.null,settled_at.lt.${new Date(now - SETTLE_EVERY_MS).toISOString()}`).select("id");
  if (mine?.length) await settle(admin, task.run_id);
  return NextResponse.json({ ok: true });
}
