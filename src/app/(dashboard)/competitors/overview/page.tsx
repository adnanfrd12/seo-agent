import { CompetitorManager } from "@/components/research/competitor-controls";
import { SiteCards } from "@/components/competitors/ui";
import { ColChart, Donut, LineChart, Scatter, Stack100 } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Note } from "@/components/ga4x/ui";
import { CTR } from "@/lib/competitors/model";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function CompetitorOverviewPage() {
  return (
    <CmScreen title="Overview" description="You and your competitors side by side: traffic, keywords, links, reviews and share of voice." screen="overview">
      {(m, canEdit) => {
        const S = m.sites, base = m.tk.reduce((a, t) => a + (t.vol ?? 0), 0) * CTR[1];
        const other = Math.max(0, base - S.reduce((a, s) => a + s.sovClicks, 0));
        const disc = new Map(m.discovery.map((d) => [String(d.dom), d]));
        const ov = S.slice(1).map((s) => { const d = disc.get(s.domain); const common = Number(d?.common ?? 0); return { common, only: Math.max(0, (s.kw ?? 0) - common) }; });
        const cols: Col[] = [
          { k: "dom", label: "Domain", kind: "mono" }, { k: "type", label: "Type", kind: "tag" }, { k: "common", label: "Common keywords", num: true, bar: C[0] },
          { k: "theirs", label: "Their keywords", num: true, f: "k" }, { k: "traffic", label: "Est. traffic", num: true, f: "k" }, { k: "pos", label: "Avg position", num: true, f: "dec1" },
          { k: "level", label: "Competition level", num: true, f: "pct" }, { k: "tracked", label: "Tracked", kind: "tag" },
        ];
        const rows = m.discovery.map((d) => ({ ...d, typeTone: d.type === "Local business" ? "good" : d.type === "Directory" ? "warn" : "mute", trackedTone: d.tracked === "Tracked" ? "acc" : "mute" })) as Record<string, string | number | null>[];
        return (
          <>
            <SiteCards sites={S} />
            <Band title="Charts" />
            <Grid>
              <Card title="Organic traffic, last 12 months" tech="historical_rank_overview · metrics.organic.etv" sub="Estimated monthly visits from Google (a DataForSEO estimate, not measured visits)" span={8}>
                <LineChart id="cm-etv" labels={m.months} series={S.map((s) => ({ name: s.name, values: s.hEtv, color: s.color }))} />
              </Card>
              <Card title="Share of voice" tech="Σ(volume × CTR(position)) ÷ Σ(volume × CTR(1))" sub={`Share of estimated clicks on your ${m.tk.length} tracked keywords`} span={4}
                info={"Each tracked keyword's monthly searches × the click-through rate for the position each site holds (1: 28%, 2: 15%, 3: 10%, 4: 7%, 5: 5%, 6: 4%, 7: 3%, 8: 2.5%, 9: 2%, 10: 1.8%, 11-20: 1%, beyond: 0), divided by what position 1 on every keyword would get. Positions from the stored rank checks (SERP API google/organic); competitors are seen in the top 10 only. An estimate."}>
                <Donut parts={[...S.map((s) => ({ label: s.short, value: s.sovClicks, color: s.color })), { label: "Other sites", value: Math.round(other), color: "var(--cat-other)" }]} label="est. clicks / mo" />
                <Note>&quot;Other sites&quot; = directories, national sites and everyone else on page 1.</Note>
              </Card>
              <Card title="Organic keywords, last 12 months" tech="historical_rank_overview · metrics.organic.count" sub="Keywords ranking in Google's top 100" span={6}>
                <LineChart id="cm-kw" labels={m.months} series={S.map((s) => ({ name: s.name, values: s.hKw, color: s.color }))} />
              </Card>
              <Card title="Competitive positioning map" tech="x: keywords · y: traffic · size: referring domains" sub="Like Semrush's positioning map" span={6}>
                <Scatter points={S.map((s) => ({ x: s.kw ?? 0, y: s.etv ?? 0, s: s.rd ?? 1, label: s.short, show: true, c: s.color }))} xLabel="Organic keywords" yLabel="Organic traffic / mo" xf="k" yf="k" logX />
              </Card>
              <Card title="Keywords by Google position" tech="domain_rank_overview · pos_1 … pos_91_100" sub="Share of each site's keywords in positions 1-3, 4-10, 11-20, 21-50, 51-100" span={6}>
                <Stack100 rows={S.filter((s) => s.pb).map((s) => ({ label: s.name, parts: s.pb! }))} names={["1–3", "4–10", "11–20", "21–50", "51–100"]} colors={[C[2], C[0], C[3], C[1], C[7]]} />
              </Card>
              <Card title="Keyword overlap with you" tech="competitors_domain · intersections" sub="Keywords each competitor shares with you vs ones only they rank for" span={6}>
                <ColChart id="cm-overlap" labels={S.slice(1).map((s) => s.short)} series={[{ name: "Shared with you", values: ov.map((o) => o.common), color: C[0] }, { name: "Only they rank", values: ov.map((o) => o.only), color: C[1] }]} f="k" />
              </Card>
              <Card title="Authority and links" tech="backlinks/summary · referring_domains, rank" sub="Referring domains per site; Domain Rank (0-100) on the cards above" span={12}>
                <ColChart id="cm-rd" labels={S.map((s) => s.short)} series={[{ name: "Referring domains", values: S.map((s) => s.rd), color: C[5] }]} f="k" />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Main organic competitors" tech="dataforseo_labs/google/competitors_domain"
                sub="Sites sharing the most Google keywords with you. Directories and national sites are flagged; track up to 4. Competition level = common ÷ (your keywords + their keywords − common).">
                <Table cols={cols} rows={rows} facets={[{ k: "type", label: "Type" }, { k: "tracked", label: "Status" }]} />
                <details className="mt-4 rounded-lg border border-border p-3">
                  <summary className="cursor-pointer text-sm font-medium">Track or swap competitors (max 4 on these screens)</summary>
                  <div className="mt-3"><CompetitorManager canEdit={canEdit} mode={m.target.competitor_mode} manual={m.target.competitors} excluded={m.target.competitors_excluded} suggestions={m.discovery.map((d) => String(d.dom))} /></div>
                </details>
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
