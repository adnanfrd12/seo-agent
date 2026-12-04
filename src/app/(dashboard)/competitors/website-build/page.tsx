import { TabSet } from "@/components/competitors/tabs";
import { AiBadge, Matrix, MissList, NotYet, yn, type MxRow } from "@/components/competitors/ui";
import { BarList, ColChart } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Band, Card, Grid } from "@/components/ga4x/ui";
import { EEAT, SECTIONS } from "@/lib/competitors/model";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;
const num = (v: unknown) => (typeof v === "number" ? v : null);
const SUGG: Record<string, string> = {
  "Payment / financing options": "Add a short \"Payment options\" block next to the call to action (only if the business offers financing).",
  "Warranty": "State the warranty in one sentence near the quote button and link to the full terms.",
  "Reviews or testimonials": "Show 3 recent Google reviews with names and stars, and link to the Google profile.",
  "Process steps": "Add a 3-4 step \"How it works\" strip: call, quote, install, follow-up.",
  "Service-area list": "List the towns you serve, each linking to its city page when there is one.",
  "FAQ": "Add 4-6 questions customers really ask, with short answers.",
  "Projects / gallery": "Add a gallery of real jobs with the town and service in each caption.",
  "Insurance / licensed": "Say you're licensed and insured, with the license number if the trade requires one.",
  "Owner / team": "Add a photo and two lines about the owner and team.",
  "Video": "Embed a short video of a finished job.",
};

export default function WebsiteBuildPage() {
  return (
    <CmScreen title="Website build" description="Pages, speed, words, trust pages and the sections on each site's money pages." screen="build">
      {(m) => {
        const S = m.sites, lh = m.build.lh, b = m.build;
        const lhv = (i: number, dev: "m" | "d", k: string) => num(lh[i]?.[dev]?.[k]);
        const eeatTotal = S.map((_, i) => b.eeat.filter((r) => r[i]).length);
        const rows: MxRow[] = [
          { label: "Top pages found (Labs)", vals: b.pages }, { label: "Service pages", vals: b.types.Service }, { label: "City / service-area pages", vals: b.types.Location },
          { label: "Blog posts", vals: b.types.Blog }, { label: "Project / gallery pages", vals: b.types.Gallery },
          { label: "Words on the home page", vals: b.words[0] }, { label: "Words on the main service page", vals: b.words[1] }, { label: "Words on the About page", vals: b.words[2] },
          { label: "Mobile speed score (Lighthouse)", vals: S.map((_, i) => lhv(i, "m", "performance")) }, { label: "Desktop speed score", vals: S.map((_, i) => lhv(i, "d", "performance")) },
          { label: "LCP on mobile (s)", vals: S.map((_, i) => { const v = lhv(i, "m", "lcp_ms"); return v == null ? null : Math.round(v / 100) / 10; }), f: (v) => v.toFixed(1), low: true },
          { label: "CLS (layout shift)", vals: S.map((_, i) => { const v = lhv(i, "m", "cls"); return v == null ? null : Math.round(v * 100) / 100; }), f: (v) => v.toFixed(2), low: true },
          { label: `E-E-A-T trust pages (of ${EEAT.length})`, vals: eeatTotal },
          { label: "Referring domains", vals: S.map((s) => s.rd) }, { label: "Broken backlinks", vals: S.map((s) => s.broken), low: true },
        ];
        const missing: { page: string; lab: string; c: number; who: string }[] = [];
        for (const [k, s] of Object.entries(SECTIONS)) s.rows.forEach(([lab], r) => { const v = b.sect[k][r]; const c = v.slice(1).filter(Boolean).length; if (m.contentFetched && !v[0] && c >= 2) missing.push({ page: s.label, lab, c, who: S.slice(1).filter((_, i) => v[i + 1]).map((x) => x.short).join(", ") }); });
        const sectPanel = (k: keyof typeof SECTIONS) => (
          <Matrix sites={S} extraHead="Competitors with it" rows={SECTIONS[k].rows.map(([lab], r) => { const v = b.sect[k][r], c = v.slice(1).filter(Boolean).length; return { label: lab, vals: v.map((x) => yn(x)), cmp: false, extra: !v[0] && c >= 2 ? <span className="rounded-full bg-negative-soft px-2 py-0.5 text-negative">{c} of {S.length - 1} · you&apos;re missing it</span> : `${c} of ${S.length - 1}` }; })} />
        );
        return (
          <>
            <Card title="Site build scorecard" kind="calc" tech="Labs relevant_pages · on_page/lighthouse · on_page/content_parsing · backlinks/summary"
              sub="Best value in each row is highlighted, your column is tinted. Page counts come from each site's top 50 pages in Google (not a full crawl).">
              <Matrix sites={S} rows={rows} />
              {!m.lhFetched && <p className="mt-3 text-xs text-muted">Speed scores fill in after the monthly Lighthouse run (or Refresh now).</p>}
            </Card>
            <Band title="Charts" />
            <Grid>
              <Card title="Pages by type" tech="page type from the address" sub="From each site's top pages in Google" span={6}>
                <ColChart id="cm-btypes" labels={S.map((s) => s.short)} series={[{ name: "Service", values: b.types.Service, color: C[0] }, { name: "City", values: b.types.Location, color: C[2] }, { name: "Blog", values: b.types.Blog, color: C[3] }, { name: "Projects", values: b.types.Gallery, color: C[1] }, { name: "Other", values: b.types.Other, color: "var(--cat-other)" }]} f="int" stacked />
              </Card>
              <Card title="Page speed on phones" tech="Lighthouse performance score, mobile (0-100)" sub="on_page/lighthouse on each home page" span={3}>
                {m.lhFetched ? <BarList rows={S.map((s, i) => { const p = lhv(i, "m", "performance"), v = p ?? 0; return { label: s.name, value: v, color: p == null ? "var(--cat-other)" : v >= 90 ? "var(--positive)" : v >= 50 ? "var(--warn)" : "var(--negative)", right: p == null ? "no result" : undefined }; })} max={100} /> : <NotYet what="No Lighthouse run yet" why="Runs monthly for every home page; Refresh now runs it immediately." />}
              </Card>
              <Card title="Largest Contentful Paint" tech="LCP, mobile" sub="Seconds until the main content shows on a phone. Under 2.5 s is good." span={3}>
                {m.lhFetched ? <BarList rows={S.map((s, i) => { const ms = lhv(i, "m", "lcp_ms"), v = (ms ?? 0) / 1000; return { label: s.name, value: Math.round(v * 10) / 10, color: ms == null ? "var(--cat-other)" : v <= 2.5 ? "var(--positive)" : v <= 4 ? "var(--warn)" : "var(--negative)", right: ms == null ? "no result" : `${v.toFixed(1)} s` }; })} f="dec1" /> : <NotYet what="No Lighthouse run yet" why="Runs monthly." />}
              </Card>
              <Card title="Words on money pages" tech="on_page/content_parsing · main text word count" sub="Home page, main service page and About page" span={6}>
                {m.contentFetched ? <ColChart id="cm-words" labels={["Home", "Main service", "About"]} series={S.map((s, i) => ({ name: s.short, values: b.words.map((w) => w[i]), color: s.color }))} f="int" /> : <NotYet what="Pages not read yet" why="Each site's home, main service and About pages are read monthly (on_page/content_parsing)." />}
              </Card>
              <Card title="E-E-A-T trust pages" kind="calc" tech="trust pages found among each site's known pages" sub="Experience, expertise, authority and trust pages, found by page address among the pages Google ranks and the most linked pages" span={6}>
                <Matrix sites={S} extraHead="Competitors with it" rows={[...EEAT.map(([lab], r) => ({ label: lab, vals: b.eeat[r].map((x) => yn(x)), cmp: false, extra: `${b.eeat[r].slice(1).filter(Boolean).length} of ${S.length - 1}` })), { label: "Total", vals: eeatTotal }]} />
              </Card>
              <Card title="Money page sections" tech="headings and text from content_parsing, matched against a checklist" sub="Sections found on each site's main pages. Tabs switch the page." span={6}>
                {m.contentFetched ? <TabSet id="sec" tabs={(["home", "svc", "about"] as const).map((k) => ({ key: k, label: SECTIONS[k].label }))} panels={{ home: sectPanel("home"), svc: sectPanel("svc"), about: sectPanel("about") }} />
                  : <NotYet what="Pages not read yet" why="Comes with the monthly page read (or Refresh now)." />}
              </Card>
              <Card title="What your money pages are missing" kind="calc" tech="sections at least 2 competitors have and you don't" sub="With a suggestion. Only add what's true for the business.">
                <MissList items={missing.sort((a, c) => c.c - a.c).map((x) => ({ title: x.lab, meta: `${x.page} · ${x.c} of ${S.length - 1} competitors`, lines: [<span key="w" className="text-xs text-muted">Has it: {x.who}</span>, ...(SUGG[x.lab] ? [<span key="s"><AiBadge />{SUGG[x.lab]}</span>] : [])] }))} />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
