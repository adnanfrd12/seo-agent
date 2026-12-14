import "server-only";
import { timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/lib/env";

/** The worker and tick routes accept only the cron caller's secret, compared in constant time. */
export function cronAuthorized(header: string | null): boolean {
  const given = Buffer.from(header ?? "");
  const want = Buffer.from(`Bearer ${serverEnv().CRON_SECRET}`);
  return given.length === want.length && timingSafeEqual(given, want);
}
