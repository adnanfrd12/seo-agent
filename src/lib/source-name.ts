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
