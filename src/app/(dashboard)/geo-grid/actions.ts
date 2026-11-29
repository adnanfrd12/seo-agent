"use server";

import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import { BudgetError } from "@/lib/dataforseo/budget";
import { DfsError } from "@/lib/dataforseo/client";
import { competitorsIn, loadScanPoints, runScan, ScanError, upsertSchedule } from "@/lib/geogrid/run";
import { GRID_SIZES, RADII_MILES, type Metrics, type Ranks } from "@/lib/geogrid/shared";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type R = { ok: true; message: string; id?: string } | { ok: false; error: string };
const PATH = "/geo-grid";
const money = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;

async function editor() {
  const { user, client } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  if (!["owner", "admin"].includes(client.role)) return { error: "Only owners and admins can run scans." } as const;
  return { user, client } as const;
}
const valid = (size: number, radius: number) => (GRID_SIZES as readonly number[]).includes(size) && (RADII_MILES as readonly number[]).includes(radius);
function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof BudgetError || e instanceof DfsError || e instanceof ScanError) return { ok: false, error: e.message };
  console.error("geo-grid", e);
  return { ok: false, error: "The scan failed. Try again in a few minutes." };
}

/** Owner/admin: runs a new scan now (DataForSEO, about $0.0025 per point) and optionally re-scans it monthly. */
export async function pullScanAction(input: { keyword: string; size: number; radiusMiles: number; target?: { name: string; cid: string | null } | null; tag?: string; monthly?: boolean }): Promise<R> {
  const g = await editor();
  if ("error" in g) return { ok: false, error: g.error! };
  const size = Number(input.size), radius = Number(input.radiusMiles);
  if (!valid(size, radius)) return { ok: false, error: "Choose a grid size and radius." };
  const keyword = String(input.keyword ?? "").trim();
  if (keyword.length < 2) return { ok: false, error: "Enter a keyword." };
  const target = input.target && input.target.name?.trim() ? { name: input.target.name.trim().slice(0, 120), cid: input.target.cid ? String(input.target.cid).slice(0, 40) : null } : null;
  const admin = createAdminClient();
  try {
    const r = await runScan({ admin, clientId: g.client.id, source: "manual" }, { keyword, size, radiusMiles: radius, target, tag: input.tag, source: "manual", userId: g.user?.id ?? null });
    let note = "";
    if (input.monthly && !target) {
      await upsertSchedule(admin, g.client.id, { keyword, size, radiusMiles: radius, userId: g.user?.id ?? null, ranNow: true });
      note = " Re-scanned monthly from now on.";
    }
    revalidatePath(PATH);
    const m = r.metrics;
    return { ok: true, id: r.id, message: `Found at ${m.found} of ${m.searched} points${m.agr != null ? ` · AGR ${m.agr.toFixed(2)}` : ""} · ${money(r.cost)}.${note}` };
  } catch (e) { return fail(e); }
}

export interface PointDetail { row: number; col: number; lat: number; lng: number; rank: number | null; top: { title: string; rank: number; cid: string | null; address: string | null; rating: number | null; reviews: number | null }[] }
export interface Rival { name: string; cid: string | null; points: number; best: number; ranks: Ranks; metrics: Metrics }

/** Anyone on the client: every point of a stored scan with its top 3, and the businesses seen (their own grids). */
export async function scanDetailAction(id: string): Promise<{ ok: true; points: PointDetail[]; rivals: Rival[] } | { ok: false; error: string }> {
  const { client } = await getSession();
  if (!client) return { ok: false, error: "No client selected." };
  const pts = await loadScanPoints(await createClient(), client.id, String(id));
  if (!pts) return { ok: false, error: "Scan not found." };
  const size = Math.round(Math.sqrt(pts.length));
  return {
    ok: true,
    points: pts.map((p) => ({ row: p.row, col: p.col, lat: p.lat, lng: p.lng, rank: p.rank, top: p.top.slice(0, 10).map((t) => ({ title: t.title, rank: t.rank, cid: t.cid, address: t.address ?? null, rating: t.rating ?? null, reviews: t.reviews ?? null })) })),
    rivals: competitorsIn(pts, size),
  };
}

/** Owner/admin: monthly re-scan of a keyword (runs with the daily automatic jobs; the first one by tomorrow). */
export async function addScheduleAction(input: { keyword: string; size: number; radiusMiles: number }): Promise<R> {
  const g = await editor();
  if ("error" in g) return { ok: false, error: g.error! };
  const size = Number(input.size), radius = Number(input.radiusMiles);
  if (!valid(size, radius)) return { ok: false, error: "Choose a grid size and radius." };
  if (String(input.keyword ?? "").trim().length < 2) return { ok: false, error: "Enter a keyword." };
  try {
    await upsertSchedule(createAdminClient(), g.client.id, { keyword: input.keyword, size, radiusMiles: radius, userId: g.user?.id ?? null });
    revalidatePath(PATH);
    return { ok: true, message: "Added. The first scan runs with tomorrow's automatic jobs, then every month." };
  } catch (e) { return fail(e); }
}

/** Owner/admin: pause / resume, or stop (remove) a monthly re-scan. Past scans are kept. */
export async function updateScheduleAction(id: string, change: "pause" | "resume" | "remove"): Promise<R> {
  const g = await editor();
  if ("error" in g) return { ok: false, error: g.error! };
  const admin = createAdminClient();
  const q = admin.from("geogrid_schedules");
  const { error } = change === "remove"
    ? await q.delete().eq("client_id", g.client.id).eq("id", id)
    : await q.update({ active: change === "resume" }).eq("client_id", g.client.id).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(PATH);
  return { ok: true, message: change === "remove" ? "Monthly re-scan stopped. Past scans are kept." : change === "pause" ? "Paused." : "Resumed." };
}
