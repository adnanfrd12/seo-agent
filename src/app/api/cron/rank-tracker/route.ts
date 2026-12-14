import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/env";
import { loggedRun } from "@/lib/jobs/log";
import { cronTick } from "@/lib/rank-tracker/engine";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

function authorized(request: NextRequest): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${serverEnv().CRON_SECRET}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

/**
 * Google Business Rank Tracker: finishes open runs (searches whose pingback was missed) and starts scheduled scans
 * that are due, inside the automatic share of each organization's daily DataForSEO budget.
 */
async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  try {
    // ?sweep=1 (every 5 minutes): finish open runs only; the twice-daily call also starts scheduled scans
    const sweep = request.nextUrl.searchParams.get("sweep") === "1";
    const summary = sweep
      ? await cronTick(admin, Date.now() + 100_000, { sweepOnly: true })
      : await loggedRun(admin, "rank-tracker", () => cronTick(admin, Date.now() + 270_000));
    return NextResponse.json(summary);
  } catch {
    return NextResponse.json({ error: "Rank tracker run failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
