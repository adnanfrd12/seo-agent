// Run: npm test   (AI Visibility: pure checks, no network, no database, no API keys)
import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalUrl, displayHost, findBrand, nearBrand, orderBrands, probedDomain, registrableDomain, urlsInText } from "@/lib/aiv/extract";
import { ENGINES, runScore, usd, weightsFor } from "@/lib/aiv/engines";
import { DICTIONARY, TERM } from "@/lib/aiv/dictionary";

test("registrable domain uses multi-part suffixes", () => {
  assert.equal(registrableDomain("https://shop.example.co.uk/a"), "example.co.uk");
  assert.equal(registrableDomain("example.co.uk"), "example.co.uk");
  assert.equal(registrableDomain("www.example.com"), "example.com");
  assert.equal(registrableDomain("blog.example.com.au"), "example.com.au");
  assert.equal(registrableDomain("co.uk"), "co.uk");
});

test("display host strips only www, m, mobile, amp", () => {
  assert.equal(displayHost("https://www.example.com"), "example.com");
  assert.equal(displayHost("https://m.example.com"), "example.com");
  assert.equal(displayHost("https://blog.example.com"), "blog.example.com");
});

test("canonical URL drops tracking, fragment and trailing slash", () => {
  assert.equal(canonicalUrl("https://www.Example.com/page/?utm_source=x&b=2&a=1#top"), "https://example.com/page?a=1&b=2");
  assert.equal(canonicalUrl("http://example.com/"), "https://example.com");
  assert.equal(canonicalUrl("javascript:alert(1)"), null);
});

test("URLs in answer text, trailing punctuation removed", () => {
  assert.deepEqual(urlsInText("See [this](https://a.com/x). Also https://b.com/y, done."), ["https://a.com/x", "https://b.com/y"]);
});

test("own brand: word boundary, case, 'the' prefix and company suffixes", () => {
  const v = ["Acme Roofing"];
  assert.equal(findBrand("We like acme roofing a lot.", v).count, 1);
  assert.equal(findBrand("The Acme Roofing LLC team", v).count, 1);
  assert.equal(findBrand("Acme Roofing, Inc. and acme-roofing", v).count, 2);
  assert.equal(findBrand("Acme Roofingco is different", v).count, 0);
  assert.equal(findBrand("nothing here", v).first, null);
});

test("brands ordered by first mention; own brand flagged; competitors via candidates", () => {
  const text = "Top picks: Summit Roofers, then Acme Roofing, and finally Peak Co. Summit Roofers again.";
  const r = orderBrands(text, { name: "Acme Roofing", variants: [], domain: "acme.com" }, [{ name: "Summit Roofers" }, { name: "Peak" }, { name: "Missing Brand" }]);
  assert.deepEqual(r.map((b) => [b.name, b.position, b.mentions, b.isOwn]), [["Summit Roofers", 1, 2, false], ["Acme Roofing", 2, 1, true], ["Peak", 3, 1, false]]);
});

test("citation near a brand mention and probed domains", () => {
  assert.equal(nearBrand("Acme Roofing is great (https://x.com/a).", "https://x.com/a", ["Acme Roofing"]), true);
  assert.equal(nearBrand(`${"z".repeat(400)} https://x.com/a`, "https://x.com/a", ["Acme Roofing"]), false);
  assert.equal(probedDomain("roof repair site:www.example.co.uk reviews"), "example.co.uk");
  assert.equal(probedDomain("roof repair"), null);
});

test("visibility points and engine weights", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 10, 11, null].map(runScore), [100, 85, 70, 50, 50, 30, 30, 15, 0]);
  const w = weightsFor(["chatgpt", "perplexity", "claude"]);
  assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.abs(w.chatgpt - 0.5) < 1e-9);
  assert.deepEqual(weightsFor(["deepseek", "mistral"]), { deepseek: 0.5, mistral: 0.5 });
});

test("all eleven engines with fixed colours and default weights summing to 1", () => {
  assert.equal(ENGINES.length, 11);
  assert.equal(new Set(ENGINES.map((e) => e.color)).size, 11);
  assert.ok(Math.abs(ENGINES.reduce((a, e) => a + e.weight, 0) - 1) < 1e-9);
});

test("dollars: four decimals under $0.10", () => {
  assert.deepEqual([0.0026, 0.05, 0.1, 4.3, 1234.5, 0].map(usd), ["$0.0026", "$0.05", "$0.10", "$4.30", "$1,235", "$0.00"]);
});

test("dictionary has the reference's 66 terms and no sample brand data", () => {
  assert.equal(DICTIONARY.reduce((n, g) => n + g.terms.length, 0), 66);
  for (const k of ["vis", "det", "men", "pos", "lpos", "top3", "sov", "cit", "own", "sent", "credit"]) assert.ok(TERM[k], k);
  assert.ok(!/brightline|smileco|dental|invisalign/i.test(JSON.stringify(DICTIONARY)));
});

import { brandStats, domainStats, fanoutStats, gaps, kpis, sourceType, visibilityScore, weekOf, type BrandRow, type CiteRow, type FanRow, type RunRow } from "@/lib/aiv/metrics";

const run = (id: string, o: Partial<RunRow> = {}): RunRow => ({ id, prompt_id: "p1", engine: "chatgpt", run_at: "2026-12-10T10:00:00Z", batch_id: "b1", detected: false, mention_count: 0, position: null, in_top3: false, owned_citation: false, sentiment: null, searched: false, cost: 0, ...o });
const brand = (run_id: string, name: string, position: number, o: Partial<BrandRow> = {}): BrandRow => ({ run_id, brand_name: name, domain: null, position, mention_count: 1, is_own: false, sentiment: null, ...o });

test("visibility score: first place 100, second 85, not named 0, averaged per engine then weighted", () => {
  assert.equal(visibilityScore([run("a", { detected: true, position: 1 }), run("b", { detected: true, position: 2 }), run("c")]), (100 + 85 + 0) / 3);
  // two engines: chatgpt weight .30 and perplexity .20 renormalise to .6 / .4
  const v = visibilityScore([run("a", { detected: true, position: 1 }), run("b", { engine: "perplexity" })]);
  assert.ok(Math.abs(v - 60) < 1e-9);
});

test("KPIs: detection, top 3, average position only where named, share of voice, sentiment", () => {
  const runs = [run("a", { detected: true, position: 1, in_top3: true, mention_count: 2 }), run("b", { detected: true, position: 4 }), run("c"), run("d")];
  const brands = [brand("a", "Acme", 1, { is_own: true, mention_count: 2, sentiment: "positive" }), brand("a", "Rival", 2), brand("b", "Acme", 4, { is_own: true, sentiment: "neutral" }), brand("b", "Rival", 1), brand("c", "Rival", 1)];
  const k = kpis(runs, brands, []);
  assert.equal(k.runs, 4); assert.equal(k.detection, 50); assert.equal(k.top3, 25); assert.equal(k.position, 2.5);
  assert.equal(k.mentions, 3); assert.equal(k.sov, (3 / 6) * 100); assert.equal(k.sentiment, 50);
});

test("brand stats put the own brand first and count each run once for visibility", () => {
  const runs = [run("a", { detected: true, position: 2 }), run("b")];
  const brands = [brand("a", "Acme", 2, { is_own: true }), brand("a", "Rival", 1), brand("a", "rival", 3), brand("b", "Rival", 1)];
  const s = brandStats(runs, brands, [], "Acme");
  assert.equal(s[0].name, "Acme"); assert.equal(s[0].visibility, 50);
  const r = s.find((x) => x.name.toLowerCase() === "rival")!;
  assert.equal(r.runs, 2); assert.equal(r.visibility, 100); assert.equal(r.mentions, 3);
});

test("gaps list prompts and engines where a competitor is named and the brand is not", () => {
  const runs = [run("a", { prompt_id: "p1", engine: "claude" }), run("b", { prompt_id: "p2", detected: true, position: 1 })];
  const brands = [brand("a", "Rival", 1), brand("b", "Acme", 1, { is_own: true })];
  const g = gaps(runs, brands, new Map([["p1", "best x"], ["p2", "y"]]));
  assert.deepEqual(g, [{ prompt: "best x", engine: "claude", competitors: ["Rival"] }]);
});

test("source types and domain stats", () => {
  assert.equal(sourceType("acme.com", "acme.com", new Set()), "owned");
  assert.equal(sourceType("rival.com", "acme.com", new Set(["rival.com"])), "competitor");
  assert.equal(sourceType("reddit.com", null, new Set()), "community");
  assert.equal(sourceType("yelp.com", null, new Set()), "directory");
  assert.equal(sourceType("en.wikipedia.org", null, new Set()), "reference");
  assert.equal(sourceType("example-news.com", null, new Set()), "editorial");
  const cites: CiteRow[] = [{ run_id: "a", url: "https://x.com/1", canonical_url: "https://x.com/1", domain: "x.com", title: null, is_owned: false, near_brand_mention: false }, { run_id: "a", url: "https://x.com/2", canonical_url: "https://x.com/2", domain: "x.com", title: null, is_owned: false, near_brand_mention: false }];
  const d = domainStats(cites, [run("a")], [brand("a", "Acme", 1)], null, new Set());
  assert.equal(d[0].citations, 2); assert.equal(d[0].urls, 2); assert.equal(d[0].share, 100); assert.equal(d[0].brands, 1);
});

test("fanout stats and the week start", () => {
  const runs = [run("a", { searched: true }), run("b", { searched: true }), run("c")];
  const fans: FanRow[] = [{ run_id: "a", query: "Q one", probed_domain: null }, { run_id: "a", query: "q one", probed_domain: null }, { run_id: "b", query: "two", probed_domain: null }];
  const f = fanoutStats(runs, fans);
  assert.equal(f.searches, 3); assert.equal(f.unique, 2); assert.equal(f.perRun, 1.5); assert.ok(Math.abs(f.coverage - 66.666666) < 0.01);
  assert.equal(weekOf("2026-12-10T10:00:00Z"), "2026-12-07");
});
