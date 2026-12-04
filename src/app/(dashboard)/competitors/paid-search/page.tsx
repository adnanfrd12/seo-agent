import { BarList, ColChart } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis, Note } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const bare = (d: string) => d.toLowerCase().replace(/^www\./, "");

export default function PaidSearchPage() {
  return (
    <CmScreen title="Paid search" description="Who advertises on Google, on how many keywords, and how often their ads show on your keywords." screen={null}>
      {(m) => {
        const S = m.sites;
        const advertisers = new Map<string, number>(); for (const a of m.ads) for (const d of a.who) advertisers.set(bare(d), (advertisers.get(bare(d)) ?? 0) + 1);
        return (
          <>
            <Kpis>{S.map((s) => <Kpi key={s.domain} kind="est" label={s.short} tech="domain_rank_overview · paid" value={`${fmt("int", s.paidKw)} ad keywords`} note={`~$${fmt("k", s.paidCost)}/mo (est.) · ads on ${fmt("pct", s.adShare)} of your keywords`} />)}</Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Paid keywords and cost" kind="est" tech="Labs domain_rank_overview / historical_rank_overview · metrics.paid" sub="Estimated Google Ads keywords and monthly cost (DataForSEO estimates)" span={6}>
                <ColChart id="cm-paid" labels={S.map((s) => s.short)} f="money" series={[{ name: "Est. monthly ad cost ($)", values: S.map((s) => s.paidCost), color: C[1] }]} />
              </Card>
              <Card title="Ads seen on your keywords" tech="SERP API · paid items" sub="Share of your tracked keywords where each site had an ad in the latest check" span={6}>
                <BarList rows={S.map((s) => ({ label: s.name, value: s.adShare, color: s.color }))} f="pct" max={1} />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Advertisers on your keywords" tech="SERP API · paid · domain" sub="Every advertiser seen on your tracked keywords in the latest check">
                <Table cols={[{ k: "who", label: "Advertiser", kind: "mono" }, { k: "n", label: "Keywords with an ad", num: true, bar: C[1] }]} rows={[...advertisers].sort((a, b) => b[1] - a[1]).map(([who, n]) => ({ who, n }))} empty="No ads on your tracked keywords in the latest check." />
                <Note>Ad headlines and descriptions aren&apos;t stored by the rank checks yet, so ad copy isn&apos;t shown.</Note>
              </Card>
              <Card title="Keywords with ads" sub="Tracked keywords where Google showed ads">
                <Table cols={[{ k: "kw", label: "Keyword", wrap: true }, { k: "who", label: "Advertisers", wrap: true }]} rows={m.ads.map((a) => ({ kw: a.kw, who: a.who.join(", ") }))} empty="None." />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
