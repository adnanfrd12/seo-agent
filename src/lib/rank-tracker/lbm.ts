import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/crypto";
import { cleanToken, getLocation, LbmError, lbmOrgToken, scanConfigs, scanPage, type LbmGrid, type LbmScan, type LbmScanConfig } from "@/lib/lbm/api";
import type { Business, RunConfig } from "./engine";
import { buildGrid, pointMetrics, type Freq, type Schedule, type Unit } from "./shared";

/**
 * Imports Local Brand Manager rank scans into the GMB Rank Tracker, read-only (GET requests only: no LBM credits, no
 * DataForSEO searches). Only the LBM locations connected to this client are read, never others on the same token.
 *   LBM geogrid config  -> rt_scans (source 'lbm', external_id = config id), its search terms -> rt_keywords
 *   LBM geogrids        -> rt_results (external_id = geogrid id, Google Maps list); the geogrids of one batch -> one rt_run
 */
export class LbmSyncError extends Error {}

const MI = 1609.344;
const BATCH_MS = 3 * 3600_000; // geogrids of one scheduled run are created within minutes of each other

/** The LBM locations connected to this client and the token to read them with. */
async function access(admin: SupabaseClient, clientId: string) {
  const { data: conn } = await admin.from("integration_connections").select("id, status").eq("client_id", clientId).eq("provider", "lbm").maybeSingle();
  let token: string | null = null;
  if (conn) {
    const { data } = await admin.from("integration_secrets").select("refresh_token_encrypted").eq("connection_id", conn.id).maybeSingle();
    try { if (data?.refresh_token_encrypted) token = cleanToken(decryptSecret(data.refresh_token_encrypted)); } catch { /* unreadable: the organization's token */ }
  }
  token ??= await lbmOrgToken(clientId);
  if (!token) throw new LbmSyncError("Local Brand Manager isn't connected: add the API token in Settings → Integrations → Local Brand Manager.");
  const { data: res } = await admin.from("integration_resources").select("metadata").eq("client_id", clientId).not("metadata->>lbm_id", "is", null);
  const locations = [...new Set((res ?? []).map((r) => String((r.metadata as { lbm_id?: string }).lbm_id ?? "")).filter(Boolean))];
  if (!locations.length) throw new LbmSyncError("No Local Brand Manager location is connected to this client: connect one in Settings → Integrations → Local Brand Manager.");
  return { token, locations };
}

const FREQ: Record<string, Freq> = { weekly: "weekly", biweekly: "custom", monthly: "monthly", day_of_month: "monthly", once: "once" };

/** Grid geometry of a config or geogrid: unit, spacing, the full point list (mask applied) and its active points. */
function geometry(g: LbmGrid) {
  const size = g.grid_size ?? 3, miles = g.grid_distance_measure === "miles";
  const spacingM = (g.grid_point_distance ?? 0) * (miles ? MI : 1);
  const unit: Unit = miles ? "mi" : spacingM * (size - 1) >= 2000 ? "km" : "m";
  const mask = g.grid_mask && g.grid_mask.length === size * size ? g.grid_mask : null;
  const points = buildGrid({ lat: Number(g.grid_center_lat), lng: Number(g.grid_center_lng), shape: "square", size, mode: "spacing", radiusM: spacingM * ((size - 1) / 2), spacingM })
    .map((p, i) => ({ ...p, on: mask ? mask[i] === "1" : true }));
  return { size, unit, spacingM, radiusM: spacingM * ((size - 1) / 2), points };
}
const sig = (g: LbmGrid) => [g.grid_center_lat, g.grid_center_lng, g.grid_size, g.grid_point_distance, g.grid_distance_measure, g.grid_mask].join("|");

/** LBM rank (1..20, 21 or "X" = not in the top 20) -> ours (number, null = not found). */
const rank = (v: unknown) => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) && n >= 1 && n <= 20 ? n : null; };

function runConfigOf(g: LbmGrid, business: Business): RunConfig {
  const geo = geometry(g);
  return {
    points: geo.points.map((p, idx) => ({ ...p, idx })).filter((p) => p.on).map((p) => ({ idx: p.idx, lat: p.lat, lng: p.lng, row: p.row, col: p.col })),
    center: { lat: Number(g.grid_center_lat), lng: Number(g.grid_center_lng) }, shape: "square", size: geo.size, unit: geo.unit, mode: "spacing",
    radiusM: geo.radiusM, spacingM: geo.spacingM, lists: ["maps"], priority: "normal", language: "en", device: "desktop", zoom: 13, business, keywordIds: null,
  };
}

export interface LbmSyncResult { scans: number; newScans: number; runs: number; results: number; skipped: number; more: boolean }

/** Import progress kept on the imported scan's schedule (jsonb): the next page of the first full import, and whether it finished. */
type Progress = { lbm_period?: string | null; lbm_page?: number; lbm_backfilled?: boolean };

/**
 * Imports (or refreshes) every LBM scan of the client's connected locations; `scanId` limits it to one imported report.
 * Works in steps of about `budgetMs`: everything read is saved as it goes, and `more` says to call again to continue
 * (the first import of a long history takes several steps; later syncs read only the last weeks).
 */
export async function syncLbmScans(admin: SupabaseClient, clientId: string, scanId?: string, budgetMs = 45_000): Promise<LbmSyncResult> {
  const deadline = Date.now() + budgetMs;
  const { token, locations } = await access(admin, clientId);
  const out: LbmSyncResult = { scans: 0, newScans: 0, runs: 0, results: 0, skipped: 0, more: false };
  let only: string | null = null;
  if (scanId) {
    const { data } = await admin.from("rt_scans").select("external_id, source").eq("id", scanId).eq("client_id", clientId).maybeSingle();
    if (!data || data.source !== "lbm" || !data.external_id) throw new LbmSyncError("This report isn't from Local Brand Manager.");
    only = data.external_id;
  }
  try {
    for (const loc of locations) {
      const configs = (await scanConfigs(token, loc)).filter((c) => !only || c.id === only);
      if (!configs.length) continue;
      const place = await getLocation(token, loc).catch(() => null);
      for (const c of configs) {
        const r = await syncConfig(admin, clientId, token, c, place, deadline);
        out.scans++; if (r.created) out.newScans++; out.runs += r.runs; out.results += r.results; out.skipped += r.skipped;
        if (r.more) out.more = true;
      }
    }
  } catch (e) {
    if (e instanceof LbmError) throw new LbmSyncError(e.message);
    throw e;
  }
  return out;
}

async function syncConfig(
  admin: SupabaseClient, clientId: string, token: string, c: LbmScanConfig,
  place: Awaited<ReturnType<typeof getLocation>> | null, deadline: number,
): Promise<{ created: boolean; runs: number; results: number; skipped: number; more: boolean }> {
  const geo = geometry(c);
  const business: Business = {
    name: c.business_name ?? place?.name ?? "Business", address: c.business_address ?? place?.address ?? null, place_id: c.business_place_id ?? place?.place_id ?? null,
    category: place?.primary_category ?? null, maps_url: place?.gmb_url ?? null, phone: place?.phone_number ?? null, website: place?.website_url ?? null,
  };
  const dist = geo.unit === "mi" ? `${+(geo.radiusM / MI).toFixed(2)} mi` : geo.unit === "km" ? `${+(geo.radiusM / 1000).toFixed(2)} km` : `${Math.round(geo.radiusM)} m`;

  // the scan: created on the first import, its grid and business refreshed afterwards (a name the user changed is kept)
  const { data: existing } = await admin.from("rt_scans").select("id, schedule").eq("client_id", clientId).eq("source", "lbm").eq("external_id", c.id).maybeSingle();
  const prog: Progress = { ...((existing?.schedule ?? {}) as Progress) };
  const schedule = () => ({ freq: FREQ[c.period ?? ""] ?? "custom", enabled: false, lbm_period: c.period, lbm_page: prog.lbm_page, lbm_backfilled: prog.lbm_backfilled }) as Schedule;
  const fields = {
    business, center_lat: Number(c.grid_center_lat), center_lng: Number(c.grid_center_lng), shape: "square", grid_size: geo.size, unit: geo.unit, mode: "spacing",
    radius_m: geo.radiusM, spacing_m: geo.spacingM, points: geo.points, lists: ["maps"], schedule: schedule(), next_run_at: null, synced_at: new Date().toISOString(),
  };
  let scanId = existing?.id as string | undefined;
  if (scanId) {
    const { error } = await admin.from("rt_scans").update(fields).eq("id", scanId);
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await admin.from("rt_scans").insert({
      ...fields, client_id: clientId, source: "lbm", external_id: c.id, name: `${business.name} - ${geo.size}×${geo.size} ${dist}`.slice(0, 160),
      created_at: c.created_at ?? new Date().toISOString(),
    }).select("id").single();
    if (error) throw new Error(error.message);
    scanId = data.id as string;
  }
  const sid = scanId;
  const saveProgress = async () => { await admin.from("rt_scans").update({ schedule: schedule() }).eq("id", sid); };

  // keywords: LBM search terms (an inactive term is a paused keyword); terms only seen in older geogrids are added paused
  const { data: kwRows } = await admin.from("rt_keywords").select("id, keyword, tracking").eq("scan_id", sid);
  const kw = new Map((kwRows ?? []).map((k) => [k.keyword.toLowerCase(), k as { id: string; keyword: string; tracking: boolean }]));
  const ensure = async (text: string, tracking: boolean) => {
    const t = text.trim().slice(0, 200); if (!t) return null;
    const have = kw.get(t.toLowerCase());
    if (have) { if (have.tracking !== tracking) { await admin.from("rt_keywords").update({ tracking }).eq("id", have.id); have.tracking = tracking; } return have.id; }
    const { data, error } = await admin.from("rt_keywords").insert({ scan_id: sid, client_id: clientId, keyword: t, tracking }).select("id, keyword, tracking").single();
    if (error) throw new Error(error.message);
    kw.set(t.toLowerCase(), data as { id: string; keyword: string; tracking: boolean });
    return data.id as string;
  };
  for (const st of c.search_terms ?? []) await ensure(st.text, st.active);

  const tally = { created: !existing, runs: 0, results: 0, skipped: 0, more: false };
  const importPage = async (grids: LbmScan[]) => {
    const r = await store(admin, clientId, sid, business, grids.filter((g) => g.state === "finished" && Array.isArray(g.ranks)), ensure, (t) => kw.get(t)?.tracking ?? false);
    tally.runs += r.runs; tally.results += r.results; tally.skipped += r.skipped;
  };

  if (!prog.lbm_backfilled) {
    // first import: every geogrid, newest first, a page at a time; the next page is saved so a later step continues there
    for (let page = prog.lbm_page ?? 1; ; page++) {
      if (Date.now() > deadline) { tally.more = true; break; }
      const { items, hasMore } = await scanPage(token, c.id, page);
      await importPage(items);
      prog.lbm_page = page + 1;
      if (!hasMore || !items.length) { prog.lbm_backfilled = true; prog.lbm_page = undefined; }
      await saveProgress();
      if (prog.lbm_backfilled) break;
    }
  } else {
    // later syncs: geogrids of the last weeks (ones already imported are skipped)
    const { data: lastRes } = await admin.from("rt_results").select("created_at").eq("scan_id", sid).not("external_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const since = lastRes?.created_at ? new Date(Date.parse(lastRes.created_at) - 14 * 86_400_000).toISOString() : undefined;
    for (let page = 1; page <= 50; page++) {
      if (Date.now() > deadline) { tally.more = true; break; }
      const { items, hasMore } = await scanPage(token, c.id, page, since);
      await importPage(items);
      if (!hasMore || !items.length) break;
    }
  }
  return tally;
}

/** Saves geogrids not imported yet: grouped into runs (a batch = same grid, created within a few hours, one per search term). */
async function store(
  admin: SupabaseClient, clientId: string, scanId: string, business: Business, grids: LbmScan[],
  ensure: (text: string, tracking: boolean) => Promise<string | null>, tracking: (term: string) => boolean,
): Promise<{ runs: number; results: number; skipped: number }> {
  if (!grids.length) return { runs: 0, results: 0, skipped: 0 };
  const { data: known } = await admin.from("rt_results").select("external_id").eq("client_id", clientId).in("external_id", grids.map((g) => g.id));
  const seen = new Set((known ?? []).map((k) => k.external_id));
  const fresh = grids.filter((g) => !seen.has(g.id)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  if (!fresh.length) return { runs: 0, results: 0, skipped: 0 };

  const { data: runRows } = await admin.from("rt_runs").select("id, created_at, finished_at, config, total").eq("scan_id", scanId).order("created_at");
  type Batch = { id?: string; start: number; end: number; sig: string; grids: LbmScan[]; terms: Set<string>; total: number };
  const batches: Batch[] = (runRows ?? []).map((r) => ({ id: r.id, start: Date.parse(r.created_at), end: Date.parse(r.finished_at ?? r.created_at), sig: (r.config as RunConfig & { lbm_sig?: string }).lbm_sig ?? "", grids: [], terms: new Set<string>(), total: r.total }));
  const near = batches.filter((b) => fresh.some((g) => Math.abs(Date.parse(g.created_at) - b.start) <= BATCH_MS)).map((b) => b.id).filter((x): x is string => !!x);
  if (near.length) {
    const { data: prior } = await admin.from("rt_results").select("run_id, keyword").in("run_id", near);
    for (const p of prior ?? []) batches.find((b) => b.id === p.run_id)?.terms.add(p.keyword.toLowerCase());
  }
  let skipped = 0;
  for (const g of fresh) {
    const at = Date.parse(g.created_at), s = sig(g), term = g.search_term.trim().toLowerCase();
    if (!term) { skipped++; continue; }
    let b = batches.find((x) => x.sig === s && Math.abs(at - x.start) <= BATCH_MS && !x.terms.has(term));
    if (!b) { b = { start: at, end: at, sig: s, grids: [], terms: new Set(), total: 0 }; batches.push(b); }
    b.grids.push(g); b.terms.add(term); b.start = Math.min(b.start, at); b.end = Math.max(b.end, Date.parse(g.finished_at ?? g.created_at));
  }

  let runs = 0, results = 0;
  for (const b of batches.filter((x) => x.grids.length)) {
    const cfg = { ...runConfigOf(b.grids[0], business), lbm_sig: b.sig };
    const per = cfg.points.length;
    const rows: Record<string, unknown>[] = [];
    for (const g of b.grids) {
      const keywordId = await ensure(g.search_term, tracking(g.search_term.trim().toLowerCase()));
      if (!keywordId) continue;
      const flat = (g.ranks ?? []).flat();
      const ranks = cfg.points.map((p) => rank(flat[p.idx]));
      const m = pointMetrics(ranks);
      rows.push({
        keyword_id: keywordId, keyword: g.search_term.trim().slice(0, 200), list: "maps", ranks, external_id: g.id, created_at: g.finished_at ?? g.created_at,
        agr: m.agr, atgr: m.atgr, solv: m.solv, sov: m.sov, found: m.found, searched: m.searched, top3: m.top3, top10: m.top10, top20: m.top20,
      });
    }
    if (!rows.length) continue;
    let runId = b.id;
    const total = (b.total || 0) + rows.length * per;
    const window = { created_at: new Date(b.start).toISOString(), started_at: new Date(b.start).toISOString(), finished_at: new Date(b.end).toISOString(), total, done: total };
    if (runId) {
      await admin.from("rt_runs").update(window).eq("id", runId);
    } else {
      const { data, error } = await admin.from("rt_runs").insert({
        scan_id: scanId, client_id: clientId, status: "complete", trigger: "schedule", config: cfg, failed: 0, est_cost: 0, cost: 0, note: "Imported from Local Brand Manager", ...window,
      }).select("id").single();
      if (error) throw new Error(error.message);
      runId = data.id as string; runs++;
    }
    const { error } = await admin.from("rt_results").upsert(rows.map((r) => ({ ...r, run_id: runId, scan_id: scanId, client_id: clientId })), { onConflict: "run_id,keyword_id,list" });
    if (error) throw new Error(error.message);
    results += rows.length;
  }
  return { runs, results, skipped };
}
