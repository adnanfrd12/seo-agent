import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { locationIdOf } from "./gbp-view";

/**
 * The Business Profile locations a user can open (every client of their organization, through RLS), one row per
 * location: a location tracked both through Local Brand Manager and the direct Google API is listed once. The
 * fields come from what the syncs stored (LBM's location record, else Google's), never invented.
 */
export type LocationRow = {
  id: string; clientId: string; clientName: string | null; name: string; address: string | null; city: string | null; state: string | null;
  category: string | null; categories: string[]; tags: string[]; accounts: string[]; enabled: boolean | null; verified: boolean | null;
  published: boolean | null; tracked: boolean; keywords: string[]; placeId: string | null; source: "lbm" | "google";
};

type Res = { id: string; client_id: string; external_id: string; display_name: string | null; is_selected: boolean; metadata: Record<string, unknown> | null };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : str((x as { name?: unknown })?.name))).filter((x): x is string => Boolean(x)) : []);

/** "18484 Clay Rd, Houston, TX 77084, USA" -> "TX" */
const stateOf = (address: string | null) => address?.match(/,\s*([A-Z]{2})\s+\d{5}(?:-\d{4})?\s*,/)?.[1] ?? null;

/** The rank-tracking keywords of a location (its Local Brand Manager geogrid configurations, active terms). */
export function trackedKeywords(md: Record<string, unknown>): string[] {
  const cfgs = (md.lbm_geogrid_configs ?? []) as { search_terms?: { text?: string; active?: boolean }[] }[];
  return [...new Set(cfgs.flatMap((c) => (c.search_terms ?? []).filter((t) => t.active !== false && t.text).map((t) => t.text!.trim())))];
}

export function locationRow(r: Res, clientName: string | null): LocationRow {
  const md = r.metadata ?? {};
  const l = (md.lbm_location ?? {}) as Record<string, unknown>;
  const g = (md.google_location ?? {}) as Record<string, unknown>;
  const states = strs(l.states);
  const cats = (g.categories ?? {}) as { primaryCategory?: { displayName?: string }; additionalCategories?: { displayName?: string }[] };
  const primary = str(l.primary_category) ?? cats.primaryCategory?.displayName ?? str(md.category);
  const extra = [...strs(l.additional_categories), ...(cats.additionalCategories ?? []).map((c) => c.displayName ?? "").filter(Boolean)];
  const address = str(l.address) ?? str(md.address);
  const meta = (g.metadata ?? {}) as { hasVoiceOfMerchant?: boolean };
  return {
    id: r.id, clientId: r.client_id, clientName, name: str(l.name) ?? str(g.title) ?? r.display_name ?? "Unnamed location", address,
    city: str(l.city), state: str(l.administrative_area) ?? stateOf(address),
    category: primary, categories: [...new Set([primary, ...extra].filter((c): c is string => Boolean(c)))],
    tags: strs(l.tags), accounts: strs(l.google_account_emails),
    enabled: typeof l.enabled === "boolean" ? l.enabled : null,
    verified: states.length ? states.includes("verified") : typeof meta.hasVoiceOfMerchant === "boolean" ? meta.hasVoiceOfMerchant : null,
    published: states.length ? states.includes("published") : null,
    tracked: r.is_selected, keywords: trackedKeywords(md), placeId: str(l.place_id) ?? str(md.place_id),
    source: md.source === "google" ? "google" : "lbm",
  };
}

/** Every location the user can see, one per (client, Google location id); the LBM record wins (it has more fields). */
export async function loadLocations(supabase: SupabaseClient): Promise<LocationRow[]> {
  const [res, cl] = await Promise.all([
    supabase.from("integration_resources").select("id, client_id, external_id, display_name, is_selected, metadata").eq("provider", "gbp").order("display_name").limit(5000),
    supabase.from("clients").select("id, name").limit(5000),
  ]);
  const names = new Map(((cl.data ?? []) as { id: string; name: string | null }[]).map((c) => [c.id, c.name]));
  const best = new Map<string, Res>();
  const tracked = new Set<string>();
  const score = (x: Res) => (x.metadata?.lbm_location ? 2 : 0) + (x.is_selected ? 1 : 0);
  for (const r of (res.data ?? []) as Res[]) {
    const key = `${r.client_id}:${locationIdOf(r.external_id)}`;
    if (r.is_selected) tracked.add(key);
    const cur = best.get(key);
    if (!cur || score(r) > score(cur)) best.set(key, r);
  }
  return [...best].map(([key, r]) => ({ ...locationRow(r, names.get(r.client_id) ?? null), tracked: tracked.has(key) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One location by resource id, with the ids of its twin resources (same client, same Google location id). */
export async function loadLocation(supabase: SupabaseClient, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await supabase.from("integration_resources").select("id, client_id, external_id, display_name, is_selected, metadata").eq("id", id).eq("provider", "gbp").maybeSingle();
  if (!data) return null;
  const r = data as Res;
  const locId = locationIdOf(r.external_id);
  const [{ data: twins }, { data: client }] = await Promise.all([
    supabase.from("integration_resources").select("id, client_id, external_id, display_name, is_selected, metadata").eq("client_id", r.client_id).eq("provider", "gbp"),
    supabase.from("clients").select("id, name, timezone").eq("id", r.client_id).maybeSingle(),
  ]);
  const same = ((twins ?? []) as Res[]).filter((t) => locationIdOf(t.external_id) === locId);
  // the record with the richest fields describes the location; the data comes from every twin that is tracked
  const lbm = same.find((t) => t.metadata?.lbm_location) ?? r;
  return {
    resource: r, row: locationRow(lbm, (client as { name?: string } | null)?.name ?? null), twins: same, locationId: locId,
    clientId: r.client_id, clientTimezone: (client as { timezone?: string | null } | null)?.timezone ?? null,
    lbm: (lbm.metadata?.lbm_location ?? null) as Record<string, unknown> | null, metadata: lbm.metadata ?? {},
  };
}
