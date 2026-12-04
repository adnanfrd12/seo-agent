import { Matrix, Nope, NotYet, yn } from "@/components/competitors/ui";
import { BarList, ColChart, LineChart } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function CompetitorSocialPage() {
  return (
    <CmScreen title="Social media" description="Social profiles, YouTube videos and posting velocity: only what can be measured for every business." screen="social">
      {(m) => {
        const S = m.sites;
        const since = new Date(Date.parse(m.today) - 365 * 86_400_000).toISOString().slice(0, 10);
        const monthKey = (d: string | null) => (d ? new Date(`${d.slice(0, 7)}-15T00:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }) : "");
        const ytBy = S.map((_, i) => m.yt.filter((v) => v.site === i));
        const gbpPerMonth = m.gbp.map((g) => (g.posts?.posts ?? []).filter((p) => (p.date ?? "") >= since).length / 12);
        const ytPerMonth = ytBy.map((l) => l.filter((v) => (v.date ?? "") >= since).length / 12);
        return (
          <>
            <Card title="Profiles found for each business" tech="SERP API google/organic · business name searches" sub="Social profiles that show up in Google results for each business name">
              {m.nameSearched ? <Matrix sites={S} extraHead="Competitors on it" rows={m.social.map((x) => ({ label: x.name, vals: x.on.map((v) => yn(v)), cmp: false, extra: `${x.on.slice(1).filter(Boolean).length} of ${S.length - 1}` }))} />
                : <NotYet what="Not searched yet" why="Each business name is searched in Google monthly (or Refresh now); the social profiles in the results are listed here." />}
            </Card>
            <Band title="Charts" />
            <Grid>
              <Card title="Posting velocity" tech="GBP posts / mo · YouTube videos / mo" sub="Average posts per month that can be measured for every business (last 12 months)" span={6}>
                <ColChart id="cm-velocity" labels={S.map((s) => s.short)} f="dec1" series={[{ name: "GBP posts / mo", values: gbpPerMonth.map((v) => Math.round(v * 10) / 10), color: C[2] }, { name: "YouTube videos / mo", values: ytPerMonth.map((v) => Math.round(v * 10) / 10), color: C[7] }]} />
              </Card>
              <Card title="YouTube videos per month" tech="SERP API youtube/organic · timestamp" sub="Videos found on each business's channel" span={6}>
                {m.ytFetched ? <LineChart id="cm-ytm" labels={m.months} f="int" series={S.map((s, i) => ({ name: s.short, values: m.months.map((mm) => ytBy[i].filter((v) => monthKey(v.date) === mm).length), color: s.color }))} /> : <NotYet what="YouTube not searched yet" why="Each business name is searched on YouTube monthly." />}
              </Card>
              <Card title="YouTube views" tech="views_count" sub="Total views of the videos found" span={4}>
                <BarList rows={S.map((s, i) => ({ label: s.name, value: ytBy[i].reduce((a, v) => a + (v.views ?? 0), 0), color: s.color }))} f="k" />
              </Card>
              <Card title="What we can't measure for competitors" sub="These aren't available from DataForSEO, so the screen doesn't guess them." span={8}>
                <Nope items={["Facebook, Instagram, TikTok and LinkedIn post counts and posting frequency for competitors.", "Followers and likes on competitors' social accounts.", "Shares of each site's pages on Facebook / Pinterest / Reddit (DataForSEO's Social Media API) aren't fetched yet.", "Your own accounts' posts and stats are on the Social Media screen."]} />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Latest YouTube videos" tech="SERP API youtube/organic" sub="Videos from each business's channel">
                <Table cols={[{ k: "who", label: "Business", kind: "site" }, { k: "t", label: "Video", kind: "url", wrap: true }, { k: "date", label: "Published" }, { k: "views", label: "Views", num: true, bar: C[7] }]}
                  rows={m.yt.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, 40).map((v) => ({ who: S[v.site].short, whoColor: S[v.site].color, t: v.title, tHref: v.url, date: v.date, views: v.views }))} empty="No videos found on the businesses' channels." />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
