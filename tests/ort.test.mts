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
  assert.equal(r.position, 3);                                     // blog.mysite.com shares the registered domain; the lookalike host at 4 does not count
  assert.equal(r.absolute, 4);
  assert.equal(readPage(PAGE, { domain: "mysite.com", mode: "subdomains" }).position, 3);
});

test("domain mode matches the registered domain, never a substring; subdomains mode matches hosts that end in the domain", () => {
  assert.ok(matchesDomain("www.mysite.com", "mysite.com", "domain"));
  assert.ok(matchesDomain("blog.mysite.com", "mysite.com", "domain"));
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
