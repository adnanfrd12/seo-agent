/**
 * SEO Utils "Local Search Grid Report" (the HTML export of one snapshot): every keyword's map with the rank at each grid
 * point, and the top businesses of each keyword. Pure text parsing, so it runs in the browser (the file never has to be
 * uploaded whole) and in tests. Ranks shown as "21+" mean not in the top 20 (null).
 */
export interface SuBusiness { name: string; avgRank: number | null; solv: number | null; rating: number | null; reviews: number | null; photos: number | null }
export interface SuKeyword { keyword: string; points: { lat: number; lng: number; rank: number | null }[]; businesses: SuBusiness[] }
export interface SuSnapshot {
  title: string;
  /** "Dec 2, 2026 at 10:03:04 PM" as written in the file (no time zone: read in the browser's own zone) */
  generatedText: string | null;
  comparisonText: string | null;
  center: { lat: number; lng: number } | null;
  keywords: SuKeyword[];
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
export const unescapeHtml = (s: string) => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const text = (s: string) => unescapeHtml(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const num = (s: string | undefined) => { if (!s) return null; const v = Number(s.replace(/[,%\s]/g, "")); return Number.isFinite(v) ? v : null; };

/** The rank inside a marker: "3" -> 3, "21+" or anything past 20 -> null (not in the top 20). */
export function markerRank(html: string): number | null | undefined {
  const t = text(html);
  if (/^21\+$|^20\+$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return n > 20 ? null : n;
}

export function parseSeoUtils(html: string): SuSnapshot {
  const plain = (re: RegExp) => { const m = html.match(re); return m ? text(m[1]) : null; };
  const title = plain(/Local Search Grid Report\s*<\/[^>]+>\s*(?:<[^>]+>\s*)*([^<]+)</) ?? "SEO Utils snapshot";
  const generatedText = plain(/Generated:\s*([^<]+)</);
  const comparisonText = plain(/Comparison Date:\s*([^<]+)</);

  // each map follows its "Keyword: ..." heading; the business table follows the map
  const heads = [...html.matchAll(/>\s*Keyword:\s*([^<]+?)\s*</g)].map((m) => ({ at: m.index ?? 0, keyword: text(m[1]).toLowerCase() }));
  const maps = [...html.matchAll(/data-map-config="([^"]*)"/g)].map((m) => ({ at: m.index ?? 0, raw: m[1] }));
  const tables = [...html.matchAll(/Top Performing Business for Keyword\s*(?:&quot;|")([^<]*?)(?:&quot;|")\s*<[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/g)]
    .map((m) => ({ keyword: text(m[1]).toLowerCase(), body: m[2] }));
  let center: SuSnapshot["center"] = null;
  const keywords: SuKeyword[] = [];
  for (const m of maps) {
    const head = [...heads].reverse().find((h) => h.at < m.at);
    if (!head) continue;
    let cfg: { centerLat?: number; centerLng?: number; markers?: { lat: number; lng: number; html: string }[] };
    try { cfg = JSON.parse(unescapeHtml(m.raw)); } catch { continue; }
    if (cfg.centerLat != null && cfg.centerLng != null) center ??= { lat: Number(cfg.centerLat), lng: Number(cfg.centerLng) };
    const points = (cfg.markers ?? []).flatMap((x) => { const r = markerRank(x.html ?? ""); return r === undefined || !Number.isFinite(Number(x.lat)) ? [] : [{ lat: Number(x.lat), lng: Number(x.lng), rank: r }]; });
    if (!points.length || keywords.some((k) => k.keyword === head.keyword)) continue;
    const table = tables.find((t) => t.keyword === head.keyword);
    const businesses: SuBusiness[] = table ? [...table.body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].flatMap((row) => {
      const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
      if (cells.length < 4) return [];
      const rating = cells[4] ?? "";
      return [{
        name: text(cells[1]), avgRank: num(text(cells[2])), solv: num(text(cells[3])),
        rating: num(rating.match(/>\s*([\d.]+)\s*</)?.[1]), reviews: num(text(rating).match(/([\d,]+)\s+reviews?/)?.[1]), photos: num(text(cells[6] ?? "")),
      }];
    }).slice(0, 20) : [];
    keywords.push({ keyword: head.keyword, points, businesses });
  }
  return { title, generatedText, comparisonText, center, keywords };
}

/** "Dec 2, 2026 at 10:03:04 PM" -> a Date in the zone of whoever reads it (the browser), or null. */
export function parseGenerated(s: string | null): Date | null {
  if (!s) return null;
  const d = new Date(s.replace(/\s+at\s+/, " "));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Lays the file's points out as a grid: rows from the north, columns from the west (the same order our own runs use).
 * Returns each point's row and column, or null when the points are not on a regular grid.
 */
export function gridOf(points: { lat: number; lng: number }[]): { row: number; col: number }[] | null {
  const key = (v: number) => v.toFixed(5);
  const lats = [...new Set(points.map((p) => key(p.lat)))].map(Number).sort((a, b) => b - a);
  const lngs = [...new Set(points.map((p) => key(p.lng)))].map(Number).sort((a, b) => a - b);
  if (lats.length * lngs.length > 2500) return null;
  return points.map((p) => ({ row: lats.indexOf(Number(key(p.lat))), col: lngs.indexOf(Number(key(p.lng))) }));
}
