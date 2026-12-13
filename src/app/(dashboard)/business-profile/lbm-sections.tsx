import Link from "next/link";
import { GeoCards, type GeoCard } from "./geo-cards";
import { GeoHistory, type GeoHistoryRow } from "./geo-history";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fmtInt } from "@/lib/analytics/format";
import { SourceNote } from "@/components/dashboard/source";

type Geogrid = {
  id: string; search_term: string; scanned_at: string | null; state: string | null; agr: number | null; atgr: number | null; solv: number | null;
  grid_size: number | null; point_distance: number | null; distance_measure: string | null; ranks: (number | string)[][] | null;
  image_url: string | null; public_url: string | null;
};
type Resource = { id: string; display_name: string | null; metadata: Record<string, unknown> | null };
type Config = {
  id: string; period: string | null; month_day: number | null; hour: number | null; time_zone: string | null; scheduled_at: string | null;
  search_terms: { id: string; active: boolean; text: string; geogrids_count: number | null; processed_at: string | null }[];
};

const card = "rounded-[10px] border border-border bg-surface p-4";
const num = (v: unknown) => (v == null ? null : Number(v));
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "—");
/** LBM reports SoLV as a fraction (0.93 = 93%). */
const solvPct = (v: unknown) => (v == null ? "—" : `${(Number(v) * 100).toFixed(0)}%`);
const safeUrl = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : null);

/**
 * What only Local Brand Manager provides: geogrid local-rank scans and their schedule, legacy insights and LBM
 * report links. (Reviews, keywords and business information are shown from one source per location in gbp-sections.)
 */
/**
 * The reads behind LbmSections, startable early by the page (see GbpSections). The scan history comes without the
 * per-point ranks (they were most of the data), plus the ranks of the latest scan of each term, the grids that are
 * drawn: in one call to get_lbm_geogrids (migration 20261209000046), or, until that is applied, in two reads.
 */
export async function loadLbmData(supabase: SupabaseClient, resourceIds: string[]) {
  if (resourceIds.length === 0) return null;
  const [one, res] = await Promise.all([
    supabase.rpc("get_lbm_geogrids", { p_resource_ids: resourceIds }),
    supabase.from("integration_resources").select("id, display_name, metadata").in("id", resourceIds),
  ]);
  const resources = (res.data ?? []) as Resource[];
  let grids: Geogrid[];
  let ranks: Map<string, Geogrid["ranks"]>;
  if (!one.error && one.data) {
    const d = one.data as { grids: Omit<Geogrid, "ranks">[]; ranks: Record<string, Geogrid["ranks"]> };
    grids = (d.grids ?? []).map((g) => ({ ...g, ranks: null }));
    ranks = new Map(Object.entries(d.ranks ?? {}));
  } else {
    const gg = await supabase.from("gbp_geogrids").select("id, search_term, scanned_at, state, agr, atgr, solv, grid_size, point_distance, distance_measure, image_url, public_url")
      .in("resource_id", resourceIds).order("scanned_at", { ascending: false }).limit(5000);
    // tables missing (migration not applied) => render nothing rather than break the page
    grids = (gg.error ? [] : gg.data ?? []).map((g) => ({ ...g, ranks: null })) as Geogrid[];
    ranks = new Map();
  }
  const latestByTerm = new Map<string, Geogrid>();
  for (const g of grids) if (g.state !== "error" && !latestByTerm.has(g.search_term)) latestByTerm.set(g.search_term, g);
  const missing = [...latestByTerm.values()].filter((g) => !ranks.has(g.id)).map((g) => g.id);
  if (missing.length) {
    const { data } = await supabase.from("gbp_geogrids").select("id, ranks").in("id", missing);
    for (const r of data ?? []) ranks.set(r.id as string, r.ranks as Geogrid["ranks"]);
  }
  for (const g of latestByTerm.values()) g.ranks = ranks.get(g.id) ?? null;
  return { grids, latestByTerm, resources };
}

export async function LbmSections({ supabase, resourceIds, pending }: {
  supabase: SupabaseClient; resourceIds: string[]; pending?: ReturnType<typeof loadLbmData>;
}) {
  const loaded = await (pending ?? loadLbmData(supabase, resourceIds));
  if (!loaded) return null;
  const { grids, latestByTerm, resources } = loaded;

  /* ------------------------------------------------------------ geogrids */
  const historyByTerm = new Map<string, Geogrid[]>();
  for (const g of grids) historyByTerm.set(g.search_term, [...(historyByTerm.get(g.search_term) ?? []), g]);

  const bySolv = [...latestByTerm.values()].sort((a, b) => (num(b.solv) ?? -1) - (num(a.solv) ?? -1));

  return (
    <div className="mt-8 space-y-6">
      {/* Local rankings */}
      <section className={card} aria-labelledby="geo-h">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="geo-h" className="text-base font-semibold">Local rankings (geogrid)</h2>
          <span className="text-xs text-muted">Google Maps rank at each grid point · source: Local Brand Manager · <Link href="/rank-tracker" className="font-medium text-secondary underline-offset-2 hover:underline">open GMB Rank Tracker →</Link></span>
        </div>
        {latestByTerm.size === 0 ? <p className="text-sm text-muted">No geogrid scans stored yet.</p> : (
          <>
            <p className="mb-3 text-xs text-muted" title="AGR = average rank where the business appears · ATGR = average rank over all points (not found counts as 21) · SoLV = share of points in the top 3. Lower AGR/ATGR and higher SoLV are better.">
              AGR: average rank where you appear · ATGR: average over all points · SoLV: share of points in the top 3
            </p>
            <GeoCards initial={9} cards={[...latestByTerm.values()].map((g): GeoCard => {
              const hist = historyByTerm.get(g.search_term) ?? [];
              const prev = hist.find((h) => h.id !== g.id && h.state !== "error");
              return {
                id: g.id, term: g.search_term, ranks: g.ranks && g.ranks.length > 0 ? g.ranks : null, publicUrl: safeUrl(g.public_url), imageUrl: safeUrl(g.image_url),
                meta: `Scanned ${day(g.scanned_at)}${g.grid_size ? ` · ${g.grid_size}×${g.grid_size} grid, ${g.point_distance} ${g.distance_measure ?? ""} apart` : ""}`,
                stats: ([["AGR", g.agr, prev?.agr, false], ["ATGR", g.atgr, prev?.atgr, false], ["SoLV", g.solv, prev?.solv, true]] as const).map(([k, v, p, higher]) => {
                  const cur = num(v), before = num(p);
                  const better = cur != null && before != null && cur !== before ? (higher ? cur > before : cur < before) : null;
                  const f = (n: number) => (k === "SoLV" ? solvPct(n) : n.toFixed(1));
                  return { k, v: cur == null ? "—" : f(cur), delta: better == null ? null : { better, before: f(before!) } };
                }),
              };
            })} closer={
              <article className="flex flex-col rounded-lg border border-border p-3">
                <h3 className="font-semibold">Share of local voice by term</h3>
                <p className="text-xs text-muted">Latest scan per term, best first · {fmtInt(latestByTerm.size)} terms</p>
                <div className="relative mt-3 min-h-60 flex-1">
                  <ul className="absolute inset-0 space-y-2 overflow-y-auto pr-1 text-[13px]">
                    {bySolv.map((g) => (
                      <li key={g.id} title={`${g.search_term}: SoLV ${solvPct(g.solv)}, ATGR ${num(g.atgr)?.toFixed(1) ?? "—"}`}>
                        <div className="flex justify-between gap-3"><span className="truncate">{g.search_term}</span><span className="shrink-0 tabular-nums">{solvPct(g.solv)}</span></div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-muted" aria-hidden><div className="h-full rounded-full bg-series" style={{ width: `${Math.max(0, Math.min(100, (num(g.solv) ?? 0) * 100))}%` }} /></div>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            } />
            <GeoHistory rows={grids.map((g): GeoHistoryRow => [g.id, g.search_term, day(g.scanned_at), num(g.agr)?.toFixed(1) ?? "—", num(g.atgr)?.toFixed(1) ?? "—", solvPct(g.solv), safeUrl(g.public_url), g.state === "error"])} />
          </>
        )}
        <SourceNote />
      </section>

      {/* Rank-tracking setup, legacy insights, reports (business information is in its own card) */}
      {resources.map((r) => {
        const md = r.metadata ?? {};
        const configs = (md.lbm_geogrid_configs ?? []) as Config[];
        const reports = (md.lbm_reports ?? []) as { name: string; created_at: string; periods: string[]; url: string }[];
        const legacy = (md.lbm_legacy_insights ?? []) as Record<string, unknown>[];
        if (!configs.length && !reports.length && !legacy.length) return null;
        return (
          <section key={r.id} className={card} aria-label={`${r.display_name} Local Brand Manager details`}>
            <h2 className="mb-3 text-base font-semibold">{r.display_name}: Local Brand Manager</h2>
            {legacy.length > 0 && (
              <div className="text-sm">
                <p className="mb-1 font-medium">Legacy Google insights (retired API)</p>
                <ul className="text-xs">{legacy.map((l, i) => <li key={i}>{String(l.timestamp)}: {Object.entries(l).filter(([k, v]) => k !== "timestamp" && v != null).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}</li>)}</ul>
              </div>
            )}
            {reports.length > 0 && (
              <div className="mt-6 text-sm">
                <p className="mb-1 font-medium">Local Brand Manager reports</p>
                <ul className="space-y-1">{reports.map((p, i) => (
                  <li key={i}>{safeUrl(p.url) ? <a href={safeUrl(p.url)!} target="_blank" rel="noopener noreferrer" className="text-foreground underline decoration-border-strong underline-offset-2 hover:decoration-foreground">{p.name}</a> : p.name}
                    <span className="text-xs text-muted"> · {p.periods.join(" vs ")} · {p.created_at}</span></li>
                ))}</ul>
              </div>
            )}
            {configs.length > 0 && (
              <div className="mt-6 text-sm">
                <p className="mb-1 font-medium">Rank-tracking schedule</p>
                {configs.map((c) => (
                  <div key={c.id} className="mb-2 rounded-lg bg-surface-muted p-2 text-xs">
                    <p>{c.period === "day_of_month" ? `Monthly on day ${c.month_day}` : c.period?.replace(/_/g, " ") ?? "Scheduled"}{c.hour != null ? ` at ${c.hour}:00` : ""} {c.time_zone ? `(${c.time_zone})` : ""} · next {c.scheduled_at ?? "—"}</p>
                    <p className="mt-1">Tracked terms: {c.search_terms.map((t) => `${t.text}${t.active ? "" : " (paused)"}${t.geogrids_count ? ` · ${t.geogrids_count} scans` : ""}`).join("; ")}</p>
                  </div>
                ))}
              </div>
            )}
            <SourceNote />
          </section>
        );
      })}
    </div>
  );
}
