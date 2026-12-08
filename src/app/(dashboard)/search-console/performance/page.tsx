import Link from "next/link";
import { LineChart } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { withParams, first, type SearchParams } from "@/lib/analytics/url";
import { addDays, groupM, type M } from "@/lib/gscx/g";
import { pathOf } from "@/lib/gscx/model";
import { cn } from "@/lib/utils";
import { GscScreen } from "../_gscx/screen";
import { labels, sd, siteOf } from "../_gscx/parts";

export const maxDuration = 120;
const PATH = "/search-console/performance";

const TABS = [
  ["queries", "Queries"], ["branded", "Branded"], ["pages", "Pages"], ["countries", "Countries"], ["devices", "Devices"], ["dates", "Dates"],
] as const;
type Tab = (typeof TABS)[number][0];

const regionNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
// Search Console reports ISO 3166-1 alpha-3 codes; the browser names alpha-2 ones
const A3: Record<string, string> = { usa: "US", gbr: "GB", can: "CA", aus: "AU", ind: "IN", pak: "PK", deu: "DE", fra: "FR", esp: "ES", ita: "IT", mex: "MX", bra: "BR", nld: "NL", irl: "IE", nzl: "NZ", phl: "PH", zaf: "ZA", are: "AE", sau: "SA", sgp: "SG", jpn: "JP", chn: "CN", kor: "KR", rus: "RU", tur: "TR", pol: "PL", swe: "SE", nor: "NO", dnk: "DK", fin: "FI", che: "CH", aut: "AT", bel: "BE", prt: "PT", grc: "GR", isr: "IL", egy: "EG", nga: "NG", ken: "KE", bgd: "BD", idn: "ID", mys: "MY", tha: "TH", vnm: "VN", arg: "AR", col: "CO", chl: "CL", per: "PE", ukr: "UA", rou: "RO", hun: "HU", cze: "CZ" };
const countryName = (code: string) => { const a2 = A3[code.toLowerCase()]; return (a2 && regionNames?.of(a2)) || code.toUpperCase(); };

const COLS = (key: string, label: string, extra: Partial<Col> = {}): Col[] => [
  { k: key, label, wrap: true, ...extra },
  { k: "clicks", label: "Clicks", num: true, bar: C[0] }, { k: "chg", label: "Change", num: true, kind: "delta", prevKey: "prevClicks" },
  { k: "impressions", label: "Impressions", num: true }, { k: "ctr", label: "CTR", num: true, f: "pct" }, { k: "pos", label: "Position", num: true, f: "dec1" },
  { k: "prevPos", label: "Previous position", num: true, f: "dec1" },
];

/** One table row per key: this period with the previous period's clicks and position beside it. */
function rowsOf(cur: Map<string, M>, prev: Map<string, M>, key: string, name: (k: string) => string = (k) => k) {
  return [...cur].map(([k, v]) => ({
    [key]: name(k), clicks: v.clicks, chg: v.clicks, prevClicks: prev.get(k)?.clicks ?? 0,
    impressions: v.impressions, ctr: v.ctr, pos: v.pos, prevPos: prev.get(k)?.pos ?? null,
  })).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
}

/**
 * Search Console's Performance report: one chart (clicks, impressions, CTR, position; previous period dotted) and
 * the same data broken down by query, branded query, page, country, device and date.
 */
export default async function GscPerformancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(first(sp.tab) ?? "") ? (first(sp.tab) as Tab) : "queries";
  return (
    <GscScreen sp={sp} path={PATH} types needs={{ cubes: ["totals", "q", "pg", "cd", "dev"], wins: false }} title="Performance" description="Clicks, impressions, click rate and position, by query, page, country, device and date.">
      {({ g }) => {
        const cur = g.totals(), prev = g.totals(true);
        const day = (p = false) => groupM(g.T.filter((x) => x.type === g.type && (p ? g.inPrev(x) : g.inCur(x))), (x) => String(x.date));
        const dc = day(), dp = day(true);
        const ser = (mm: Map<string, M>, start: string, f: (v: M) => number | null) => Array.from({ length: g.p.days }, (_, i) => { const v = mm.get(addDays(start, i)); return v ? f(v) : null; });
        const chart = (name: string, f: (v: M) => number | null, color: string) => [
          { name, values: ser(dc, g.p.start, f), color, area: true },
          { name: "Previous period", values: ser(dp, g.p.pstart, f), color, dash: true },
        ];
        const site = siteOf(g);

        let body: React.ReactNode;
        if (tab === "queries" || tab === "branded") {
          const brand = (q: string) => g.isBrand(q);
          const keep = (q: string) => (tab === "branded" ? brand(q) : true);
          const curQ = new Map([...g.queries()].filter(([q]) => keep(q))), prevQ = new Map([...g.queries(true)].filter(([q]) => keep(q)));
          const rows = rowsOf(curQ, prevQ, "query").map((r) => ({ ...r, kind: brand(String(r.query)) ? "Branded" : "Non-branded" }));
          body = tab === "branded" && !g.settings.brand.length ? (
            <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">No brand terms are set for this client. Add them on the <Link className="underline" href="/search-console/brand">Brand</Link> screen and the branded queries show here.</p>
          ) : (
            <Table limit={50} site={site} facets={tab === "queries" && g.settings.brand.length ? [{ k: "kind", label: "Type" }] : []}
              cols={[...COLS("query", "Query"), ...(tab === "queries" && g.settings.brand.length ? [{ k: "kind", label: "Type" } as Col] : [])]} rows={rows}
              empty={tab === "branded" ? "No branded queries in this period." : "No queries in this period."} />
          );
        } else if (tab === "pages") {
          body = <Table limit={50} site={site} cols={COLS("page", "Page", { kind: "page" })} rows={rowsOf(g.pages(), g.pages(true), "page", pathOf)} />;
        } else if (tab === "countries") {
          const by = (p = false) => groupM(g.CD.filter(p ? g.inPrev : g.inCur), (x) => String(x.country));
          body = <Table limit={50} cols={COLS("country", "Country")} rows={rowsOf(by(), by(true), "country", countryName)} />;
        } else if (tab === "devices") {
          const by = (p = false) => groupM(g.DEV.filter(p ? g.inPrev : g.inCur), (x) => String(x.device));
          body = <Table limit={10} cols={COLS("device", "Device")} rows={rowsOf(by(), by(true), "device", (d) => d.charAt(0) + d.slice(1).toLowerCase())} />;
        } else {
          // dates: newest first, each beside the same day of the previous period
          const rows = Array.from({ length: g.p.days }, (_, i) => {
            const d = addDays(g.p.start, i), pd = addDays(g.p.pstart, i), v = dc.get(d), pv = dp.get(pd);
            return { date: d, clicks: v?.clicks ?? 0, chg: v?.clicks ?? 0, prevClicks: pv?.clicks ?? 0, impressions: v?.impressions ?? 0, ctr: v?.ctr ?? 0, pos: v?.pos ?? null, prevPos: pv?.pos ?? null };
          }).reverse();
          body = <Table limit={100} cols={COLS("date", "Date", { kind: "mono" })} rows={rows} />;
        }

        return (
          <>
            <Kpis>
              <Kpi label="Clicks" value={cur.clicks.toLocaleString("en-US")} cur={cur.clicks} prev={prev.clicks} />
              <Kpi label="Impressions" value={cur.impressions.toLocaleString("en-US")} cur={cur.impressions} prev={prev.impressions} />
              <Kpi label="Average CTR" value={`${(cur.ctr * 100).toFixed(2)}%`} cur={cur.ctr} prev={prev.ctr} />
              <Kpi label="Average position" value={cur.pos == null ? "—" : cur.pos.toFixed(1)} cur={cur.pos ?? undefined} prev={prev.pos ?? undefined} invert />
            </Kpis>
            <Grid>
              <Card title="Clicks" span={6}><LineChart id="gsc-perf-clicks" labels={labels(g)} series={chart("Clicks", (v) => v.clicks, C[0])} h={170} /></Card>
              <Card title="Impressions" span={6}><LineChart id="gsc-perf-impr" labels={labels(g)} series={chart("Impressions", (v) => v.impressions, C[6])} h={170} /></Card>
              <Card title="Click-through rate" span={6}><LineChart id="gsc-perf-ctr" f="pct" labels={labels(g)} series={chart("CTR", (v) => v.ctr, C[2])} h={170} /></Card>
              <Card title="Average position" span={6} info="Lower is better: 1 is the top result."><LineChart id="gsc-perf-pos" f="dec1" invert labels={labels(g)} series={chart("Position", (v) => v.pos, C[3])} h={170} /></Card>
            </Grid>
            <nav aria-label="Breakdown" className="mb-3 mt-6 flex flex-wrap gap-1 border-b border-border">
              {TABS.map(([k, l]) => (
                <Link key={k} href={withParams(PATH, sp, { tab: k === "queries" ? null : k })} aria-current={tab === k ? "page" : undefined} scroll={false}
                  className={cn("-mb-px border-b-2 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent", tab === k ? "border-accent font-medium text-foreground" : "border-transparent text-secondary hover:text-foreground")}>{l}</Link>
              ))}
            </nav>
            <p className="mb-2 text-xs text-muted">{sd(g.p.start)} – {sd(g.p.end)} compared with {sd(g.p.pstart)} – {sd(g.p.pend)}.{tab === "queries" || tab === "branded" ? " Google leaves out rare queries for privacy, so query totals are lower than the site totals above." : ""}</p>
            {body}
          </>
        );
      }}
    </GscScreen>
  );
}
