/**
 * The Google Ads volume API refuses a whole batch for one symbol in one search (a comma in "houston, tx"), and imported searches
 * are typed by the public, so each search is sent as plain words and the answer is stored under the text the user sees.
 */
export function plainForAds(word: string): string {
  return word.replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Plain text sent to the provider, mapped to the searches it stands for. Searches the API cannot take (empty, over 80 characters or over 10 words) are left out. */
export function adsBatch(words: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const w of words) {
    const p = plainForAds(w);
    if (p && p.length <= 80 && p.split(" ").length <= 10) out.set(p, [...(out.get(p) ?? []), w]);
  }
  return out;
}
