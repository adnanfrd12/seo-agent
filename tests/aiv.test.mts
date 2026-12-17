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

/* ------------------------------------------------------------------ repair (migration 72): no network; fetch is replaced below */

import { classifyFailure, failsAtOnce, groupLine, plainFailure } from "@/lib/aiv/errors";
import { scoreAnswer } from "@/lib/aiv/scoring";
import { nextSlot, scheduleOf, type Schedule } from "@/lib/aiv/schedule";
import { planRerun } from "@/lib/aiv/rerun-plan";
import { staticConfig } from "@/lib/org/config";
import { answer, AccountProblem, Incomplete, RateLimited } from "@/lib/aiv/providers";
import { judgeAnswer } from "@/lib/aiv/judge";
import { DfsError } from "@/lib/dataforseo/client";

// Every request goes to this stub: it records the body and returns a canned reply. Nothing leaves the machine.
type Reply = (url: string, body: Record<string, unknown>) => { status?: number; json: unknown };
let reply: Reply = () => ({ status: 500, json: {} });
const sent: { url: string; body: Record<string, unknown> }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const raw = init?.body ?? (input instanceof Request ? await input.text() : null);
  const body = typeof raw === "string" && raw ? JSON.parse(raw) : {};
  sent.push({ url, body });
  const r = reply(url, body);
  return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
}) as typeof fetch;

const cfg = staticConfig("test-org", {
  ANTHROPIC_API_KEY: "sk-ant-test-not-a-real-key-000000", OPENAI_API_KEY: "sk-test-openai", GEMINI_API_KEY: "test-gemini", XAI_API_KEY: "test-xai",
  PERPLEXITY_API_KEY: "test-pplx", DEEPSEEK_API_KEY: "test-deepseek", MISTRAL_API_KEY: "test-mistral",
});
const claudeMsg = (o: { text?: string; stop?: string; content?: unknown[] } = {}) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: o.stop ?? "end_turn", stop_sequence: null,
  content: o.content ?? [{ type: "text", text: o.text ?? "Acme Roofing is a good pick.", citations: null }],
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 1 } },
});
const SAMPLING = ["temperature", "top_p", "top_k"];
const deepKeys = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => deepKeys(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.add(k); deepKeys(x, out); }
  return out;
};
const ask = { prompt: "best roofer in Austin", country: "US", language: "en" };

test("no request body of any engine or the judge carries temperature, top_p or top_k", async () => {
  sent.length = 0;
  reply = (url) => url.includes("anthropic") ? { json: claudeMsg({ text: '{"brands":[]}' }) } : { status: 500, json: { error: { message: "stub" } } };
  for (const e of ["chatgpt", "chatgpt_search", "claude", "gemini", "grok", "perplexity", "deepseek", "mistral"]) await answer(e, ask, cfg).catch(() => undefined);
  await judgeAnswer(cfg, { prompt: "q", answer: "Acme is fine.", ownBrand: "Acme" }).catch(() => undefined);
  const hosts = new Set(sent.map((s) => new URL(s.url).host));
  for (const h of ["api.anthropic.com", "api.openai.com"]) assert.ok(hosts.has(h), `no request reached ${h}`);
  assert.ok(sent.length >= 8, `only ${sent.length} requests were made`);
  for (const s of sent) for (const k of SAMPLING) assert.ok(!deepKeys(s.body).has(k), `${s.url} sent ${k}`);
});

test("Claude: 16,000 max tokens, pause_turn continued up to 3 times, max_tokens fails instead of scoring a cut answer", async () => {
  sent.length = 0;
  let n = 0;
  reply = () => ({ json: ++n < 3 ? claudeMsg({ stop: "pause_turn", content: [{ type: "text", text: `part ${n} `, citations: null }] }) : claudeMsg({ text: "done" }) });
  const r = await answer("claude", ask, cfg);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].body.max_tokens, 16000);
  assert.match(r.text, /done/);
  n = 0; sent.length = 0;
  reply = () => ({ json: claudeMsg({ stop: "pause_turn" }) });
  await assert.rejects(answer("claude", ask, cfg), (e) => e instanceof Incomplete);
  assert.equal(sent.length, 4, "the first call plus 3 continuations");
  reply = () => ({ json: claudeMsg({ stop: "max_tokens" }) });
  await assert.rejects(answer("claude", ask, cfg), (e) => e instanceof Incomplete);
});

test("provider errors become classes: credit and key problems fail at once, a plain 429 waits", async () => {
  reply = () => ({ status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } } });
  await assert.rejects(answer("claude", ask, cfg), (e) => e instanceof AccountProblem && e.kind === "NO_CREDIT");
  reply = () => ({ status: 401, json: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } });
  await assert.rejects(answer("claude", ask, cfg), (e) => e instanceof AccountProblem && e.kind === "BAD_KEY");
  reply = () => ({ status: 429, json: { error: { code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." } } });
  await assert.rejects(answer("chatgpt", ask, cfg), (e) => e instanceof AccountProblem && e.kind === "NO_CREDIT");
  reply = () => ({ status: 429, json: { error: { message: "Rate limit reached for requests" } } });
  await assert.rejects(answer("chatgpt", ask, cfg), (e) => e instanceof RateLimited);

  assert.equal(classifyFailure(new DfsError("Payment required", "payment")), "NO_CREDIT");
  assert.equal(classifyFailure(Object.assign(new Error("Payment Required"), { status: 402 })), "NO_CREDIT");
  assert.equal(classifyFailure(Object.assign(new Error("Forbidden"), { status: 403 })), "BAD_KEY");
  assert.equal(classifyFailure(Object.assign(new Error("Too many requests"), { status: 429 })), "RATE_LIMITED");
  assert.equal(classifyFailure(new Error("socket hang up")), "OTHER");
  assert.ok(failsAtOnce("NO_CREDIT") && failsAtOnce("BAD_KEY") && !failsAtOnce("RATE_LIMITED") && !failsAtOnce("OTHER"));
  assert.equal(plainFailure("NO_CREDIT", "ChatGPT", "chatgpt", "x").split(".")[0], "ChatGPT: the OpenAI account has no credit left, so this answer was not run");
  assert.equal(groupLine("NO_CREDIT", "ChatGPT", "chatgpt", 48, "x"), "ChatGPT: no credit left on the OpenAI account. 48 answers were not run.");
  for (const s of [plainFailure("BAD_KEY", "Claude", "claude", "x"), groupLine("RATE_LIMITED", "Gemini", "gemini", 2, "x")]) assert.doesNotMatch(s, /[–—]/);
});

test("a failed brand check keeps the answer: error empty, place empty, not in the top 3", () => {
  const own = { name: "Acme Roofing", variants: ["Acme"], domain: "acme.example" };
  const text = "1. Best Roofs. 2. Acme Roofing does good work. 3. Top Roof.";
  const failed = scoreAnswer({ text, own, known: [], judged: null, judgeError: "Request timed out." });
  assert.equal(failed.fields.error, null);
  assert.equal(failed.fields.detected, true);
  assert.equal(failed.fields.position, null);
  assert.equal(failed.fields.in_top3, false);
  assert.equal(failed.fields.extract_error, "Request timed out.");
  const ok = scoreAnswer({ text, own, known: [], judged: { brands: [{ name: "Best Roofs", domain: null, sentiment: "neutral", keywords: [] }, { name: "acme", domain: null, sentiment: "positive", keywords: [{ phrase: "good work", tone: "positive" }] }] }, judgeError: null });
  assert.equal(ok.fields.extract_error, null);
  assert.equal(ok.fields.position, 2);
  assert.equal(ok.fields.in_top3, true);
  assert.equal(ok.fields.sentiment, "positive", "own tone found through a brand variant");
});

test("not shown and failed answers are left out of every share", () => {
  const row = (id: string, o: Partial<RunRow>): RunRow => ({ id, prompt_id: id, engine: "aio", run_at: "2026-12-10T00:00:00Z", batch_id: "b", detected: false, mention_count: 0, position: null, in_top3: false, owned_citation: false, sentiment: null, searched: true, cost: 0, ...o });
  const shown = [row("a", { detected: true, position: 1, in_top3: true, mention_count: 1 }), row("b", {})];
  const withMissing = [...shown, row("c", { outcome: "not_shown" }), row("d", { outcome: "not_shown" }), row("e", { outcome: "failed" })];
  const k1 = kpis(shown, [], []), k2 = kpis(withMissing, [], []);
  assert.equal(k2.runs, 2);
  assert.equal(k2.detection, k1.detection);
  assert.equal(k2.top3, k1.top3);
  assert.equal(visibilityScore(withMissing), visibilityScore(shown));
});

test("monthly on the 31st runs on the last day of February, at the hour in the time zone", () => {
  const s: Schedule = { kind: "monthly", everyDays: null, weekday: null, dayOfMonth: 31, hour: 9, tz: "America/New_York" };
  // after the January slot: February has 28 days in 2027, so the 28th at 09:00 New York (14:00 UTC)
  assert.equal(nextSlot(s, new Date("2027-01-31T14:00:00Z"))?.toISOString(), "2027-02-28T14:00:00.000Z");
  // then back to the 31st in March, after the clocks moved (09:00 EDT is 13:00 UTC)
  assert.equal(nextSlot(s, new Date("2027-02-28T14:00:00Z"))?.toISOString(), "2027-03-31T13:00:00.000Z");
  // a leap year February ends on the 29th
  assert.equal(nextSlot({ ...s, tz: "UTC" }, new Date("2028-02-01T00:00:00Z"))?.toISOString(), "2028-02-29T09:00:00.000Z");
  // Karachi is UTC+5: 09:00 there is 04:00 UTC on the 30th of April (April has 30 days)
  assert.equal(nextSlot({ ...s, tz: "Asia/Karachi" }, new Date("2027-04-01T00:00:00Z"))?.toISOString(), "2027-04-30T04:00:00.000Z");
  // weekly and every N days count from the slot, not from now
  assert.equal(nextSlot({ kind: "weekly", everyDays: null, weekday: 1, dayOfMonth: null, hour: 8, tz: "UTC" }, new Date("2027-01-06T12:00:00Z"))?.toISOString(), "2027-01-11T08:00:00.000Z");
  assert.equal(nextSlot({ kind: "days", everyDays: 7, weekday: null, dayOfMonth: null, hour: 9, tz: "UTC" }, new Date("2027-01-08T10:00:00Z"), new Date("2027-01-01T09:00:00Z"))?.toISOString(), "2027-01-15T09:00:00.000Z");
  assert.equal(nextSlot({ ...s, kind: "once" }, new Date()), null);
  // trackers saved before schedules existed read as every N days or Once
  assert.equal(scheduleOf({ rerun_every_days: 14 }, "UTC").kind, "days");
  assert.equal(scheduleOf({ rerun_every_days: null }, "UTC").kind, "once");
});

test("rerun picks the right jobs for the chosen engines", () => {
  const jobs = [
    { id: "j1", prompt_id: "p1", engine: "chatgpt", status: "failed" as const },
    { id: "j2", prompt_id: "p1", engine: "claude", status: "done" as const },
    { id: "j3", prompt_id: "p2", engine: "chatgpt", status: "done" as const },
    { id: "j4", prompt_id: "p2", engine: "claude", status: "queued" as const },
    { id: "j5", prompt_id: "p3", engine: "chatgpt", status: "dead" as const },
  ];
  const answered = new Set(["p1:claude", "p2:chatgpt"]);
  const failed = planRerun({ prompts: ["p1", "p2", "p3"], engines: ["chatgpt"], jobs, answered, mode: "failed" });
  assert.deepEqual(failed.requeue, [{ id: "j1", replace: false }, { id: "j5", replace: false }]);
  assert.deepEqual(failed.create, []);
  const both = planRerun({ prompts: ["p1", "p2", "p3"], engines: ["chatgpt", "claude"], jobs, answered, mode: "failed" });
  assert.deepEqual(both.create, [{ prompt_id: "p3", engine: "claude" }], "a pair that never had a job is created");
  assert.equal(both.requeue.length, 2);
  const all = planRerun({ prompts: ["p1", "p2", "p3"], engines: ["chatgpt", "claude"], jobs, answered, mode: "all" });
  assert.deepEqual(all.requeue.find((r) => r.id === "j3"), { id: "j3", replace: true });
  assert.ok(!all.requeue.some((r) => r.id === "j4"), "an answer still waiting is never asked twice");
  assert.equal(all.kept, 1);
});

test("brand check: neutral keywords and over-long lists are trimmed after parsing, not refused", async () => {
  const { tidy } = await import("@/lib/aiv/judge");
  const kw = (tone: "positive" | "neutral" | "negative", i: number) => ({ phrase: `phrase ${i}`, tone });
  const out = tidy({ brands: [
    { name: " Acme ", domain: "", sentiment: "neutral", keywords: [kw("neutral", 0), ...Array.from({ length: 7 }, (_, i) => kw(i % 2 ? "negative" : "positive", i + 1))] },
    ...Array.from({ length: 45 }, (_, i) => ({ name: `B${i}`, domain: null, sentiment: "positive" as const, keywords: [] })),
  ] });
  assert.equal(out.brands.length, 40);
  assert.equal(out.brands[0].name, "Acme");
  assert.equal(out.brands[0].domain, null);
  assert.equal(out.brands[0].keywords.length, 5);
  assert.ok(out.brands[0].keywords.every((k) => k.tone !== ("neutral" as string)));
});
