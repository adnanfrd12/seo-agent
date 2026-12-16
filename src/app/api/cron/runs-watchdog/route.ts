import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/aiv/secret";
import { notifyOps } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

/**
 * The watchdog (brief "Runs never stuck", Part 4 rule 4). A small route of its own: it shares no code with the tick, the sweep or the workers,
 * so a broken tick cannot silence it. Called every 5 minutes by the backup Supabase Cron job. It records that it ran and tells the operations
 * webhook when background work has stopped or a run is not moving. At most one message every 6 hours, so a long outage is not a flood.
 */
async function handle(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const admin = createAdminClient();
    const now = Date.now();
    const { data: hb } = await admin.from("ort_heartbeat").select("last_tick_at, tick_interval_seconds, last_alert_at").eq("id", 1).maybeSingle();
    const every = (hb?.tick_interval_seconds ?? 60) * 1000;
    const tickAge = hb?.last_tick_at ? now - new Date(hb.last_tick_at).getTime() : null;
    const clockStopped = tickAge == null || tickAge > 5 * every;

    const cutoff = new Date(now - 30 * 60_000).toISOString();
    const quiet = async (table: string, open: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const q = open(admin.from(table).select("id", { count: "exact", head: true }));
      const { count } = await q.is("ending_cause", null).or(`last_progress_at.lt.${cutoff},last_progress_at.is.null`).lt("started_at", cutoff);
      return (count as number | null) ?? 0;
    };
    const notMoving = (await Promise.all([
      quiet("aiv_snapshots", (q) => q.is("finished_at", null)),
      quiet("ort_runs", (q) => q.in("status", ["queued", "running"])),
      quiet("rt_runs", (q) => q.in("status", ["queued", "running"])),
    ]).catch(() => [0, 0, 0])).reduce((a, b) => a + b, 0);

    const lastAlert = hb?.last_alert_at ? new Date(hb.last_alert_at).getTime() : 0;
    let alerted = false;
    if ((clockStopped || notMoving > 0) && now - lastAlert > 6 * 3600_000) {
      alerted = true;
      await notifyOps(
        clockStopped ? "Background work has stopped. Runs are not moving." : `${notMoving} run${notMoving === 1 ? " is" : "s are"} not moving`,
        clockStopped
          ? `The last tick was ${tickAge == null ? "never" : `${Math.round(tickAge / 60_000)} minutes ago`}. Open any tracker screen to start it again, then check Supabase Cron.`
          : "No result has come in for 30 minutes. Use Continue run or Stop run on the tracker list.",
      );
    }
    await admin.from("ort_heartbeat").update({ last_watchdog_at: new Date(now).toISOString(), ...(alerted ? { last_alert_at: new Date(now).toISOString() } : {}) }).eq("id", 1);
    return NextResponse.json({ clockStopped, notMoving, alerted });
  } catch (e) {
    console.error("[runs-watchdog]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Watchdog failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
