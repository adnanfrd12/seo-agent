import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dfsGetAll } from "@/lib/dataforseo/client";

/** The places and languages DataForSEO supports (free lists), cached in ort_locations and ort_languages and refreshed weekly (brief section 4). */
export async function refreshPlaces(admin: SupabaseClient, clientId: string): Promise<{ places: number; languages: number }> {
  const [locs, langs] = await Promise.all([dfsGetAll(clientId, "/serp/google/locations"), dfsGetAll(clientId, "/serp/google/languages")]);
  const rows = locs.filter((l) => l.location_code && l.location_name).map((l) => ({
    location_code: Number(l.location_code), location_name: String(l.location_name), location_type: String(l.location_type ?? "City"),
    country_iso_code: (l.country_iso_code as string | null) ?? null, parent_code: l.location_code_parent == null ? null : Number(l.location_code_parent), fetched_at: new Date().toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await admin.from("ort_locations").upsert(rows.slice(i, i + 1000), { onConflict: "location_code" });
    if (error) throw new Error(`Couldn't store the places: ${error.message}`);
  }
  const lrows = langs.filter((l) => l.language_code).map((l) => ({ language_code: String(l.language_code), language_name: String(l.language_name ?? l.language_code), fetched_at: new Date().toISOString() }));
  if (lrows.length) await admin.from("ort_languages").upsert(lrows, { onConflict: "language_code" });
  return { places: rows.length, languages: lrows.length };
}

export const KIND_LABEL: Record<string, string> = { Country: "Country", Region: "State or province", State: "State or province", Province: "State or province", City: "City", "Postal Code": "Postal code", "Postal code": "Postal code" };
export const kindOf = (t: string) => KIND_LABEL[t] ?? t;
export const kindKey = (t: string): "country" | "state" | "city" | "postal" => (/^country$/i.test(t) ? "country" : /region|state|province/i.test(t) ? "state" : /postal/i.test(t) ? "postal" : "city");
