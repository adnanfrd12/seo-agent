import { TabSet } from "@/components/competitors/tabs";
import { NotYet } from "@/components/competitors/ui";
import { BarList, Scatter } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function LinkGapPage() {
  return (
    <CmScreen title="Link gap" description="Websites that link to your competitors but not to you, and how to get each link." screen="linkgap">
      {(m) => {
        const S = m.sites, LG = m.lg, ok = LG.filter((l) => (l.spam ?? 0) < 50), nComp = S.length - 1;
        if (!m.lgFetched) return <NotYet what="The link gap hasn't been fetched yet" why="It's pulled weekly with the backlinks data (backlinks/domain_intersection: websites linking to at least one competitor and not to you). Refresh now fetches it immediately." />;
        const types = new Map<string, number>(); for (const l of ok) types.set(l.type, (types.get(l.type) ?? 0) + 1);
        const cols: Col[] = [{ k: "dom", label: "Website", kind: "mono" }, { k: "dr", label: "Domain Rank", num: true, bar: C[5] }, { k: "spam", label: "Spam", num: true }, { k: "type", label: "Type" },
          ...S.slice(1).map((s, i) => ({ k: `b${i}`, label: s.short, kind: "yn" as const })), { k: "first", label: "First seen" }, { k: "how", label: "How to get it", kind: "ai", wrap: true }];
        const panel = (n: string) => <Table cols={cols} facets={[{ k: "type", label: "Type" }]} rows={(n === "spam" ? LG.filter((l) => (l.spam ?? 0) >= 50) : ok.filter((l) => n === "all" || l.n === Number(n))).map((l) => ({ dom: l.dom, dr: l.dr, spam: l.spam, type: l.type, first: l.first, how: l.how, ...Object.fromEntries(l.links.map((v, i) => [`b${i}`, v ? 1 : 0])) }))} />;
        const tabs = [...Array.from({ length: nComp }, (_, k) => nComp - k).map((n) => ({ key: String(n), label: n === nComp ? `Link to all ${n}` : `Link to ${n}`, count: ok.filter((l) => l.n === n).length })), { key: "all", label: "All", count: ok.length }, { key: "spam", label: "Spam 50+", count: LG.length - ok.length }];
        return (
          <>
            <Kpis>
              <Kpi label="Link gap domains" tech="domain_intersection, spam < 50" value={fmt("int", ok.length)} note="link to competitors, not you" />
              <Kpi label="Link to 2+ competitors" value={fmt("int", ok.filter((l) => l.n >= 2).length)} note="easiest to get" />
              <Kpi label="Average Domain Rank" tech="rank ÷ 10" value={fmt("int", ok.length ? ok.reduce((a, l) => a + (l.dr ?? 0), 0) / ok.length : null)} />
              <Kpi label="Skipped as spam" value={fmt("int", LG.length - ok.length)} note="spam score 50+" />
            </Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Link gap by type" tech="type from the website's domain" sub="Where competitors get links you don't" span={5}>
                <BarList rows={[...types].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: v, color: C[1] }))} />
              </Card>
              <Card title="Link quality" tech="x: backlinks_spam_score · y: Domain Rank" sub="Each gap website. Top-left = strong and safe." span={7}>
                <Scatter points={LG.slice(0, 200).map((l) => ({ x: l.spam ?? 0, y: l.dr ?? 0, s: l.n, label: l.dom, show: (l.dr ?? 0) >= 50 || (l.spam ?? 0) >= 50, c: (l.spam ?? 0) >= 50 ? "var(--negative)" : l.n >= 2 ? C[2] : C[0] }))} xLabel="Spam score" yLabel="Domain Rank" xf="int" yf="int" />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Link gap" tech="backlinks/domain_intersection (competitors as targets, you excluded)" sub="Websites linking to at least one competitor but not to you. Tabs: how many competitors each website links to. 'How to get it' is a suggestion by link type (marked Auto).">
                <TabSet id="lg" initial="all" tabs={tabs} panels={Object.fromEntries(tabs.map((t) => [t.key, panel(t.key)]))} />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
