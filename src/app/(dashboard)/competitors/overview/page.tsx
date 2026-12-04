import { CompetitorManager } from "@/components/research/competitor-controls";
import { AuthorityPanel, ComparisonTable, MoreLink, OvShow, Panel, QuickWinsTable, Section, SiteTiles, SovPanel, TrendPanel } from "@/components/competitors/overview";
import { OverviewToolbar } from "@/components/competitors/ov-toolbar";
import { marketLabel } from "@/lib/dataforseo/locations";
import type { Module } from "@/lib/competitors/model";
import { ColChart, Scatter, Stack100 } from "@/components/ga4x/charts";
import { C } from "@/components/ga4x/fmt";
import { Table, type Col } from "@/components/ga4x/table";
import { CTR } from "@/lib/competitors/model";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

const dr = (r: number | null) => (r == null ? null : Math.round(r / 10));

function toolbar(m: Module, canEdit: boolean) {
  const S = m.sites;
  return (
    <OverviewToolbar scope={m.clientId} canEdit={canEdit} market={`${marketLabel(m.target.location_code)} · ${m.target.language_code}`}
      sites={S.map((s) => ({ domain: s.domain, name: s.name, color: s.color, own: s.own }))}
      mode={m.target.competitor_mode} manual={m.target.competitors} excluded={m.target.competitors_excluded} suggestions={m.discovery.map((d) => String(d.dom))}
      data={{
        file: `competitor-overview-${S[0].domain}-${m.today}`, months: m.months,
        traffic: S.map((s) => ({ name: s.name, values: s.hEtv })), keywords: S.map((s) => ({ name: s.name, values: s.hKw })),
        comparison: S.map((s) => ({ Business: s.name, Domain: s.domain, "Your site": s.own ? "yes" : "", "Est. visits / month": s.etv == null ? null : Math.round(s.etv), Keywords: s.kw, "Traffic value (USD, est.)": s.value == null ? null : Math.round(s.value), "Referring domains": s.rd, Backlinks: s.bl, "Domain Rank (0-100)": dr(s.rank), "Google rating": s.rating, "Google reviews": s.reviews, "Share of voice": Math.round(s.sov * 10000) / 100 })),
        wins: m.wins.map((w) => ({ Rank: w.rank, Change: w.title, Type: w.type, Page: w.page, Where: w.where, "Est. gain (visits/mo)": Math.round(w.gain), Effort: w.effort, Confidence: w.conf, Why: w.why })),
      }} />
  );
}

export default function CompetitorOverviewPage() {
  return (
    <CmScreen title="Overview" description="Understand your position. Find your next opportunity." screen={null} actions={toolbar}>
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
        const sovInfo = "Each tracked keyword's monthly searches × the click-through rate for the position each site holds (1: 28%, 2: 15%, 3: 10%, 4: 7%, 5: 5%, 6: 4%, 7: 3%, 8: 2.5%, 9: 2%, 10: 1.8%, 11-20: 1%, beyond: 0), divided by what position 1 on every keyword would get. Positions from the stored rank checks (SERP API google/organic); competitors are seen in the top 10 only. An estimate.";
        const sc = m.clientId;
        return (
          <div className="cm-report">
            <OvShow scope={sc} id="tiles"><SiteTiles scope={sc} tiles={S.map((s) => ({ domain: s.domain, name: s.name, color: s.color, own: s.own, visits: s.etv, kw: s.kw, spark: s.hEtv }))} /></OvShow>

            <OvShow scope={sc} id="visibility">
            <Section title="Search visibility" />
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-8">
                <TrendPanel scope={sc} title="Estimated organic traffic" sourceKind="est" sub="Monthly estimates from DataForSEO (historical_rank_overview), not measured visits" yLabel="Est. visits / month"
                  labels={m.months} series={S.map((s) => ({ name: s.name, color: s.color, values: s.hEtv, own: s.own }))} />
              </div>
              <div className="min-w-0 lg:col-span-4">
                <SovPanel sub={`Estimated clicks across your ${m.tk.length} tracked keywords`} info={sovInfo} you={S[0].sov}
                  parts={[...S.map((s) => ({ label: s.name, value: s.sovClicks, color: s.color })), { label: "Other sites", value: Math.round(other), color: "var(--cat-other)" }]} />
              </div>
            </div>

            </OvShow>

            <OvShow scope={sc} id="rankings">
            <Section title="Rankings & opportunities" />
            <div className="grid gap-4 lg:grid-cols-3">
              <TrendPanel scope={sc} title="Ranking keywords" sub="Keywords ranking in Google's top 100" yLabel="Ranking keywords" bars compact
                labels={m.months} series={S.map((s) => ({ name: s.name, color: s.color, values: s.hKw, own: s.own }))} />
              <Panel title="Ranking distribution" sub="Share of each site's keywords by Google position" info="dataforseo_labs domain_rank_overview: pos_1 … pos_91_100, grouped 1-3, 4-10, 11-20, 21-50, 51-100.">
                <Stack100 rows={S.filter((s) => s.pb).map((s) => ({ label: s.name, parts: s.pb! }))} names={["1–3", "4–10", "11–20", "21–50", "51–100"]} colors={[C[2], C[0], C[3], C[1], C[7]]} />
              </Panel>
              <Panel title="Keyword overlap" sub="Keywords shared with you vs. ones only the competitor ranks for" info="dataforseo_labs competitors_domain: intersections (shared) and the competitor's keyword count minus the shared ones.">
                <ColChart id="cm-overlap" labels={S.slice(1).map((s) => s.short)} series={[{ name: "Shared with you", values: ov.map((o) => o.common), color: C[0] }, { name: "Competitor only", values: ov.map((o) => o.only), color: "color-mix(in srgb, var(--cat-1) 35%, var(--surface))" }]} f="k" />
              </Panel>
            </div>
            </OvShow>
            <OvShow scope={sc} id="landscape">
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <Panel title="Competitive landscape" kind="est" sub="Position and reach of each site. Bubble size: referring domains." info="x: organic keywords (log scale) · y: estimated organic traffic · size: referring domains.">
                <Scatter points={S.map((s) => ({ x: s.kw ?? 0, y: s.etv ?? 0, s: s.rd ?? 1, label: s.short, show: true, c: s.color }))} xLabel="Organic keywords" yLabel="Est. monthly visits" xf="k" yf="k" logX />
              </Panel>
              <AuthorityPanel rows={S.map((s) => ({ name: s.name, color: s.color, rd: s.rd, dr: dr(s.rank), bl: s.bl }))} />
            </div>

            </OvShow>

            <OvShow scope={sc} id="comparison">
            <Section title="Competitor comparison" />
            <ComparisonTable rows={S.map((s) => ({ name: s.name, domain: s.domain, color: s.color, own: s.own, visits: s.etv, kw: s.kw, rd: s.rd, bl: s.bl, dr: dr(s.rank), rating: s.rating, reviews: s.reviews }))} />

            </OvShow>

            <OvShow scope={sc} id="wins">
            <Section title="Prioritized quick wins" sub="Review opportunities and add the right work to your roadmap." right={<MoreLink href="/competitors/quick-wins">View all {m.wins.length} quick wins</MoreLink>} />
            <QuickWinsTable wins={m.wins.slice(0, 6).map((w) => ({ key: w.key, type: w.type, title: w.title, page: w.page, effort: w.effort, gain: w.gain }))} />

            </OvShow>

            <OvShow scope={sc} id="others">
            <Section title="Other competitors found" sub="Sites sharing the most Google keywords with you. Directories and national sites are flagged; track up to 4." />
            <Panel title="Main organic competitors" sub="Competition level = common ÷ (your keywords + their keywords − common)" info="dataforseo_labs/google/competitors_domain">
              <Table cols={cols} rows={rows} facets={[{ k: "type", label: "Type" }, { k: "tracked", label: "Status" }]} />
              <details id="manage" className="mt-4 rounded-lg border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">Manage competitors (track or swap, max 4 on these screens)</summary>
                <div className="mt-3"><CompetitorManager canEdit={canEdit} mode={m.target.competitor_mode} manual={m.target.competitors} excluded={m.target.competitors_excluded} suggestions={m.discovery.map((d) => String(d.dom))} /></div>
              </details>
            </Panel>
            </OvShow>
            <p className="mt-6 text-xs text-faint">Estimates from DataForSEO (Labs, Backlinks, SERP and Business Data APIs), stored and refreshed on a schedule. Visits are estimates, not measured traffic.</p>
          </div>
        );
      }}
    </CmScreen>
  );
}
