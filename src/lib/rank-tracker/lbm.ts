import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "@/lib/crypto";
import { cleanToken, getLocation, LbmError, lbmOrgToken, scanConfigs, scanDetail, scanPage, type LbmGrid, type LbmScan, type LbmScanConfig } from "@/lib/lbm/api";
import type { Business, RunConfig, TopEntry } from "./engine";
import { buildGrid, pointMetrics, type Freq, type Schedule, type Unit } from "./shared";

/**
 * Imports Local Brand Manager rank scans into the GMB Rank Tracker, read-only (GET requests only: no LBM credits, no
 * DataForSEO searches). Only the LBM locations connected to this client are read, never others on the same token.
 *   LBM geogrid config  -> rt_scans (source 'lbm', external_id = config id), its search terms -> rt_keywords
 *   LBM geogrids        -> rt_results (external_id = geogrid id, Google Maps list); the geogrids of one batch -> one rt_run
 */
export class LbmSyncError extends Error {}
/** A step ran out of time while fetching competitors: the page is redone in the next step. */
class OutOfTime extends Error {}

const MI = 1609.344;
const BATCH_MS = 3 * 3600_000; // geogrids of one scheduled run are created within minutes of each other

/** The LBM locations connected to this client and the token to read them with. */
async function access(admin: SupabaseClient, clientId: string) {
  const down = () => new LbmSyncError("Couldn't reach the database. Check the connection and try Sync again.");
  const { data: conn, error: connErr } = await admin.from("integration_connections").select("id, status").eq("client_id", clientId).eq("provider", "lbm").maybeSingle();
  if (connErr) throw down();
  let token: string | null = null;
  if (conn) {
    const { data } = await admin.from("integration_secrets").select("refresh_token_encrypted").eq("connection_id", conn.id).maybeSingle();
    try { if (data?.refresh_token_encrypted) token = cleanToken(decryptSecret(data.refresh_token_encrypted)); } catch { /* unreadable: the organization's token */ }
  }
  token ??= await lbmOrgToken(clientId);
  if (!token) throw new LbmSyncError("Local Brand Manager isn't connected: add the API token in Settings → Integrations → Local Brand Manager.");
  const { data: res, error: resErr } = await admin.from("integration_resources").select("metadata").eq("client_id", clientId).not("metadata->>lbm_id", "is", null);
  if (resErr) throw down();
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
type Progress = { lbm_period?: string | null; lbm_page?: number; lbm_backfilled?: boolean; lbm_rivals?: boolean; lbm_rivals_page?: number; lbm_rivals_done?: string[] };

/** Competitors come one API call per geogrid, so they are fetched for the newest pages of a report's history (and every new scan). */
const RIVAL_PAGES = 3;

/**
 * Imports (or refreshes) every LBM scan of the client's connected locations; `scanId` limits it to one imported report.
 * Works in steps of about `budgetMs`: everything read is saved as it goes, and `more` says to call again to continue
 * (the first import of a long history takes several steps; later syncs read only the last weeks).
 */
export async function syncLbmScans(admin: SupabaseClient, clientId: string, scanId?: string, budgetMs = 40_000): Promise<LbmSyncResult> {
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
  const schedule = () => ({ freq: FREQ[c.period ?? ""] ?? "custom", enabled: false, lbm_period: c.period, lbm_page: prog.lbm_page, lbm_backfilled: prog.lbm_backfilled, lbm_rivals: prog.lbm_rivals, lbm_rivals_page: prog.lbm_rivals_page, lbm_rivals_done: prog.lbm_rivals_done }) as Schedule;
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
  // competitors of the given geogrids, fetched a few at a time (LBM answers each in seconds)
  let detailed = 0; // every step gets at least one batch of competitors in, however slow LBM is
  const detail = async (gs: LbmScan[]) => {
    for (let i = 0; i < gs.length; i += 5, detailed++) {
      if (detailed > 0 && Date.now() > deadline) throw new OutOfTime();
      // a geogrid LBM can't return now keeps its ranks, without competitors
      await Promise.all(gs.slice(i, i + 5).map(async (g) => { g.competitors = (await scanDetail(token, g.id).catch(() => null))?.competitors ?? []; }));
    }
  };
  const importPage = async (grids: LbmScan[], rivals: boolean, fillKnown = false) => {
    const done = new Set(prog.lbm_rivals_done ?? []);
    const markDone = async (ids: string[]) => { prog.lbm_rivals_done = [...new Set([...(prog.lbm_rivals_done ?? []), ...ids])]; await saveProgress(); };
    const r = await store(admin, clientId, sid, business, grids.filter((g) => g.state === "finished" && Array.isArray(g.ranks)), ensure, (t) => kw.get(t)?.tracking ?? false, { rivals, fillKnown, detail, done, markDone });
    tally.runs += r.runs; tally.results += r.results; tally.skipped += r.skipped;
  };

  if (!existing) prog.lbm_rivals = true; // a new report gets competitors during its first import
  const pages = async (): Promise<void> => {
  if (!prog.lbm_backfilled) {
    // first import: every geogrid, newest first, a page at a time; the next page is saved so a later step continues there
    for (let page = prog.lbm_page ?? 1; ; page++) {
      if (Date.now() > deadline) { tally.more = true; return; }
      const { items, hasMore } = await scanPage(token, c.id, page);
      await importPage(items, page <= RIVAL_PAGES);
      prog.lbm_page = page + 1;
      if (!hasMore || !items.length) { prog.lbm_backfilled = true; prog.lbm_page = undefined; }
      await saveProgress();
      if (prog.lbm_backfilled) break;
    }
  }
  if (!prog.lbm_rivals) {
    // reports imported before competitors were: add them to the newest pages of the history
    for (let page = prog.lbm_rivals_page ?? 1; ; page++) {
      if (Date.now() > deadline) { tally.more = true; return; }
      const { items, hasMore } = await scanPage(token, c.id, page);
      await importPage(items, true, true);
      prog.lbm_rivals_page = page + 1;
      if (!hasMore || !items.length || page >= RIVAL_PAGES) { prog.lbm_rivals = true; prog.lbm_rivals_page = undefined; prog.lbm_rivals_done = undefined; }
      await saveProgress();
      if (prog.lbm_rivals) break;
    }
  } else if (existing && prog.lbm_backfilled) {
    // later syncs: geogrids of the last weeks (ones already imported are skipped)
    const { data: lastRes } = await admin.from("rt_results").select("created_at").eq("scan_id", sid).not("external_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const since = lastRes?.created_at ? new Date(Date.parse(lastRes.created_at) - 14 * 86_400_000).toISOString() : undefined;
    for (let page = 1; page <= 50; page++) {
      if (Date.now() > deadline) { tally.more = true; break; }
      const { items, hasMore } = await scanPage(token, c.id, page, since);
      await importPage(items, true);
      if (!hasMore || !items.length) break;
    }
  }
  };
  try { await pages(); } catch (e) { if (!(e instanceof OutOfTime)) throw e; tally.more = true; }
  return tally;
}

/** Saves geogrids not imported yet: grouped into runs (a batch = same grid, created within a few hours, one per search term). */
async function store(
  admin: SupabaseClient, clientId: string, scanId: string, business: Business, grids: LbmScan[],
  ensure: (text: string, tracking: boolean) => Promise<string | null>, tracking: (term: string) => boolean,
  opts: { rivals: boolean; fillKnown: boolean; detail: (gs: LbmScan[]) => Promise<void>; done: Set<string>; markDone: (ids: string[]) => Promise<void> },
): Promise<{ runs: number; results: number; skipped: number }> {
  if (!grids.length) return { runs: 0, results: 0, skipped: 0 };
  const { data: known } = await admin.from("rt_results").select("external_id, run_id, keyword_id").eq("client_id", clientId).in("external_id", grids.map((g) => g.id));
  const seen = new Set((known ?? []).map((k) => k.external_id));
  const pending: Record<string, unknown>[] = [];
  const fillKnown = opts.rivals && opts.fillKnown && !!known?.length;
  if (opts.rivals) await opts.detail(grids.filter((g) => !seen.has(g.id)));
  if (fillKnown && known) {
    // geogrids imported before competitors were: add their per-point competitors, five at a time, each batch saved
    // and remembered so a step that runs out of time continues where it stopped
    const { data: rr } = await admin.from("rt_runs").select("id, config").in("id", [...new Set(known.map((k) => k.run_id as string))]);
    const cfgOf = new Map((rr ?? []).map((r) => [r.id as string, r.config as RunConfig]));
    const byId = new Map(grids.map((g) => [g.id, g]));
    const todo = known.filter((k) => !opts.done.has(k.external_id as string));
    for (let i = 0; i < todo.length; i += 5) {
      const part = todo.slice(i, i + 5);
      await opts.detail(part.map((k) => byId.get(k.external_id as string)).filter((g): g is LbmScan => !!g));
      for (const k of part) {
        const g = byId.get(k.external_id as string), cfg = cfgOf.get(k.run_id as string);
        if (g && cfg) pending.push(...spotRows(clientId, k.run_id as string, k.keyword_id as string, g, cfg));
      }
      await saveSpots(admin, pending.splice(0));
      await opts.markDone(part.map((k) => k.external_id as string));
    }
  }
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
    const spots: [LbmScan, string][] = [];
    for (const g of b.grids) {
      const keywordId = await ensure(g.search_term, tracking(g.search_term.trim().toLowerCase()));
      if (!keywordId) continue;
      spots.push([g, keywordId]);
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
    for (const [g, keywordId] of spots) pending.push(...spotRows(clientId, runId!, keywordId, g, cfg));
    await saveSpots(admin, pending.splice(0));
    results += rows.length;
  }
  return { runs, results, skipped };
}

/** LBM ranks are "X" (or missing) where a business isn't in the top 20; Google Maps links carry the business's cid. */
const cidOf = (url: string | null | undefined) => url?.match(/[?&]cid=(\d+)/)?.[1] ?? null;

/**
 * One row per searched grid point (as our own scans keep them), with the businesses LBM found there in rank order:
 * this is what the Competitors and Spot tabs read. LBM gives no coordinates, phone, hours or website for competitors.
 */
function spotRows(clientId: string, runId: string, keywordId: string, g: LbmScan, cfg: RunConfig) {
  const flat = (g.ranks ?? []).flat();
  const comps = (g.competitors ?? []).map((c) => ({ c, ranks: (c.geogrid?.ranks ?? []).flat() }));
  const me = comps.find((x) => x.c.your_company);
  const rows = cfg.points.map((p) => {
    const mine = rank(flat[p.idx]);
    const top: TopEntry[] = comps.map(({ c, ranks }) => ({ c, r: rank(ranks[p.idx]) ?? (c.your_company ? mine : null) }))
      .filter((x): x is { c: typeof x.c; r: number } => x.r != null)
      .sort((a, b) => a.r - b.r)
      .map(({ c, r }) => ({
        title: c.name, cid: cidOf(c.maps_url), place_id: c.place_id ?? null, rank: r, address: c.address ?? null, rating: c.rating ?? null, reviews: c.reviews_count ?? null,
        category: c.categories?.[0] ?? null, phone: null, hours: null, lat: null, lng: null, domain: null, url: c.maps_url ?? null,
      }));
    if (mine != null && !me) {
      const b = cfg.business;
      top.push({ title: b.name, cid: null, place_id: b.place_id ?? null, rank: mine, address: b.address ?? null, rating: null, reviews: null, category: b.category ?? null, phone: b.phone ?? null, hours: null, lat: null, lng: null, domain: null, url: b.maps_url ?? null });
      top.sort((a, b2) => a.rank - b2.rank);
    }
    return {
      run_id: runId, client_id: clientId, keyword_id: keywordId, keyword: g.search_term.trim().slice(0, 200), list: "maps", point_idx: p.idx, lat: p.lat, lng: p.lng,
      status: "done", rank: mine, top, cost: 0, updated_at: g.finished_at ?? g.created_at,
    };
  });
  return rows;
}

/** Saves point rows 400 at a time, retrying a dropped connection (a page of 20 geogrids on a 13×13 grid is ~3,400 rows). */
async function saveSpots(admin: SupabaseClient, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    for (let attempt = 0; ; attempt++) {
      const { error } = await admin.from("rt_tasks").upsert(chunk, { onConflict: "run_id,keyword_id,list,point_idx" });
      if (!error) break;
      if (attempt >= 2) throw new Error(error.message);
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}
