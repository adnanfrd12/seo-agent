import { isGoogleHost, landingUrl, registrableHost } from "@/lib/dataforseo/result-url";

/**
 * Reading one organic results page (brief section 4). Pure functions only: no network, no database, covered by tests
 * on recorded pages. A stored ranking is exactly what the page showed for the keyword, place, language and device asked.
 */
export interface SerpItem { type?: string; rank_group?: number; rank_absolute?: number; domain?: string; url?: string; title?: string; is_paid?: boolean; checks?: { from_web?: boolean } | null; [k: string]: unknown }
export interface CompactItem { rank_group: number; rank_absolute: number; domain: string; url: string; title: string }
export interface Read {
  position: number | null; absolute: number | null; url: string | null; title: string | null;
  organicCount: number; items: CompactItem[]; restoredCount: number; spellCorrected: string | null;
  /** organic results still behind a Google redirect with no breadcrumb: the page cannot say which site they are */
  unreadable: number;
}

const TRACKING = /^(utm_|gclid$|fbclid$|msclkid$|srsltid$|gad_|gbraid$|wbraid$|mc_)/i;

/** Unwraps a Google redirect, drops tracking parameters and the fragment, lower-cases the host. */
export function cleanUrl(raw: string): string {
  try {
    let u = new URL(raw);
    if (/(^|\.)google\.[a-z.]+$/i.test(u.hostname) && u.pathname === "/url") {
      const inner = u.searchParams.get("q") ?? u.searchParams.get("url");
      if (inner) u = new URL(inner);
    }
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    return u.toString();
  } catch { return raw; }
}

const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
const bareHost = (h: string) => h.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");

/** The host a stored result points to (from its clean URL), falling back to its stored domain. */
const isWrapped = (url: string) => { try { const u = new URL(url); return isGoogleHost(u.hostname) && /^\/(goto|url)\b/.test(u.pathname); } catch { return false; } };

export const itemHost = (i: Pick<CompactItem, "url" | "domain">) => hostOf(i.url) || bareHost(i.domain);

/**
 * domain mode: exactly the tracker's host, with or without www (blog.site.com is another site);
 * subdomains mode: the host or any host under it. Never a substring test.
 */
export function matchesDomain(host: string, tracker: string, mode: "domain" | "subdomains"): boolean {
  const h = bareHost(host);
  const d = bareHost(tracker);
  if (!h || !d) return false;
  if (mode === "subdomains") return h === d || h.endsWith("." + d);
  return h === d;
}

/**
 * The compact list kept per check: organic results only, by rank_group. A result Google links through its own redirect
 * (google.com/url?q= or google.com/goto) is stored under the real site, read from the redirect or the breadcrumb.
 */
export function compactItems(items: SerpItem[]): CompactItem[] {
  return items.filter((i) => i.type === "organic" && !i.is_paid && typeof i.rank_group === "number")
    .map((i) => {
      const url = cleanUrl(landingUrl(i) ?? String(i.url ?? ""));
      const host = hostOf(url);
      const given = String(i.domain ?? "");
      const site = host && !isGoogleHost(host) ? host : given && !isGoogleHost(given) ? given : host;
      return { rank_group: i.rank_group as number, rank_absolute: Number(i.rank_absolute ?? i.rank_group), domain: (registrableHost(site) ?? host) || "", url, title: String(i.title ?? "") };
    }).sort((a, b) => a.rank_group - b.rank_group);
}

export function readPage(result: { items?: SerpItem[] | null; spell?: { keyword?: string } | null } | null, tracker: { domain: string; mode: "domain" | "subdomains" }): Read {
  const raw = result?.items ?? [];
  const items = compactItems(raw);
  const hit = items.find((i) => matchesDomain(itemHost(i), tracker.domain, tracker.mode));
  const restoredCount = raw.filter((i) => i.type === "organic" && i.checks?.from_web).length;
  const unreadable = items.filter((i) => isWrapped(i.url)).length;
  return {
    position: hit?.rank_group ?? null, absolute: hit?.rank_absolute ?? null, url: hit?.url ?? null, title: hit?.title ?? null,
    organicCount: items.length, items, restoredCount, spellCorrected: result?.spell?.keyword ?? null, unreadable,
  };
}

/** The position of each competitor on a page that was already fetched. Null means not inside the depth that was read. */
export function competitorPositions(items: CompactItem[], competitors: { id: string; domain: string }[]): { id: string; position: number | null; url: string | null }[] {
  return competitors.map((c) => {
    // a competitor is a whole site: its own host and every host under it (shop.rival.com counts as rival.com)
    const hit = items.find((i) => matchesDomain(itemHost(i), c.domain, "subdomains"));
    return { id: c.id, position: hit?.rank_group ?? null, url: hit?.url ?? null };
  });
}

/** Does the page echo the keyword, place, language and device that were asked for? A mismatch is a failed check, never a stored one. */
export function echoMismatch(asked: { keyword: string; location_code: number; language_code: string; device: string }, echoed: Record<string, unknown> | null | undefined): string | null {
  if (!echoed) return "The answer did not say what was searched.";
  const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (norm(echoed.keyword) !== norm(asked.keyword)) return "The answer was for another keyword.";
  if (Number(echoed.location_code) !== asked.location_code) return "The answer was for another place.";
  if (norm(echoed.language_code) !== norm(asked.language_code)) return "The answer was for another language.";
  if (norm(echoed.device) !== norm(asked.device)) return "The answer was for another device.";
  return null;
}

/** What a SERP answer says was searched. The result object carries the keyword, place and language, but the device only
 *  lives on the task's own data block, so the two are merged (reading the device from the result alone made every answer look wrong). */
export function mergeEcho(res: Record<string, unknown> | null | undefined, data: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!res && !data) return null;
  const d = data ?? {}, r = res ?? {};
  return { keyword: d.keyword ?? r.keyword, location_code: d.location_code ?? r.location_code, language_code: d.language_code ?? r.language_code, device: d.device ?? r.device };
}

/** Share of the previous top 10 domains that appear anywhere on the new page. */
export function top10Overlap(prevTop10: string[], page: CompactItem[]): number {
  const prev = new Set(prevTop10.filter(Boolean));
  if (!prev.size) return 1;
  const now = new Set(page.map((i) => i.domain));
  let same = 0;
  for (const d of prev) if (now.has(d)) same++;
  return same / prev.size;
}

/** Suspicious: there was an earlier good check, and fewer than half of its top 10 domains are anywhere in the new page. A first check is never suspicious. */
export const isSuspicious = (prevTop10: string[] | null, page: CompactItem[]) => !!prevTop10 && prevTop10.length > 0 && top10Overlap(prevTop10, page) < 0.5;

export const topDomains = (items: CompactItem[], n = 10) => [...new Set(items.filter((i) => i.rank_group <= n).map((i) => i.domain))];

/**
 * Did Google itself have no more results than were read? True when DataForSEO read every page it was asked for (a short
 * list is then what Google showed), when Google reports no more results than the depth, or when the last page read held
 * fewer than 10 organic results (Google ran out). False when pages are missing and every page read was full.
 */
export function googleHadNoMore(result: { items?: SerpItem[] | null; pages_count?: number | null; se_results_count?: number | null } | null | undefined, depthAsked: number): boolean {
  if (!result) return false;
  const asked = Math.max(1, Math.ceil(depthAsked / 10));
  const pages = Number(result.pages_count ?? 0) || 0;
  const organic = (result.items ?? []).filter((i) => i.type === "organic" && !i.is_paid).length;
  const total = result.se_results_count == null ? null : Number(result.se_results_count);
  if (total != null && Number.isFinite(total) && total > 0 && total <= depthAsked) return true;
  if (pages >= asked) return true;
  if (pages > 0 && organic < pages * 10) return true;
  return false;
}

/**
 * The health of a page before it is stored. "Not in top N" is only allowed from a healthy page read to the depth asked
 * for; a short page is a failed check unless the answer shows Google had no more (googleHadNoMore). A short page is
 * judged by the pages read, not by a flat 10 results. A page where the site was not found while some results hid their
 * site behind a Google redirect is failed too: the site may be one of them.
 */
export function pageHealth(r: Read, depthAsked: number, hadOrganicBefore: boolean, googleHadNoMore = false, pagesRead = 0): { ok: boolean; reason?: string } {
  if (r.organicCount === 0) return { ok: false, reason: hadOrganicBefore ? "The page had no organic results, but this keyword had some before." : "The page had no organic results." };
  if (!googleHadNoMore) {
    const asked = Math.max(1, Math.ceil(depthAsked / 10));
    const want = pagesRead > 0 ? Math.min(depthAsked, asked * 10) : Math.min(depthAsked, 10);
    if (r.organicCount < want) return { ok: false, reason: `Only ${r.organicCount} results were read${pagesRead > 0 ? ` from ${pagesRead} of ${asked} pages` : ""}, fewer than the ${depthAsked} asked for.` };
  }
  if (r.position == null && (r.unreadable ?? 0) > 0) return { ok: false, reason: `${r.unreadable} result${r.unreadable === 1 ? "" : "s"} on the page did not say which site ${r.unreadable === 1 ? "it was" : "they were"}, so "not found" cannot be trusted.` };
  return { ok: true };
}
