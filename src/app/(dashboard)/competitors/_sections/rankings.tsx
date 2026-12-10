import { TabSet } from "@/components/competitors/tabs";
import { BarList, ColChart, LineChart } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { Suspense } from "react";
import { PageSection } from "@/components/dashboard/page-section";
import { SectionSkeleton } from "@/components/dashboard/section-skeleton";
import { SourceScope } from "@/components/dashboard/source";
import { memo } from "@/lib/memo";
import { getSession } from "@/lib/analytics/client-context";
import { loadRankingsReport, rankingInputs } from "@/lib/competitors/model";
import { loadCompetitorTarget, pickTracked } from "@/lib/dataforseo/competitors";
import { createClient } from "@/lib/supabase/server";
import { competitorsConfigured, RankingsRecommendations } from "../_cm/screen";

export default function CompetitorRankingsPage() {
  return (
    <PageSection id="rankings" title="Rankings" description="Where you and each competitor rank on your tracked keywords, in Google and in the Map pack.">
      <SourceScope src="dfs">
        <Suspense fallback={<SectionSkeleton label="Loading Rankings" blocks={2} height="h-96" className="mt-0" />}>
          <RankingsData />
        </Suspense>
      </SourceScope>
    </PageSection>
  );
}

async function RankingsData() {
  const { client, user } = await getSession();
  if (!client) return null;
  const supabase = await createClient();
  void rankingInputs(supabase, client.id).catch(() => undefined);
  const [target, configured] = await Promise.all([
    loadCompetitorTarget(supabase, client.id), competitorsConfigured(client.organizationId),
  ]);
  const tracked = target ? pickTracked(target) : [];
  if (!target || !tracked.length || !configured) return <p className="text-sm text-muted">No competitor data is available for this report.</p>;
  const m = await memo(
    `rankings-report|${user.id}|${client.id}|${JSON.stringify([target.domain, tracked])}`,
    60_000,
    () => loadRankingsReport(supabase, client.id, target, tracked),
  ).catch(() => null);
  if (!m) return <p role="alert" className="text-sm text-negative">Could not load rankings. Please refresh to try again.</p>;
  const S = m.sites, me = S[0], tk = m.tk;
  const lead = [...S.slice(1)].sort((a, b) => b.top3 - a.top3)[0];
  const local = tk.filter((t) => t.grp !== "Questions").length;
  const feats = new Map<string, number>(); for (const t of tk) for (const f of t.feats) feats.set(f, (feats.get(f) ?? 0) + 1);
  const table = (org: boolean) => {
    const cols: Col[] = [{ k: "kw", label: "Keyword", wrap: true }, { k: "grp", label: "Group" }, { k: "vol", label: "Volume", num: true },
      ...S.map((s, i) => ({ k: `p${i}`, label: s.short, num: true, kind: "rank" as const })),
      ...(org ? [{ k: "best", label: "Best competitor" }, { k: "featsT", label: "Google also shows", wrap: true }] : [{ k: "packWin", label: "Map pack #1" }])];
    const rows = tk.map((t) => ({ kw: t.kw, grp: t.grp, vol: t.vol, best: t.best, featsT: t.feats.join(", "), packWin: t.packWin, status: t.status, lead: t.lead, ...Object.fromEntries(S.map((_, i) => [`p${i}`, (org ? t.pos[i] : t.pack[i]) ?? 999])) }));
    return <Table cols={cols} rows={rows} limit={40} facets={[{ k: "grp", label: "Group" }, { k: "status", label: "Your position" }, { k: "lead", label: "Who leads" }]} />;
  };
  return (
    <>
      <Kpis>
        <Kpi label="Tracked keywords" tech="rank_keywords" value={String(tk.length)} note={`checked for ${me.name}'s market`} />
        <Kpi label="Your average position" kind="calc" tech="mean(position) where ranked" value={me.avgPos == null ? "–" : String(me.avgPos)} cur={m.wAvg[0].at(-1) ?? null} prev={m.wAvg[0].find((v) => v != null) ?? null} invert note={`first week shown: ${fmt("dec1", m.wAvg[0].find((v) => v != null) ?? null)}`} />
        <Kpi label="Your top-3 rankings" value={String(me.top3)} note={lead ? `leader: ${lead.top3} (${lead.short})` : undefined} />
        <Kpi label="Map pack #1" tech="local_pack position 1" value={String(me.pack1)} note={`of ${local} local keywords`} />
        <Kpi label="Share of voice" kind="est" tech="Σ vol×CTR(pos) ÷ Σ vol×CTR(1)" value={fmt("pct", me.sov)} cur={m.wSov[0].at(-1) ?? null} prev={m.wSov[0][0] ?? null} />
      </Kpis>
      <Band title="Charts" />
      <Grid>
        <Card title="Average position, last 12 weeks" tech="SERP API google/organic · mean position" sub="Lower is better. You: top 100; competitors: where they're in the stored top 10" span={8}>
          <LineChart id="cm-avgpos" labels={m.weeks} series={S.map((s, i) => ({ name: s.name, values: m.wAvg[i], color: s.color }))} f="dec1" invert />
        </Card>
        <Card title="Map pack wins" tech="SERP API · local_pack" sub="Times each business shows in Google's Maps 3-pack" span={4}>
          <ColChart id="cm-pack" labels={S.map((s) => s.short)} series={[{ name: "#1 in the Map pack", values: S.map((s) => s.pack1), color: C[2] }, { name: "#2 or #3", values: S.map((s) => s.pack23), color: C[0] }]} f="int" />
        </Card>
        <Card title="Rankings by site" tech="positions 1-3 · 4-10 · 11-20" sub="Tracked keywords in each band" span={6}>
          <ColChart id="cm-bands" labels={S.map((s) => s.short)} series={[{ name: "Top 3", values: S.map((s) => s.top3), color: C[2] }, { name: "4–10", values: S.map((s) => s.top10), color: C[0] }, { name: "11–20", values: S.map((s) => s.top20), color: C[3] }]} f="int" />
        </Card>
        <Card title="Share of voice, last 12 weeks" kind="est" tech="volume × CTR for each position" sub="Share of estimated clicks on the tracked keywords" span={6}>
          <LineChart id="cm-sov" labels={m.weeks} series={S.map((s, i) => ({ name: s.name, values: m.wSov[i], color: s.color }))} f="pct" />
        </Card>
        <Card title="SERP features on your keywords" tech="SERP API item types" sub="What Google shows besides the 10 blue links">
          <BarList rows={[...feats].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: v, color: C[3], right: `${v} of ${tk.length}` }))} />
        </Card>
      </Grid>
      <Band title="Tables and lists" />
      <Grid>
        <Card title="Tracked keywords" tech="SERP API google/organic (depth 100) and local_pack"
          sub="Where you and each competitor rank. Green = top 3, blue = 4-10, amber = 11-20, – = not in the top 100 (competitors: not in the stored top 10).">
          <TabSet id="rk" tabs={[{ key: "org", label: "Google organic", count: tk.length }, { key: "pack", label: "Map pack", count: tk.filter((t) => t.pack.some((p) => p != null)).length }]} panels={{ org: table(true), pack: table(false) }} />
        </Card>
      </Grid>
      <RankingsRecommendations />
    </>
  );
}
