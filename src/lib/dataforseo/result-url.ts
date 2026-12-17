/**
 * The real site of a DataForSEO organic result. Google now often links results through google.com/goto?url=..., so the
 * `domain` and `url` fields can be Google's own; the real site is then only in the breadcrumb
 * ("https://www.fastsigns.com › galleria-tx › products › ..."). Pure functions, shared by every module that reads results:
 * AI quick wins, the older Rank Tracking page, competitors and the Organic Rank Tracker.
 */
type Item = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const GOOGLE = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/i;
/** google.com, www.google.com, google.co.uk, google.com.au: Google's own redirect host, not a result (support.google.com is a result). */
export const isGoogleHost = (host: string | null | undefined) => !!host && GOOGLE.test(host.toLowerCase().replace(/\.$/, ""));

const hostIn = (raw: string | null) => { if (!raw) return ""; try { return new URL(raw).hostname.toLowerCase(); } catch { return ""; } };

/** The site's own origin from the breadcrumb, such as "https://www.site.com", or null when the breadcrumb names none. */
export function crumbOrigin(breadcrumb: unknown): string | null {
  const m = /^(https?:\/\/[^\s›/]+)/i.exec(str(breadcrumb) ?? "");
  if (!m) return null;
  try { return new URL(m[1]).origin; } catch { return null; }
}
/** The path parts of the breadcrumb, without the parts Google cut short ("me..."). */
const crumbPath = (breadcrumb: unknown) => (str(breadcrumb) ?? "").split("›").slice(1).map((x) => x.trim()).filter((x) => x && !x.includes("...") && !x.includes("…"));

/** The result's host without www, from the breadcrumb first, then the url, then the domain field. */
export function resultHost(i: Item): string {
  const origin = crumbOrigin(i.breadcrumb);
  const raw = origin ?? str(i.url) ?? "";
  const h = hostIn(raw);
  return (h || (str(i.domain) ?? "")).replace(/^www\./, "").toLowerCase();
}

/** The result's URL: the url field as given, or, when it is a google.*\/goto link, the URL rebuilt from the breadcrumb. */
export function resultUrl(i: Item): string {
  const u = str(i.url) ?? "";
  if (!/^https?:\/\/(www\.)?google\.[a-z.]+\/goto/i.test(u)) return u;
  const origin = crumbOrigin(i.breadcrumb);
  if (!origin) return u;
  const parts = crumbPath(i.breadcrumb);
  return `${origin}${parts.length ? `/${parts.join("/")}` : ""}`;
}

/**
 * The real website of an organic result as { domain, url }: as given unless the domain field is Google's, then from the
 * breadcrumb (domain is the full host, url ends in a slash). Both null when a wrapped result has no usable breadcrumb.
 */
export function realSite(i: Item): { domain: string | null; url: string | null } {
  const domain = str(i.domain), url = str(i.url);
  if (!isGoogleHost(domain)) return { domain, url };
  const origin = crumbOrigin(i.breadcrumb);
  if (!origin) return { domain: null, url: null };
  const path = crumbPath(i.breadcrumb);
  return { domain: new URL(origin).hostname, url: `${origin}/${path.join("/")}${path.length ? "/" : ""}` };
}

/**
 * The URL a person lands on for a result, for readers that must store the real page: the url field, unless the url or the
 * domain is a Google host (a wrapped link), then the URL rebuilt from the breadcrumb. Null when nothing usable is left.
 */
export function landingUrl(i: Item): string | null {
  const u = str(i.url);
  const wrapped = isGoogleHost(hostIn(u)) || isGoogleHost(str(i.domain));
  if (!wrapped) return u;
  // google.*/url?q=<real url> carries the real URL itself
  if (u) { try { const p = new URL(u); const inner = p.pathname === "/url" ? (p.searchParams.get("q") ?? p.searchParams.get("url")) : null; if (inner && /^https?:\/\//i.test(inner)) return inner; } catch { /* fall through */ } }
  const origin = crumbOrigin(i.breadcrumb);
  if (!origin) return u;
  const parts = crumbPath(i.breadcrumb);
  return `${origin}${parts.length ? `/${parts.join("/")}` : "/"}`;
}

/* ---------------------------------------------------------------- registrable domains */
// Public suffixes with two labels, and hosting platforms where every customer gets their own subdomain: on these the
// customer's host is the site, so shop.myshopify.com never counts as the same site as every other store.
const MULTI = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au", "asn.au", "id.au", "co.nz", "org.nz", "net.nz", "ac.nz", "govt.nz",
  "co.za", "org.za", "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "ac.in", "edu.in", "gov.in",
  "co.jp", "or.jp", "ne.jp", "ac.jp", "go.jp", "co.kr", "or.kr", "com.br", "net.br", "org.br", "gov.br", "com.mx", "org.mx", "gob.mx",
  "com.ar", "com.co", "com.pe", "com.cn", "net.cn", "org.cn", "gov.cn", "com.hk", "org.hk", "com.tw", "org.tw", "com.sg", "org.sg", "edu.sg", "gov.sg",
  "com.my", "org.my", "com.ph", "com.pk", "org.pk", "com.tr", "org.tr", "gov.tr", "com.sa", "com.eg", "com.ng", "co.ke", "co.il", "org.il", "ac.il",
  "com.ua", "co.th", "in.th", "com.vn", "com.es", "com.pt", "com.pl", "co.at", "or.at", "com.gr", "co.id", "or.id", "ac.id", "com.bd", "com.np", "com.lk",
  // hosting platforms
  "myshopify.com", "wixsite.com", "squarespace.com", "webflow.io", "netlify.app", "vercel.app", "github.io", "gitlab.io", "pages.dev",
  "herokuapp.com", "wordpress.com", "blogspot.com", "weebly.com", "godaddysites.com", "substack.com",
]);

/** example.co.uk for shop.example.co.uk, example.com for www.example.com, shop.myshopify.com for shop.myshopify.com. */
export function registrableHost(urlOrHost: string): string | null {
  let host: string;
  try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(urlOrHost) ? urlOrHost : `https://${urlOrHost}`).hostname.toLowerCase().replace(/\.$/, ""); } catch { return null; }
  if (!host) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes(".")) return host;
  const parts = host.split(".");
  const two = parts.slice(-2).join(".");
  if (MULTI.has(two) && parts.length >= 3) return parts.slice(-3).join(".");
  return two;
}
