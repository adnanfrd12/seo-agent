import { after, NextResponse, type NextRequest } from "next/server";
import { tick } from "@/lib/aiv/jobs";
import { cronAuthorized } from "@/lib/aiv/secret";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * AI Visibility tick (brief section 6A), called every minute by Supabase Cron (pg_cron + pg_net; see
 * docs/ai-visibility/OPERATIONS.md): queue due trackers, requeue stuck jobs, drain the queue while a job can still
 * finish inside this function's time. Never reachable by a signed-in user.
 */
async function handle(request: NextRequest) {
  const deadline = Date.now() + (maxDuration - 20) * 1000;
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // answer at once and work after the answer: the callers (Supabase Cron through pg_net, a page's kick) stop waiting after a
  // few seconds, and after() keeps this function working up to its own time limit whatever the caller does
  after(async () => {
    try { console.log(JSON.stringify({ at: "aiv-tick", out: await tick(createAdminClient(), deadline) })); }
    catch (e) { console.error("[aiv-tick]", e instanceof Error ? e.message : e); }
  });
  return NextResponse.json({ accepted: true }, { status: 202 });
}

export const GET = handle;
export const POST = handle;
