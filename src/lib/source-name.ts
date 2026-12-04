/** Short data-source codes used across the dashboard, spelled out for the light-gray source chips. */
const NAMES: Record<string, string> = {
  gbp: "Google Business Profile",
  gmb: "Google Business Profile",
  gsc: "Google Search Console",
  ga4: "Google Analytics 4",
  dfs: "DataForSEO",
  bing: "Bing Webmaster Tools",
  clarity: "Microsoft Clarity",
  ai: "AI analysis",
};

/** "GBP" → "Google Business Profile"; "GSC · Bing" → "Google Search Console · Bing Webmaster Tools"; unknown names pass through. */
export function sourceName(source: string): string {
  return source.split(/\s*·\s*/).map((s) => NAMES[s.trim().toLowerCase()] ?? s).join(" · ");
}

/* ---------- Data source attribution (the "Source: …" line on every data card) ---------- */

/** Where the numbers come from. Each code names the provider that actually returned the data. */
export const SOURCES = {
  ga4: "Google Analytics 4",
  gsc: "Google Search Console",
  gbp: "Google Business Profile API",
  lbm: "Local Brand Manager API",
  dfs: "DataForSEO API",
  bing: "Bing Webmaster Tools API",
  clarity: "Microsoft Clarity API",
  crux: "Chrome UX Report API",
  psi: "PageSpeed Insights API",
  claude: "Claude (Anthropic)",
  seosignalx: "SEOSignalX",
  gemini: "Google Gemini API",
  wordpress: "WordPress REST API",
  crawl: "Crawl of your website",
  team: "Entered by your team",
  import: "Imported files",
  platforms: "Review platforms",
  composio: "Social platform APIs (via Composio)",
  internal: "This dashboard",
  // aliases used by AI quick wins
  dataforseo: "DataForSEO API",
  youtube: "YouTube Data API",
  facebook: "Facebook Graph API",
  instagram: "Instagram Graph API",
  threads: "Threads API",
  x: "X API",
  tiktok: "TikTok API",
  pinterest: "Pinterest API",
  linkedin: "LinkedIn API",
} as const;
export type SourceCode = keyof typeof SOURCES;

/**
 * What kind of number it is:
 * api  – as reported by the provider
 * calc – worked out by this dashboard from provider data (scores, totals, rankings of tasks)
 * est  – the provider's or the dashboard's estimate, not a measurement (traffic, volumes, value)
 * ai   – written by AI from the data
 */
export type SourceKind = "api" | "calc" | "est" | "ai";
export const KIND_LABEL: Record<SourceKind, string> = { api: "API data", calc: "Calculated", est: "Estimate", ai: "AI-generated" };
const KIND_HINT: Record<SourceKind, string> = {
  api: "Values as reported by the provider.",
  calc: "Worked out by this dashboard from the provider data.",
  est: "An estimate, not a measurement.",
  ai: "Written by AI from the data; check it before acting.",
};

/** Free-text provider names (e.g. AI evidence "Search Console", "DataForSEO competitors") → their source code, so one provider is named once. */
const ALIASES: [RegExp, SourceCode][] = [
  [/google analytics|^ga4$/i, "ga4"], [/search console|^gsc$/i, "gsc"], [/local brand manager|^lbm$/i, "lbm"], [/business profile|^gbp$|^gmb$/i, "gbp"],
  [/dataforseo|^dfs$/i, "dfs"], [/^bing/i, "bing"], [/clarity/i, "clarity"], [/chrome ux|^crux$/i, "crux"], [/pagespeed|^psi$/i, "psi"], [/^claude|anthropic/i, "claude"],
];
const nameOf = (s: string) => {
  const own = s.toLowerCase() in SOURCES ? (s.toLowerCase() as SourceCode) : ALIASES.find(([re]) => re.test(s))?.[1];
  return own ? SOURCES[own] : NAMES[s.toLowerCase()] ?? s;
};

/** One or more source codes (or plain names) → "Google Search Console + Google Analytics 4". */
export function sourceList(src: string | readonly string[]): string {
  const list = (typeof src === "string" ? src.split(/\s*[+·,]\s*/) : [...src]).map((s) => s.trim()).filter(Boolean);
  return [...new Set(list.map(nameOf))].join(" + ");
}

/** The attribution text and its tooltip, e.g. "Source: DataForSEO API · Estimate". */
export function sourceText(src: string | readonly string[], kind: SourceKind = "api") {
  const names = sourceList(src);
  return {
    text: `Source: ${names}${kind === "api" ? "" : ` · ${KIND_LABEL[kind]}`}`,
    hint: `${KIND_LABEL[kind]} from ${names}. ${KIND_HINT[kind]}`,
  };
}

/** The provider a Core Web Vitals field-data run actually came from (CrUX API, or PageSpeed Insights as the fallback). */
export const cruxSource = (s: "crux_api" | "pagespeed" | null | undefined): SourceCode => (s === "pagespeed" ? "psi" : "crux");
