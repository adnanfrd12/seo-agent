import type { Metadata } from "next";
import { Suspense } from "react";
import { Glance, HeadToHead, MarketPrompts, Plan, PagesTable, PromptsTable, RescanButton, SitesTable, Why } from "@/components/aiv/competitive/competitive-view";
import { JumpRow } from "@/components/aiv/jump-row";
import { AivShell } from "@/components/aiv/trackers/shell";
import { Aiv, EmptyState, ErrorState, PageHead, Section } from "@/components/aiv/ui";
import { loadCompetitive } from "@/lib/aiv/competitive";
import { aivContext, SetupError } from "@/lib/aiv/context";
import { loadTrackers } from "@/lib/aiv/trackers";

export const metadata: Metadata = { title: "AI visibility: competitive research" };

export default async function CompetitivePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { c } = await searchParams;
  let ctx;
  try { ctx = await aivContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof SetupError ? e.message : "AI Visibility could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const [trackers, d] = await Promise.all([loadTrackers(ctx), loadCompetitive(ctx, c ?? null)]);
  const shell = (body: React.ReactNode) => (
    <AivShell ctx={ctx} screen="Competitive research" trackers={trackers}>
      <PageHead title="Competitive research" meta={<>Brand <b>{ctx.brand.brand_name}</b>{d.selected && <> · Competitor <b>{d.selected}</b></>} · Last <b>{d.windowDays}</b> days · Answers <b>{d.runs}</b></>} />
      {body}
    </AivShell>
  );
  if (!d.hasData || !d.selected) return shell(
    <EmptyState title="No competitors to compare yet">Competitors appear here after a tracker has run and the answers name other brands. Run a tracker first, then confirm the competitors on the Report page.</EmptyState>,
  );
  return shell(
    <>
      <Suspense fallback={null}><JumpRow sections={[{ id: "head", label: "Head to head" }, { id: "prompts", label: "Prompts they win", count: d.prompts.length }, { id: "pages", label: "Their cited pages", count: d.pages.length }, { id: "sites", label: "Who mentions them", count: d.sites.length }, { id: "why", label: "Why they win" }, { id: "plan", label: "Game plan", count: d.plan.length }]} /></Suspense>
      <Section id="head" title="Head to head" desc={`All tracked competitors, then ${d.selected} in detail.`}>
        <Glance d={d} />
        <div className="mt" />
        <HeadToHead d={d} />
      </Section>
      <Section id="prompts" title="Prompts they win" desc={`Where ${d.selected} is named, and how that compares with you.`}><PromptsTable d={d} /><MarketPrompts d={d} /></Section>
      <Section id="pages" title="Their cited pages" desc={`Pages of ${d.selected} that the engines cite when they name them, next to your closest page.`} actions={<RescanButton d={d} />}><PagesTable d={d} /></Section>
      <Section id="sites" title="Who mentions them" desc="Other sites the engines cite in answers that name them."><SitesTable d={d} /></Section>
      <Section id="why" title="Why they win" desc="A short answer from the numbers, then a scorecard for every tracked competitor."><Why d={d} /></Section>
      <Section id="plan" title="Game plan" desc="Ranked actions built from the tables above."><Plan d={d} /></Section>
    </>,
  );
}
