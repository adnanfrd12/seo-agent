import { Matrix, yn } from "@/components/competitors/ui";
import { BarList, ColChart, Scatter } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid, Note } from "@/components/ga4x/ui";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function CompetitorGbpPage() {
  return (
    <CmScreen title="Google Business Profile" description="Each business's Google listing side by side: rating, reviews, photos, posts, categories and Map pack wins." screen="gbp">
      {(m) => {
        const S = m.sites, P = S.map((s) => s.profile), G = m.gbp;
        const since90 = new Date(Date.parse(m.today) - 90 * 86_400_000).toISOString().slice(0, 10);
        const posts = G.map((g) => g.posts?.posts ?? []);
        const ym = m.months.length ? m.months : [];
        const monthKey = (d: string | null) => (d ? new Date(`${d.slice(0, 7)}-15T00:00:00Z`).toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }) : "");
        const feed = posts.flatMap((l, i) => l.map((p) => ({ who: S[i].short, whoColor: S[i].color, date: p.date ?? "–", type: p.type, text: p.text.slice(0, 220) }))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
        return (
          <>
            <Card title="Google Business Profile scorecard" tech="business_data/google/my_business_info · my_business_updates" sub="Best value highlighted, your column tinted. A competitor's profile appears once it is matched by its website.">
              <Matrix sites={S} rows={[
                { label: "Rating", vals: P.map((p) => p?.rating ?? null), f: (v) => `★ ${v.toFixed(1)}` }, { label: "Reviews", vals: P.map((p) => p?.votes ?? null) }, { label: "Photos", vals: P.map((p) => p?.photos ?? null) },
                { label: "Posts, last 90 days", vals: posts.map((l, i) => (G[i].posts ? l.filter((p) => (p.date ?? "") >= since90).length : null)) },
                { label: "Last post", vals: posts.map((l, i) => (G[i].posts ? l.map((p) => p.date).filter(Boolean).sort().at(-1) ?? "none" : null)), cmp: false },
                { label: "Primary category", vals: P.map((p) => p?.category ?? null), cmp: false }, { label: "Extra categories", vals: P.map((p) => (p ? p.additional.length : null)) },
                { label: "Services listed", vals: P.map((p) => (p ? p.services.length : null)) }, { label: "Questions and answers", vals: P.map((p) => p?.questions ?? null) },
                { label: "Attributes", vals: P.map((p) => (p ? p.attributes.length : null)) },
                { label: "Hours set", vals: P.map((p) => (p ? (yn(p.hours.length > 0)) : null)), cmp: false },
                { label: "Business description", vals: P.map((p) => (p ? (yn(!!p.description)) : null)), cmp: false },
                { label: "Claimed", vals: P.map((p) => (p ? (yn(!!p.claimed)) : null)), cmp: false },
                { label: "Owner reply rate", vals: G.map((g) => g.replyRate), f: (v) => `${Math.round(v * 100)}%` }, { label: "Map pack #1 (tracked keywords)", vals: S.map((s) => s.pack1) },
              ]} />
              <Note>Videos aren&apos;t in the listing data DataForSEO returns, so they aren&apos;t shown.</Note>
            </Card>
            <Band title="Charts" />
            <Grid>
              <Card title="Posts per month" tech="my_business_updates · timestamp" sub="Google Business Profile posts each month (posting velocity), from the newest 20 posts per business" span={8}>
                <ColChart id="cm-gposts" labels={ym} f="int" series={S.map((s, i) => ({ name: s.short, values: ym.map((mm) => posts[i].filter((p) => monthKey(p.date) === mm).length), color: s.color }))} />
              </Card>
              <Card title="Photos on the listing" tech="my_business_info · total_photos" sub="Owner and customer photos" span={4}>
                <BarList rows={S.map((s, i) => ({ label: s.name, value: P[i]?.photos ?? 0, color: s.color, right: P[i] ? undefined : "no profile" }))} />
              </Card>
              <Card title="Reviews vs rating" tech="x: reviews · y: rating" span={6}>
                <Scatter points={S.filter((s) => s.reviews != null).map((s) => ({ x: s.reviews ?? 0, y: s.rating ?? 0, s: s.reviews ?? 1, label: s.short, show: true, c: s.color }))} xLabel="Google reviews" yLabel="Rating" xf="int" yf="dec1" />
              </Card>
              <Card title="Map pack wins" tech="SERP API · local_pack" sub="Tracked keywords where each business is #1, #2 or #3 in the Maps box" span={6}>
                <ColChart id="cm-gpack" labels={S.map((s) => s.short)} series={[{ name: "#1", values: S.map((s) => s.pack1), color: C[2] }, { name: "#2 or #3", values: S.map((s) => s.pack23), color: C[0] }]} f="int" />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="Latest posts" tech="business_data/google/my_business_updates" sub="Most recent posts from every business with a matched profile">
                <Table cols={[{ k: "who", label: "Business", kind: "site" }, { k: "date", label: "Date" }, { k: "type", label: "Type" }, { k: "text", label: "Post", wrap: true }]} rows={feed} facets={[{ k: "who", label: "Business" }, { k: "type", label: "Type" }]} empty="No posts stored yet." />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
