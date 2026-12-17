/**
 * Recommendations (brief section 10): fixed rules, not a language model. The same inputs always give the same tip, and every tip
 * shows the numbers it was built from. The first rule that fits wins. Pure functions, covered by tests.
 */
export const DEFAULT_CURVE = [19.38, 9.64, 6.02, 3.88, 2.68, 1.86, 1.37, 1.10, 0.94, 0.81, 0.67, 0.62, 0.57, 0.52, 0.47, 0.42, 0.37, 0.33, 0.30, 0.27];
export interface Thresholds { min_impressions: number; click_rate_factor: number; drop_places: number; priority_high: number; priority_medium: number }
export const DEFAULT_THRESHOLDS: Thresholds = { min_impressions: 150, click_rate_factor: 0.5, drop_places: 5, priority_high: 120, priority_medium: 30 };

export type Kind = "wrong_page" | "two_pages" | "dropped" | "low_clicks" | "near_page_one" | "push_top3" | "not_ranking" | "weak_page";
export const KIND_LABEL: Record<Kind, string> = { wrong_page: "Wrong page ranks", two_pages: "Two pages compete", dropped: "Dropped", low_clicks: "Shown a lot, clicked little", near_page_one: "Almost on page 1", push_top3: "Push into the top 3", not_ranking: "Not ranking yet", weak_page: "Needs a stronger page" };

export interface RecInput {
  source: "self" | "gsc" | "bing"; pos: number | null; old: number | null; carried: boolean; nextAgrees: boolean | null;
  targetUrl: string | null; rankedUrls: string[]; switches30: number;
  impressions28: number | null; clicks28: number | null; volume: number | null;
}
export interface Rec { kind: Kind; priority: "high" | "medium" | "low"; gain: number | null; basis: "impressions" | "volume" | null; pending: boolean }

const curve = (c: number[], n: number) => c[Math.max(1, Math.min(20, Math.round(n))) - 1] / 100;

/** Two URLs are the same page when host (without www, any case), path (without a trailing slash) and query match. */
export function samePage(a: string, b: string): boolean {
  const norm = (u: string) => { try { const x = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`); return `${x.hostname.toLowerCase().replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}${x.search}`; } catch { return u.trim().toLowerCase(); } };
  return norm(a) === norm(b);
}

export function recommend(i: RecInput, c: number[] = DEFAULT_CURVE, th: Thresholds = DEFAULT_THRESHOLDS): Rec | null {
  const p = i.pos == null ? null : Math.round(i.pos);
  if (p != null && p <= 3) return null;                                           // holding the top 3: no recommendation
  const useImps = i.impressions28 != null && i.impressions28 > 0 && p != null && p <= 10;
  const base = useImps ? (i.impressions28! * 30) / 28 : i.volume ?? null;
  const basis: Rec["basis"] = useImps ? "impressions" : base != null ? "volume" : null;
  const gainOf = (v: number | null) => (v == null || base == null ? null : Math.max(0, Math.round(base * v)));
  const done = (kind: Kind, gain: number | null, pending = false): Rec => ({ kind, gain, basis: gain == null ? null : basis, priority: gain == null ? "low" : gain >= th.priority_high ? "high" : gain >= th.priority_medium ? "medium" : "low", pending });

  const self = i.source === "self";
  if (self && p != null && p >= 4 && i.targetUrl && i.rankedUrls.length >= 2 && i.rankedUrls.slice(-2).every((u) => samePage(u, i.targetUrl!) === false)) return done("wrong_page", gainOf(curve(c, Math.max(1, p - 3)) - curve(c, p)));
  if (self && p != null && p >= 4 && i.switches30 >= 2) return done("two_pages", gainOf(curve(c, Math.max(1, p - 2)) - curve(c, p)));
  const dropped = !i.carried && i.old != null && (p == null || p - Math.round(i.old) >= th.drop_places);
  if (dropped) return done("dropped", gainOf(curve(c, Math.round(i.old!)) - (p == null ? 0 : curve(c, p))), self && i.nextAgrees !== true);
  if (i.source === "gsc" && p != null && p >= 4 && p <= 10 && (i.impressions28 ?? 0) >= th.min_impressions && (i.clicks28 ?? 0) / (i.impressions28 ?? 1) < curve(c, p) * th.click_rate_factor) {
    const g = Math.max(0, Math.round((i.impressions28! * curve(c, p) * 0.9 - (i.clicks28 ?? 0)) * 30 / 28));
    return { kind: "low_clicks", gain: g, basis: "impressions", priority: g >= th.priority_high ? "high" : g >= th.priority_medium ? "medium" : "low", pending: false };
  }
  if (p == null) return done("not_ranking", gainOf(curve(c, 10)));
  if (p <= 10) return done("push_top3", gainOf(curve(c, 3) - curve(c, p)));
  if (p <= 20) return done("near_page_one", gainOf(curve(c, 8) - curve(c, p)));
  return done("weak_page", gainOf(curve(c, 10)));
}

/** "How to move it up": five plain steps per kind, with the keyword and page filled in. Fixed wording, never generated. */
export function stepsFor(kind: Kind, o: { keyword: string; page: string | null; chosen: string | null }): string[] {
  const kw = `"${o.keyword}"`, page = o.page ?? "the page that ranks", chosen = o.chosen ?? "the page you want to rank";
  const T: Record<Kind, string[]> = {
    wrong_page: [`Open ${chosen} and ${page}. Decide which one should answer ${kw}.`, `Move the best parts of ${page} that cover ${kw} into ${chosen}.`, `Link to ${chosen} from ${page} using words that match ${kw}.`, `Change the title and first heading of ${chosen} so they say what ${kw} is about.`, `Check again in two to four weeks. The ranking page should change to ${chosen}.`],
    two_pages: [`Open both pages that have been ranking for ${kw}.`, "Pick the one that should stay.", "Move anything useful from the other page into it.", "Send the other page to the one you kept with a permanent redirect.", "Check again in two to four weeks. One page should hold the ranking."],
    dropped: [`Look at ${page} and find what changed near the date of the drop.`, "Check that the page is still live and shows the right content.", "Check that nothing blocks Google from reading it.", `Compare it with the pages that now rank above you for ${kw}.`, "Restore what was removed, or improve the page, then check again in two weeks."],
    low_clicks: [`Open ${page} and read its title and description as a searcher would.`, `Rewrite the title so it promises exactly what someone searching ${kw} wants.`, "Rewrite the description in one or two clear sentences with a reason to click.", "Keep both inside the length Google shows, so they are not cut off.", "Wait two to four weeks, then compare the click numbers."],
    near_page_one: [`Read the pages ranking on page 1 for ${kw}.`, `List what they cover that ${page} does not.`, "Add those sections, with plain answers to the questions people ask.", `Link to ${page} from two or three related pages of your site.`, "Check again in a month."],
    push_top3: [`Read the three pages ranking first for ${kw}.`, `Make ${page} more complete than they are: answer the questions they answer, and more.`, `Make sure the title and main heading of ${page} use the words in ${kw}.`, "Add clear photos, a short summary at the top and proof such as reviews.", "Link to the page from your menu or home page if it is a main service."],
    not_ranking: [`Check that a page of your site is about ${kw}. If not, plan one.`, "Check that the page can be found by Google: it is live, not blocked and in your sitemap.", `Put ${kw} in the title and main heading in a natural way.`, "Link to the page from related pages of your site.", "Check again in a month."],
    weak_page: [`Read the pages on page 1 for ${kw}.`, `Compare ${page} with them. It likely needs more depth.`, "Add the sections, answers and proof that they have.", "Remove thin or repeated text.", "Link to it from stronger pages of your site and check again in a month."],
  };
  return T[kind];
}

/** Does the page jump between two pages of the site? Counts changes of the ranking page over the last checks. */
export function pageSwitches(urls: (string | null)[]): number { let n = 0; for (let i = 1; i < urls.length; i++) if (urls[i] && urls[i - 1] && urls[i] !== urls[i - 1]) n++; return n; }
