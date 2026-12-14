import { NextResponse, type NextRequest } from "next/server";
import { closeSnapshots, runWorker } from "@/lib/aiv/jobs";
import { cronAuthorized } from "@/lib/aiv/secret";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Drains the AI Visibility queue once. Started by the tick and right after a manual action; secret header only. */
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const snapshotId = request.nextUrl.searchParams.get("snapshot") ?? undefined;
  const admin = createAdminClient();
  const out = await runWorker(admin, (maxDuration - 20) * 1000, { snapshotId });
  if (snapshotId) await closeSnapshots(admin, [snapshotId]);
  return NextResponse.json(out);
}
