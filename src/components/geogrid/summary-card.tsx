import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowRight, Grid3x3 } from "lucide-react";
import { loadScans } from "@/lib/geogrid/run";
import { MapGrid } from "./map-grid";
import { SourceNote } from "@/components/dashboard/source";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Business Profile tab: the latest geo-grid scan of each keyword (up to 3), linking to the Geo-Grid Scans tab. */
export async function GeoGridSummary({ supabase, clientId, pending }: { supabase: SupabaseClient; clientId: string; pending?: ReturnType<typeof loadScans> }) {
  // the page may start the read early (pending), in parallel with its headline numbers
  const { scans } = await (pending ?? loadScans(supabase, clientId)).catch(() => ({ scans: [] }));
  const latest = new Map<string, (typeof scans)[number]>();
  for (const s of scans) if (s.isSelf && !latest.has(s.keyword.toLowerCase())) latest.set(s.keyword.toLowerCase(), s);
  const list = [...latest.values()].slice(0, 3);
  return (
    <section className="mt-6 rounded-[10px] border border-border bg-surface p-4" aria-labelledby="gg-h">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="gg-h" className="flex items-center gap-2 text-base font-semibold"><Grid3x3 className="size-4 text-accent" aria-hidden /> Geo-Grid Scans</h2>
        <Link href="/geo-grid" className="inline-flex items-center gap-1 text-[13px] font-medium text-secondary hover:text-foreground">Open Geo-Grid Scans <ArrowRight className="size-3.5" aria-hidden /></Link>
      </div>
      {list.length === 0 ? <p className="text-sm text-muted">No scans yet. Pull a scan, compare scans and set up a monthly re-scan on the Geo-Grid Scans tab.</p> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((s) => (
            <Link key={s.id} href="/geo-grid" className="flex items-center gap-3 rounded-lg border border-hairline p-2.5 hover:bg-surface-muted">
              <MapGrid ranks={s.ranks} center={s.center} radiusMiles={s.radiusMiles} labels={false} className="w-24 shrink-0" />
              <div className="min-w-0 text-sm">
                <p className="truncate font-semibold" title={s.keyword}>{s.keyword}</p>
                <p className="text-xs text-muted">{day(s.scannedAt)} · {s.size}×{s.size}</p>
                <p className="mt-1 font-mono text-sm font-semibold text-accent">AGR {s.agr?.toFixed(2) ?? "—"}</p>
                <p className="text-xs text-muted">Top-3 at {s.solv?.toFixed(0) ?? "—"}% of points</p>
              </div>
            </Link>
          ))}
        </div>
      )}
      {/* each scan names the provider that ran it: this dashboard's own scans use DataForSEO, the others come from Local Brand Manager */}
      <SourceNote src={list.length ? [...new Set(list.map((s) => (s.source === "lbm" ? "lbm" : "dfs")))] : false} />
    </section>
  );
}
