import Link from "next/link";
import { BarList, Scatter, Treemap } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { QwDone, QwList } from "@/components/ga4x/qw-list";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const EFF = { Low: 1, Medium: 2, High: 3 } as const;
const SCREENS: [string, string, string][] = [
  ["overview", "Overview", "/competitors/overview"], ["rankings", "Rankings", "/competitors/rankings"], ["kwgap", "Keyword gap", "/competitors/keyword-gap"], ["toppages", "Top pages", "/competitors/top-pages"],
  ["build", "Website build", "/competitors/website-build"], ["citations", "Citations and reviews", "/competitors/citations"], ["gbp", "Google Business Profile", "/competitors/business-profile"],
  ["social", "Social media", "/competitors/social"], ["backlinks", "Backlinks", "/competitors/backlinks"], ["linkgap", "Link gap", "/competitors/link-gap"],
];

export default function CompetitorQuickWinsPage() {
  return (
    <CmScreen title="Quick wins" description="Changes built from the gaps on every screen, ranked by estimated gain for the effort." screen={null}>
      {(m) => {
        const W = m.wins, total = Math.round(W.reduce((a, w) => a + w.gain, 0));
        const byType = new Map<string, number>(); for (const w of W) byType.set(w.type, (byType.get(w.type) ?? 0) + w.gain);
        const byPage = new Map<string, number>(); for (const w of W) byPage.set(w.page, (byPage.get(w.page) ?? 0) + w.gain);
        const scope = `cm:${m.clientId}`;
        return (
          <>
            <Kpis>
              <Kpi label="Quick wins found" kind="calc" value={String(W.length)} />
              <Kpi label="Estimated gain" kind="est" tech="Σ volume × CTR(expected position)" value={`+${fmt("int", total)}`} note="visits/mo if all are done (estimate)" />
              <Kpi label="Low-effort changes" kind="calc" value={String(W.filter((w) => w.effort === "Low").length)} />
              <Kpi label="Pages and listings affected" kind="calc" value={String(byPage.size)} />
              <div className="flex min-w-0 flex-col rounded-[10px] border border-border bg-surface p-3.5"><div className="text-[13px] font-medium">Done</div><QwDone scope={scope} total={W.length} /></div>
            </Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Impact vs effort" kind="est" tech="gain × confidence ÷ effort" sub="Each bubble is a quick win. Top-left = do first (big gain, little work)." span={7}>
                <Scatter points={W.map((w) => ({ x: EFF[w.effort] + (w.rank % 5) * 0.06, y: w.gain, s: w.gain, label: `#${w.rank} ${w.title}`, show: w.rank <= 5, c: w.effort === "Low" ? C[2] : w.effort === "Medium" ? C[3] : C[7] }))} xLabel="Effort (1 = low, 3 = high)" yLabel="Visits a month (est.)" xf="dec1" yf="int" xDomain={[0.5, 3.5]} quad={[["Do first", 0, 1], ["Plan", 1, 1]]} />
              </Card>
              <Card title="Gain by type of change" kind="est" span={5}>
                <BarList rows={[...byType].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: Math.round(v), color: C[2] }))} f="int" />
              </Card>
              <Card title="Where to work" kind="est" tech="gain by page or listing">
                <Treemap items={[...byPage].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v], i) => ({ label: k, value: Math.round(v), color: C[i % C.length] }))} f="int" />
              </Card>
              <Card title="Your to-do list" kind="calc" tech="All quick wins" sub={'Ranked by gain × confidence ÷ effort. "Done" ticks are saved in this browser.'}
                info="Rules over the stored data: untapped/weak keywords related to your services with volume ≥ 30 and difficulty ≤ 40 → target a keyword gap on the suggested page; competitor city pages with no matching page → create a city page; sections 2+ competitors have on their money pages → add a missing section; listings 2+ competitors have → get listed; link-gap websites with Domain Rank ≥ 25 and spam < 30 linking to 2+ competitors → win a backlink; fewer GBP posts or new reviews than the leader → Google Business Profile / Reviews; mobile speed < 50 or LCP > 4 s → Speed; fewer YouTube videos → Social and video. Gain = estimated visits a month (volume × CTR at position 5 for keywords; a fixed estimate for the others).">
                {W.length ? <QwList wins={W} scope={scope} unit="visits/mo" /> : <p className="py-6 text-sm text-muted">No quick wins right now.</p>}
              </Card>
            </Grid>
            <Band title="Quick wins by screen" sub="The same tasks that appear at the bottom of each screen." />
            <div className="space-y-4">
              {SCREENS.map(([id, label, href]) => {
                const list = id === "overview" ? W : W.filter((w) => w.screen.includes(id));
                return (
                  <Card key={id} title={label} kind="calc" sub={`${list.length} task${list.length === 1 ? "" : "s"}`} head={<Link href={href} className="text-xs text-accent hover:underline">Open screen →</Link>}>
                    <Table cols={[{ k: "rank", label: "#", num: true }, { k: "title", label: "Change", wrap: true }, { k: "page", label: "Page", kind: "mono" }, { k: "gain", label: "Est. gain", num: true, f: "int" }, { k: "effort", label: "Effort" }]}
                      rows={list.slice(0, 5).map((w) => ({ rank: w.rank, title: w.title, page: w.page, gain: w.gain, effort: w.effort }))} limit={5} empty="Nothing here right now." />
                  </Card>
                );
              })}
            </div>
          </>
        );
      }}
    </CmScreen>
  );
}
