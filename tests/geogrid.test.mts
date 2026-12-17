// Run: npm test. Geo-Grid Scans: metrics, grid points, the delta matrix and takeaways (src/lib/geogrid/shared.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { delta, estimate, gridPoints, metrics, takeaways, type ScanView } from "@/lib/geogrid/shared";

test("metrics: AGR over found points, ATGR counts not found as 21, top-3 share and weighted share of voice", () => {
  const m = metrics([[1, 2, null], [3, 10, 20], [null, null, 4]]);
  assert.equal(m.found, 6);
  assert.equal(m.searched, 9);
  assert.equal(m.agr, 6.67); // (1+2+3+10+20+4)/6
  assert.equal(m.atgr, 11.44); // (40 + 3*21)/9
  assert.equal(m.solv, 33.33); // 1, 2, 3
  // (20+19+18+11+1+17)/20/9*100
  assert.equal(m.sov, 47.78);
  assert.deepEqual(metrics([[null]]), { agr: null, atgr: 21, solv: 0, sov: 0, found: 0, searched: 1 });
});

test("grid points: size x size, centred, outer ring at the radius", () => {
  const pts = gridPoints(29.76, -95.37, 9, 5);
  assert.equal(pts.length, 81);
  const mid = pts[40];
  assert.deepEqual([mid.row, mid.col, mid.lat, mid.lng], [4, 4, 29.76, -95.37]);
  // north-west corner first; 5 miles north is about 0.0724 degrees of latitude
  assert.ok(Math.abs(pts[0].lat - 29.76 - 5 / 69.05) < 1e-5 && pts[0].lng < -95.37);
  assert.equal(estimate(9), 81 * 0.0025);
});

test("delta: old -> new per point (smaller rank = up), null when the sizes differ", () => {
  const d = delta([[5, null], [3, 1]], [[3, 4], [3, null]])!;
  assert.deepEqual(d[0][0], { was: 5, now: 3, change: 2 });
  assert.deepEqual(d[0][1], { was: null, now: 4, change: 17 });
  assert.equal(d[1][0].change, 0);
  assert.equal(d[1][1].change, -20);
  assert.equal(delta([[1]], [[1, 2], [3, 4]]), null);
});

test("takeaways describe the change from the first to the latest scan", () => {
  const scan = (id: string, at: string, ranks: (number | null)[][]): ScanView => ({
    id, source: "dataforseo", keyword: "dentist", business: "Apex", isSelf: true, size: ranks.length, radiusMiles: 5, center: null, ranks,
    ...metrics(ranks), scannedAt: at, tag: null, auto: false, cost: 0, publicUrl: null,
  });
  const notes = takeaways([scan("b", "2026-06-01", [[1, 2, 3], [2, 1, 2], [4, 3, 5]]), scan("a", "2026-01-01", [[8, 9, 10], [7, 5, 6], [9, 9, 12]])].reverse());
  assert.ok(notes.some((n) => n.startsWith("Top-3 coverage grew")));
  assert.ok(notes.some((n) => n.startsWith("Average grid rank improved")));
  assert.ok(notes.some((n) => n.startsWith("9 points improved")));
});

test("organic results only, and the address read from a Local Finder description", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "x";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";
  const { addressOf, organic } = await import("@/lib/geogrid/run");
  const items = [
    { type: "local_pack", title: "A", is_paid: false }, { type: "local_pack", title: "Ad", is_paid: true },
    { type: "local_pack", title: "B" }, { type: "organic", title: "web" },
  ];
  assert.deepEqual(organic(items).map((x) => x.title), ["A", "B"]);
  assert.equal(addressOf("Sponsored \n766A Industrial Boulevard · (281) 240-6409 \nClosed · Opens 9 AM Mon \nDelivery \n"), "766A Industrial Boulevard");
  assert.equal(addressOf("10+ years in business · Houston, TX · (281) 555-0100\nOpen 24 hours"), "Houston, TX");
  assert.equal(addressOf("Open 24 hours"), null);
  assert.equal(addressOf(null), null);
});

test("Local Finder coordinates: \"latitude,longitude,zoom\" with a zoom that reaches the business from every point", async () => {
  const { coordinate, zoomFor, distanceM } = await import("@/lib/rank-tracker/shared");
  const COORD = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?,\d{1,2}z$/;
  for (const [size, miles] of [[5, 1], [9, 5], [13, 10], [13, 25]] as const) {
    const pts = gridPoints(29.76, -95.37, size, miles);
    const z = zoomFor(pts, { lat: 29.76, lng: -95.37 }, "finder");
    assert.ok(z >= 4 && z <= 18);
    const far = Math.max(...pts.map((p) => distanceM(p, { lat: 29.76, lng: -95.37 })));
    if (z > 4) assert.ok((156543.03392 * Math.cos((29.76 * Math.PI) / 180) / 2 ** z) * 300 >= far, `${size}x${size} ${miles} mi at ${z}z`);
    for (const p of pts) assert.match(coordinate("finder", p.lat, p.lng, z), COORD);
  }
});

test("the business is matched by its Google ID only: another location with the same name is not the client", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "x";
  process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";
  const { isListing, rankIn } = await import("@/lib/geogrid/run");
  const top = [
    { title: "Acme Roofing", cid: "111", place_id: "P1", rank: 1 },
    { title: "Acme Roofing", cid: "222", place_id: "P2", rank: 2 },
  ];
  assert.equal(rankIn(top, { name: "Acme Roofing", cid: "222" }), 2);
  assert.equal(rankIn(top, { name: "Acme Roofing", cid: "999" }), null, "same name, another CID: not found");
  assert.equal(rankIn(top, { name: "Acme Roofing", cid: null, placeId: "P2" }), 2);
  // a competitor typed by name only (no ID known) is matched by its name
  assert.equal(rankIn(top, { name: "acme roofing", cid: null }), 1);
  const me = { cid: "222", placeId: null };
  assert.equal(isListing({ cid: "222" }, me), true);
  assert.equal(isListing({ cid: "111", domain: "acmeroofing.com", title: "Acme Roofing" }, me), false, "same website, another CID: not the client");
});
