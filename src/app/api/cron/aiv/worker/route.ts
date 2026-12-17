import { after, NextResponse, type NextRequest } from "next/server";
import { closeSnapshots, runWorker } from "@/lib/aiv/jobs";
import { cronAuthorized } from "@/lib/aiv/secret";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * Drains the AI Visibility queue once. Pages never run workers inside their own request: Run now, Rerun, Retry and the
 * report's actions call this route (secret header only) without waiting for it. The deadline is taken at the start of the
 * request, so a job is only claimed when it can finish before this function's own time limit.
 */
export async function POST(request: NextRequest) {
  const deadline = Date.now() + (maxDuration - 20) * 1000;
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const snapshot = request.nextUrl.searchParams.get("snapshot");
  const snapshotId = snapshot && /^[0-9a-f-]{36}$/i.test(snapshot) ? snapshot : undefined;
  const admin = createAdminClient();
  // answer at once and work after the answer, so the caller letting go never cuts a paid call off
  after(async () => {
    try {
      const out = await runWorker(admin, 0, { snapshotId, deadline });
      if (snapshotId) await closeSnapshots(admin, [snapshotId]);
      console.log(JSON.stringify({ at: "aiv-worker", out }));
    } catch (e) { console.error("[aiv-worker]", e instanceof Error ? e.message : e); }
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
}
