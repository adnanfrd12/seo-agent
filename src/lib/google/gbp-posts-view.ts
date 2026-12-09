import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Business Profile posts for the dashboard: everything the v4 localPosts API returns (stored in gbp_posts, raw
 * included), else DataForSEO's public copy. Google has no per-post views or clicks (see src/lib/google/gbp.ts), so
 * the post pages show the profile's numbers around the post date instead.
 */
export interface GbpMedia { format: string | null; url: string | null; thumbnail: string | null }
export interface GbpPostFull {
  id: string; resourceId: string | null; remoteId: string | null; summary: string | null; topic: string | null; state: string | null;
  language: string | null; ctaType: string | null; ctaUrl: string | null; searchUrl: string | null; media: GbpMedia[];
  event: Record<string, unknown> | null; offer: Record<string, unknown> | null; metrics: Record<string, number> | null;
  postedAt: string | null; updatedAt: string | null; alertType: string | null; source: "google" | "dataforseo";
}

// only the one field of raw the dashboard shows (raw is most of the row)
const COLS = "id, resource_id, remote_id, summary, topic_type, state, language_code, cta_type, cta_url, search_url, media, event, offer, metrics, posted_at, post_updated_at, alert_type:raw->>alertType";
type DbPost = {
  id: string; resource_id: string; remote_id: string; summary: string | null; topic_type: string | null; state: string | null; language_code: string | null;
  cta_type: string | null; cta_url: string | null; search_url: string | null; media: GbpMedia[] | null; event: Record<string, unknown> | null;
  offer: Record<string, unknown> | null; metrics: Record<string, number> | null; posted_at: string | null; post_updated_at: string | null; alert_type: string | null;
};
type DfsPost = { date: string | null; type: string; text: string; image: string | null; cta: string | null; url: string | null; googleUrl: string | null };

const fromDb = (p: DbPost): GbpPostFull => ({
  id: p.id, resourceId: p.resource_id, remoteId: p.remote_id, summary: p.summary, topic: p.topic_type, state: p.state, language: p.language_code,
  ctaType: p.cta_type, ctaUrl: p.cta_url, searchUrl: p.search_url, media: Array.isArray(p.media) ? p.media : [], event: p.event, offer: p.offer,
  metrics: p.metrics && Object.keys(p.metrics).length ? p.metrics : null, postedAt: p.posted_at, updatedAt: p.post_updated_at,
  alertType: p.alert_type || null, source: "google",
});
const fromDfs = (p: DfsPost, i: number): GbpPostFull => ({
  id: `dfs-${i}`, resourceId: null, remoteId: null, summary: p.text, topic: p.type === "Offer" ? "OFFER" : p.type === "Event" ? "EVENT" : "STANDARD", state: null,
  language: null, ctaType: p.cta, ctaUrl: p.url, searchUrl: p.googleUrl, media: p.image ? [{ format: "PHOTO", url: p.image, thumbnail: null }] : [],
  event: null, offer: null, metrics: null, postedAt: p.date, updatedAt: null, alertType: null, source: "dataforseo",
});

/** All posts of these locations, newest first; DataForSEO's public copy when Google returned none. */
export async function loadGbpPosts(supabase: SupabaseClient, clientId: string, resourceIds: string[] | null): Promise<{ posts: GbpPostFull[]; source: string }> {
  let q = supabase.from("gbp_posts").select(COLS).eq("client_id", clientId);
  if (resourceIds) q = q.in("resource_id", resourceIds);
  const [ps, dfs] = await Promise.all([
    q.order("posted_at", { ascending: false, nullsFirst: false }).limit(1000),
    supabase.from("dfs_cache").select("data").eq("client_id", clientId).eq("endpoint", "gbp_posts").eq("params_hash", "self").maybeSingle(),
  ]);
  const posts = (ps.error ? [] : (ps.data ?? []) as DbPost[]).map(fromDb);
  if (posts.length) return { posts, source: "Google Business Profile API" };
  const d = dfs.data?.data as { posts?: DfsPost[] } | null;
  return { posts: (d?.posts ?? []).map(fromDfs), source: "public listing (DataForSEO)" };
}

/** One post by id (a gbp_posts id, or "dfs-<n>" for DataForSEO's copy). */
export async function loadGbpPost(supabase: SupabaseClient, clientId: string, id: string): Promise<GbpPostFull | null> {
  if (id.startsWith("dfs-")) {
    const { posts } = await loadGbpPosts(supabase, clientId, null);
    return posts.find((p) => p.id === id) ?? null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await supabase.from("gbp_posts").select(COLS).eq("client_id", clientId).eq("id", id).maybeSingle();
  return data ? fromDb(data as DbPost) : null;
}

/* ------------------------------------------------------------------ display helpers */
export const safeUrl = (u: string | null | undefined) => (u && /^https:\/\//.test(u) ? u : null);
export const nice = (s: string | null | undefined) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : null);
export const postImage = (p: GbpPostFull) => safeUrl(p.media[0]?.url) ?? safeUrl(p.media[0]?.thumbnail);

/** A short title: the event title, else the first line / sentence of the text. */
export function postTitle(p: GbpPostFull): string {
  const ev = typeof p.event?.title === "string" ? p.event.title : null;
  if (ev) return ev;
  const first = (p.summary ?? "").split(/\n|(?<=[.!?])\s/)[0]?.trim() ?? "";
  return first ? (first.length > 90 ? `${first.slice(0, 87)}…` : first) : `${nice(p.topic) ?? "Post"}${p.postedAt ? ` · ${p.postedAt.slice(0, 10)}` : ""}`;
}

type GDate = { year?: number; month?: number; day?: number };
const gdate = (d: unknown) => {
  const x = d as GDate | undefined;
  return x?.year && x.month && x.day ? `${x.year}-${String(x.month).padStart(2, "0")}-${String(x.day).padStart(2, "0")}` : null;
};
/** "2026-11-01 → 2026-11-30" from an event / offer schedule */
export function schedule(ev: Record<string, unknown> | null): string | null {
  const s = ev?.schedule as { startDate?: unknown; endDate?: unknown } | undefined;
  const a = gdate(s?.startDate), b = gdate(s?.endDate);
  return a || b ? [a, b].filter(Boolean).join(" → ") : null;
}

/* ------------------------------------------------------------------ area and links (from the client's blog posts) */
export interface AreaIndex {
  /** name -> kind, from the neighbourhoods, cities, ZIPs, landmarks and road crossings of the blog posts */
  names: { name: string; kind: "neighbourhood" | "city" | "zip" | "landmark" | "crossing" }[];
  /** blog post path -> id, title and area */
  blog: Map<string, { id: string; title: string; neighborhood: string | null; city: string | null; zip: string | null; landmarks: string[]; crossings: string[] }>;
  host: string | null;
}
const pathOf = (u: string) => { try { return new URL(u).pathname.replace(/\/+$/, "") || "/"; } catch { return null; } };

export async function loadAreaIndex(supabase: SupabaseClient, clientId: string, hostIn: string | null | PromiseLike<string | null>): Promise<AreaIndex> {
  // the site's domain may still be being looked up: the blog posts are read meanwhile
  const [{ data }, host] = await Promise.all([supabase.from("blog_posts").select("id, url, title, geo").eq("client_id", clientId).limit(2000), hostIn]);
  const seen = new Map<string, AreaIndex["names"][number]>();
  const blog: AreaIndex["blog"] = new Map();
  const add = (name: unknown, kind: AreaIndex["names"][number]["kind"]) => {
    if (typeof name !== "string" || name.trim().length < 3) return;
    const k = name.trim().toLowerCase();
    if (!seen.has(k)) seen.set(k, { name: name.trim(), kind });
  };
  for (const p of (data ?? []) as { id: string; url: string; title: string; geo: Record<string, unknown> | null }[]) {
    const g = p.geo ?? {};
    const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    add(g.neighborhood, "neighbourhood"); arr(g.neighborhoods).forEach((x) => add(x, "neighbourhood"));
    add(g.city, "city"); add(g.zip, "zip"); arr(g.zip_codes).forEach((x) => add(x, "zip"));
    arr(g.landmarks).forEach((x) => add(x, "landmark")); arr(g.road_crossings).forEach((x) => add(x, "crossing"));
    const path = pathOf(p.url);
    if (path) blog.set(path, {
      id: p.id, title: p.title, neighborhood: (g.neighborhood as string) ?? null, city: (g.city as string) ?? null, zip: (g.zip as string) ?? null,
      landmarks: arr(g.landmarks), crossings: arr(g.road_crossings),
    });
  }
  return { names: [...seen.values()], blog, host: host?.replace(/^www\./, "") ?? null };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The area a post targets: names from the blog posts found in its text, plus the area of the blog post it links to. */
export function postArea(p: GbpPostFull, idx: AreaIndex) {
  const text = ` ${(p.summary ?? "").toLowerCase()} `;
  const found = idx.names.filter((n) => new RegExp(`(^|[^a-z0-9])${esc(n.name.toLowerCase())}([^a-z0-9]|$)`).test(text));
  const pick = (k: AreaIndex["names"][number]["kind"]) => [...new Set(found.filter((n) => n.kind === k).map((n) => n.name))];
  const link = linkTarget(p.ctaUrl, idx);
  const b = link?.blog;
  const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))];
  return {
    neighbourhoods: uniq([...pick("neighbourhood"), b?.neighborhood]),
    cities: uniq([...pick("city"), b?.city]),
    zips: uniq([...pick("zip"), b?.zip, ...(text.match(/\b\d{5}\b/g) ?? [])]),
    landmarks: uniq([...pick("landmark"), ...(b?.landmarks ?? [])]),
    crossings: uniq([...pick("crossing"), ...(b?.crossings ?? [])]),
    link,
  };
}

/** Where the post's button goes: one of the client's blog posts, another page of the site, or another site. */
export function linkTarget(url: string | null, idx: AreaIndex) {
  if (!url) return null;
  let host = "", path = "";
  try { const u = new URL(url); host = u.hostname.replace(/^www\./, ""); path = u.pathname.replace(/\/+$/, "") || "/"; } catch { return { kind: "other" as const, label: url, href: null, blog: null, path: null }; }
  const own = Boolean(idx.host && (host === idx.host || host.endsWith(`.${idx.host}`)));
  const blog = own ? idx.blog.get(path) ?? null : null;
  if (blog) return { kind: "blog" as const, label: `Blog post: ${blog.title}`, href: `/blog/${blog.id}`, blog, path };
  if (own) return { kind: "site" as const, label: path === "/" ? "Home page" : path, href: url, blog: null, path };
  return { kind: "other" as const, label: host, href: url, blog: null, path: null };
}
