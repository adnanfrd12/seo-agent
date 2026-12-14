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

test("search zoom: fixed per scan, Local Finder 12z-16z, Maps 12z-17z, default 14z", () => {
  assert.equal(S.searchZoom("finder", 14), 14);
  assert.equal(S.searchZoom("finder", 17), 16);
  assert.equal(S.searchZoom("maps", 17), 17);
  assert.equal(S.searchZoom("maps", 9), 12);
  assert.equal(S.searchZoom("finder", 0), S.DEFAULT_ZOOM);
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

test("matching: CID first, then Place ID, name only without ids; ads skipped; absent = not in the top 20", async () => {
  const E = await import("@/lib/rank-tracker/engine");
  const result = { items: [
    { type: "local_pack", is_paid: true, title: "Ad Cabinets", cid: "1" },
    { type: "local_pack", title: "Bath Expo Cleveland", cid: "2" },
    { type: "local_pack", title: "RTA Cabinets Ohio", cid: "9483577400318319215", rank_absolute: 3 },
  ] };
  const top = E.parseTop("finder", result);
  assert.equal(top.length, 2, "the ad is left out");
  const biz = { name: "RTA Cabinets Ohio", cid: "9483577400318319215", place_id: "ChIJM-CmN9PtMIgRb1rlQWZvnIM" };
  assert.deepEqual(E.matchHit(top, biz), { rank: 2, abs: 3, by: "cid" });
  // a listing with a different id but the same name is not us
  const other = E.parseTop("finder", { items: [{ type: "local_pack", title: "RTA Cabinets Ohio", cid: "555" }] });
  assert.equal(E.matchHit(other, biz), null);
  // no ids on either side: the name decides, and says so
  assert.deepEqual(E.matchHit(E.parseTop("finder", { items: [{ type: "local_pack", title: "RTA Cabinets Ohio" }] }), { name: "RTA Cabinets Ohio" }), { rank: 1, abs: null, by: "name" });
  // a full list without the business: not in the top 20 (null), which is an answer, not an error
  assert.equal(E.matchRank(E.parseTop("finder", { items: [{ type: "local_pack", title: "Bath Expo", cid: "2" }] }), biz), null);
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
