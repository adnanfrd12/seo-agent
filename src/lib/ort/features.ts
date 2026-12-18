/**
 * What else Google shows on a results page besides the organic results: People also ask, the AI overview, the local pack,
 * images, videos, products, related searches and the rest. Read from the same answer as the rankings (no extra cost), kept
 * small: at most 10 items a feature, short text. `mine` marks an item (and its feature) that is your site.
 */
import { registrableHost } from "@/lib/dataforseo/result-url";
import { matchesDomain, type SerpItem } from "./reader";

const hostOf = (url: string): string | null => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; } };

export interface FeatureItem { title: string | null; url: string | null; domain: string | null; text: string | null; mine: boolean }
export interface Feature { type: string; items: FeatureItem[]; mine: boolean }

const SKIP = new Set(["organic"]);
const LABELS: Record<string, string> = {
  people_also_ask: "People also ask", ai_overview: "AI overview", local_pack: "Local pack", paid: "Ads", images: "Images", video: "Videos",
  short_videos: "Short videos", top_stories: "Top stories", featured_snippet: "Featured snippet", knowledge_graph: "Knowledge panel",
  related_searches: "Related searches", people_also_search: "People also search", popular_products: "Popular products", google_reviews: "Google reviews",
  third_party_reviews: "Third party reviews", discussions_and_forums: "Discussions and forums", perspectives: "Perspectives", map: "Map",
  answer_box: "Answer box", carousel: "Carousel", shopping: "Shopping ads", things_to_know: "Things to know", find_results_on: "Find results on",
};
export const featureLabel = (t: string) => LABELS[t] ?? (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " ");

const str = (v: unknown, n: number): string | null => { if (v == null) return null; const s = String(v).replace(/\s+/g, " ").trim(); return s ? s.slice(0, n) : null; };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v as Record<string, unknown> : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function toItem(raw: unknown, site: { domain: string; mode: "domain" | "subdomains" }): FeatureItem | null {
  if (typeof raw === "string") return { title: str(raw, 200), url: null, domain: null, text: null, mine: false };
  const e = rec(raw);
  // People also ask: the question, and the page that answers it in the expanded part
  const ex = rec(arr(e.expanded_element)[0]);
  const url = str(e.url ?? ex.url ?? rec(e.links && arr(e.links)[0]).url, 500);
  const domain = str(e.domain ?? ex.domain, 120) ?? (url ? registrableHost(url) : null) ?? str(e.source, 120);
  const title = str(e.title ?? e.question ?? e.alt ?? e.name ?? e.seller ?? e.source, 200);
  const text = str(e.description ?? e.text ?? e.snippet ?? e.markdown ?? ex.description ?? ex.text ?? e.sub_title, 300);
  if (!title && !url && !text) return null;
  const host = url ? hostOf(url) : domain;
  return { title, url, domain, text, mine: !!host && matchesDomain(host, site.domain, site.mode) };
}

export function readFeatures(raw: SerpItem[] | null | undefined, site: { domain: string; mode: "domain" | "subdomains" }): Feature[] {
  const by = new Map<string, FeatureItem[]>();
  for (const i of raw ?? []) {
    const type = String(i.type ?? "");
    if (!type || SKIP.has(type) || i.is_paid && type !== "paid") continue;
    const list = by.get(type) ?? [];
    // the AI overview names its sources in references; the other kinds list their parts in items; the rest are one item each
    const parts = type === "ai_overview" ? [...arr(i.items).flatMap((p) => arr(rec(p).references)), ...arr(i.references)] : arr(i.items);
    if (parts.length) for (const p of parts) { const it = toItem(p, site); if (it) list.push(it); }
    else if (type === "google_reviews") {
      const r = rec(i.rating), n = Number(i.reviews_count ?? 0);
      list.push({ title: [r.value != null ? `${r.value} stars` : null, n ? `${n.toLocaleString("en-US")} reviews` : null].filter(Boolean).join(", ") || "Reviews", url: null, domain: null, text: null, mine: false });
    }
    else { const it = toItem(i, site); if (it) list.push(it); }
    if (type === "ai_overview" && !list.some((x) => x.text)) {
      const t = arr(i.items).map((p) => str(rec(p).text ?? rec(p).markdown, 400)).filter(Boolean)[0];
      if (t) list.unshift({ title: "Answer", url: null, domain: null, text: t, mine: false });
    }
    by.set(type, list);
  }
  return [...by.entries()].map(([type, items]) => {
    const seen = new Set<string>(), kept: FeatureItem[] = [];
    for (const it of items) { const k = `${it.title}|${it.url}`; if (!seen.has(k)) { seen.add(k); kept.push(it); } if (kept.length >= 10) break; }
    return { type, items: kept, mine: kept.some((x) => x.mine) };
  });
}
