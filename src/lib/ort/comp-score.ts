/**
 * Organic Rank Tracker: how likely each site in your results is a real competitor, 0 to 99, from figures already stored
 * (free). A business like yours that ranks on many of your keywords, near the top, scores high; a directory, a social site
 * or a national chain scores low; a competitor chosen in Competitor Intelligence gets a bonus. The best few get a star.
 */
export interface SiteIn { domain: string; kind: string; keywords: number; avg: number | null; main: boolean }
export interface Rating { score: number; star: boolean; why: string }

const KIND_WEIGHT: Record<string, number> = { "a business like yours": 1, "national store": 0.45, directory: 0.25, publisher: 0.2, community: 0.1 };

export function rateCompetitors(sites: SiteIn[], stars = 7): Map<string, Rating> {
  const most = Math.max(1, ...sites.filter((s) => s.kind === "a business like yours" || s.main).map((s) => s.keywords));
  const scored = sites.map((s) => {
    const overlap = Math.min(1, s.keywords / most);
    const place = s.avg == null ? 0 : Math.max(0, Math.min(1, (25 - s.avg) / 24));
    const base = (0.6 * overlap + 0.4 * place) * (KIND_WEIGHT[s.kind] ?? 0.5);
    const score = Math.min(99, Math.round(base * 100) + (s.main ? 20 : 0));
    const why = [
      s.main && "your main competitor",
      s.keywords > 0 ? `on ${s.keywords.toLocaleString("en-US")} of your keywords` : "not in your results yet",
      s.avg != null && `place ${s.avg} on average`,
      s.kind !== "a business like yours" && s.kind,
    ].filter(Boolean).join(", ");
    return { s, score, why };
  });
  const starred = new Set(scored.filter((x) => x.score >= 40 && (x.s.kind === "a business like yours" || x.s.main)).sort((a, b) => b.score - a.score).slice(0, stars).map((x) => x.s.domain));
  return new Map(scored.map((x) => [x.s.domain, { score: x.score, star: starred.has(x.s.domain), why: x.why }]));
}
