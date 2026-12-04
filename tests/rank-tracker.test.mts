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
