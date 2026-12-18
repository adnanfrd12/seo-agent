import { ortContext, loadKeywordRows } from "@/lib/ort/data";
import { trackerPairs } from "@/lib/ort/runs";
import { siteKind } from "@/lib/ort/sites";
import { rateCompetitors } from "@/lib/ort/comp-score";
import { CompetitorsClient, type CompStat, type CompKw, type OtherSite } from "./competitors-client";

const COLOURS = ["#e11d48", "#0ea5e9", "#f59e0b", "#7c3aed", "#10b981", "#db2777", "#0d9488", "#ea580c", "#2563eb", "#65a30d"];

/** Competitors (brief 8.2): read only from results pages that were already paid for, so this view never costs anything. */
export async function CompetitorsView({ trackerId }: { trackerId: string }) {
  const ctx = await ortContext();
  if (!ctx) return null;
  const { data: t } = await ctx.admin.from("ort_trackers").select("*").eq("id", trackerId).maybeSingle();
  if (!t) return null;
  const pair = trackerPairs(t)[0];
  const { data: comps } = await ctx.admin.from("ort_competitors").select("id, domain, colour_index, status").eq("tracker_id", trackerId);
  const tracked = (comps ?? []).filter((c) => c.status === "tracked"), ignored = new Set((comps ?? []).filter((c) => c.status === "ignored").map((c) => c.domain as string));
  const rows = (await loadKeywordRows(ctx, t, 7)).filter((r) => r.selfTracked && !r.paused);
  // eslint-disable-next-line react-hooks/purity
  const since = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const { data: oc } = await ctx.admin.from("ort_official_checks").select("id, keyword_id, day").eq("tracker_id", trackerId).eq("engine", pair.engine).eq("device", pair.device).gte("day", since).order("day", { ascending: false }).limit(60000);
  const latest = new Map<string, string>();
  for (const c of oc ?? []) if (!latest.has(c.keyword_id as string)) latest.set(c.keyword_id as string, c.id as string);
  const ids = [...latest.values()];
  const pos = new Map<string, Map<string, number | null>>();   // keyword -> competitor -> position
  const byCheck = new Map([...latest.entries()].map(([k, c]) => [c, k]));
  for (let i = 0; i < ids.length && tracked.length; i += 400) {
    const { data } = await ctx.admin.from("ort_competitor_positions").select("check_id, competitor_id, position").in("check_id", ids.slice(i, i + 400)).in("competitor_id", tracked.map((c) => c.id as string));
    for (const p of data ?? []) { const k = byCheck.get(p.check_id as string); if (!k) continue; (pos.get(k) ?? pos.set(k, new Map()).get(k)!).set(p.competitor_id as string, p.position as number | null); }
  }
  const mine = new Map(rows.map((r) => [r.id, r.series[0]?.pos ?? null]));
  const stat = (id: string, domain: string, colour: string, you: boolean): CompStat => {
    let found = 0, top3 = 0, top10 = 0, sum = 0, above = 0, below = 0, total = 0;
    for (const r of rows) {
      const m = mine.get(r.id) ?? null, c = you ? m : pos.get(r.id)?.get(id) ?? null;
      if (!r.series[0]?.at) continue;
      total++;
      if (c != null) { found++; sum += c; if (c <= 3) top3++; if (c <= 10) top10++; }
      if (!you) { if (c != null && (m == null || c < m)) above++; if (m != null && (c == null || m < c)) below++; }
    }
    return { id, domain, colour, you, found, total, top3, top10, avg: found ? Math.round((sum / found) * 10) / 10 : null, above, below };
  };
  const stats = [stat("you", t.domain, "#4f46e5", true), ...tracked.map((c) => stat(c.id as string, c.domain as string, COLOURS[(c.colour_index as number) % COLOURS.length], false))];
  const kw: CompKw[] = rows.filter((r) => r.series[0]?.at).map((r) => ({ id: r.id, keyword: r.keyword, volume: r.volume, you: mine.get(r.id) ?? null, comps: Object.fromEntries(tracked.map((c) => [c.id as string, pos.get(r.id)?.get(c.id as string) ?? null])) }));
  const { data: other } = await ctx.admin.rpc("ort_other_sites", { p_tracker: trackerId, p_engine: pair.engine, p_device: pair.device });
  const trackedSet = new Set(tracked.map((c) => c.domain as string));
  // the competitors chosen in Competitor Intelligence always show, starred first when they rank on your keywords
  const { data: target } = await ctx.admin.from("research_targets").select("competitors, competitors_excluded").eq("client_id", t.client_id).maybeSingle();
  const clean = (d: string) => d.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const mains = new Set(((target?.competitors ?? []) as string[]).map(clean).filter((d) => d && d !== clean(t.domain)));
  const listed = ((other ?? []) as { domain: string; keywords: number; avg_position: number }[]).filter((s) => !trackedSet.has(s.domain) && s.domain !== t.domain).slice(0, 200)
    .map((s) => ({ domain: s.domain, kind: siteKind(s.domain), keywords: Number(s.keywords), avg: s.avg_position != null ? Number(s.avg_position) : null, main: mains.has(clean(s.domain)) }));
  for (const d of mains) if (!trackedSet.has(d) && !listed.some((s) => clean(s.domain) === d)) listed.push({ domain: d, kind: siteKind(d), keywords: 0, avg: null, main: true });
  const rating = rateCompetitors(listed, 7);
  const sites: OtherSite[] = listed.map((s) => ({ ...s, ignored: ignored.has(s.domain), ...rating.get(s.domain)! })).sort((x, y) => y.score - x.score || y.keywords - x.keywords);
  return <CompetitorsClient trackerId={trackerId} depth={t.depth} stats={stats} kw={kw} comps={tracked.map((c) => ({ id: c.id as string, domain: c.domain as string, colour: COLOURS[(c.colour_index as number) % COLOURS.length] }))} sites={sites} canEdit={ctx.canEdit} max={10} />;
}
