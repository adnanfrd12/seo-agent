/**
 * Pure extraction helpers for one answer (brief section 6): registrable domains, canonical URLs, own-brand
 * detection and the order brands are named in. No I/O here, so every rule is unit tested.
 */

/** Multi-part public suffixes in use; the last two labels are used for every other domain. */
const MULTI = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au",
  "co.nz", "org.nz", "net.nz", "govt.nz", "ac.nz",
  "co.za", "org.za", "gov.za", "ac.za",
  "co.in", "net.in", "org.in", "gov.in", "ac.in", "firm.in", "gen.in", "ind.in",
  "com.br", "net.br", "org.br", "gov.br", "com.mx", "org.mx", "gob.mx", "com.ar", "com.co", "com.pe", "com.cl",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp", "co.kr", "or.kr", "ac.kr", "com.cn", "net.cn", "org.cn", "gov.cn",
  "com.hk", "org.hk", "com.tw", "org.tw", "com.sg", "org.sg", "edu.sg", "gov.sg", "com.my", "org.my", "com.ph", "com.pk", "org.pk",
  "com.tr", "org.tr", "gov.tr", "com.sa", "com.eg", "com.ng", "co.ke", "co.il", "org.il", "ac.il", "com.ua", "co.th", "in.th", "com.vn",
  "com.es", "com.pt", "com.pl", "co.at", "or.at", "com.gr", "co.id", "or.id", "ac.id", "com.bd", "com.np", "com.lk",
  "github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "herokuapp.com", "blogspot.com", "wordpress.com", "substack.com",
]);
const STRIP = new Set(["www", "m", "mobile", "amp"]);

export function hostOf(url: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/\.$/, "") || null;
  } catch { return null; }
}

/** example.co.uk for shop.example.co.uk; example.com for www.example.com. */
export function registrableDomain(urlOrHost: string): string | null {
  const host = hostOf(urlOrHost);
  if (!host || /^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes(".")) return host;
  const parts = host.split(".");
  const two = parts.slice(-2).join(".");
  if (MULTI.has(two) && parts.length >= 3) return parts.slice(-3).join(".");
  return two;
}

/** The host with only www, m, mobile and amp stripped (subdomains such as blog. are kept). */
export function displayHost(urlOrHost: string): string | null {
  const host = hostOf(urlOrHost);
  if (!host) return null;
  const parts = host.split(".");
  while (parts.length > 2 && STRIP.has(parts[0])) parts.shift();
  return parts.join(".");
}

const TRACKING = /^(utm_[a-z_]+|gclid|fbclid|msclkid|dclid|gbraid|wbraid|yclid|mc_cid|mc_eid|_hsenc|_hsmi|ref|ref_src|igshid|si|srsltid|source|spm)$/i;

/** Strip tracking parameters, the fragment and a trailing slash; lower-case the host. */
export function canonicalUrl(url: string): string | null {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    const host = displayHost(u.hostname) ?? u.hostname;
    const path = u.pathname.replace(/\/+$/, "") || "";
    const q = u.searchParams.toString();
    return `https://${host}${path}${q ? `?${q}` : ""}`;
  } catch { return null; }
}

/** Every http(s) URL written in an answer's text, including markdown links. */
export function urlsInText(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>()"'\]\[]+/gi)) out.add(m[0].replace(/[.,;:!?)\]]+$/, ""));
  return [...out];
}

const SUFFIX = "(?:,?\\s+(?:inc|corp|corporation|company|co|ltd|llc|group)\\.?)?";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (s: string) => s.trim().replace(/^the\s+/i, "").replace(/\s+/g, " ");

/** A word-boundary, case-insensitive pattern for a brand: any variant, optional "the", optional company suffix. */
export function brandPattern(variants: string[]): RegExp | null {
  const names = [...new Set(variants.map(norm).filter((v) => v.length >= 2))].sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  const alt = names.map((n) => esc(n).replace(/\s+/g, "[\\s\\-]+")).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:the\\s+)?(?:${alt})${SUFFIX}(?![\\p{L}\\p{N}])`, "giu");
}

/** Where the brand is first named (character offset) and how many times; null offset when not named. */
export function findBrand(text: string, variants: string[]): { first: number | null; count: number } {
  const re = brandPattern(variants);
  if (!re) return { first: null, count: 0 };
  let first: number | null = null; let count = 0;
  for (const m of text.matchAll(re)) { count++; if (first == null) first = m.index ?? 0; }
  return { first, count };
}

export interface NamedBrand { name: string; domain: string | null; position: number; mentions: number; isOwn: boolean }

/**
 * Brands in the order an answer first names them. `candidates` are the own brand, known competitors and the brands
 * an extraction model returned; exact matching decides the order and counts, so the model cannot invent a position.
 */
export function orderBrands(text: string, own: { name: string; variants: string[]; domain: string | null }, candidates: { name: string; domain?: string | null; variants?: string[] }[]): NamedBrand[] {
  const seen = new Map<string, { name: string; domain: string | null; first: number; count: number; isOwn: boolean }>();
  const ownHit = findBrand(text, [own.name, ...own.variants]);
  if (ownHit.first != null) seen.set(norm(own.name).toLowerCase(), { name: own.name, domain: own.domain, first: ownHit.first, count: ownHit.count, isOwn: true });
  const ownRe = brandPattern([own.name, ...own.variants]);
  for (const c of candidates) {
    const key = norm(c.name).toLowerCase();
    if (!key || seen.has(key)) continue;
    if (ownRe && new RegExp(ownRe.source, "iu").test(c.name)) continue;
    if (own.domain && c.domain && registrableDomain(c.domain) === registrableDomain(own.domain)) continue;
    const hit = findBrand(text, [c.name, ...(c.variants ?? [])]);
    if (hit.first == null) continue;
    seen.set(key, { name: c.name.trim(), domain: c.domain ? registrableDomain(c.domain) : null, first: hit.first, count: hit.count, isOwn: false });
  }
  return [...seen.values()].sort((a, b) => a.first - b.first)
    .map((b, i) => ({ name: b.name, domain: b.domain, position: i + 1, mentions: b.count, isOwn: b.isOwn }));
}

/** A citation sits "near" the brand when the answer names the brand within 300 characters of where the link is cited. */
export function nearBrand(text: string, url: string, variants: string[]): boolean {
  const at = text.indexOf(url);
  const re = brandPattern(variants);
  if (at < 0 || !re) return false;
  for (const m of text.matchAll(re)) if (Math.abs((m.index ?? 0) - at) <= 300) return true;
  return false;
}

/** site:example.com inside a fanout query names the domain the engine searched within. */
export function probedDomain(query: string): string | null {
  const m = query.match(/\bsite:([^\s/]+)/i);
  return m ? registrableDomain(m[1]) : null;
}
