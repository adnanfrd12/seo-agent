import { NextResponse, type NextRequest } from "next/server";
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
  try {
    return NextResponse.json(await tick(createAdminClient(), deadline));
  } catch (e) {
    console.error("[aiv-tick]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Tick failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
