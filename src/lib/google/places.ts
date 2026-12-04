import "server-only";
import { configForClient } from "@/lib/org/config";

/**
 * Google Places for the Rank Tracker: finding the business (autocomplete, text search, details) and reading Google
 * Maps links. Places API (New) first; Places API (Legacy) where New can't answer (a lookup by CID). The key is the
 * organization's GOOGLE_MAPS_API_KEY (Settings → Integrations → Google Maps Platform), or the deployment's
 * GOOGLE_MAPS_API_KEY. Places identifies the business; it says nothing about rankings (those come from DataForSEO).
 */
export class PlacesError extends Error {}

export interface Place {
  name: string; address: string | null; placeId: string | null; cid: string | null; lat: number; lng: number;
  category: string | null; mapsUrl: string | null; phone: string | null; website: string | null; rating: number | null; reviews: number | null;
}
export interface Suggestion { placeId: string; main: string; secondary: string }

const NEW = "https://places.googleapis.com/v1";
const LEGACY = "https://maps.googleapis.com/maps/api/place";
const DETAIL_MASK = "id,displayName,formattedAddress,location,googleMapsUri,primaryTypeDisplayName,nationalPhoneNumber,websiteUri,rating,userRatingCount";

export async function mapsKey(clientId: string | null): Promise<string | null> {
  if (clientId) {
    try { const v = (await configForClient(clientId)).get("GOOGLE_MAPS_API_KEY"); if (v) return v; } catch { /* fall through */ }
  }
  return process.env.GOOGLE_MAPS_API_KEY?.trim() || null;
}
async function key(clientId: string) {
  const k = await mapsKey(clientId);
  if (!k) throw new PlacesError("Google Maps isn't set up: add the Google Maps API key in Settings → Integrations → Google Maps Platform.");
  return k;
}

async function googleError(res: Response): Promise<never> {
  const j = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string } } | null;
  const msg = j?.error?.message ?? `HTTP ${res.status}`;
  if (res.status === 403) throw new PlacesError(`Google refused the request: ${msg} Check that Places API (New) is enabled for the key.`);
  throw new PlacesError(`Google Places: ${msg}`);
}

const cidOf = (url: string | null | undefined) => (url ? /[?&]cid=(\d+)/.exec(url)?.[1] ?? null : null);

function fromNew(p: Record<string, unknown>): Place {
  const loc = (p.location ?? {}) as { latitude?: number; longitude?: number };
  const maps = typeof p.googleMapsUri === "string" ? p.googleMapsUri : null;
  return {
    name: String((p.displayName as { text?: string } | undefined)?.text ?? ""), address: (p.formattedAddress as string) ?? null,
    placeId: (p.id as string) ?? null, cid: cidOf(maps), lat: Number(loc.latitude), lng: Number(loc.longitude),
    category: ((p.primaryTypeDisplayName as { text?: string } | undefined)?.text) ?? null, mapsUrl: maps,
    phone: (p.nationalPhoneNumber as string) ?? null, website: (p.websiteUri as string) ?? null,
    rating: typeof p.rating === "number" ? p.rating : null, reviews: typeof p.userRatingCount === "number" ? p.userRatingCount : null,
  };
}

export async function autocomplete(clientId: string, input: string, near?: { lat: number; lng: number } | null): Promise<Suggestion[]> {
  const q = input.trim().slice(0, 200);
  if (q.length < 2) return [];
  const body: Record<string, unknown> = { input: q };
  if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50_000 } };
  const res = await fetch(`${NEW}/places:autocomplete`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": await key(clientId) }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) await googleError(res);
  const j = (await res.json()) as { suggestions?: { placePrediction?: { placeId: string; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } }; text?: { text: string } } }[] };
  return (j.suggestions ?? []).flatMap((s) => s.placePrediction ? [{
    placeId: s.placePrediction.placeId,
    main: s.placePrediction.structuredFormat?.mainText?.text ?? s.placePrediction.text?.text ?? "",
    secondary: s.placePrediction.structuredFormat?.secondaryText?.text ?? "",
  }] : []).slice(0, 8);
}

export async function placeDetails(clientId: string, placeId: string): Promise<Place> {
  const id = placeId.trim();
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(id)) throw new PlacesError("That doesn't look like a Google Place ID.");
  const res = await fetch(`${NEW}/places/${encodeURIComponent(id)}`, {
    headers: { "X-Goog-Api-Key": await key(clientId), "X-Goog-FieldMask": DETAIL_MASK }, cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) await googleError(res);
  const p = fromNew((await res.json()) as Record<string, unknown>);
  if (!p.cid) p.cid = await legacyCid(clientId, id).catch(() => null);
  return p;
}

export async function textSearch(clientId: string, query: string, near?: { lat: number; lng: number } | null): Promise<Place[]> {
  const body: Record<string, unknown> = { textQuery: query.trim().slice(0, 200), pageSize: 5 };
  if (near) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 5_000 } };
  const res = await fetch(`${NEW}/places:searchText`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Goog-Api-Key": await key(clientId), "X-Goog-FieldMask": DETAIL_MASK.split(",").map((f) => `places.${f}`).join(",") },
    body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) await googleError(res);
  const j = (await res.json()) as { places?: Record<string, unknown>[] };
  return (j.places ?? []).map(fromNew);
}

/** Places API (Legacy): the CID of a place (from its Maps url), which DataForSEO results carry. */
async function legacyCid(clientId: string, placeId: string): Promise<string | null> {
  const u = new URL(`${LEGACY}/details/json`);
  u.searchParams.set("place_id", placeId); u.searchParams.set("fields", "url"); u.searchParams.set("key", await key(clientId));
  const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const j = (await res.json().catch(() => null)) as { result?: { url?: string } } | null;
  return cidOf(j?.result?.url);
}

/** Places API (Legacy): a place by its CID (Places API (New) can't look one up). */
async function legacyByCid(clientId: string, cid: string): Promise<Place | null> {
  const u = new URL(`${LEGACY}/details/json`);
  u.searchParams.set("cid", cid); u.searchParams.set("fields", "place_id,name,formatted_address,geometry,url,types,formatted_phone_number,website,rating,user_ratings_total");
  u.searchParams.set("key", await key(clientId));
  const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const j = (await res.json().catch(() => null)) as { status?: string; error_message?: string; result?: Record<string, unknown> } | null;
  if (!j || j.status !== "OK" || !j.result) {
    if (j?.status === "REQUEST_DENIED") throw new PlacesError(`Google refused the request: ${j.error_message ?? ""} Enable Places API (Legacy) for the key to read links with a CID.`);
    return null;
  }
  const r = j.result as { place_id?: string; name?: string; formatted_address?: string; geometry?: { location?: { lat: number; lng: number } }; url?: string; types?: string[]; formatted_phone_number?: string; website?: string; rating?: number; user_ratings_total?: number };
  if (r.place_id) { try { return await placeDetails(clientId, r.place_id); } catch { /* keep the legacy answer */ } }
  return {
    name: r.name ?? "", address: r.formatted_address ?? null, placeId: r.place_id ?? null, cid, lat: Number(r.geometry?.location?.lat), lng: Number(r.geometry?.location?.lng),
    category: r.types?.[0]?.replace(/_/g, " ") ?? null, mapsUrl: r.url ?? null, phone: r.formatted_phone_number ?? null, website: r.website ?? null,
    rating: r.rating ?? null, reviews: r.user_ratings_total ?? null,
  };
}

const ALLOWED_HOSTS = /^(?:www\.)?(?:google\.[a-z.]+|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl|g\.page|g\.co)$/i;

/** Follows a Google Maps share link (maps.app.goo.gl, goo.gl/maps, g.page) to the full url, Google hosts only. */
async function expand(url: string): Promise<string> {
  let cur = url;
  for (let i = 0; i < 6; i++) {
    const u = new URL(cur);
    if (u.protocol !== "https:" || !ALLOWED_HOSTS.test(u.hostname)) throw new PlacesError("Paste a Google Maps link (google.com/maps, maps.app.goo.gl or g.page).");
    if (/^(?:www\.)?google\./i.test(u.hostname) && /\/maps/.test(u.pathname) || /[?&]cid=/.test(cur)) return cur;
    const res = await fetch(cur, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; SEO Insights)" } });
    const loc = res.headers.get("location");
    if (!loc) return cur;
    cur = new URL(loc, cur).toString();
  }
  return cur;
}

/** A business from a Google Maps link: by its CID or Place ID when the link has one, else by name near its coordinates. */
export async function resolveMapsUrl(clientId: string, raw: string): Promise<Place> {
  let url: string;
  try { url = await expand(new URL(raw.trim()).toString()); } catch (e) { if (e instanceof PlacesError) throw e; throw new PlacesError("That isn't a valid link."); }
  const dec = decodeURIComponent(url);
  const placeId = /query_place_id=([A-Za-z0-9_-]+)/.exec(dec)?.[1] ?? /place_id:([A-Za-z0-9_-]+)/.exec(dec)?.[1] ?? /!19s(ChIJ[A-Za-z0-9_-]+)/.exec(dec)?.[1];
  if (placeId) return placeDetails(clientId, placeId);
  // !1s0x<hex>:0x<hex>: the second number is the CID in hex
  const fid = /!1s0x[0-9a-f]+:0x([0-9a-f]+)/i.exec(dec)?.[1] ?? /[?&]ftid=0x[0-9a-f]+:0x([0-9a-f]+)/i.exec(dec)?.[1];
  const cid = /[?&]cid=(\d+)/.exec(dec)?.[1] ?? (fid ? BigInt(`0x${fid}`).toString() : null);
  if (cid) { const p = await legacyByCid(clientId, cid); if (p) return p; }
  const at = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(dec) ?? /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(dec);
  const name = /\/place\/([^/@]+)/.exec(dec)?.[1]?.replace(/\+/g, " ") ?? /[?&]q=([^&]+)/.exec(dec)?.[1]?.replace(/\+/g, " ");
  if (name) {
    const hits = await textSearch(clientId, name, at ? { lat: Number(at[1]), lng: Number(at[2]) } : null);
    if (hits[0]) return hits[0];
  }
  throw new PlacesError("Couldn't find a business in that link. Open the business on Google Maps, click Share and copy the link.");
}
