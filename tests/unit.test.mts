// Run: npm test   (node:test via tsx; no network, no database, no API keys needed)
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "x";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "x";
process.env.COMPOSIO_API_KEY ??= "x";
process.env.COMPOSIO_AUTH_CONFIG_GA4 ??= "x";
process.env.COMPOSIO_AUTH_CONFIG_GSC ??= "x";
process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
process.env.CRON_SECRET ??= "0123456789abcdef0123";
process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const { encryptSecret, decryptSecret } = await import("@/lib/crypto");
const { flatten } = await import("@/lib/clarity/api");
const { monthlyWins, notableDeclines } = await import("@/lib/report/data");
const { dailySeries } = await import("@/lib/analytics/trend");
const { monthRange, previousMonth, resolveRange } = await import("@/lib/analytics/range");
const { pctChange, isFavorable } = await import("@/lib/analytics/format");
const { csvCell } = await import("@/lib/analytics/csv");
const { betaZodOutputFormat } = await import("@anthropic-ai/sdk/helpers/beta/zod");
const schemas = await import("@/lib/ai/schemas");

test("token encryption round-trips and detects tampering", () => {
  const packed = encryptSecret("clarity-token-123");
  assert.notEqual(packed.includes("clarity-token-123"), true);
  assert.equal(decryptSecret(packed), "clarity-token-123");
  const parts = packed.split("."); parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => decryptSecret(parts.join(".")));
});

test("Clarity responses flatten to one row per value and metric (documented sample shape)", () => {
  const rows = flatten([{ metricName: "Traffic", information: [
    { totalSessionCount: "9554", totalBotSessionCount: "8369", distantUserCount: "189733", PagesPerSessionPercentage: 1.0931, Device: "PC" },
    { totalSessionCount: "291942", Device: "Mobile" },
  ] }, { metricName: "RageClickCount", information: [{ sessionsCount: "120", sessionsWithMetricPercentage: 2.5, subTotal: "37", Device: "Mobile" }] }], "Device");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.dimension, r.value, r.metric]), [["device", "PC", "Traffic"], ["device", "Mobile", "Traffic"], ["device", "Mobile", "RageClickCount"]]);
  assert.equal(rows[0].count, 9554);
  assert.equal(rows[2].count, 37);
  assert.equal(rows[2].sessions_pct, 2.5);
});

test("period maths: months, previous month, last-month preset", () => {
  assert.deepEqual(monthRange("2026-02"), { start: "2026-02-01", end: "2026-02-28", days: 28 });
  assert.deepEqual(monthRange("2028-02"), { start: "2028-02-01", end: "2028-02-29", days: 29 });
  assert.equal(previousMonth("2026-01-10"), "2025-12");
  const r = resolveRange({ range: "month" }, "UTC", 30);
  assert.equal(r.preset, "month");
  assert.equal(r.start.endsWith("-01"), true);
});

test("percent change is null (not 0 or Infinity) without a comparable base", () => {
  assert.equal(pctChange(10, 0), null);
  assert.equal(pctChange(10, null), null);
  assert.equal(pctChange(120, 100), 20);
  assert.equal(isFavorable(-5, false), true); // lower average position is better
});

test("daily series fills gaps: counts as 0, ratios as empty", () => {
  const t = { current: [{ date: "2026-09-01", clicks: 3, ctr: 0.1 }, { date: "2026-09-03", clicks: 1, ctr: 0.05 }], previous: [] };
  const counts = dailySeries(t, "clicks", { start: "2026-09-01", end: "2026-09-03" });
  const ratios = dailySeries(t, "ctr", { start: "2026-09-01", end: "2026-09-03" }, "ratio");
  assert.deepEqual(counts.map((p) => p.value), [3, 0, 1]);
  assert.deepEqual(ratios.map((p) => p.value), [0.1, null, 0.05]);
});

test("monthly wins need +10% AND enough volume; position improves downward", () => {
  const T = (o: Record<string, number>) => ({ has_data: true, ...o });
  const d = {
    range: { start: "2026-09-01", end: "2026-09-30" }, connected: { ga4: true, gsc: true, gbp: false, clarity: false },
    ga4: { current: T({ users: 1100, sessions: 60, key_events: 2 }), previous: T({ users: 900, sessions: 50, key_events: 1 }), mom: T({}), yoy: { has_data: false } },
    gsc: { current: T({ clicks: 4, impressions: 900, position: 20 }), previous: T({ clicks: 2, impressions: 1000, position: 30 }), mom: T({}), yoy: { has_data: false } },
    ga4Trend: { current: [], previous: [] }, gscTrend: { current: [], previous: [] }, channels: [], devices: [], keyEvents: [],
    landingPages: [], topQueries: [], topPages: [], opportunities: null, ai: null, clarity: null, errors: [],
  } as unknown as Parameters<typeof monthlyWins>[0];
  const wins = monthlyWins(d).map((w) => w.label);
  assert.ok(wins.includes("Users"));            // +22% on 1,100
  assert.ok(wins.includes("Sessions"));         // +20% on 60
  assert.ok(!wins.includes("Key events"));      // +100% but only 2: too little volume
  assert.ok(!wins.includes("Organic clicks"));  // +100% but only 4 clicks
  assert.ok(wins.includes("Average position")); // 30 -> 20 is an improvement
  assert.ok(notableDeclines(d).some((w) => w.label === "Search impressions")); // -10%
});

test("CSV cells defuse spreadsheet formulas", () => {
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});

test("AI output schemas convert to structured-output JSON schemas", () => {
  for (const s of [schemas.insightsSchema, schemas.strategySchema, schemas.extractionSchema]) {
    const f = betaZodOutputFormat(s);
    assert.equal(f.type, "json_schema");
  }
  const ok = schemas.recommendationSchema.safeParse({
    category: "content", title: "t", summary: "s", supporting_metrics: [], evidence_references: ["gsc.clicks.current"], target_url: null,
    recommended_action: "a", priority: "high", confidence: "medium", estimated_effort: "small", expected_impact_hypothesis: "h", success_metric: "m",
  });
  assert.equal(ok.success, true);
  assert.equal(schemas.recommendationSchema.safeParse({ title: "missing fields" }).success, false);
});

test("switching client keeps the page, drops the old client's item and filters", async () => {
  const { samePageForClient } = await import("@/lib/nav/same-page");
  assert.equal(samePageForClient("/organic-rank-tracker"), "/organic-rank-tracker");
  assert.equal(samePageForClient("/organic-rank-tracker/503fdcc6-ab9d-4db2-9cfe-28bfe9a3306f"), "/organic-rank-tracker");
  assert.equal(samePageForClient("/ai-visibility/trackers/abc/edit"), "/ai-visibility/trackers");
  assert.equal(samePageForClient("/ai-visibility/trackers/new"), "/ai-visibility/trackers/new");
  assert.equal(samePageForClient("/ai-visibility?tracker=x&engine=claude"), "/ai-visibility");
  assert.equal(samePageForClient("/settings/organization/clients"), "/settings/organization/clients");
  assert.equal(samePageForClient("/all-clients"), "/overview");
  assert.equal(samePageForClient("/"), "/overview");
});

test("keyword filters: contains, leave out, rising, position, clicks, hidden", async () => {
  const { filterSearches } = await import("@/lib/ort/search-filter");
  const base: import("@/lib/ort/search-filter").SearchFilter = { has: "", not: "", source: "all", show: "all", posMin: "", posMax: "", clicksMin: "", imprMin: "", hidden: false };
  const row = (keyword: string, o: Partial<{ source: string; rising: boolean; hidden: boolean; position: number | null; clicks: number; impressions: number }> = {}) =>
    ({ keyword, source: "gsc", rising: false, hidden: false, position: 10, clicks: 0, impressions: 30, ...o });
  const rows = [row("kitchen cabinet refacing lorain", { rising: true, position: 25.5 }), row("10x10 kitchen", { position: 5.2, clicks: 3 }), row("cabinet refacing cost", { source: "bing", position: null }), row("amish cabinets", { hidden: true })];
  const names = (f: Partial<typeof base>, tracked = new Set<string>()) => filterSearches(rows, { ...base, ...f }, tracked).map((r) => r.keyword);
  assert.deepEqual(names({ has: "refacing" }), ["kitchen cabinet refacing lorain", "cabinet refacing cost"]);
  assert.deepEqual(names({ has: "refacing, 10x10" }).length, 3);
  assert.deepEqual(names({ not: "refacing" }), ["10x10 kitchen"]);
  assert.deepEqual(names({ show: "rising" }), ["kitchen cabinet refacing lorain"]);
  assert.deepEqual(names({ posMax: "10" }), ["10x10 kitchen"]);
  assert.deepEqual(names({ clicksMin: "1" }), ["10x10 kitchen"]);
  assert.deepEqual(names({ source: "bing" }), ["cabinet refacing cost"]);
  assert.deepEqual(names({ hidden: true }), ["amish cabinets"]);
  assert.deepEqual(names({ show: "new" }, new Set(["10x10 kitchen"])).includes("10x10 kitchen"), false);
});

test("live GMB map: answered points show, the rest wait", async () => {
  const { liveRanks, WAITING, dotText } = await import("@/lib/rank-tracker/shared");
  const pts = [{ idx: 0 }, { idx: 1 }, { idx: 2 }, { idx: 3 }, { idx: 4 }];
  const r = liveRanks(pts, [
    { point_idx: 0, status: "done", rank: 3 }, { point_idx: 1, status: "done", rank: null },
    { point_idx: 2, status: "posted", rank: null }, { point_idx: 3, status: "failed", rank: null },
  ]);
  assert.deepEqual(r, [3, null, WAITING, -1, -1]);
  assert.equal(dotText(WAITING), "");
});

test("competitor rating: a business on many keywords is starred, big sites and chains are not", async () => {
  const { rateCompetitors } = await import("@/lib/ort/comp-score");
  const m = rateCompetitors([
    { domain: "rival.com", kind: "a business like yours", keywords: 900, avg: 6, main: false },
    { domain: "facebook.com", kind: "community", keywords: 2000, avg: 10, main: false },
    { domain: "homedepot.com", kind: "national store", keywords: 1100, avg: 9.9, main: false },
    { domain: "chosen.com", kind: "a business like yours", keywords: 200, avg: 12, main: true },
    { domain: "tiny.com", kind: "a business like yours", keywords: 5, avg: 19, main: false },
  ], 7);
  assert.equal(m.get("rival.com")!.star, true);
  assert.equal(m.get("facebook.com")!.star, false);
  assert.equal(m.get("homedepot.com")!.star, false);
  assert.equal(m.get("chosen.com")!.star, true);
  assert.match(m.get("chosen.com")!.why, /main competitor/);
  assert.equal(m.get("tiny.com")!.star, false);
  assert.ok(m.get("rival.com")!.score > m.get("homedepot.com")!.score);
});

test("Google features: questions with their answering page, AI overview sources, local pack, strings, yours marked", async () => {
  const { readFeatures, featureLabel } = await import("@/lib/ort/features");
  const f = readFeatures([
    { type: "organic", rank_group: 1, url: "https://a.com/", domain: "a.com" },
    { type: "people_also_ask", items: [{ type: "people_also_ask_element", title: "Are RTA cabinets good?", expanded_element: [{ url: "https://www.mysite.com/faq", domain: "www.mysite.com", description: "Yes, if..." }] }, { title: "How much do cabinets cost?", expanded_element: [{ url: "https://b.com/cost", domain: "b.com" }] }] },
    { type: "ai_overview", items: [{ type: "ai_overview_element", text: "RTA cabinets come flat packed." }], references: [{ domain: "c.com", url: "https://c.com/x", title: "Guide" }] },
    { type: "local_pack", title: "Shop One", domain: "shop1.com", url: "https://shop1.com" },
    { type: "local_pack", title: "Shop Two", domain: "shop2.com" },
    { type: "related_searches", items: ["rta cabinets near me", "rta cabinets ohio"] },
  ], { domain: "mysite.com", mode: "domain" });
  const by = Object.fromEntries(f.map((x) => [x.type, x]));
  assert.equal(by.organic, undefined);
  assert.equal(by.people_also_ask.items[0].title, "Are RTA cabinets good?");
  assert.equal(by.people_also_ask.items[0].domain, "www.mysite.com");
  assert.equal(by.people_also_ask.mine, true);
  assert.equal(by.ai_overview.items.find((i) => i.domain === "c.com")?.url, "https://c.com/x");
  assert.equal(by.ai_overview.items[0].text, "RTA cabinets come flat packed.");
  assert.equal(by.local_pack.items.length, 2);
  assert.equal(by.local_pack.mine, false);
  assert.deepEqual(by.related_searches.items.map((i) => i.title), ["rta cabinets near me", "rta cabinets ohio"]);
  assert.equal(featureLabel("ai_overview"), "AI overview");
  assert.equal(featureLabel("some_new_thing"), "Some new thing");
});

test("Google features: AI overview sources inside its parts, Google reviews as stars and count", async () => {
  const { readFeatures } = await import("@/lib/ort/features");
  const f = readFeatures([
    { type: "ai_overview", items: [{ type: "ai_overview_element", text: "Answer text", references: [{ domain: "mysite.com", url: "https://mysite.com/a", title: "Ours" }] }] },
    { type: "google_reviews", reviews_count: 143, rating: { value: 4.9 } },
  ], { domain: "mysite.com", mode: "domain" });
  const by = Object.fromEntries(f.map((x) => [x.type, x]));
  assert.equal(by.ai_overview.mine, true);
  assert.equal(by.google_reviews.items[0].title, "4.9 stars, 143 reviews");
});

test("Before / after: windows skip the change day or the whole Google rollout", async () => {
  const { windows } = await import("@/lib/before-after/compare");
  assert.deepEqual(windows("2026-10-28", null, 7), { b1: "2026-10-21", b2: "2026-10-27", a1: "2026-10-29", a2: "2026-11-04", skipped: "2026-10-28" });
  const w = windows("2026-11-10", "2026-11-24", 7);
  assert.equal(w.b2, "2026-11-09"); assert.equal(w.a1, "2026-11-25"); assert.equal(w.a2, "2026-12-01");
});

test("Before / after: a move counts at 1 place and a tenth, thin and new searches kept apart", async () => {
  const { verdictOf, toRows, summary } = await import("@/lib/before-after/compare");
  const r = (pb: number | null, pa: number | null, ib = 50, ia = 50) => ({ query: "x", imp_b: ib, clicks_b: 1, pos_b: pb, imp_a: ia, clicks_a: 2, pos_a: pa });
  assert.equal(verdictOf(r(19, 11)), "improved");
  assert.equal(verdictOf(r(48, 47)), "same");
  assert.equal(verdictOf(r(1.3, 3.5)), "declined");
  assert.equal(verdictOf(r(5, 4.2)), "same");
  assert.equal(verdictOf(r(null, 8, 0, 30)), "new");
  assert.equal(verdictOf(r(8, null, 30, 0)), "gone");
  assert.equal(verdictOf(r(8, 3, 4, 30)), "thin");
  const s = summary(toRows([r(19, 11), r(48, 47), r(1.3, 3.5)]));
  assert.equal(s.improved, 1); assert.equal(s.declined, 1); assert.equal(s.same, 1); assert.equal(s.median, 1); assert.equal(s.clicksA, 6);
});

test("Before / after: Google updates start on release, not the preannouncement", async () => {
  const { readIncidents } = await import("@/lib/before-after/compare");
  const u = readIncidents([
    { id: "a", service_name: "Ranking", external_desc: "January 2027 core update", begin: "2026-12-16T10:00:00-08:00", updates: [{ when: "2026-12-16T10:00:00-08:00", status: "SERVICE_INFORMATION", text: "Preannounced the January 2027 core update" }] },
    { id: "b", service_name: "Ranking", external_desc: "December 2026 core update", begin: "2026-11-24T10:00:00-08:00", updates: [
      { when: "2026-12-18T09:00:00-08:00", status: "AVAILABLE", text: "The rollout was complete as of December 18, 2026." },
      { when: "2026-12-16T09:00:00-08:00", status: "SERVICE_INFORMATION", text: "Released the December 2026 core update on December 2, 2026. This core update" },
      { when: "2026-11-24T09:00:00-08:00", status: "SERVICE_INFORMATION", text: "Preannounced the December 2026 core update" }] },
    { id: "c", service_name: "Serving", external_desc: "Serving issue", updates: [{ text: "Released" }] },
  ]);
  assert.deepEqual(u, [{ id: "b", name: "December 2026 core update", start: "2026-12-02", end: "2026-12-18" }]);
});
