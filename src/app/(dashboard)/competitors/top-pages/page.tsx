import { TabSet } from "@/components/competitors/tabs";
import { ColChart, Stack100, Treemap } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Note } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const PTYPES = ["Home", "Service", "Location", "Blog", "FAQ", "Gallery", "Trust", "Pricing", "Other"];

export default function TopPagesPage() {
  return (
    <CmScreen title="Top pages" description="The pages that bring each site its Google traffic, and whether you have a page on the same topic." screen="toppages">
      {(m) => {
        const S = m.sites;
        const panel = (i: number) => {
          const s = S[i], rows = m.tp[i], total = rows.reduce((a, p) => a + p.traffic, 0);
          const cols: Col[] = [{ k: "url", label: "Page", kind: "url" }, { k: "type", label: "Type" }, { k: "traffic", label: "Est. traffic", num: true, bar: s.color }, { k: "kws", label: "Keywords", num: true },
            { k: "top", label: "Top keyword", wrap: true }, { k: "pos", label: "Pos", num: true, kind: "rank" }, { k: "words", label: "Words", num: true }, ...(s.own ? [] : [{ k: "match", label: "Your matching page", kind: "tag" as const }])];
          return (
            <Grid>
              <Card title="Pages by traffic" kind="est" tech="relevant_pages · metrics.organic.etv" sub={`${s.name}: ${rows.length} pages bring ${fmt("k", total)} of ${fmt("k", s.etv)} estimated visits a month`} span={7}>
                <Treemap items={rows.slice(0, 24).map((p, k) => ({ label: p.url, value: p.traffic, color: k === 0 ? s.color : undefined }))} h={280} f="k" />
              </Card>
              <Card title="Traffic by page type" kind="est" tech="page type from the address" sub="Share of each site's Google traffic by page type" span={5}>
                <Stack100 rows={S.map((x, j) => ({ label: x.name, parts: PTYPES.map((t) => m.tp[j].filter((p) => p.type === t).reduce((a, p) => a + p.traffic, 0)) }))} names={PTYPES} colors={[C[0], C[1], C[2], C[3], C[5], C[6], C[4], C[7], "var(--cat-other)"]} f="k" />
              </Card>
              <Card title="Top pages" kind="est" tech="relevant_pages (top 50 by etv)" sub={s.own ? "Your own pages." : '"Your matching page" shows the page on your site covering the same topic, or Missing.'}>
                <Table cols={cols} facets={[{ k: "type", label: "Type" }, ...(s.own ? [] : [{ k: "matchOn", label: "On your site" }])]}
                  rows={rows.map((p) => ({ url: p.url, urlHref: p.full, type: p.type, traffic: p.traffic, kws: p.kws, top: p.top, pos: p.pos ?? 999, words: p.words, match: p.match, matchTone: p.match === "Missing" ? "bad" : "mute", matchOn: p.match === "Missing" ? "Missing" : "Has a match" }))} />
              </Card>
            </Grid>
          );
        };
        return (
          <>
            <Card title="Show top pages for" source={false} tech="DataForSEO Labs relevant_pages" sub="Pick a site. Tabs replace filters so every competitor is one click away." className="mb-4">
              <TabSet id="tp" initial="1" tabs={S.map((s, i) => ({ key: String(i), label: s.short, count: m.tp[i].length, color: s.color }))} panels={Object.fromEntries(S.map((_, i) => [String(i), <div key={i} className="mt-4">{panel(i)}</div>]))} />
            </Card>
            <Band title="Charts" />
            <Grid>
              <Card title="Page types they have that you don't" kind="calc" tech="count of top pages by type" sub="From each site's top 50 pages by traffic (not a full crawl)">
                <ColChart id="cm-ptypes" labels={["City pages", "Service pages", "Blog posts", "Gallery / projects"]} series={S.map((s) => ({ name: s.short, values: [m.build.types.Location[s.k], m.build.types.Service[s.k], m.build.types.Blog[s.k], m.build.types.Gallery[s.k]], color: s.color }))} f="int" />
                <Note>Page type is read from the page address (e.g. /houston-tx/ = city page, /blog/ = blog post).</Note>
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
