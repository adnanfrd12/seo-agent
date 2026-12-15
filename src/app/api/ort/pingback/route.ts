import { NextResponse, type NextRequest } from "next/server";
import { enqueue } from "@/lib/aiv/queue";
import { pingbackOk } from "@/lib/ort/provider";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

/**
 * DataForSEO calls this when a task is ready (brief section 6A). It verifies the signed secret, queues a collect job for
 * that task and returns at once. The tag is the check's own id. The poll job is the safety net when a pingback is missed.
 */
async function handle(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const id = q.get("id"), tag = q.get("tag");
  if (!id || !tag || !pingbackOk(tag, q.get("sig"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data: c } = await admin.from("ort_checks").select("id, client_id, run_id, engine, status, provider_task_id").eq("id", tag).maybeSingle();
  if (!c || c.provider_task_id !== id) return NextResponse.json({ ok: true });   // unknown or stale: nothing to do
  if (c.status === "posted") await enqueue(admin, [{ client_id: c.client_id, kind: "ort_serp_collect", payload: { run_id: c.run_id, check_id: c.id, engine: c.engine }, idempotency_key: `ort-collect:${id}`, max_attempts: 3, timeout_seconds: 120 }]);
  return NextResponse.json({ ok: true });
}
export const GET = handle;
export const POST = handle;
