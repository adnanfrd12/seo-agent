import { TabSet } from "@/components/competitors/tabs";
import { GoLink, LinkGraph, NotYet, SiteCards, dr } from "@/components/competitors/ui";
import { BarList, ColChart, LineChart, Stack100 } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid } from "@/components/ga4x/ui";
import type { Module } from "@/lib/competitors/model";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const ANAMES = ["Branded", "Naked URL", "Exact match", "Partial match", "Generic", "Empty / image"];
const GENERIC = /^(click here|here|visit website|website|read more|learn more|more|link|this|source|homepage|home|view|go|visit|official site|www)$/i;

function anchorTypes(m: Module, i: number) {
  const s = m.sites[i], brand = s.domain.split(".")[0], name = s.name.toLowerCase(), kws = m.tk.map((t) => t.kw.toLowerCase());
  const words = new Set(kws.flatMap((k) => k.split(/\s+/)).filter((w) => w.length > 3));
  const out = [0, 0, 0, 0, 0, 0];
  for (const a of m.links[i].anchors) {
    const t = a.anchor.trim().toLowerCase();
    const k = !t ? 5 : t.includes(s.domain) || /^(https?:|www\.)/.test(t) || /\.[a-z]{2,4}(\/|$)/.test(t) ? 1 : t.replace(/\s/g, "").includes(brand) || t.includes(name) ? 0 : kws.includes(t) ? 2 : GENERIC.test(t) ? 4 : t.split(/\s+/).some((w) => words.has(w)) ? 3 : 4;
    out[k] += a.domains;
  }
  const tot = out.reduce((x, y) => x + y, 0) || 1;
  return out.map((v) => Math.round((v / tot) * 100));
}

export default function CompetitorBacklinksPage() {
  return (
    <CmScreen title="Backlinks" description="Links to every site, Ahrefs-style: authority, growth, anchors, link quality and who links to whom." screen="backlinks">
      {(m) => {
        const S = m.sites, L = m.links;
        const bucket = (i: number, edges: number[]) => edges.slice(0, -1).map((lo, k) => L[i].rds.filter((r) => { const v = (r.rank ?? 0) / 10; return v >= lo && v < edges[k + 1]; }).length);
        const spamB = (i: number) => { const t = L[i].rds.length || 1; return [[0, 10], [11, 30], [31, 60], [61, 101]].map(([a, b]) => Math.round((L[i].rds.filter((r) => (r.spam ?? 0) >= a && (r.spam ?? 0) < b + (b === 101 ? 0 : 1)).length / t) * 100)); };
        const tld = (i: number) => { const t = S[i].tld, tot = Object.values(t).reduce((a, b) => a + b, 0) || L[i].rds.length || 1; const g = (re: RegExp) => Object.entries(t).filter(([k]) => re.test(k)).reduce((a, [, v]) => a + v, 0) || L[i].rds.filter((r) => re.test(r.domain.split(".").pop() ?? "")).length;
          const com = g(/^com$/), org = g(/^org$/), net = g(/^net$/), ge = g(/^(gov|edu)$/); return [com, org, net, ge, Math.max(0, tot - com - org - net - ge)].map((v) => Math.round((v / tot) * 100)); };
        // link graph: linking websites shared by 2+ sites, plus the strongest gap ones
        const all = new Map<string, { dom: string; dr: number; spam: number | null; links: boolean[] }>();
        L.forEach((l, i) => l.rds.forEach((r) => { const k = r.domain.toLowerCase(); const x = all.get(k) ?? { dom: r.domain, dr: Math.round((r.rank ?? 0) / 10), spam: r.spam, links: S.map(() => false) }; x.links[i] = true; all.set(k, x); }));
        const graph = [...all.values()].filter((x) => x.links.filter(Boolean).length >= 2).sort((a, b) => b.links.filter(Boolean).length - a.links.filter(Boolean).length || b.dr - a.dr).slice(0, 26);
        const detail = (i: number) => {
          const f = S[i], l = L[i];
          return (
            <Grid className="mt-4">
              <p className="text-xs text-muted md:col-span-2 lg:col-span-12">{f.name}: Domain Rank {dr(f.rank)}, {fmt("int", f.rd)} referring domains, {fmt("int", f.bl)} backlinks, spam score {f.spam ?? "–"}. <span className="ml-2"><GoLink href="/competitors/link-gap">See the link gap →</GoLink></span></p>
              <Card title="New and lost referring domains" tech="backlinks/history · new_referring_domains, lost_referring_domains" sub={`${f.name}, per month`} span={6}>
                <ColChart id={`cm-nl-${i}`} labels={m.months} f="int" series={[{ name: "New", values: f.newRd, color: "var(--positive)" }, { name: "Lost", values: f.lostRd, color: "var(--negative)" }]} />
              </Card>
              <Card title="Top anchors" tech="backlinks/anchors · referring_domains" sub={`${f.name}: most-used link text`} span={6}>
                {l.anchors.length ? <BarList rows={l.anchors.slice(0, 12).map((a) => ({ label: a.anchor || "(empty / image)", value: a.domains, color: f.color, right: `${fmt("int", a.domains)} domains` }))} /> : <NotYet what="Anchors not fetched yet" why="Weekly backlinks pull (or Refresh now)." />}
              </Card>
              <Card title="Top referring domains" tech="backlinks/referring_domains (top 200 by rank)" sub={`${f.name}. "Also links to" shows which other sites the same website links to.`}>
                <Table cols={[{ k: "dom", label: "Referring domain", kind: "mono" }, { k: "drv", label: "Domain Rank", num: true, bar: C[5] }, { k: "spam", label: "Spam score", num: true }, { k: "links", label: "Backlinks", num: true }, { k: "dofollow", label: "Type" }, { k: "first", label: "First seen" }, { k: "also", label: "Also links to", wrap: true }]}
                  rows={l.rds.map((r) => ({ dom: r.domain, drv: r.rank == null ? null : Math.round(r.rank / 10), spam: r.spam, links: r.backlinks, dofollow: r.dofollow, first: r.first, also: r.also || "–" }))} facets={[{ k: "dofollow", label: "Type" }]} empty="Not fetched yet." />
              </Card>
              <Card title="Most linked pages" tech="backlinks/domain_pages" sub={f.name}>
                <Table cols={[{ k: "p", label: "Page", kind: "url" }, { k: "rd", label: "Referring domains", num: true, bar: f.color }, { k: "bl", label: "Backlinks", num: true }]} rows={l.pages.map((p) => ({ p: p.page, rd: p.rd, bl: p.bl }))} empty="Not fetched yet." />
              </Card>
            </Grid>
          );
        };
        return (
          <>
            <SiteCards sites={S} mode="links" />
            <Band title="Charts" />
            <Grid>
              <Card title="Referring domains, last 12 months" tech="backlinks/history · referring_domains" sub="Websites linking to each site" span={8}>
                <LineChart id="cm-rd12" labels={m.months} f="k" series={S.map((s) => ({ name: s.name, values: s.hRd, color: s.color }))} />
              </Card>
              <Card title="Dofollow vs nofollow" tech="share of the top 200 linking sites" sub="Share of links that pass authority" span={4}>
                <Stack100 rows={S.map((s) => ({ label: s.name, parts: [Math.round((s.dof ?? 0) * 100), 100 - Math.round((s.dof ?? 0) * 100)] }))} names={["Dofollow", "Nofollow"]} colors={[C[2], "var(--cat-other)"]} />
              </Card>
              <Card title="Link graph" tech="backlinks/referring_domains of every site" sub="The sites in the middle, linking websites around them. Orange rings = link to competitors but not to you. Bigger dot = higher Domain Rank." span={7}>
                <LinkGraph sites={S} nodes={graph} />
              </Card>
              <Card title="Anchor text types" tech="anchors classified with brand terms and tracked keywords" sub="Share of anchors by type. Lots of exact-match anchors can look unnatural." span={5}>
                <Stack100 rows={S.map((s) => ({ label: s.name, parts: anchorTypes(m, s.k) }))} names={ANAMES} colors={[C[0], C[5], C[7], C[1], C[3], "var(--cat-other)"]} f="int" />
              </Card>
              <Card title="Referring domains by Domain Rank" tech="rank ÷ 10, top 200 linking sites" sub="How strong the linking websites are" span={6}>
                <ColChart id="cm-rdb" labels={["0-10", "11-20", "21-40", "41-60", "61-100"]} f="int" series={S.map((s) => ({ name: s.short, values: bucket(s.k, [0, 11, 21, 41, 61, 101]), color: s.color }))} />
              </Card>
              <Card title="Spam score of linking domains" tech="backlinks_spam_score (0-100)" sub="Share of the top 200 linking sites by spam score" span={6}>
                <Stack100 rows={S.map((s) => ({ label: s.name, parts: spamB(s.k) }))} names={["0-10 (clean)", "11-30", "31-60", "61-100 (risky)"]} colors={[C[2], C[3], C[1], C[7]]} />
              </Card>
              <Card title="Top-level domains" tech="backlinks/summary · referring_links_tld" sub="Kinds of linking websites">
                <Stack100 rows={S.map((s) => ({ label: s.name, parts: tld(s.k) }))} names={[".com", ".org", ".net", ".gov / .edu", "other"]} colors={[C[0], C[2], C[3], C[1], "var(--cat-other)"]} />
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Card title="Show details for" source={false} tech="Domain Rank and Page Rank are DataForSEO's 0-1000 scores shown ÷10" sub="Pick a site for the detailed charts and tables (like the Ahrefs overview). Moz DA/PA aren't in the API. Spam score is DataForSEO's backlinks_spam_score (0-100).">
              <TabSet id="bl" tabs={S.map((s, i) => ({ key: String(i), label: s.short, color: s.color, count: L[i].rds.length || undefined }))} panels={Object.fromEntries(S.map((_, i) => [String(i), detail(i)]))} />
            </Card>
          </>
        );
      }}
    </CmScreen>
  );
}
