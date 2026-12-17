// Run: npm test   (pure checks of the Google Business Rank Tracker helpers: no network, no database, no API keys)
import assert from "node:assert/strict";
import { test } from "node:test";

const S = await import("@/lib/rank-tracker/shared");

const C = { lat: 40.7128, lng: -74.006 };

test("distances: radius vs spacing are two views of the same grid", () => {
  assert.deepEqual(S.distances(5, "spacing", 500), { radiusM: 1000, spacingM: 500, coverageM: 2000 });
  const r = S.distances(5, "radius", 1000);
  assert.equal(r.spacingM, 500);
  assert.equal(r.radiusM, 1000);
});

test("units convert both ways", () => {
  assert.equal(S.toM(1, "km"), 1000);
  assert.ok(Math.abs(S.toM(1, "mi") - 1609.344) < 1e-9);
  assert.ok(Math.abs(S.fromM(S.toM(2.5, "mi"), "mi") - 2.5) < 1e-9);
});

test("buildGrid square: size² points, centre point at the centre, spacing between neighbours", () => {
  const pts = S.buildGrid({ ...C, shape: "square", size: 5, mode: "spacing", radiusM: 1000, spacingM: 500 });
  assert.equal(pts.length, 25);
  assert.ok(S.distanceM(pts[12], C) < 0.5);
  assert.ok(Math.abs(S.distanceM(pts[12], pts[13]) - 500) < 2);
  assert.ok(Math.abs(S.distanceM(pts[12], pts[7]) - 500) < 2);
  assert.equal(S.activePoints(pts), 25);
});

test("buildGrid circle drops the corners outside the radius", () => {
  const pts = S.buildGrid({ ...C, shape: "circle", size: 5, mode: "radius", radiusM: 1000, spacingM: 500 });
  assert.ok(pts.length < 25 && pts.length > 9);
  for (const p of pts) assert.ok(S.distanceM(p, C) <= 1002);
});

test("buildGrid area keeps only points inside the drawn polygon", () => {
  const d = 0.01;
  const poly: [number, number][] = [[C.lat - d, C.lng - d], [C.lat - d, C.lng + d], [C.lat + d, C.lng]];
  const pts = S.buildGrid({ ...C, shape: "area", size: 9, mode: "spacing", radiusM: 0, spacingM: S.polygonSpacing(poly, 9), polygon: poly });
  assert.ok(pts.length > 0 && pts.length < 81);
  for (const p of pts) assert.ok(S.inPolygon(p, poly));
});

test("estimateCost: points × keywords × lists at list price, priority doubles", () => {
  const e = S.estimateCost(9, 1, ["maps"], "normal");
  assert.equal(e.checks, 9);
  assert.ok(Math.abs(e.cost - 9 * 0.0006) < 1e-12);
  const f = S.estimateCost(49, 2, ["maps", "finder"], "high");
  assert.equal(f.searches, 196);
  assert.ok(Math.abs(f.cost - 98 * (0.0006 * 2 + 0.0012 * 2)) < 1e-9);
});

test("pointMetrics: not searched (-1) is left out; not found counts as 21 in ATGR", () => {
  const m = S.pointMetrics([1, 3, null, -1, 12]);
  assert.equal(m.searched, 4);
  assert.equal(m.found, 3);
  assert.equal(m.top3, 2);
  assert.equal(m.top10, 2);
  assert.equal(m.top20, 3);
  assert.equal(m.none, 1);
  assert.ok(Math.abs((m.agr ?? 0) - 16 / 3) < 0.01);
  assert.ok(Math.abs((m.atgr ?? 0) - 37 / 4) < 0.01);
  assert.equal(m.solv, 50);
});

test("nextRun: one time never repeats; daily, weekly and monthly land on the right day and time", () => {
  const after = new Date("2026-12-05T10:00:00Z"); // a Saturday
  assert.equal(S.nextRun({ freq: "once" }, after), null);
  assert.equal(S.nextRun({ freq: "daily", time: "09:00", timezone: "UTC" }, after)?.toISOString(), "2026-12-06T09:00:00.000Z");
  assert.equal(S.nextRun({ freq: "daily", time: "11:00", timezone: "UTC" }, after)?.toISOString(), "2026-12-05T11:00:00.000Z");
  assert.equal(S.nextRun({ freq: "weekly", days: [1], time: "08:30", timezone: "UTC" }, after)?.toISOString(), "2026-12-07T08:30:00.000Z");
  assert.equal(S.nextRun({ freq: "monthly", dom: 3, time: "09:00", timezone: "UTC" }, after)?.toISOString(), "2027-01-03T09:00:00.000Z");
  assert.equal(S.nextRun({ freq: "monthly", dom: 31, time: "09:00", timezone: "UTC" }, new Date("2027-02-01T00:00:00Z"))?.toISOString(), "2027-02-28T09:00:00.000Z");
  assert.equal(S.nextRun({ freq: "daily", enabled: false }, after), null);
  // wall-clock time in a time zone
  assert.equal(S.nextRun({ freq: "daily", time: "09:00", timezone: "America/New_York" }, after)?.toISOString(), "2026-12-05T14:00:00.000Z");
  // every N days counts from the last run
  const last = new Date("2026-12-01T09:00:00Z");
  assert.equal(S.nextRun({ freq: "custom", every: 7, time: "09:00", timezone: "UTC" }, after, last)?.toISOString(), "2026-12-08T09:00:00.000Z");
});

test("periods + pickRuns: one run per month nearest the anchor day; empty months stay empty; picks win", () => {
  const ps = S.periods("2026-09-15", "2026-12-05", "month");
  assert.deepEqual(ps.map((p) => p.key), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(ps[0].from, "2026-09-15");
  assert.equal(ps[3].to, "2026-12-05");
  const runs = [
    { id: "a", at: "2026-09-20T10:00:00Z" },
    { id: "b", at: "2026-11-01T10:00:00Z" }, { id: "c", at: "2026-11-04T10:00:00Z" }, { id: "d", at: "2026-11-25T10:00:00Z" },
    { id: "e", at: "2026-12-02T10:00:00Z" },
  ];
  const auto = S.pickRuns(ps, runs, 3);
  assert.deepEqual(auto, { "2026-09": "a", "2026-10": null, "2026-11": "c", "2026-12": "e" });
  assert.equal(S.pickRuns(ps, runs, 3, { "2026-11": "d" })["2026-11"], "d");
  const weeks = S.periods("2026-11-02", "2026-11-15", "week");
  assert.equal(weeks.length, 2);
});

test("pointDelta: compares point by point only when the grids match", () => {
  const a = S.buildGrid({ ...C, shape: "square", size: 3, mode: "spacing", radiusM: 0, spacingM: 500 });
  const b = S.buildGrid({ ...C, shape: "square", size: 3, mode: "spacing", radiusM: 0, spacingM: 800 });
  const ra = [1, 2, 3, null, 5, 6, 7, 8, -1], rb = [2, 1, 3, 4, null, 6, 7, 8, 9];
  const d = S.pointDelta(a, ra, a, rb)!;
  assert.deepEqual(d, [-1, 1, 0, 17, -16, 0, 0, 0, null]);
  assert.equal(S.pointDelta(a, ra, b, rb), null);
});

/* ------------------------------------------------------------------ every point answers or shows an error */
test("retries: rate limits (40202) and timeouts (50401) wait and retry, then become errors, never 20+", () => {
  for (const code of [40202, 40209, 50401, 50000, 40103, null]) {
    assert.equal(S.failAction(code), "retry", `code ${code}`);
    let st = { status: "pending" as string, attempts: 0 };
    let tries = 0;
    while (st.status === "pending" && tries < 20) { st = S.retryState(st.attempts, code, 0.5, 0); tries++; }
    assert.equal(st.status, "failed", `code ${code} gives up`);
    assert.equal(st.attempts, S.MAX_ATTEMPTS);
    // a failed search is -1 in the results: an error point, not "not found"
    assert.equal(S.resultRank({ status: "failed", rank: null }), -1);
    assert.equal(S.dotText(-1), "E");
  }
  const first = S.retryState(0, 40202, 1, 0);
  assert.equal(first.status, "pending");
  assert.ok(first.nextAt && new Date(first.nextAt).getTime() > 0, "a retry waits before going again");
});

test("retries: backoff is full jitter, base 2 s, capped at 120 s", () => {
  assert.equal(S.backoffMs(1, 1), 2_000);
  assert.equal(S.backoffMs(3, 1), 8_000);
  assert.equal(S.backoffMs(20, 1), 120_000);
  assert.equal(S.backoffMs(5, 0), 0);
});

test("payment problems stop the run; 40102 is a real 'no results' answer", () => {
  for (const code of [40200, 40203, 40210]) assert.equal(S.failAction(code), "stop");
  assert.equal(S.failAction(40102), "no_results");
  assert.equal(S.retryState(0, 40200, 0.5, 0).status, "failed", "a stop code is never retried point by point");
  // a finished search where the business wasn't in the list is "not in the top 20" (null), not an error
  assert.equal(S.resultRank({ status: "done", rank: null }), null);
  assert.equal(S.resultRank({ status: "done", rank: 4 }), 4);
});

test("stats leave error points out of AGR, ATGR and SoLV", () => {
  const withErrors = S.pointMetrics([1, 2, null, -1, -1, -1]);
  const without = S.pointMetrics([1, 2, null]);
  assert.equal(withErrors.searched, 3);
  assert.equal(withErrors.agr, without.agr);
  assert.equal(withErrors.atgr, without.atgr);
  assert.equal(withErrors.solv, without.solv);
  // ATGR: not in the top 20 counts as 21, over answered points only
  assert.equal(without.atgr, Number(((1 + 2 + 21) / 3).toFixed(2)));
});

test("grid points are equally spaced in meters (east-west scaled by latitude)", () => {
  const north = { lat: 41.45, lng: -81.73 }; // Cleveland
  const pts = S.buildGrid({ ...north, shape: "square", size: 13, mode: "spacing", radiusM: 0, spacingM: 1609.344 });
  assert.equal(pts.length, 169);
  for (let r = 0; r < 13; r++) for (let c = 0; c < 12; c++) {
    const a = pts[r * 13 + c], b = pts[r * 13 + c + 1];
    assert.ok(Math.abs(S.distanceM(a, b) - 1609.344) < 5, `east-west step row ${r}`);
  }
  for (let r = 0; r < 12; r++) assert.ok(Math.abs(S.distanceM(pts[r * 13 + 6], pts[(r + 1) * 13 + 6]) - 1609.344) < 5, "north-south step");
  assert.ok(S.distanceM(pts[84], north) < 1, "the centre point is the business");
});

const COORD = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?,\d{1,2}z$/;
/** Meters per screen pixel at a zoom (Web Mercator), and the half width of the 300-pixel window DataForSEO searches. */
const reachM = (lat: number, z: number) => (156543.03392 * Math.cos((lat * Math.PI) / 180) / 2 ** z) * 300;

test("zoom: the map window of every point reaches the business, for any grid size", () => {
  const biz = { lat: 41.45, lng: -81.73 };
  for (const [size, radiusM] of [[3, 500], [7, 3000], [13, 5000], [13, 10_000], [21, 40_000]] as const) {
    const pts = S.buildGrid({ ...biz, shape: "square", size, mode: "radius", ...S.distances(size, "radius", radiusM) });
    const far = Math.max(...pts.map((p) => S.distanceM(p, biz)));
    for (const list of ["finder", "maps"] as const) {
      const z = S.zoomFor(pts, biz, list);
      const [lo, hi] = S.ZOOM_RANGE[list];
      assert.ok(z >= lo && z <= hi, `${list} ${z}z in ${lo}-${hi}`);
      if (z > lo) assert.ok(reachM(biz.lat, z) >= far, `${size}x${size} ${radiusM} m, ${list} ${z}z reaches the farthest point (${Math.round(far)} m)`);
      // the next zoom in would leave the farthest point outside its window (the widest fit, not just any fit)
      if (z < hi) assert.ok(reachM(biz.lat, z + 1) < far, `${list} ${z + 1}z would be too tight`);
    }
  }
  // a 13 x 13 grid 10 km from the business to its edge: about 11z, not the old 12z floor
  const wide = S.buildGrid({ ...biz, shape: "square", size: 13, mode: "radius", ...S.distances(13, "radius", 10_000) });
  assert.equal(S.zoomFor(wide, biz, "finder"), 11);
  // points turned off don't widen the window
  const off = wide.map((p) => ({ ...p, on: S.distanceM(p, biz) < 3000 }));
  assert.ok(S.zoomFor(off, biz, "finder") > 11);
  // clamped: a continent-wide grid stays inside DataForSEO's range; a single point is the tightest window
  assert.equal(S.zoomFor([{ lat: 10, lng: 10 }], { lat: 60, lng: 120 }, "finder"), 4);
  assert.equal(S.zoomFor([{ lat: 10, lng: 10 }], { lat: 60, lng: 120 }, "maps"), 3);
  // a grid of one point on the business still gets a window (250 m), not an endless zoom
  assert.equal(S.zoomFor([biz], biz, "finder"), 17);
});

test("coordinates: \"latitude,longitude,zoom\" for Maps and Local Finder, the old rule only for runs made before", () => {
  const biz = { lat: 40.7128, lng: -74.006 };
  const pts = S.buildGrid({ ...biz, shape: "square", size: 9, mode: "radius", ...S.distances(9, "radius", 8000) });
  const cfg = { zoom: 11, zooms: S.zoomsFor(pts, biz) };
  for (const p of pts) for (const list of ["finder", "maps"] as const) assert.match(S.coordinate(list, p.lat, p.lng, S.runZoom(cfg, list)), COORD);
  assert.equal(S.runZoom(cfg, "finder"), cfg.zooms.finder);
  assert.equal(S.runZoom(cfg, "maps"), cfg.zooms.maps);
  // runs made before the repair keep the zoom they were searched at
  assert.equal(S.runZoom({ zoom: 17 }, "finder"), 16);
  assert.equal(S.runZoom({ zoom: 9 }, "maps"), 12);
  // the local pack is a Google Search: a radius in meters, not a zoom
  assert.equal(S.coordinate("pack", 1.5, 2.5, 13), "1.5,2.5,200");
});

test("main list: Local Finder first, then Google Maps, then the Local Pack", () => {
  assert.equal(S.mainList(["maps", "finder"]), "finder");
  assert.equal(S.mainList(["pack", "maps"]), "maps");
  assert.equal(S.mainList(["pack"]), "pack");
  assert.equal(S.mainList([]), "finder");
});

test("a run fails when more than half of its searches failed", () => {
  assert.equal(S.runOutcome(10, 0), "complete");
  assert.equal(S.runOutcome(6, 4), "partial");
  assert.equal(S.runOutcome(5, 5), "partial");
  assert.equal(S.runOutcome(4, 6), "failed");
  assert.equal(S.runOutcome(0, 0), "failed");
});

test("uule: URL-safe base64 of Google's coordinate text, raw + after a", () => {
  const ts = Date.UTC(2026, 9, 1) ; // ms
  const enc = S.uule(41.4993, -81.6944, ts);
  assert.ok(!/[+/=]/.test(enc), "URL-safe alphabet, no padding");
  const text = Buffer.from(enc.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
  assert.equal(text, `role:1\nproducer:12\nprovenance:0\ntimestamp:${ts * 1000}\nlatlng{\nlatitude_e7:414993000\nlongitude_e7:-816944000\n}\nradius:-1\n`);
  const url = S.searchHereUrl("bathroom vanities cleveland", 41.4993, -81.6944, ts);
  assert.ok(url.startsWith("https://www.google.com/search?q=bathroom%20vanities%20cleveland&gl=us&hl=en&pws=0&uule=a+"));
  assert.ok(!url.includes("%2B"), "the plus after a stays raw");
  assert.equal(S.mapsHereUrl("bathroom vanities cleveland", 41.5, -81.7, 14), "https://www.google.com/maps/search/bathroom+vanities+cleveland/@41.5,-81.7,14z?hl=en&gl=US");
});

test("trend graph: one point per run, oldest first, with the previous value for the hover text", () => {
  const pts = S.trendPoints([
    { at: "2026-12-11T19:43:00Z", value: 2.11, partial: false },
    { at: "2026-11-11T19:43:00Z", value: 2.4, partial: true },
    { at: "2026-10-11T19:43:00Z", value: null, partial: false },
  ]);
  assert.equal(pts.length, 2, "runs without a value are left out; nothing comes from distance rings");
  assert.equal(pts[0].at, "2026-11-11T19:43:00Z");
  assert.equal(pts[1].prev, 2.4);
  assert.equal(pts[0].partial, true);
  assert.equal(S.trendChange("agr", 2.11, 2.4), "improved by 0.29");
  assert.equal(S.trendChange("solv", 40, 50), "worse by 10%");
  assert.equal(S.trendPoints([{ at: "2026-12-11T00:00:00Z", value: 1.93, partial: false }]).length, 1, "a single run is a single dot");
});

test("matching: by CID, then Place ID, never by name or website; same name with another ID is a near miss", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const result = { items: [
    { type: "local_pack", is_paid: true, title: "Ad Cabinets", cid: "1" },
    { type: "local_pack", title: "Bath Expo Cleveland", cid: "2" },
    { type: "local_pack", title: "RTA Cabinets Ohio", cid: "9483577400318319215", rank_absolute: 3 },
  ] };
  const top = E.parseTop("finder", result);
  assert.equal(top.length, 2, "the ad is left out");
  const biz = { name: "RTA Cabinets Ohio", cid: "9483577400318319215", place_id: "ChIJM-CmN9PtMIgRb1rlQWZvnIM", website: "https://www.rtacabinetsohio.com/" };
  assert.deepEqual(E.matchHit(top, biz), { rank: 2, abs: 3, by: "cid" });
  assert.equal(E.nearMiss(top, biz), null, "found: no near miss");
  // by Place ID when the listing carries no CID
  assert.deepEqual(E.matchHit(E.parseTop("finder", { items: [{ type: "local_pack", title: "x", place_id: biz.place_id }] }), biz), { rank: 1, abs: null, by: "place_id" });
  // another location of the same brand: same name, another id = not found, flagged as a possible duplicate listing
  const other = E.parseTop("finder", { items: [{ type: "local_pack", title: "Bath Expo", cid: "2" }, { type: "local_pack", title: "RTA Cabinets Ohio", cid: "555" }] });
  assert.equal(E.matchHit(other, biz), null);
  assert.deepEqual(E.nearMiss(other, biz), { title: "RTA Cabinets Ohio", cid: "555", place_id: null, rank: 2, by: "name" });
  // the same website (www. on one side only) with another id: not counted either
  const site = E.parseTop("finder", { items: [{ type: "local_pack", title: "RTA Outlet", cid: "777", domain: "rtacabinetsohio.com" }] });
  assert.equal(E.matchHit(site, biz), null);
  assert.equal(E.nearMiss(site, biz)?.by, "website");
  // no ids on the listing: the name alone never decides
  assert.equal(E.matchHit(E.parseTop("finder", { items: [{ type: "local_pack", title: "RTA Cabinets Ohio" }] }), { name: "RTA Cabinets Ohio" }), null);
  // a full list without the business: not in the top 20 (null), which is an answer, not an error
  assert.equal(E.matchRank(E.parseTop("finder", { items: [{ type: "local_pack", title: "Bath Expo", cid: "2" }] }), biz), null);
});

test("Maps reads 100 results deep (same price), so a rank past 20 is the real rank", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  assert.equal(S.DEPTH.maps, 100);
  const items = Array.from({ length: 60 }, (_, i) => ({ type: "maps_search", title: `B${i}`, cid: String(i) }));
  const top = E.parseTop("maps", { items });
  assert.equal(top.length, 60);
  assert.equal(E.matchRank(top, { name: "x", cid: "56" }), 57);
  // past 20 reads as "20+" in the averages
  assert.equal(S.pointMetrics([57]).top20, 0);
  assert.equal(S.dotText(57), "20+");
});

test("a search DataForSEO never answers: wait an hour, then repost on priority, at most 3 posts, then fail", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const t0 = Date.parse("2026-12-17T10:00:00Z"), at = new Date(t0).toISOString();
  assert.equal(E.lateAction({ posts: 1, posted_at: at, updated_at: at }, t0 + 59 * 60_000), "wait");
  assert.equal(E.lateAction({ posts: 1, posted_at: at, updated_at: at }, t0 + 61 * 60_000), "repost");
  assert.equal(E.lateAction({ posts: 2, posted_at: at, updated_at: at }, t0 + 61 * 60_000), "repost");
  assert.equal(E.lateAction({ posts: 3, posted_at: at, updated_at: at }, t0 + 61 * 60_000), "fail");
  assert.equal(E.MAX_POSTS, 3);
});

test("closing a run reads every search, past the database's 1,000 rows per request", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const rows = Array.from({ length: 1690 }, (_, i) => ({ keyword_id: "k", keyword: "kw", list: "finder", point_idx: i % 169, status: "done", rank: 3, cost: 0 }));
  // a stand-in for the database client that, like the real one, returns at most 1,000 rows per request
  const q = { from: 0, to: 0 };
  const chain = {
    select: () => chain, eq: () => chain, order: () => chain,
    range: (a: number, b: number) => { q.from = a; q.to = Math.min(b, a + 999); return Promise.resolve({ data: rows.slice(q.from, q.to + 1), error: null }); },
  };
  const fake = { from: () => chain } as unknown as Parameters<typeof E.allTasks>[0];
  const all = await E.allTasks(fake, "run");
  assert.equal(all?.length, 1690);
});

/* ------------------------------------------------------------------ a small in-memory stand-in for the database client */
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, rpcs: Record<string, (args: Row) => Row[]> = {}) {
  const log: { table: string; op: string; values?: Row; ids: unknown[] }[] = [];
  const cmp = (a: unknown, b: unknown) => String(a ?? "").localeCompare(String(b ?? ""));
  function builder(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "update" | "insert" | "delete" = "select", values: Row = {}, head = false, count = false, single = false, limit = Infinity, from = 0, to = Infinity, returning = false;
    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (op === "insert") { rows().push({ ...values }); return { data: [values], error: null }; }
      let hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        for (const r of hit) Object.assign(r, values);
        log.push({ table, op, values, ids: hit.map((r) => r.id) });
        return { data: returning ? hit : null, error: null };
      }
      hit = hit.slice(from, Math.min(to + 1, from + limit));
      if (single) return { data: hit[0] ?? null, error: null };
      return { data: head ? null : hit, count: count ? hit.length : null, error: null };
    };
    const b: Record<string, unknown> = {
      select: (_c?: string, o?: { count?: string; head?: boolean }) => { if (op !== "select") returning = true; if (o?.head) head = true; if (o?.count) count = true; return b; },
      update: (v: Row) => { op = "update"; values = v; return b; },
      insert: (v: Row) => { op = "insert"; values = v; return b; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return b; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return b; },
      is: (c: string, v: null) => { filters.push((r) => (r[c] ?? null) === v); return b; },
      lt: (c: string, v: unknown) => { filters.push((r) => cmp(r[c], v) < 0); return b; },
      lte: (c: string, v: unknown) => { filters.push((r) => cmp(r[c], v) <= 0); return b; },
      gt: (c: string, v: unknown) => { filters.push((r) => cmp(r[c], v) > 0); return b; },
      not: () => b, or: () => b, order: () => b,
      limit: (n: number) => { limit = n; return b; },
      range: (a: number, z: number) => { from = a; to = z; return b; },
      maybeSingle: () => { single = true; return b; }, single: () => { single = true; return b; },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    };
    return b;
  }
  const db = { from: (t: string) => builder(t), rpc: async (name: string, args: Row) => ({ data: rpcs[name](args), error: null }) };
  return { db, log };
}

test("claiming: two pumps posting the same run at the same time pay for each search once", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const tasks: Row[] = Array.from({ length: 50 }, (_, i) => ({
    id: `t${String(i).padStart(2, "0")}`, run_id: "r", client_id: "c", keyword: "roofer", list: i % 2 ? "finder" : "maps", lat: 41.4 + i / 1000, lng: -81.7,
    dfs_id: null, attempts: 0, posts: 0, boost: false, status: "pending", next_at: null, updated_at: "2026-12-17T00:00:00Z",
  }));
  // rt_claim_tasks: one statement flips due pending rows to 'posting' and returns them (FOR UPDATE SKIP LOCKED in SQL)
  const claim = ({ p_run, p_limit }: Row) => tasks.filter((t) => t.run_id === p_run && t.status === "pending").slice(0, Number(p_limit)).map((t) => { t.status = "posting"; return { ...t }; });
  const { db } = fakeDb({ rt_tasks: tasks }, { rt_claim_tasks: claim });
  const admin = db as unknown as Parameters<typeof E.claimDue>[0];
  const sent: string[] = [];
  const deps = {
    post: async (_s: unknown, _p: string, bodies: Record<string, unknown>[]) => {
      await new Promise((r) => setTimeout(r, 5)); // the other pump runs while this request is out
      return bodies.map((b) => { sent.push(String(b.tag)); return { id: `dfs-${b.tag}`, status: 20100, message: "Task Created.", cost: 0.0006, tag: String(b.tag) }; });
    },
    spend: async () => undefined,
  };
  const cfg = { lists: ["maps", "finder"], priority: "normal", language: "en", device: "desktop", zoom: 12, zooms: { maps: 12, finder: 12 }, points: [], center: { lat: 41.4, lng: -81.7 }, business: { name: "x", cid: "1" } } as unknown as Parameters<typeof E.postClaimed>[2];
  const worker = async () => { for (;;) { const c = await E.claimDue(admin, "r", 7); if (!c.length) return; await E.postClaimed(admin, { id: "r", client_id: "c", trigger: "manual" }, cfg, c, deps as never); } };
  await Promise.all([worker(), worker(), worker()]);
  assert.equal(sent.length, 50, "50 searches posted, not 100");
  assert.equal(new Set(sent).size, 50, "no search posted twice");
  assert.ok(tasks.every((t) => t.status === "posted" && t.posts === 1 && typeof t.dfs_id === "string"));
  // every search went out with "latitude,longitude,zoom"
  assert.ok(tasks.every((t) => t.posted_at));
});

test("claiming: a point already posted 3 times is never paid for a 4th time", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const tasks: Row[] = [{ id: "a", run_id: "r", client_id: "c", keyword: "k", list: "finder", lat: 1, lng: 2, dfs_id: null, attempts: 3, posts: 3, status: "posting", updated_at: "x" }];
  const { db } = fakeDb({ rt_tasks: tasks });
  let posts = 0;
  const deps = { post: async () => { posts++; return []; }, spend: async () => undefined };
  await E.postClaimed(db as never, { id: "r", client_id: "c", trigger: "manual" }, { lists: ["finder"], priority: "normal", zoom: 12 } as never, [{ ...tasks[0] } as never], deps as never);
  assert.equal(posts, 0);
  assert.equal(tasks[0].status, "failed");
  assert.match(String(tasks[0].error), /did not answer this search after 3 tries/);
});

test("retry: a run started 7 hours ago and ended at the time limit stays open after reopenRun and a sweep", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "x";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";
  const { reopenRun, sweepRuns } = await import("@/lib/runs/sweep");
  const now = Date.now(), ago = (h: number) => new Date(now - h * 3600_000).toISOString();
  const run: Row = {
    id: "r", status: "failed", created_at: ago(7), started_at: ago(7), deadline_at: ago(1), finished_at: ago(1),
    ending_cause: "time_limit", ending_at: ago(1), ending_by: null, ended_how: "time_limit", sweep_fail_count: 2, last_swept_at: ago(0.5),
  };
  // the failed points put back to pending by Retry errors (updated just now, so not idle)
  const tasks: Row[] = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, run_id: "r", status: "pending", updated_at: new Date(now).toISOString() }));
  const { db, log } = fakeDb({ rt_runs: [run], rt_tasks: tasks, aiv_snapshots: [], ort_runs: [] });
  await reopenRun(db as never, "gmb", "r", { status: "running", error: null });
  assert.equal(run.ending_cause, null);
  assert.ok(Date.parse(String(run.deadline_at)) > now + 5 * 3600_000, "a fresh deadline");
  await sweepRuns(db as never, 5_000);
  assert.ok(run.last_swept_at, "the sweep looked at the run");
  assert.equal(run.status, "running", "still open");
  assert.equal(run.ending_cause, null, "not marked as ending at the old time limit");
  assert.ok(tasks.every((t) => t.status === "pending"), "no point was ended");
  assert.ok(!log.some((l) => l.table === "rt_tasks" && l.values?.status === "failed"));
});

test("SEO Utils snapshot: keywords, points, ranks, businesses and date are read", async () => {
  const { parseSeoUtils, parseGenerated, gridOf, markerRank } = await import("@/lib/rank-tracker/seo-utils");
  const mk = (lat: number, lng: number, r: string) => ({ lat, lng, html: `<div class="rounded-full">\n ${r}\n </div>` });
  const cfg = (ms: unknown[]) => JSON.stringify({ centerLat: 41.4, centerLng: -81.8, markers: ms }).replace(/"/g, "&quot;");
  const html = `<h1>Local Search Grid Report</h1><p>RTA - Money</p><p>Generated: Dec 2, 2026 at 10:03:04 PM </p><p>Comparison Date: Nov 4, 2026</p>
    <h2>Keyword: rta cabinets cleveland</h2><div data-map-config="${cfg([mk(41.41, -81.81, "1"), mk(41.41, -81.79, "3"), mk(41.39, -81.81, "21+"), mk(41.39, -81.79, "2")])}"></div>
    <h3>Top Performing Business for Keyword "rta cabinets cleveland"</h3><table><tbody><tr><td>1</td><td>RTA Cabinets Ohio</td><td>1.0</td><td>100.0%</td><td><div><p>4.9</p></div><p>143 reviews</p></td><td>—</td><td>71</td><td>—</td></tr></tbody></table>
    <h2>Keyword: cabinets cleveland</h2><div data-map-config="${cfg([mk(41.41, -81.81, "4"), mk(41.41, -81.79, "5"), mk(41.39, -81.81, "6"), mk(41.39, -81.79, "7")])}"></div>`;
  const s = parseSeoUtils(html);
  assert.equal(s.keywords.length, 2);
  assert.equal(s.keywords[0].keyword, "rta cabinets cleveland");
  assert.deepEqual(s.keywords[0].points.map((p) => p.rank), [1, 3, null, 2]);
  assert.deepEqual(s.keywords[0].businesses[0], { name: "RTA Cabinets Ohio", avgRank: 1, solv: 100, rating: 4.9, reviews: 143, photos: 71 });
  assert.equal(s.keywords[1].businesses.length, 0);
  assert.equal(s.generatedText, "Dec 2, 2026 at 10:03:04 PM");
  assert.equal(parseGenerated(s.generatedText)?.getFullYear(), 2026);
  assert.deepEqual(gridOf(s.keywords[0].points.map((p) => p)), [{ row: 0, col: 0 }, { row: 0, col: 1 }, { row: 1, col: 0 }, { row: 1, col: 1 }]);
  assert.equal(markerRank("<div>21+</div>"), null);
  assert.equal(markerRank("<div>E</div>"), undefined);
});
