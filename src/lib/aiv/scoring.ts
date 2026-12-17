import { brandPattern, orderBrands, type NamedBrand } from "./extract";

/**
 * How one stored answer scores for the brand (pure, so the answer job, the re-judge step and the tests use one rule).
 * Exact matching decides who is named and in what order; the cheap judge only adds candidate names and tone. When the
 * judge failed, the answer still counts (error stays empty), but its place cannot be trusted: position is empty and
 * in_top3 is false until the judge is run again from the stored answer.
 */
export interface JudgedBrand { name: string; domain: string | null; sentiment: "positive" | "neutral" | "negative"; keywords: { phrase: string; tone: "positive" | "negative" }[] }
export interface ScoreInput {
  text: string;
  own: { name: string; variants: string[]; domain: string | null };
  known: { name: string; domain?: string | null }[];
  /** null when the judge failed or was not run */
  judged: { brands: JudgedBrand[] } | null;
  judgeError: string | null;
}
export interface Scored {
  fields: { detected: boolean; mention_count: number; position: number | null; in_top3: boolean; sentiment: JudgedBrand["sentiment"] | null; sentiment_keywords: JudgedBrand["keywords"]; error: null; extract_error: string | null };
  named: NamedBrand[];
  /** the tone the judge gave each named brand; own-brand rows take the tone of any of the brand's names */
  toneOf: (b: NamedBrand) => JudgedBrand["sentiment"] | null;
}

export function scoreAnswer(i: ScoreInput): Scored {
  const judgedBrands = i.judged?.brands ?? [];
  const candidates = [...i.known.filter((c) => c?.name), ...judgedBrands.map((x) => ({ name: x.name, domain: x.domain }))];
  const named = orderBrands(i.text, i.own, candidates);
  const me = named.find((n) => n.isOwn) ?? null;
  const ownRe = brandPattern([i.own.name, ...i.own.variants]);
  const isOwnName = (name: string) => !!ownRe && new RegExp(`^(?:${ownRe.source})$`, "iu").test(name.trim());
  const tone = new Map(judgedBrands.map((x) => [x.name.toLowerCase(), x]));
  // own-brand tone: the judge may name the brand by any of its variants ("Acme", "acme.com", "Acme Roofing LLC")
  const ownTone = me ? (judgedBrands.find((x) => isOwnName(x.name)) ?? null) : null;
  const failed = !i.judged;
  return {
    fields: {
      detected: !!me, mention_count: me?.mentions ?? 0,
      position: failed ? null : me?.position ?? null,
      in_top3: failed ? false : !!me && me.position <= 3,
      sentiment: ownTone?.sentiment ?? null, sentiment_keywords: ownTone?.keywords ?? [],
      error: null, extract_error: failed ? (i.judgeError ?? "The brand check did not run.").slice(0, 300) : null,
    },
    named,
    toneOf: (b) => (b.isOwn ? ownTone?.sentiment ?? null : tone.get(b.name.toLowerCase())?.sentiment ?? null),
  };
}
