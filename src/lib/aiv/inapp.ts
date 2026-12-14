import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface InAppData {
  forms: { question: string; options: string[]; preselected: string | null; count: number }[];
  shopping: { title: string | null; merchant: string | null; price: string | null; kind: "item" | "ad"; position: number | null; count: number }[];
  places: { name: string; position: number | null; rating: number | null; reviews: number | null; isOwn: boolean; count: number }[];
}

/** What the app captures recorded for this brand's runs in the window. Empty lists mean no capture, never zeros. */
export async function loadInApp(admin: SupabaseClient, clientId: string, brandId: string, days: number): Promise<InAppData> {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data: runs } = await admin.from("aiv_runs").select("id").eq("brand_id", brandId).gte("run_at", since).limit(20000);
  const ids = (runs ?? []).map((r) => r.id as string);
  if (!ids.length) return { forms: [], shopping: [], places: [] };
  const pick = async <T,>(table: string, cols: string) => {
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += 250) {
      const { data, error } = await admin.from(table).select(cols).eq("client_id", clientId).in("run_id", ids.slice(i, i + 250)).limit(5000);
      if (error) return out;
      out.push(...((data ?? []) as T[]));
    }
    return out;
  };
  const [f, s, p] = await Promise.all([
    pick<{ question: string; options: unknown; preselected: string | null }>("aiv_run_forms", "question, options, preselected"),
    pick<{ kind: "item" | "ad"; title: string | null; merchant_domain: string | null; price: string | null; position: number | null }>("aiv_run_shopping", "kind, title, merchant_domain, price, position"),
    pick<{ place_name: string; position: number | null; rating: number | null; reviews: number | null; is_own: boolean }>("aiv_run_places", "place_name, position, rating, reviews, is_own"),
  ]);
  const group = <T, K>(rows: T[], key: (r: T) => string, make: (r: T) => K) => {
    const m = new Map<string, K & { count: number }>();
    for (const r of rows) { const k = key(r); const e = m.get(k); if (e) e.count++; else m.set(k, { ...make(r), count: 1 }); }
    return [...m.values()].sort((a, b) => b.count - a.count);
  };
  return {
    forms: group(f, (r) => r.question.toLowerCase(), (r) => ({ question: r.question, options: Array.isArray(r.options) ? (r.options as string[]) : [], preselected: r.preselected })),
    shopping: group(s, (r) => `${r.kind}|${r.title}|${r.merchant_domain}`, (r) => ({ title: r.title, merchant: r.merchant_domain, price: r.price, kind: r.kind, position: r.position })),
    places: group(p, (r) => r.place_name.toLowerCase(), (r) => ({ name: r.place_name, position: r.position, rating: r.rating == null ? null : Number(r.rating), reviews: r.reviews, isOwn: r.is_own })),
  };
}
