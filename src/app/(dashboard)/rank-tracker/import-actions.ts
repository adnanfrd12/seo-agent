"use server";

import { pagedRows } from "@/lib/db/paged";
import { createHash } from "node:crypto";
import { z } from "zod";
import { revalidatePath } from "@/lib/revalidate";
import { getSession } from "@/lib/analytics/client-context";
import type { RunConfig, TopEntry } from "@/lib/rank-tracker/engine";
import { distanceM, normName, pointMetrics } from "@/lib/rank-tracker/shared";
import { gridOf } from "@/lib/rank-tracker/seo-utils";
import { createAdminClient } from "@/lib/supabase/admin";

type Fail = { ok: false; error: string };
type R<T = object> = ({ ok: true } & T) | Fail;
const PATH = "/rank-tracker";

async function editor() {
  const { user, client } = await getSession();
  if (!client) return { error: "No client selected." } as const;
  if (!["owner", "admin"].includes(client.role)) return { error: "Only owners and admins can import or change runs." } as const;
  return { user, client } as const;
}
/** The platform administrators' switch for this organization: may its owners and admins change run dates? */
async function runDatesAllowed(admin: ReturnType<typeof createAdminClient>, orgId: string): Promise<boolean> {
  const { data, error } = await admin.from("organizations").select("allow_run_dates").eq("id", orgId).maybeSingle();
  return !error && !!data?.allow_run_dates;
}
const fail = (e: unknown): Fail => ({ ok: false, error: e instanceof Error ? e.message : "Something went wrong. Try again." });
const validDate = (s: string) => { const t = Date.parse(s); return Number.isFinite(t) && t > Date.UTC(2015, 0, 1) && t < Date.now() + 2 * 864e5; };

/** One SEO Utils snapshot, read in the browser: points as [lat, lng, rank] (rank null = not in the top 20). */
const business = z.object({ name: z.string().max(300), avgRank: z.number().nullable(), solv: z.number().nullable(), rating: z.number().nullable(), reviews: z.number().nullable(), photos: z.number().nullable() });
const snapshot = z.object({
  fileName: z.string().max(300),
  title: z.string().max(300),
  generatedText: z.string().max(100).nullable(),
  generatedAt: z.string().max(40).nullable(),
  comparisonText: z.string().max(100).nullable(),
  keywords: z.array(z.object({
    keyword: z.string().min(1).max(200),
    points: z.array(z.tuple([z.number(), z.number(), z.number().nullable()])).min(1).max(2500),
    businesses: z.array(business).max(20),
  })).min(1).max(500),
});
export type ImportSnapshot = z.infer<typeof snapshot>;

/**
 * Imports one SEO Utils snapshot into a scan as one finished run (Google Maps list): every keyword's rank at every point.
 * The run's date is the file's "Generated" date, or the date picked in the dialog when the organization may change run dates.
 * When the file's points sit on the scan's own grid, the run uses the scan's points, so it compares with the scan's other runs.
 * Keywords the scan does not have yet are added (tracked in future runs only when asked). The same file is never imported twice.
 */
export async function importSeoUtilsAction(scanId: string, input: ImportSnapshot, opts: { at?: string | null; trackNew?: boolean } = {}): Promise<R<{ message: string; runId: string }>> {
  try {
    const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
    const p = snapshot.safeParse(input);
    if (!p.success) return { ok: false, error: "This file doesn't look like an SEO Utils grid report." };
    const snap = p.data;
    const admin = createAdminClient();
    const { data: scan } = await admin.from("rt_scans").select("*").eq("id", scanId).eq("client_id", g.client.id).maybeSingle();
    if (!scan) return { ok: false, error: "Scan not found." };
    if (scan.source === "lbm") return { ok: false, error: "This scan is synced from Local Brand Manager. Import SEO Utils snapshots into one of your own scans." };

    // the date: the file's own, or the chosen one when the organization may change run dates
    const picked = opts.at && opts.at !== snap.generatedAt ? opts.at : null;
    if (picked && !(await runDatesAllowed(admin, g.client.organizationId))) return { ok: false, error: "Changing a run's date is switched off for this organization." };
    const at = picked ?? snap.generatedAt;
    if (!at || !validDate(at)) return { ok: false, error: "The file has no readable date. Pick the date of this snapshot." };

    const key = createHash("sha256").update(JSON.stringify([snap.title, snap.generatedText, snap.keywords.map((k) => [k.keyword, k.points.map((x) => x[2])])])).digest("hex").slice(0, 32);
    const { data: dup } = await admin.from("rt_runs").select("id, created_at").eq("scan_id", scan.id).eq("config->>import_key", key).limit(1).maybeSingle();
    if (dup) return { ok: false, error: `This snapshot is already in this scan (the run of ${new Date(dup.created_at).toUTCString().slice(5, 22)} UTC).` };

    // the grid: the scan's own points when every file point sits on one of them, else the file's points laid out row by row
    const filePts = snap.keywords[0].points.map(([lat, lng]) => ({ lat, lng }));
    const { data: last } = await admin.from("rt_runs").select("config").eq("scan_id", scan.id).in("status", ["complete", "partial"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const own = ((last?.config as RunConfig | undefined)?.points ?? []);
    const tol = Math.max(30, Number(scan.spacing_m ?? 0) * 0.3);
    let points: RunConfig["points"];
    let slot: number[]; // file point i -> index into points
    const ownSlot = own.length === filePts.length ? filePts.map((fp) => { let best = -1, bd = Infinity; own.forEach((op, j) => { const d = distanceM(fp, op); if (d < bd) { bd = d; best = j; } }); return bd <= tol ? best : -1; }) : null;
    if (ownSlot && !ownSlot.includes(-1) && new Set(ownSlot).size === ownSlot.length) { points = own; slot = ownSlot; }
    else {
      const grid = gridOf(filePts);
      const cols = grid ? Math.max(...grid.map((x) => x.col)) + 1 : 0;
      const order = filePts.map((fp, i) => ({ fp, i, rc: grid?.[i] ?? null })).sort((a, b) => (a.rc && b.rc ? a.rc.row - b.rc.row || a.rc.col - b.rc.col : a.i - b.i));
      points = order.map((o, n) => ({ idx: o.rc ? o.rc.row * cols + o.rc.col : n, lat: o.fp.lat, lng: o.fp.lng, row: o.rc?.row ?? null, col: o.rc?.col ?? null }));
      slot = new Array(filePts.length); order.forEach((o, n) => { slot[o.i] = n; });
    }
    const posKey = (lat: number, lng: number) => `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const slotOf = new Map(filePts.map((fp, i) => [posKey(fp.lat, fp.lng), slot[i]]));

    // keywords: matched by name; new ones are added (checked in future runs only when asked)
    const { data: kwRows, error: ke } = await pagedRows<{ id: string; keyword: string }>((a, b) => admin.from("rt_keywords").select("id, keyword").eq("scan_id", scan.id).is("deleted_at", null).order("id").range(a, b));
    if (ke) return { ok: false, error: (ke as { message?: string }).message ?? "The keywords could not be read." };
    const byName = new Map((kwRows ?? []).map((k) => [normName(k.keyword as string), k.id as string]));
    let added = 0;
    const kwIds: string[] = [];
    for (const k of snap.keywords) {
      let id = byName.get(normName(k.keyword));
      if (!id) {
        const { data, error } = await admin.from("rt_keywords").insert({ scan_id: scan.id, client_id: g.client.id, keyword: k.keyword.trim().slice(0, 200), tracking: !!opts.trackNew }).select("id").single();
        if (error) return { ok: false, error: `Couldn't add the keyword "${k.keyword}": ${error.message}` };
        id = data.id as string; byName.set(normName(k.keyword), id); added++;
      }
      kwIds.push(id);
    }

    const ranksOf = (k: ImportSnapshot["keywords"][number]) => {
      const out: (number | null)[] = points.map(() => -1);
      for (const [lat, lng, r] of k.points) { const s = slotOf.get(posKey(lat, lng)); if (s != null) out[s] = r; }
      return out;
    };
    const biz = scan.business as RunConfig["business"];
    const cfg: RunConfig & Record<string, unknown> = {
      points, center: { lat: Number(scan.center_lat), lng: Number(scan.center_lng) }, shape: scan.shape, size: scan.grid_size, unit: scan.unit, mode: scan.mode,
      radiusM: Number(scan.radius_m), spacingM: Number(scan.spacing_m), lists: ["maps"], priority: scan.priority, language: scan.language_code, device: scan.device,
      zoom: scan.zoom, zooms: { maps: scan.zoom }, business: biz, keywordIds: kwIds,
      import_key: key,
      import: { source: "seo_utils", file: snap.fileName, title: snap.title, generated: snap.generatedText, comparison: snap.comparisonText, businesses: Object.fromEntries(snap.keywords.map((k, i) => [kwIds[i], k.businesses])) },
    };
    const total = kwIds.length * points.length;
    const { data: run, error: re } = await admin.from("rt_runs").insert({
      scan_id: scan.id, client_id: g.client.id, status: "complete", trigger: "manual", config: cfg, total, done: total, failed: 0, est_cost: 0, cost: 0,
      created_at: at, started_at: at, finished_at: at, created_by: g.user?.id ?? null, note: `Imported from SEO Utils: ${snap.fileName}`.slice(0, 300),
    }).select("id").single();
    if (re) return { ok: false, error: `Couldn't save the run: ${re.message}` };
    const runId = run.id as string;
    try {
      const results = snap.keywords.map((k, i) => {
        const ranks = ranksOf(k), m = pointMetrics(ranks);
        return { run_id: runId, scan_id: scan.id, client_id: g.client.id, keyword_id: kwIds[i], keyword: k.keyword.trim().slice(0, 200), list: "maps", ranks, created_at: at,
          agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched, top3: m.top3, top10: m.top10, top20: m.top20 };
      });
      const { error: e1 } = await admin.from("rt_results").upsert(results, { onConflict: "run_id,keyword_id,list" });
      if (e1) throw new Error(e1.message);
      // one row per point (as our own runs keep them), for the Spot tab and the map: the file gives only this business's rank there
      const me = (r: number): TopEntry => ({ title: biz.name, cid: biz.cid ?? null, place_id: biz.place_id ?? null, rank: r, address: biz.address ?? null, rating: biz.rating ?? null, reviews: biz.reviews ?? null, category: biz.category ?? null, phone: biz.phone ?? null, hours: null, lat: null, lng: null, domain: null, url: biz.maps_url ?? null });
      const tasks = results.flatMap((res) => points.map((pt, j) => {
        const r = res.ranks[j];
        return { run_id: runId, client_id: g.client.id, keyword_id: res.keyword_id, keyword: res.keyword, list: "maps", point_idx: pt.idx, lat: pt.lat, lng: pt.lng,
          status: r === -1 ? "failed" : "done", rank: r === -1 ? null : r, top: typeof r === "number" && r > 0 ? [me(r)] : [], cost: 0, updated_at: at, error: r === -1 ? "Not in the SEO Utils file." : null };
      }));
      for (let i = 0; i < tasks.length; i += 500) {
        const { error } = await admin.from("rt_tasks").upsert(tasks.slice(i, i + 500), { onConflict: "run_id,keyword_id,list,point_idx" });
        if (error) throw new Error(error.message);
      }
    } catch (e) {
      // half an import is worse than none: the run goes, its rows go with it
      await admin.from("rt_tasks").delete().eq("run_id", runId);
      await admin.from("rt_results").delete().eq("run_id", runId);
      await admin.from("rt_runs").delete().eq("id", runId);
      throw e;
    }
    revalidatePath(PATH);
    const when = new Date(at).toISOString();
    return { ok: true, runId, message: `Imported ${kwIds.length} keyword${kwIds.length === 1 ? "" : "s"} × ${points.length} points as the run of ${when.slice(0, 10)}${added ? `, ${added} new keyword${added === 1 ? "" : "s"} added${opts.trackNew ? " and tracked" : ""}` : ""}.` };
  } catch (e) { return fail(e); }
}

/** Changes a finished run's date and time (its results move with it). Only when the platform administrators switched it on. */
export async function setRunDateAction(runId: string, at: string): Promise<R<{ message: string }>> {
  try {
    const g = await editor(); if ("error" in g) return { ok: false, error: g.error! };
    if (!z.uuid().safeParse(runId).success) return { ok: false, error: "Run not found." };
    if (!validDate(at)) return { ok: false, error: "Pick a date between 2015 and today." };
    const admin = createAdminClient();
    if (!(await runDatesAllowed(admin, g.client.organizationId))) return { ok: false, error: "Changing a run's date is switched off for this organization." };
    const { data: run } = await admin.from("rt_runs").select("id, status, created_at, started_at, finished_at").eq("id", runId).eq("client_id", g.client.id).maybeSingle();
    if (!run) return { ok: false, error: "Run not found." };
    if (["queued", "running"].includes(run.status)) return { ok: false, error: "Wait for this run to finish, then change its date." };
    const t = Date.parse(at);
    const start = Date.parse(run.started_at ?? run.created_at), end = run.finished_at ? Date.parse(run.finished_at) : null;
    const iso = new Date(t).toISOString();
    const { error } = await admin.from("rt_runs").update({ created_at: iso, started_at: iso, finished_at: end != null ? new Date(t + Math.max(0, end - start)).toISOString() : null }).eq("id", run.id);
    if (error) return { ok: false, error: error.message };
    await admin.from("rt_results").update({ created_at: iso }).eq("run_id", run.id);
    revalidatePath(PATH);
    return { ok: true, message: "Date changed. The run moved to its new place in the history and charts." };
  } catch (e) { return fail(e); }
}
