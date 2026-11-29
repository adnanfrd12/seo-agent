import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { AUTO_SHARE, BudgetError, runBudgets } from "@/lib/dataforseo/budget";
import { serverEnv } from "@/lib/env";
import { runScan } from "@/lib/geogrid/run";
import { estimate, MONTH_DAYS, scanSeconds } from "@/lib/geogrid/shared";
import { loggedRun } from "@/lib/jobs/log";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

function authorized(request: NextRequest): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${serverEnv().CRON_SECRET}`);
  return given.length === want.length && timingSafeEqual(given, want);
}

/**
 * Daily: Geo-Grid monthly re-scans. Each active schedule whose last scan is a month old is scanned again with the
 * same keyword, grid size and radius (so scans compare point by point), inside the automatic share of the
 * organization's daily DataForSEO budget. One that doesn't fit today's budget waits for the next day. Archived
 * clients are paused. Unlike most automatic jobs these run whether or not the dashboard was opened recently:
 * someone asked for them.
 */
async function handle(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const deadline = Date.now() + 270_000;
  try {
    const summary = await loggedRun(admin, "geogrid", async () => {
      const due = new Date(Date.now() - (MONTH_DAYS - 0.5) * 86_400_000).toISOString();
      const { data, error } = await admin.from("geogrid_schedules").select("id, client_id, keyword, grid_size, radius_miles, last_run_at, clients!inner(archived_at)")
        .eq("active", true).is("clients.archived_at", null).or(`last_run_at.is.null,last_run_at.lt.${due}`).order("last_run_at", { ascending: true, nullsFirst: true }).limit(200);
      if (error) return { error: error.message };
      const budgets = runBudgets(admin);
      let scanned = 0, waiting = 0, failed = 0;
      for (const s of data ?? []) {
        // only start a scan that can finish before the run's time limit (a 13 x 13 takes about two minutes)
        if (Date.now() + scanSeconds(s.grid_size) * 1000 > deadline) { waiting++; continue; }
        if ((await budgets.under(s.client_id, AUTO_SHARE, estimate(s.grid_size))) !== true) { waiting++; continue; }
        try {
          await runScan({ admin, clientId: s.client_id, source: "auto" }, { keyword: s.keyword, size: s.grid_size, radiusMiles: Number(s.radius_miles), source: "monthly", tag: "Monthly" });
          await admin.from("geogrid_schedules").update({ last_run_at: new Date().toISOString(), last_error: null }).eq("id", s.id);
          scanned++;
        } catch (e) {
          if (e instanceof BudgetError) { waiting++; continue; } // retried tomorrow
          failed++;
          // marked as run so a failing scan isn't paid for again every day; the message shows on the tab
          await admin.from("geogrid_schedules").update({ last_run_at: new Date().toISOString(), last_error: e instanceof Error ? e.message.slice(0, 300) : "Scan failed" }).eq("id", s.id);
        }
      }
      return { due: data?.length ?? 0, scanned, waiting, failed, skipped: budgets.skipped() };
    });
    return NextResponse.json(summary);
  } catch {
    return NextResponse.json({ error: "Geo-grid run failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
