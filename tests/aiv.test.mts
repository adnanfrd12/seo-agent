// Run: npm test   (AI Visibility: pure checks, no network, no database, no API keys)
import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalUrl, displayHost, findBrand, nearBrand, orderBrands, probedDomain, registrableDomain, urlsInText } from "../src/lib/aiv/extract.ts";
import { ENGINES, runScore, usd, weightsFor } from "../src/lib/aiv/engines.ts";
import { DICTIONARY, TERM } from "../src/lib/aiv/dictionary.ts";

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
