import "server-only";
import { z } from "zod";
import { addScheduleAction, pullScanAction, updateScheduleAction } from "@/app/(dashboard)/geo-grid/actions";
import { dfsConfigured } from "@/lib/dataforseo/client";
import { localIdentity } from "@/lib/dataforseo/local";
import { competitorsIn, loadScanPoints, loadScans, loadSchedules } from "@/lib/geogrid/run";
import { delta, estimate, GRID_SIZES, MONTH_DAYS, RADII_MILES, rankStatus, scanSeconds, takeaways, type ScanView } from "@/lib/geogrid/shared";
import { bullets, fromAction, json, read, ToolError, write, type NovaCtx, type NovaTool } from "../kit";
import { budgetCheck, capJson, money, NOT_CONFIGURED } from "./seo-runs/shared";

/**
 * Geo-Grid Scans in Nova: read the stored map-rank scans (list, one scan point by point with who ranks there,
 * comparisons with the rank change at every point, monthly re-scans), run a new scan and manage the monthly
 * re-scans. Writes call the Geo-Grid page's own server actions after the user confirms, so the role and budget
 * checks are the page's.
 */
const PATHS = ["/geo-grid"];
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
const brief = (s: ScanView) => ({
  id: s.id, keyword: s.keyword, business: s.business, competitor: s.isSelf ? undefined : true, date: day(s.scannedAt), grid: `${s.size}x${s.size}`,
  radius_miles: s.radiusMiles, agr: r2(s.agr), atgr: r2(s.atgr), top3_coverage_pct: r2(s.solv), share_of_voice_pct: r2(s.sov),
  found: `${s.found}/${s.searched}`, source: s.source === "lbm" ? "Local Brand Manager" : "DataForSEO", tag: s.tag ?? undefined,
});
/** a grid as text rows, north at the top ("20+" = not in the top 20) */
const rows = (s: ScanView) => s.ranks.map((r) => r.map((x) => (x == null ? "20+" : String(x))).join(" "));

async function scansOf(ctx: NovaCtx) {
  const r = await loadScans(ctx.db, ctx.client.id);
  if (!r.ready && !r.scans.length) throw new ToolError("Geo-Grid storage isn't set up yet (migration 20261130000041_geogrid_scans.sql).");
  return r;
}
function pick(scans: ScanView[], keyword?: string) {
  const k = keyword?.trim().toLowerCase();
  return k ? scans.filter((s) => s.keyword.toLowerCase() === k || s.keyword.toLowerCase().includes(k)) : scans;
}

const getGeoGrid = read({
  name: "get_geo_grid_scans",
  description: "Geo-Grid Scans (Google Maps rank at every point of a grid around the business): list (scans with AGR, ATGR, top-3 coverage, share of voice), scan (one scan point by point, its weakest and strongest areas and who ranks at a point), compare (first vs latest scan of a keyword or chosen scans: AGR change, top-3 gain, rank change at every point, takeaways) or schedules (monthly auto re-scans).",
  schema: z.object({
    section: z.enum(["list", "scan", "compare", "schedules"]).default("list"),
    keyword: z.string().trim().max(120).optional().describe("list/compare: only scans of this keyword (compare uses its first and latest scan)"),
    scan_id: z.string().trim().max(80).optional().describe("scan: the scan id from list (default: the latest scan, of `keyword` when given)"),
    scan_ids: z.array(z.string().trim().max(80)).min(2).max(12).optional().describe("compare: these scans (ids from list) instead of a keyword"),
    row: z.number().int().min(1).max(15).optional().describe("scan: a point's row (1 = north) to list the top 10 businesses there"),
    col: z.number().int().min(1).max(15).optional().describe("scan: a point's column (1 = west)"),
    limit: z.number().int().min(1).max(60).default(25),
  }),
  async run(ctx, a) {
    if (a.section === "schedules") {
      const list = await loadSchedules(ctx.db, ctx.client.id);
      return json({ schedules: list.map((s) => ({ keyword: s.keyword, grid: `${s.size}x${s.size}`, radius_miles: s.radiusMiles, active: s.active, last_scan: day(s.lastRunAt),
        next_scan: s.active ? (s.lastRunAt ? day(new Date(Date.parse(s.lastRunAt) + MONTH_DAYS * 86_400_000).toISOString()) : "next automatic run (daily)") : "paused",
        monthly_cost: money(estimate(s.size)), last_error: s.lastError ?? undefined })),
        note: list.length ? undefined : "No monthly re-scans. manage_geo_grid_schedule adds one." });
    }
    const { scans, businessName, businessAddress } = await scansOf(ctx);
    if (!scans.length) return json({ scans: [], note: "No geo-grid scans yet. run_geo_grid_scan runs one (about $0.0025 per point; 9x9 ≈ $0.20)." });

    if (a.section === "list") {
      const list = pick(scans, a.keyword);
      const keywords = [...new Set(scans.map((s) => s.keyword.toLowerCase()))];
      return capJson({ business: businessName, address: businessAddress, total: list.length, keywords: keywords.slice(0, 40),
        scans: list.slice(0, a.limit).map(brief), note: "AGR = average rank where the business appears (lower is better); top-3 coverage = % of points in the map pack." });
    }

    if (a.section === "scan") {
      const s = a.scan_id ? scans.find((x) => x.id === a.scan_id) : pick(scans, a.keyword)[0];
      if (!s) throw new ToolError("No such scan. Use section list for the ids.");
      const size = s.ranks.length, half = Math.floor(size / 2);
      // weakest / strongest side of the grid
      const sideAvg = (f: (i: number, j: number) => boolean) => {
        const v = s.ranks.flatMap((r, i) => r.flatMap((x, j) => (f(i, j) ? [x ?? 21] : [])));
        return v.length ? r2(v.reduce((p, c) => p + c, 0) / v.length) : null;
      };
      const sides = { north: sideAvg((i) => i < half), south: sideAvg((i) => i > half), west: sideAvg((_, j) => j < half), east: sideAvg((_, j) => j > half), centre: sideAvg((i, j) => Math.abs(i - half) <= 1 && Math.abs(j - half) <= 1) };
      const out: Record<string, unknown> = { ...brief(s), grid_rows_north_to_south: rows(s), average_rank_by_area: sides };
      if (s.source === "dataforseo") {
        const pts = await loadScanPoints(ctx.db, ctx.client.id, s.id);
        if (pts) {
          out.competitors_across_grid = competitorsIn(pts, size, 8).map((c) => ({ name: c.name, points_in_top20: c.points, agr: r2(c.metrics.agr), top3_coverage_pct: r2(c.metrics.solv) }));
          if (a.row && a.col) {
            const p = pts.find((x) => x.row === a.row! - 1 && x.col === a.col! - 1);
            if (p) out.point = { row: a.row, col: a.col, lat: p.lat, lng: p.lng, rank: p.rank, status: rankStatus(p.rank).text,
              top10: p.top.slice(0, 10).map((t) => ({ rank: t.rank, name: t.title, address: t.address ?? undefined, rating: t.rating ?? undefined, reviews: t.reviews ?? undefined })) };
          }
        }
      } else if (a.row && a.col) out.point = { row: a.row, col: a.col, rank: s.ranks[a.row - 1]?.[a.col - 1] ?? null, note: "Local Brand Manager scans don't include who else ranks at each point." };
      return capJson(out);
    }

    // compare
    let list = a.scan_ids?.length ? scans.filter((s) => a.scan_ids!.includes(s.id)) : pick(scans, a.keyword).filter((s) => s.isSelf);
    if (!a.scan_ids?.length && list.length) {
      // one series: the latest scan's business and grid size, so the points match one to one
      const last = list[0];
      list = list.filter((s) => s.business === last.business && s.size === last.size && s.keyword.toLowerCase() === last.keyword.toLowerCase());
    }
    list = [...list].sort((x, y) => x.scannedAt.localeCompare(y.scannedAt));
    if (list.length < 2) throw new ToolError("Comparing needs at least two scans of the same keyword (and grid size). Use section list to see what exists.");
    const first = list[0], last = list[list.length - 1];
    const d = delta(first.ranks, last.ranks);
    const cells = d?.flat() ?? [];
    return capJson({
      keyword: last.keyword, business: last.business, scans: list.map(brief),
      baseline_agr: r2(first.agr), latest_agr: r2(last.agr), agr_change: first.agr != null && last.agr != null ? r2(last.agr - first.agr) : null,
      rank: first.agr != null && last.agr != null ? (last.agr <= first.agr ? "improved" : "dropped") : null,
      top3_map_pack_gain_pct: first.solv != null && last.solv != null ? r2(last.solv - first.solv) : null,
      points: d ? { improved: cells.filter((c) => c.change > 0).length, dropped: cells.filter((c) => c.change < 0).length, unchanged: cells.filter((c) => c.change === 0).length,
        delta_rows_north_to_south: d.map((r) => r.map((c) => (c.change === 0 ? "=" : `${c.change > 0 ? "+" : ""}${c.change}`)).join(" ")) } : "different grid sizes: points can't be matched",
      takeaways: takeaways(list),
    });
  },
  summary: (a) => `Read geo-grid ${a.section}${a.keyword ? ` for "${a.keyword}"` : ""}`,
});

const runScan = write({
  name: "run_geo_grid_scan",
  description: "Run a new Geo-Grid scan (paid, DataForSEO Local Finder): one Google local search from every point of a size x size grid around the business, top 20 at each point stored. About $0.0025 a point (5x5 ≈ $0.06, 9x9 ≈ $0.20, 13x13 ≈ $0.42); optionally re-scanned every month.",
  schema: z.object({
    keyword: z.string().trim().min(2).max(120),
    grid_size: z.union([z.literal(5), z.literal(7), z.literal(9), z.literal(11), z.literal(13)]).default(9),
    radius_miles: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(10), z.literal(15), z.literal(25)]).default(5),
    competitor: z.string().trim().min(2).max(120).optional().describe("scan a competitor instead of the client: its name exactly as on Google Maps"),
    tag: z.string().trim().max(60).optional().describe("a label, e.g. \"Before new GBP posts\""),
    monthly: z.boolean().default(false).describe("also re-scan this keyword every month (the client's own business only)"),
  }),
  async prepare(ctx, a) {
    if (!(GRID_SIZES as readonly number[]).includes(a.grid_size) || !(RADII_MILES as readonly number[]).includes(a.radius_miles)) return { error: "Choose a grid of 5, 7, 9, 11 or 13 and a radius of 1, 2, 3, 5, 10, 15 or 25 miles." };
    if (!(await dfsConfigured(ctx.client.id))) return { error: NOT_CONFIGURED };
    const me = await localIdentity(ctx.admin, ctx.client.id);
    if (!me || me.lat == null || me.lng == null) return { error: "Connect Google Business Profile for this client first: the scan is centred on its location." };
    const n = a.grid_size * a.grid_size, cost = estimate(a.grid_size), secs = scanSeconds(a.grid_size);
    const gate = await budgetCheck(ctx.admin, ctx.client.id, cost);
    if ("error" in gate) return gate;
    const kw = a.keyword.toLowerCase().replace(/\s+/g, " ");
    return {
      title: `Geo-grid scan "${kw}" for ${a.competitor ?? me.name}: ${a.grid_size}x${a.grid_size}, ${a.radius_miles} mi (≈${money(cost)})`,
      detail: bullets([
        `${n} Google local searches (the full map results list, top 20) from points up to ${a.radius_miles} miles around ${me.name}${me.city ? ` (${me.city})` : ""}.`,
        a.competitor ? `Reads where "${a.competitor}" ranks at each point (matched by its name on Google Maps).` : "Stores your rank and the top 20 businesses at every point, with ratings and addresses.",
        `Cost: about ${money(cost)} (${money(0.0025)} a point). Takes about ${secs < 90 ? `${secs} seconds` : `${Math.round(secs / 60)} minutes`}.`,
        ...(a.monthly && !a.competitor ? [`Then re-scanned every month with the same grid (about ${money(cost)} a month).`] : []),
        ...gate.lines,
      ]),
      input: { ...a, keyword: kw, monthly: a.monthly && !a.competitor },
      expectSeconds: secs,
    };
  },
  async execute(_x, a) {
    const r = await pullScanAction({ keyword: a.keyword, size: a.grid_size, radiusMiles: a.radius_miles, target: a.competitor ? { name: a.competitor, cid: null } : null, tag: a.tag, monthly: a.monthly });
    return fromAction(r, "Scan saved.", PATHS);
  },
});

const manageSchedule = write({
  name: "manage_geo_grid_schedule",
  description: "Monthly Geo-Grid re-scans: add a keyword (re-scanned every month with the same grid; the first scan runs with the next daily automatic jobs), pause, resume or remove one. Past scans are kept.",
  schema: z.object({
    action: z.enum(["add", "pause", "resume", "remove"]),
    keyword: z.string().trim().min(2).max(120),
    grid_size: z.union([z.literal(5), z.literal(7), z.literal(9), z.literal(11), z.literal(13)]).default(9).describe("add only"),
    radius_miles: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(10), z.literal(15), z.literal(25)]).default(5).describe("add only"),
  }),
  async prepare(ctx, a) {
    const kw = a.keyword.toLowerCase().replace(/\s+/g, " ");
    const list = await loadSchedules(ctx.db, ctx.client.id);
    const cur = list.find((s) => s.keyword === kw);
    if (a.action === "add") {
      if (!(await dfsConfigured(ctx.client.id))) return { error: NOT_CONFIGURED };
      return {
        title: `${cur ? "Update" : "Add"} the monthly geo-grid re-scan of "${kw}" (${a.grid_size}x${a.grid_size}, ${a.radius_miles} mi)`,
        detail: bullets([
          `Scanned every month with the same grid, so the scans compare point by point. About ${money(estimate(a.grid_size))} a month from the automatic DataForSEO budget (a day without room waits for the next).`,
          cur ? `Replaces the current setting (${cur.size}x${cur.size}, ${cur.radiusMiles} mi).` : "The first scan runs with the next daily automatic jobs.",
        ]),
        input: { ...a, keyword: kw },
      };
    }
    if (!cur) return { error: `"${kw}" isn't re-scanned monthly. Scheduled: ${list.map((s) => s.keyword).join(", ") || "none"}.` };
    return {
      title: `${a.action === "remove" ? "Stop" : a.action === "pause" ? "Pause" : "Resume"} the monthly geo-grid re-scan of "${kw}"`,
      detail: a.action === "remove" ? "It won't be scanned automatically any more. Past scans are kept." : undefined,
      input: { ...a, keyword: kw },
    };
  },
  async execute(x, a) {
    if (a.action === "add") return fromAction(await addScheduleAction({ keyword: a.keyword, size: a.grid_size, radiusMiles: a.radius_miles }), "Added.", PATHS);
    const { data } = await x.admin.from("geogrid_schedules").select("id").eq("client_id", x.client.id).eq("keyword", a.keyword).maybeSingle();
    if (!data) return { ok: false, message: "That re-scan no longer exists." };
    return fromAction(await updateScheduleAction(data.id as string, a.action), "Done.", PATHS);
  },
});

export const tools: NovaTool[] = [getGeoGrid, runScan, manageSchedule];
