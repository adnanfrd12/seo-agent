/** Small pure helpers shared by the screens and the emails: rankings, change and the "Check it live" link (brief sections 5 and 8.1). */

/** One decimal for imported averages, whole numbers for checked rankings. */
export const fmtPos = (p: number | null | undefined, imported = false) => (p == null ? null : imported ? (Math.round(p * 10) / 10).toFixed(1) : String(Math.round(p)));

export type Change = { kind: "up" | "down" | "same" | "new" | "lost" | "none"; by: number };
/** Change = old minus new. Imports: under 0.5 counts as no change. "new" and "lost" are found now but not before, and the reverse. */
export function changeOf(now: number | null | undefined, old: number | null | undefined, imported = false): Change {
  if (now == null && old == null) return { kind: "none", by: 0 };
  if (old == null) return { kind: "new", by: 0 };
  if (now == null) return { kind: "lost", by: 0 };
  const d = old - now;
  if (Math.abs(d) < (imported ? 0.5 : 1)) return { kind: "same", by: 0 };
  return { kind: d > 0 ? "up" : "down", by: Math.abs(imported ? Math.round(d * 10) / 10 : Math.round(d)) };
}

const KEY = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/**
 * The uule place parameter of a Google search (brief section 4): "w+CAIQICI" + a length marker + the base64 of the canonical place name.
 * The marker covers at most 63 bytes of name, counted in UTF-8 bytes; a longer name is refused (use its parent place and say so).
 */
export function uule(canonicalName: string): string | null {
  const bytes = Buffer.from(canonicalName, "utf8");
  if (!bytes.length || bytes.length > 63) return null;
  return `w+CAIQICI${KEY[bytes.length]}${bytes.toString("base64").replace(/=+$/, "")}`;
}

/** The live search a person can open to check a ranking with their own eyes, set to the tracker's country, language and place. */
export function liveUrl(o: { keyword: string; engine: string; device: string; placeName: string | null; countryCode: string | null; language: string; parentName?: string | null }): { url: string; usedParent: boolean } {
  const q = encodeURIComponent(o.keyword);
  if (o.engine === "bing") {
    const cc = o.countryCode ? `&cc=${o.countryCode}` : "";
    return { url: `https://www.bing.com/search?q=${q}${cc}&setlang=${o.language}`, usedParent: false };
  }
  let u = o.placeName ? uule(o.placeName) : null, parent = false;
  if (!u && o.parentName) { u = uule(o.parentName); parent = !!u; }
  const gl = o.countryCode ? `&gl=${o.countryCode.toLowerCase()}` : "";
  return { url: `https://www.google.com/search?q=${q}&hl=${o.language}${gl}${u ? `&uule=${u.replace(/\+/g, "%2B")}` : ""}&pws=0`, usedParent: parent };
}

/** A short date such as "Dec 9", formatted on the server so there is no hydration drift. */
export const shortDate = (iso: string | null | undefined, tz = "UTC") => iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(new Date(iso)) : null;
