import { TabSet } from "@/components/competitors/tabs";
import { AiBadge, MissList } from "@/components/competitors/ui";
import { BarList, ColChart, Scatter } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import type { GapCat } from "@/lib/competitors/model";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const GCAT: [GapCat | "all", string, string][] = [
  ["missing", "Missing", "All competitors rank, you don't"], ["untapped", "Untapped", "At least one competitor ranks, you don't"], ["weak", "Weak", "You rank lower than every competitor that ranks"],
  ["shared", "Shared", "You and every competitor rank"], ["strong", "Strong", "You rank higher than every competitor that ranks"], ["unique", "Unique", "Only you rank (of the keywords in the data)"], ["all", "All", "Every keyword in the gap data"],
];

export default function KeywordGapPage() {
  return (
    <CmScreen title="Keyword gap" description="Keywords your competitors rank for and you don't, and where to put each one on your site." screen="kwgap">
      {(m) => {
        const S = m.sites, gk = m.gk;
        const cnt = (k: string) => (k === "all" ? gk.length : gk.filter((g) => g.cats.includes(k as GapCat)).length);
        const miss = S.slice(1).map((s) => ({ label: s.name, value: gk.filter((g) => g.pos[0] == null && g.pos[s.k] != null && g.pos[s.k]! <= 20).reduce((a, g) => a + (g.vol ?? 0), 0), color: s.color }));
        const opp = gk.filter((g) => (g.cats.includes("untapped") || g.cats.includes("weak")) && g.kd != null).slice(0, 150);
        const byPage = new Map<string, typeof gk>(); for (const g of gk.filter((x) => x.action !== "Keep").slice(0, 120)) byPage.set(g.page, [...(byPage.get(g.page) ?? []), g]);
        const cols: Col[] = [{ k: "kw", label: "Keyword", wrap: true }, { k: "vol", label: "Volume", num: true }, { k: "kd", label: "KD", num: true }, { k: "intent", label: "Intent" },
          ...S.map((s, i) => ({ k: `p${i}`, label: s.short, num: true, kind: "rank" as const })), { k: "page", label: "Where to put it", kind: "ai" }, { k: "section", label: "Section (suggestion)", wrap: true }, { k: "action", label: "Action" }];
        const panel = (k: string) => <Table cols={cols} limit={30} facets={[{ k: "action", label: "Action" }, { k: "intent", label: "Intent" }]}
          rows={gk.filter((g) => k === "all" || g.cats.includes(k as GapCat)).map((g) => ({ kw: g.kw, vol: g.vol, kd: g.kd, intent: g.intent, page: g.page, section: g.section, action: g.action, ...Object.fromEntries(S.map((_, i) => [`p${i}`, g.pos[i] ?? 999])) }))} />;
        return (
          <>
            <Kpis>{GCAT.slice(0, 6).map(([k, l, d]) => <Kpi key={k} label={l} value={fmt("int", cnt(k))} note={d} />)}</Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Gap size by type" tech="Labs domain_intersection + ranked_keywords" sub="Number of keywords in each gap group (Semrush-style keyword gap)" span={6}>
                <ColChart id="cm-gapsize" labels={GCAT.slice(0, 6).map((c) => c[1])} series={[{ name: "Keywords", values: GCAT.slice(0, 6).map((c) => cnt(c[0])), color: C[0] }]} f="int" />
              </Card>
              <Card title="Search volume you're missing" kind="calc" tech="Σ search_volume where competitor ≤ 20 and you don't rank" sub="Monthly searches on keywords each competitor ranks top 20 for and you don't" span={6}>
                <BarList rows={[...miss].sort((a, b) => b.value - a.value).map((x) => ({ ...x, right: `${fmt("k", x.value)}/mo` }))} />
              </Card>
              <Card title="Opportunity map" tech="x: keyword_difficulty · y: search_volume" sub="Untapped (orange) and weak (green) keywords. Top-left = easiest big wins.">
                <Scatter points={opp.map((g) => ({ x: g.kd ?? 0, y: g.vol ?? 0, s: g.vol ?? 1, label: g.kw, show: (g.vol ?? 0) >= (opp[8]?.vol ?? 0), c: g.cats.includes("weak") ? C[2] : C[1] }))} xLabel="Keyword difficulty (0-100)" yLabel="Searches / mo" xf="int" yf="k" />
              </Card>
              <Card title="Placement plan" kind="calc" tech="keyword → page and section"
                sub="Each gap keyword mapped to the best page on your site (matched on the page address and where you already rank), with the section to add, or a new page. Grouped by page."
                info="Suggestions are made by fixed rules from the data (the page you rank with, else the page whose address shares the most words with the keyword; questions become FAQ items or a short guide; no match becomes a new page). They're marked 'Auto'. Add only services the business really offers.">
                <MissList items={[...byPage].sort((a, b) => b[1].reduce((t, g) => t + (g.vol ?? 0), 0) - a[1].reduce((t, g) => t + (g.vol ?? 0), 0)).slice(0, 12).map(([p, l]) => ({
                  title: p, meta: `${l.length} keyword${l.length > 1 ? "s" : ""} · ${fmt("int", l.reduce((t, g) => t + (g.vol ?? 0), 0))} searches/mo`,
                  lines: l.slice(0, 5).map((g) => <><AiBadge /><b>{g.kw}</b> ({fmt("int", g.vol)}/mo): {g.section}</>),
                }))} />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Keyword gap" tech="KD = keyword_difficulty (DataForSEO Labs)" sub="Each row says where to put the keyword on your site. Brand names of every site are left out.">
                <TabSet id="gap" initial="untapped" tabs={GCAT.map(([k, l]) => ({ key: k, label: l, count: cnt(k) }))} panels={Object.fromEntries(GCAT.map(([k]) => [k, panel(k)]))} />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
