import { NotYet } from "@/components/competitors/ui";
import { BarList, ColChart, Heat, LineChart, Stack100 } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function CitationsPage() {
  return (
    <CmScreen title="Citations and reviews" description="Where each business is listed, its reviews on every platform and how fast it gets new Google reviews." screen="citations">
      {(m) => {
        const S = m.sites, me = S[0];
        const kinds = [...new Set(m.cit.map((c) => c.kind))];
        const per = S.map((_, i) => m.cit.filter((c) => c.listed[i]).length);
        const lead = S.slice(1).reduce((a, s) => (per[s.k] > per[a.k] ? s : a), S[1]);
        const gap = m.cit.filter((c) => !c.listed[0] && c.listed.slice(1).filter(Boolean).length >= 2);
        const revAll = S.map((_, i) => m.rev.reduce((a, r) => a + (r.r[i]?.[1] ?? 0), 0));
        const notSearched = !m.nameSearched;
        const why = "Found by searching Google for each business name with its phone and with its city (SERP API, monthly). Fills in after the first monthly run (or Refresh now).";
        const ycol = (i: number): Col => ({ k: `x${i}`, label: S[i].short, kind: "yn" });
        return (
          <>
            <Kpis>
              <Kpi label="Your citations" tech="listings found" value={fmt("int", per[0])} note={lead ? `leader: ${lead.short} ${per[lead.k]}` : undefined} />
              <Kpi label="Citation gap" value={fmt("int", gap.length)} note="listed on 2+ competitors, not you" />
              <Kpi label="Review sites you're on" value={fmt("int", m.rev.filter((r) => r.r[0]).length)} note={`of ${m.rev.length} found`} />
              <Kpi label="Reviews, all sites" value={fmt("int", revAll[0])} note={`leader: ${fmt("int", Math.max(...revAll.slice(1)))}`} />
              <Kpi label="Google rating" tech="my_business_info · rating" value={me.rating == null ? "–" : `★ ${me.rating.toFixed(1)}`} note={`${fmt("int", me.reviews)} reviews`} />
              <Kpi label="Owner reply rate" tech="share of reviews with owner_answer" value={fmt("pct", m.gbp[0].replyRate)} note="Google reviews loaded" />
            </Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Citations found" tech="SERP API google/organic · business name + phone / city" sub="Listings that mention the business name or phone, by kind of site, plus other listings found by the same searches" span={8}>
                {notSearched ? <NotYet what="Listings not searched yet" why={why} /> :
                  <ColChart id="cm-cit" labels={S.map((s) => s.short)} stacked f="int" series={[...kinds.map((k, ci) => ({ name: k, values: S.map((_, i) => m.cit.filter((c) => c.kind === k && c.listed[i]).length), color: C[ci % C.length] })), { name: "Other listings found", values: m.citExtra, color: "var(--cat-other)" }]} />}
              </Card>
              <Card title="Owner replies to reviews" tech="business_data/google/reviews · owner_answer" sub="Share of loaded Google reviews with an owner reply" span={4}>
                <BarList rows={S.map((s, i) => ({ label: s.name, value: m.gbp[i].replyRate ?? 0, color: s.color, right: m.gbp[i].replyRate == null ? "not loaded" : undefined }))} f="pct" max={1} />
              </Card>
              <Card title="Google reviews per month" tech="business_data/google/reviews · timestamp" sub="New Google reviews each month, from the dates of the loaded reviews" span={8}>
                <LineChart id="cm-revm" labels={m.months} series={S.map((s, i) => ({ name: s.name, values: m.gbp[i].monthly, color: s.color }))} f="int" />
              </Card>
              <Card title="Reviews by platform" tech="review counts per platform" sub="Google from the profile; other platforms from the rating Google shows for the listing" span={4}>
                <ColChart id="cm-revp" labels={S.map((s) => s.short)} stacked f="int" series={m.rev.map((r, ri) => ({ name: r.platform, values: r.r.map((v) => v?.[1] ?? 0), color: C[ri % C.length] }))} />
              </Card>
              <Card title="Star rating by platform" tech="average stars" sub="– = no listing or no rating found" span={6}>
                <Heat rows={m.rev.map((r) => r.platform)} cols={S.map((s) => s.short)} m={m.rev.map((r) => r.r.map((v) => v?.[0] ?? 0))} color={C[2]} f="dec1" />
              </Card>
              <Card title="Google rating breakdown" tech="my_business_info · rating_distribution" sub="Reviews by stars, 5 to 1" span={6}>
                <Stack100 rows={S.filter((_, i) => m.gbp[i].dist.some(Boolean)).map((s) => ({ label: s.name, parts: m.gbp[s.k].dist }))} names={["5 ★", "4 ★", "3 ★", "2 ★", "1 ★"]} colors={[C[2], C[5], C[3], C[1], C[7]]} />
              </Card>
              <Card title="What reviewers mention" tech="my_business_info · place_topics" sub="Topics Google extracts from reviews, mentions per business">
                {(() => { const topics = [...new Set(m.gbp.flatMap((g) => Object.keys(g.topics)))].sort((a, b) => m.gbp.reduce((t, g) => t + (g.topics[b] ?? 0), 0) - m.gbp.reduce((t, g) => t + (g.topics[a] ?? 0), 0)).slice(0, 10);
                  return topics.length ? <ColChart id="cm-topics" labels={topics} f="int" series={S.map((s, i) => ({ name: s.short, values: topics.map((t) => m.gbp[i].topics[t] ?? 0), color: s.color }))} /> : <NotYet what="No review topics yet" why="Google lists topics only for profiles with enough reviews." />; })()}
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Review sites" tech="Google: my_business_info · others: rich-snippet rating in Google results" sub="Rating and number of reviews on each platform">
                <Table cols={[{ k: "p", label: "Platform" }, ...S.map((s, i) => ({ k: `v${i}`, label: s.short, num: true }))]} rows={m.rev.map((r) => ({ p: r.platform, ...Object.fromEntries(S.map((_, i) => [`v${i}`, r.r[i] ? `★ ${r.r[i]![0].toFixed(1)} (${r.r[i]![1]})` : "–"])) }))} />
              </Card>
              <Card title="Citation gap" kind="calc" tech="listed on 2+ competitors, not you" sub="Claim these first, with exactly the same name, address and phone as the website.">
                {notSearched ? <NotYet what="Listings not searched yet" why={why} /> :
                  <Table cols={[{ k: "n", label: "Listing" }, { k: "cat", label: "Kind" }, { k: "c", label: "Competitors listed", num: true }, ...S.slice(1).map((_, i) => ycol(i + 1))]}
                    rows={gap.map((c) => ({ n: c.name, cat: c.kind, c: c.listed.slice(1).filter(Boolean).length, ...Object.fromEntries(c.listed.map((v, i) => [`x${i}`, v ? 1 : 0])) })).sort((a, b) => b.c - a.c)} empty="No gaps: you're listed wherever 2+ competitors are." />}
              </Card>
              <Card title="All citations" tech="directory list checked against Google results for each business" sub="Every listing checked. Listed = a result on that site mentions the business name or phone.">
                <Table cols={[{ k: "n", label: "Listing" }, { k: "cat", label: "Kind" }, ycol(0), ...S.slice(1).map((_, i) => ycol(i + 1)), { k: "c", label: "Competitors", num: true }]} limit={30} facets={[{ k: "cat", label: "Kind" }, { k: "you", label: "You" }]}
                  rows={m.cit.map((c) => ({ n: c.name, cat: c.kind, you: c.listed[0] ? "Listed" : "Not listed", c: c.listed.slice(1).filter(Boolean).length, ...Object.fromEntries(c.listed.map((v, i) => [`x${i}`, v ? 1 : 0])) }))} />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
