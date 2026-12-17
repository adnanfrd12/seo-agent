import test from "node:test";
import assert from "node:assert/strict";
import { METRIC_GROUPS, METRICS, metricLabel } from "../src/lib/ort/dictionary";

test("the metric dictionary has the 70 defined terms, each with a unique key and a definition", () => {
  const all = METRIC_GROUPS.flatMap((g) => g.items);
  assert.equal(all.length, 70);
  assert.equal(new Set(all.map((m) => m.key)).size, all.length);
  for (const m of all) { assert.ok(m.label.length > 0, m.key); assert.ok(m.definition.length > 10, m.key); }
});

test("the list columns carry the owner's names, never the short formula names", () => {
  assert.equal(metricLabel("pos"), "Current ranking");
  assert.equal(metricLabel("oldpos"), "Previous ranking");
  assert.equal(metricLabel("chg"), "Change in ranking");
  assert.equal(metricLabel("best"), "Best ranking");
  assert.equal(metricLabel("startpos"), "When tracking started");
  for (const bad of ["Old", "New", "Start", "Best", "Change", "Volume", "CPC"]) assert.ok(!Object.values(METRICS).some((m) => m.label === bad), bad);
  assert.throws(() => metricLabel("nope"));
});

import { cleanUrl, compactItems, competitorPositions, echoMismatch, mergeEcho, isSuspicious, matchesDomain, pageHealth, readPage, top10Overlap, topDomains } from "../src/lib/ort/reader";
import { adsBatch, plainForAds } from "../src/lib/ort/words";
import { DEFAULT_RATES, checkPrice, estimateRun, runsPerMonth } from "../src/lib/ort/prices";

const org = (rank: number, url: string, extra: Record<string, unknown> = {}) => ({ type: "organic", rank_group: rank, rank_absolute: rank + 1, domain: new URL(url).hostname, url, title: "t" + rank, ...extra });
const PAGE = { items: [
  { type: "paid", rank_group: 1, rank_absolute: 1, domain: "ads.com", url: "https://ads.com/", is_paid: true },
  { type: "local_pack", rank_group: 1, rank_absolute: 2 },
  org(1, "https://www.google.com/url?q=https%3A%2F%2Fwww.alpha.com%2Fa%3Futm_source%3Dx%26id%3D2%23top"),
  org(2, "https://beta.co.uk/b"), org(3, "https://blog.mysite.com/post"), org(4, "https://mysite.com.evil.net/"), org(5, "https://mysite.com/pricing"),
] };

test("a results page is read by organic rank_group, ads and packs take no place", () => {
  const r = readPage(PAGE, { domain: "mysite.com", mode: "domain" });
  assert.equal(r.organicCount, 5);
  assert.equal(r.items[0].url, "https://www.alpha.com/a?id=2");   // redirect unwrapped, tracking and fragment dropped
  assert.equal(r.position, 5);                                     // domain mode: blog.mysite.com is another host; the lookalike host at 4 does not count
  assert.equal(r.absolute, 6);
  assert.equal(readPage(PAGE, { domain: "mysite.com", mode: "subdomains" }).position, 3);
});

test("domain mode matches the exact host with or without www, never a substring; subdomains mode matches hosts that end in the domain", () => {
  assert.ok(matchesDomain("www.mysite.com", "mysite.com", "domain"));
  assert.ok(matchesDomain("mysite.com", "www.mysite.com", "domain"));
  assert.ok(!matchesDomain("blog.mysite.com", "mysite.com", "domain"));
  assert.ok(matchesDomain("Blog.MySite.com", "blog.mysite.com", "domain"));
  assert.ok(!matchesDomain("mysite.com.evil.net", "mysite.com", "domain"));
  assert.ok(!matchesDomain("notmysite.com", "mysite.com", "subdomains"));
  assert.ok(matchesDomain("blog.mysite.com", "mysite.com", "subdomains"));
  assert.ok(matchesDomain("beta.co.uk", "beta.co.uk", "domain"));
  assert.ok(!matchesDomain("other.co.uk", "beta.co.uk", "domain"));
});

test("cleanUrl unwraps redirects, drops tracking parameters and fragments", () => {
  assert.equal(cleanUrl("https://Example.com/p?utm_medium=a&gclid=1&q=2#frag"), "https://example.com/p?q=2");
});

test("competitor positions come from the same page and are null outside the depth read", () => {
  const items = compactItems(PAGE.items as never);
  const out = competitorPositions(items, [{ id: "a", domain: "beta.co.uk" }, { id: "b", domain: "missing.org" }]);
  assert.deepEqual(out.map((o) => o.position), [2, null]);
});

test("echo check refuses a page for another keyword, place, language or device", () => {
  const asked = { keyword: "Dental Implants", location_code: 1023191, language_code: "en", device: "desktop" };
  assert.equal(echoMismatch(asked, { keyword: "dental implants", location_code: 1023191, language_code: "en", device: "desktop" }), null);
  assert.match(echoMismatch(asked, { keyword: "x", location_code: 1023191, language_code: "en", device: "desktop" })!, /keyword/);
  assert.match(echoMismatch(asked, { keyword: "dental implants", location_code: 2840, language_code: "en", device: "desktop" })!, /place/);
  assert.match(echoMismatch(asked, { keyword: "dental implants", location_code: 1023191, language_code: "de", device: "desktop" })!, /language/);
  assert.match(echoMismatch(asked, { keyword: "dental implants", location_code: 1023191, language_code: "en", device: "mobile" })!, /device/);
});

test("the suspicious rule: a first check is never suspicious, under half overlap is", () => {
  const page = compactItems([1, 2, 3, 4].map((n) => org(n, `https://s${n}.com/`)) as never);
  assert.equal(isSuspicious(null, page), false);
  assert.equal(isSuspicious(["s1.com", "s2.com", "s3.com", "s4.com"], page), false);
  assert.equal(isSuspicious(["x1.com", "x2.com", "x3.com", "s1.com"], page), true);   // 1 of 4 is under half
  assert.equal(top10Overlap(["s1.com", "s2.com"], page), 1);
  assert.deepEqual(topDomains(page, 2), ["s1.com", "s2.com"]);
});

test("an empty or short page is a failed check, never 'not in top N'", () => {
  const empty = readPage({ items: [] }, { domain: "mysite.com", mode: "domain" });
  assert.equal(pageHealth(empty, 20, true).ok, false);
  const short = readPage({ items: [org(1, "https://a.com/"), org(2, "https://b.com/")] }, { domain: "mysite.com", mode: "domain" });
  assert.equal(pageHealth(short, 20, false).ok, false);
  assert.equal(pageHealth(short, 20, false, true).ok, true);
});

test("prices: top 20 standard with the fix is three pages, top 10 without is one, bing never pays for the fix", () => {
  assert.ok(Math.abs(checkPrice(DEFAULT_RATES, { depth: 20, priority: "standard", engine: "google", resolvePoisoned: true }) - 0.0018) < 1e-9);
  assert.ok(Math.abs(checkPrice(DEFAULT_RATES, { depth: 10, priority: "standard", engine: "google", resolvePoisoned: false }) - 0.0006) < 1e-9);
  assert.ok(Math.abs(checkPrice(DEFAULT_RATES, { depth: 20, priority: "standard", engine: "bing", resolvePoisoned: true }) - 0.0012) < 1e-9);
  assert.ok(Math.abs(checkPrice(DEFAULT_RATES, { depth: 100, priority: "standard", engine: "google", resolvePoisoned: false }) - 0.006) < 1e-9);
});

test("a run estimate has a line per search engine and device, and a second look share", () => {
  const e = estimateRun(DEFAULT_RATES, { depth: 20, priority: "standard", resolvePoisoned: true, recheck: true, lines: [{ engine: "google", device: "desktop", keywords: 100 }, { engine: "google", device: "mobile", keywords: 100 }] });
  assert.equal(e.lines.length, 2);
  assert.ok(e.secondLook > 0 && e.total > e.lines[0].total * 2);
  assert.equal(runsPerMonth(7), 4.3);
  assert.equal(runsPerMonth(0), 0);
});

import { insideWindow, nextRunAt, SCHEDULE_LABEL, zonedToUtc, type ScheduleFields } from "../src/lib/ort/schedule";
const SF = (o: Partial<ScheduleFields>): ScheduleFields => ({ id: "t1", schedule_every_days: 30, schedule_weekday: null, schedule_month_day: 3, window_start: null, window_end: null, timezone: "UTC", weekdays: null, last_scheduled_at: null, ...o });

test("a monthly tracker set up on 15 December with 'the 3rd' first runs on 3 January", () => {
  const n = nextRunAt(SF({}), new Date("2026-12-15T10:00:00Z"))!;
  assert.equal(n.toISOString().slice(0, 10), "2027-01-03");
  assert.ok(n.getUTCHours() >= 2 && n.getUTCHours() < 5);            // inside the default window
  assert.equal(nextRunAt(SF({}), new Date("2027-01-03T23:00:00Z"))!.toISOString().slice(0, 10), "2027-02-03");
});
test("the last day of the month and a short month", () => {
  assert.equal(nextRunAt(SF({ schedule_month_day: 31 }), new Date("2027-02-10T00:00:00Z"))!.toISOString().slice(0, 10), "2027-02-28");
  assert.equal(nextRunAt(SF({ schedule_month_day: 30 }), new Date("2027-02-10T00:00:00Z"))!.toISOString().slice(0, 10), "2027-02-28");
});
test("weekly runs on its weekday, two-weekly keeps its rhythm from the last scheduled run", () => {
  const w = nextRunAt(SF({ schedule_every_days: 7, schedule_weekday: 1 }), new Date("2026-12-15T10:00:00Z"))!; // Tuesday
  assert.equal(w.toISOString().slice(0, 10), "2026-12-21");
  const b = nextRunAt(SF({ schedule_every_days: 14, schedule_weekday: 1, last_scheduled_at: "2026-12-07T03:00:00Z" }), new Date("2026-12-15T10:00:00Z"))!;
  assert.equal(b.toISOString().slice(0, 10), "2026-12-21");
});
test("daily runs tomorrow, never today again, and skips a disallowed weekday", () => {
  const d = nextRunAt(SF({ schedule_every_days: 1 }), new Date("2026-12-15T10:00:00Z"))!;
  assert.equal(d.toISOString().slice(0, 10), "2026-12-16");
  const s = nextRunAt(SF({ schedule_every_days: 1, weekdays: [1, 2, 3, 4, 5] }), new Date("2026-12-18T10:00:00Z"))!; // Friday
  assert.equal(s.toISOString().slice(0, 10), "2026-12-21");                                                           // Monday
  assert.equal(nextRunAt(SF({ schedule_every_days: 0 }), new Date()), null);
});
test("time zones: the window is the tracker's local time", () => {
  const n = nextRunAt(SF({ timezone: "America/New_York", schedule_every_days: 1 }), new Date("2026-12-15T10:00:00Z"))!;
  const local = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "numeric" }).format(n);
  assert.ok(Number(local) >= 2 && Number(local) < 5, local);
  assert.equal(zonedToUtc(2026, 12, 15, 3, 0, "America/New_York").toISOString(), "2026-12-15T08:00:00.000Z");
  assert.ok(insideWindow({ window_start: null, window_end: null, timezone: "UTC", weekdays: null }, new Date("2026-12-15T03:00:00Z")));
  assert.ok(!insideWindow({ window_start: null, window_end: null, timezone: "UTC", weekdays: null }, new Date("2026-12-15T06:00:00Z")));
  assert.equal(SCHEDULE_LABEL({ schedule_every_days: 30, schedule_weekday: null, schedule_month_day: 3 }), "Every month, on the 3rd");
});

import { changeOf, fmtPos, liveUrl, uule } from "../src/lib/ort/format";
test("change in ranking: old minus new, imports under half a place count as no change", () => {
  assert.deepEqual(changeOf(6, 9), { kind: "up", by: 3 });
  assert.deepEqual(changeOf(9, 6), { kind: "down", by: 3 });
  assert.equal(changeOf(6.2, 6.5, true).kind, "same");
  assert.equal(changeOf(5, null).kind, "new");
  assert.equal(changeOf(null, 5).kind, "lost");
  assert.equal(changeOf(null, null).kind, "none");
  assert.equal(fmtPos(6.04, true), "6.0"); assert.equal(fmtPos(6.4), "6"); assert.equal(fmtPos(null), null);
});
test("the uule parameter carries the length marker and refuses names over 63 bytes", () => {
  const u = uule("Cleveland,Ohio,United States")!;
  assert.ok(u.startsWith("w+CAIQICI"));
  assert.equal(u[9], "A".repeat(0) + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[28]);
  assert.equal(uule("x".repeat(64)), null);
  const l = liveUrl({ keyword: "dental implants", engine: "google", device: "desktop", placeName: "Cleveland,Ohio,United States", countryCode: "US", language: "en" });
  assert.ok(l.url.includes("q=dental%20implants") && l.url.includes("gl=us") && l.url.includes("uule=w%2BCAIQICI"));
  assert.ok(liveUrl({ keyword: "a", engine: "bing", device: "desktop", placeName: null, countryCode: "GB", language: "en" }).url.includes("cc=GB"));
});

import { pageSwitches, recommend, stepsFor, type RecInput } from "../src/lib/ort/recs";
const RI = (o: Partial<RecInput>): RecInput => ({ source: "self", pos: 6, old: "pos" in o ? o.pos! : 6, carried: false, nextAgrees: true, targetUrl: null, rankedUrls: [], switches30: 0, impressions28: null, clicks28: null, volume: 1000, ...o });
test("recommendation rules: first fit wins, the top 3 get none, gain is modest and uses the right base", () => {
  assert.equal(recommend(RI({ pos: 2 })), null);
  const push = recommend(RI({ pos: 6, impressions28: 400, clicks28: 40 }))!;
  assert.equal(push.kind, "push_top3"); assert.equal(push.basis, "impressions"); assert.ok(push.gain! > 0);
  assert.equal(recommend(RI({ pos: 15 }))!.kind, "near_page_one");
  assert.equal(recommend(RI({ pos: 40 }))!.kind, "weak_page");
  assert.equal(recommend(RI({ pos: null, old: null }))!.kind, "not_ranking");
  const drop = recommend(RI({ pos: 14, old: 6 }))!; assert.equal(drop.kind, "dropped"); assert.equal(drop.pending, false);
  assert.equal(recommend(RI({ pos: 14, old: 6, nextAgrees: null }))!.pending, true);       // a drop waits for the next check
  assert.notEqual(recommend(RI({ pos: 14, old: 6, carried: true }))!.kind, "dropped");      // never from a carried check
  assert.equal(recommend(RI({ source: "gsc", pos: 6, impressions28: 1000, clicks28: 5 }))!.kind, "low_clicks");
  assert.equal(recommend(RI({ pos: 5, targetUrl: "/a", rankedUrls: ["/b", "/b"] }))!.kind, "wrong_page");
  assert.equal(recommend(RI({ pos: 5, switches30: 2 }))!.kind, "two_pages");
  const none = recommend(RI({ pos: 6, volume: null }))!; assert.equal(none.gain, null); assert.equal(none.priority, "low");
  assert.equal(recommend(RI({ pos: 6, volume: 100000 }))!.priority, "high");
  assert.equal(stepsFor("dropped", { keyword: "k", page: null, chosen: null }).length, 5);
  assert.equal(pageSwitches(["/a", "/b", "/a", "/a"]), 2);
});

test("the echo takes the device from the task data, because the result object has none", () => {
  const asked = { keyword: "dental implants", location_code: 1022, language_code: "en", device: "desktop" };
  const result = { keyword: "dental implants", location_code: 1022, language_code: "en" };
  // old behaviour: the result alone has no device, so a correct answer was rejected
  assert.equal(echoMismatch(asked, result), "The answer was for another device.");
  const merged = mergeEcho(result, { keyword: "Dental Implants", device: "desktop", os: "windows" });
  assert.equal(echoMismatch(asked, merged), null);
  assert.equal(echoMismatch(asked, mergeEcho(result, { device: "mobile" })), "The answer was for another device.");
  assert.equal(mergeEcho(null, null), null);
});

test("searches with symbols are sent as plain words and answered under the text the user sees", () => {
  assert.equal(plainForAds("exterior dimensional signs in harris county, tx"), "exterior dimensional signs in harris county tx");
  assert.equal(plainForAds("Brother's  LED-signs & more!"), "Brother's LED-signs more");
  const b = adsBatch(["houston, tx signs", "houston tx signs", "!!!", "a ".repeat(11).trim(), "x".repeat(81)]);
  assert.deepEqual([...b.keys()], ["houston tx signs"]);
  assert.deepEqual(b.get("houston tx signs"), ["houston, tx signs", "houston tx signs"]);
});

/* ---------------------------------------------------------------- repair: wrapped links, short pages, domain modes */
import { googleHadNoMore, itemHost } from "../src/lib/ort/reader";
import { landingUrl, realSite, registrableHost, resultHost, resultUrl } from "../src/lib/dataforseo/result-url";

test("google.com/goto links: the real site comes from the breadcrumb (fixture from the quick wins reader)", () => {
  const wrapped = { type: "organic", domain: "google.com", url: "https://google.com/goto?url=CAES", breadcrumb: "https://www.fastsigns.com › galleria-tx › products › me..." };
  assert.equal(resultHost(wrapped), "fastsigns.com");
  assert.equal(resultUrl(wrapped), "https://www.fastsigns.com/galleria-tx/products");
  assert.deepEqual(realSite(wrapped), { domain: "www.fastsigns.com", url: "https://www.fastsigns.com/galleria-tx/products/" });
  const plain = { type: "organic", domain: "www.example.com", url: "https://www.example.com/a/b", breadcrumb: "https://www.example.com › a › b" };
  assert.equal(resultHost(plain), "example.com");
  assert.equal(resultUrl(plain), "https://www.example.com/a/b");
  assert.equal(landingUrl(plain), "https://www.example.com/a/b");
  // a Google property that is a real result is not unwrapped
  assert.equal(landingUrl({ domain: "support.google.com", url: "https://support.google.com/a/1", breadcrumb: "https://support.google.com › a" }), "https://support.google.com/a/1");
});

test("a wrapped result is stored under the real site and the client is found at its place", () => {
  const page = { items: [
    org(1, "https://www.alpha.com/"),
    { type: "organic", rank_group: 2, rank_absolute: 3, domain: "google.com", url: "https://google.com/goto?url=CAES", breadcrumb: "https://www.fastsigns.com › galleria-tx › products › me...", title: "Fastsigns" },
    org(3, "https://beta.com/"),
  ] };
  const r = readPage(page, { domain: "fastsigns.com", mode: "domain" });
  assert.equal(r.position, 2);
  assert.equal(r.url, "https://www.fastsigns.com/galleria-tx/products");
  assert.equal(r.items[1].domain, "fastsigns.com");
  assert.equal(itemHost(r.items[1]), "fastsigns.com");
  assert.equal(r.unreadable, 0);
  assert.equal(pageHealth(r, 10, false, true).ok, true);
});

test("a wrapped result with no breadcrumb makes 'not found' untrustworthy", () => {
  const page = { items: [org(1, "https://www.alpha.com/"), { type: "organic", rank_group: 2, rank_absolute: 2, domain: "google.com", url: "https://www.google.com/goto?url=CAES", title: "x" }] };
  const r = readPage(page, { domain: "mysite.com", mode: "domain" });
  assert.equal(r.position, null);
  assert.equal(r.unreadable, 1);
  assert.equal(pageHealth(r, 10, false, true).ok, false);
});

test("short pages: 8 organic results on the one page asked for is what Google showed, not a failed check", () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => org(n, `https://s${n}.com/`));
  const result = { items, pages_count: 1, se_results_count: 1_250_000 };
  assert.equal(googleHadNoMore(result, 10), true);
  const r = readPage(result, { domain: "mysite.com", mode: "domain" });
  assert.equal(pageHealth(r, 10, false, googleHadNoMore(result, 10), 1).ok, true);
  // top 20: one full page read of the two asked for is cut short
  const full = { items: Array.from({ length: 10 }, (_, k) => org(k + 1, `https://s${k + 1}.com/`)), pages_count: 1, se_results_count: 9_000_000 };
  assert.equal(googleHadNoMore(full, 20), false);
  const h = pageHealth(readPage(full, { domain: "mysite.com", mode: "domain" }), 20, false, false, 1);
  assert.equal(h.ok, false);
  assert.match(h.reason!, /from 1 of 2 pages/);
  // top 20: the second page was short, so Google ran out
  assert.equal(googleHadNoMore({ items: Array.from({ length: 16 }, (_, k) => org(k + 1, `https://s${k + 1}.com/`)), pages_count: 2 }, 20), true);
  assert.equal(googleHadNoMore({ items: items.slice(0, 3), se_results_count: 3 }, 20), true);
  assert.equal(googleHadNoMore(null, 10), false);
});

test("platform hosts are their own sites: one Shopify store never matches another", () => {
  assert.equal(registrableHost("client.myshopify.com"), "client.myshopify.com");
  assert.equal(registrableHost("https://shop.example.co.uk/a"), "example.co.uk");
  for (const p of ["myshopify.com", "wixsite.com", "squarespace.com", "webflow.io", "netlify.app", "vercel.app", "github.io", "wordpress.com", "blogspot.com", "weebly.com", "godaddysites.com"])
    assert.equal(registrableHost(`a.${p}`), `a.${p}`, p);
  assert.ok(!matchesDomain("other.myshopify.com", "client.myshopify.com", "domain"));
  assert.ok(!matchesDomain("other.myshopify.com", "client.myshopify.com", "subdomains"));
  const items = compactItems([org(1, "https://other.myshopify.com/"), org(2, "https://client.myshopify.com/p")] as never);
  assert.deepEqual(items.map((i) => i.domain), ["other.myshopify.com", "client.myshopify.com"]);
  assert.equal(readPage({ items: [org(1, "https://other.myshopify.com/"), org(2, "https://client.myshopify.com/p")] }, { domain: "client.myshopify.com", mode: "domain" }).position, 2);
});

test("competitors count every host of their site", () => {
  const items = compactItems([org(1, "https://shop.rival.com/"), org(2, "https://rival.com.fake.net/")] as never);
  assert.deepEqual(competitorPositions(items, [{ id: "r", domain: "rival.com" }]).map((c) => c.position), [1]);
});

/* ---------------------------------------------------------------- repair: posting and collecting */
import { getOutcome, postOutcome, postedAt, runPool } from "../src/lib/ort/collect-rules";

test("a search DataForSEO refuses (40xxx) fails at once; rate limits and server errors are posted again", () => {
  assert.equal(postOutcome(20100, true), "posted");
  assert.equal(postOutcome(40501, false), "fail");          // invalid field
  assert.equal(postOutcome(40006, false), "fail");
  assert.equal(postOutcome(40202, false), "retry");         // rate limit
  assert.equal(postOutcome(50301, false), "retry");
  assert.equal(postOutcome(50000, false), "retry");
  assert.equal(postOutcome(0, false), "retry");             // no answer for this task
  assert.equal(postOutcome(20100, false), "retry");         // accepted but no id: nothing to collect
});

test("task_get answers: ready, empty, wait in the queue, fail for other refusals", () => {
  assert.equal(getOutcome(20000), "ready");
  assert.equal(getOutcome(40102), "empty");
  assert.equal(getOutcome(40601), "wait");
  assert.equal(getOutcome(40602), "wait");
  assert.equal(getOutcome(40202), "wait");
  assert.equal(getOutcome(50000), "wait");
  assert.equal(getOutcome(40501), "fail");
  assert.equal(postedAt({ posted_at: "2026-12-17T10:00:00Z", updated_at: "2026-12-17T11:00:00Z" }), Date.parse("2026-12-17T10:00:00Z"));
  assert.equal(postedAt({ posted_at: null, updated_at: "2026-12-17T11:00:00Z" }), Date.parse("2026-12-17T11:00:00Z"));
});

test("live calls run 4 at a time and none starts after the deadline; the rest come back to be put back", async () => {
  let clock = 0, running = 0, most = 0;
  const started: number[] = [];
  const items = Array.from({ length: 30 }, (_, i) => i);
  const left = await runPool(items, 4, () => clock < 150, async (i) => {
    started.push(clock); running++; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 1));
    clock += 10; running--;
    if (i === 3) throw new Error("one call fails, the others go on");
  });
  assert.equal(most, 4);
  assert.ok(started.every((t) => t < 150));
  assert.equal(started.length + left.length, 30);
  assert.ok(left.length > 0);
});

/* ---------------------------------------------------------------- repair: schedules */
import { safeTz, validTimeZone, windowOf } from "../src/lib/ort/schedule";

test("time zones are checked with Intl; a stored bad zone falls back to UTC instead of stopping the tick", () => {
  assert.ok(validTimeZone("America/New_York"));
  assert.ok(validTimeZone("UTC"));
  assert.ok(!validTimeZone("America/New_Yrok"));
  assert.ok(!validTimeZone(""));
  assert.equal(safeTz("Not/AZone"), "UTC");
  assert.doesNotThrow(() => insideWindow({ window_start: null, window_end: null, timezone: "Not/AZone", weekdays: null }, new Date()));
  assert.ok(nextRunAt(SF({ schedule_every_days: 1, timezone: "Not/AZone" }), new Date("2026-12-15T10:00:00Z")));
});

test("a window that crosses midnight is its full length, and its after-midnight part belongs to the day it began", () => {
  assert.deepEqual(windowOf({ window_start: "22:00", window_end: "02:00" }), { start: 1320, length: 240 });
  assert.deepEqual(windowOf({ window_start: "03:00", window_end: "03:10" }), { start: 180, length: 30 });
  const w = { window_start: "22:00", window_end: "02:00", timezone: "UTC", weekdays: null };
  assert.ok(insideWindow(w, new Date("2026-12-15T23:30:00Z")));
  assert.ok(insideWindow(w, new Date("2026-12-16T01:30:00Z")));
  assert.ok(!insideWindow(w, new Date("2026-12-16T02:30:00Z")));
  assert.ok(!insideWindow(w, new Date("2026-12-16T12:00:00Z")));
  // Friday's window runs into Saturday 01:30 for a Monday to Friday tracker; Saturday's window does not run at all
  const wk = { ...w, weekdays: [1, 2, 3, 4, 5] };
  assert.ok(insideWindow(wk, new Date("2026-12-19T01:30:00Z")));     // Saturday 01:30, window began Friday
  assert.ok(!insideWindow(wk, new Date("2026-12-19T23:00:00Z")));    // Saturday 23:00
  // the next run of a daily tracker with that window lands inside it
  const n = nextRunAt(SF({ schedule_every_days: 1, window_start: "22:00", window_end: "02:00" }), new Date("2026-12-15T10:00:00Z"))!;
  assert.ok(insideWindow(w, n), n.toISOString());
  assert.ok(n.getTime() >= Date.parse("2026-12-16T22:00:00Z") && n.getTime() < Date.parse("2026-12-17T02:00:00Z"), n.toISOString());
});

test("'wrong page' compares pages without www, case or a trailing slash", async () => {
  const { samePage } = await import("../src/lib/ort/recs");
  assert.ok(samePage("https://www.Site.com/services/", "https://site.com/services"));
  assert.ok(!samePage("https://site.com/a", "https://site.com/b"));
});

test("pagedIn: a long id list goes out in chunks of the given size, each read page by page, rows kept", async () => {
  const { pagedIn } = await import("@/lib/db/paged");
  const ids = Array.from({ length: 2178 }, (_, i) => `k${i}`);
  const seen: number[] = [];
  const out = await pagedIn<{ id: string }>(ids, async (chunk, from, to) => {
    seen.push(chunk.length);
    return { data: chunk.slice(from, to + 1).map((id) => ({ id })), error: null };
  }, 200);
  assert.ok(seen.every((n) => n <= 200));
  assert.equal(out.data.length, 2178);
  assert.equal(new Set(out.data.map((r) => r.id)).size, 2178);
  const bad = await pagedIn<{ id: string }>(ids, async () => ({ data: null, error: { message: "Bad Request" } }));
  assert.ok(bad.error);
});
