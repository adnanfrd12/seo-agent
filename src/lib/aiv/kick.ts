import "server-only";
import { after } from "next/server";
import { appUrl } from "@/lib/app-url";

/**
 * Starts background work for AI Visibility without running it inside the page's own request (a page's time limit would cut a
 * paid call off after the provider billed it). After the answer is sent, this posts to the worker route (or the tick route) with
 * the cron secret and does not wait for the work: the route has its own 300 second limit. When the address or the secret is
 * missing, nothing is posted and the every-minute tick picks the work up.
 */
export function kickWorker(o: { snapshotId?: string | null; route?: "worker" | "tick" } = {}) {
  const base = appUrl();
  const secret = process.env.CRON_SECRET ?? "";
  if (!base || secret.length < 16) {
    console.error("[aiv-kick] not sent: NEXT_PUBLIC_APP_URL or CRON_SECRET is missing; the tick will pick the work up");
    return;
  }
  const path = o.route === "tick" ? "/api/cron/aiv" : "/api/cron/aiv/worker";
  const url = `${base}${path}${o.snapshotId ? `?snapshot=${encodeURIComponent(o.snapshotId)}` : ""}`;
  after(async () => {
    // the request is sent and handed over; waiting a few seconds is enough for the route to accept it, then this side lets go
    await fetch(url, { method: "POST", headers: { authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) })
      .catch((e) => { if (!(e instanceof Error && /abort|timeout/i.test(e.name + e.message))) console.error("[aiv-kick]", e instanceof Error ? e.message : e); });
  });
}
