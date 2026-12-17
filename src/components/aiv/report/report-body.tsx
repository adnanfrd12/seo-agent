"use client";

import { Suspense } from "react";
import { competitorAction } from "@/app/(dashboard)/ai-visibility/report-actions";
import type { ReportData } from "@/lib/aiv/report";
import { JumpRow } from "../jump-row";
import { Section } from "../ui";
import { Overview } from "./overview";
import type { BotsData } from "@/lib/aiv/bots";
import type { InAppData } from "@/lib/aiv/inapp";
import type { ReputationData } from "@/lib/aiv/reputation";
import { BotSection, InAppSection } from "./extra-sections";
import { CitationsSection, CompetitorsSection, FanoutsSection, PromptsSection, RecsSection, SentimentSection, TrafficSection } from "./sections";

export const SECTIONS = [
  { id: "overview", label: "Overview" }, { id: "prompts", label: "Prompts" }, { id: "competitors", label: "Competitors" }, { id: "citations", label: "Citations" }, { id: "sentiment", label: "Sentiment" },
  { id: "fanouts", label: "Fanouts" }, { id: "in-app", label: "In-app results" }, { id: "traffic", label: "AI traffic" }, { id: "bot-visits", label: "AI bot visits" }, { id: "recommendations", label: "Recommendations" },
];

/** The ten sections of the report, in the brief's order, under the sticky jump row and engine chips. */
export function ReportBody({ d, engines, canEdit, matching, bots, inApp, rep }: { d: ReportData; engines: { key: string; connected: boolean; ran?: boolean; failing?: string }[]; canEdit: boolean; matching?: string; bots: BotsData; inApp: InAppData; rep: ReputationData }) {
  const connected = Object.fromEntries(engines.map((e) => [e.key, e.connected]));
  const ran = Object.fromEntries(engines.map((e) => [e.key, e.ran !== false]));
  const failing = Object.fromEntries(engines.filter((e) => e.failing).map((e) => [e.key, e.failing as string]));
  const present = [...new Set(Object.keys(d.byEngine.visibility ? Object.fromEntries((d.byEngine.visibility ?? []).map((b) => [b.engine, 1])) : {}))];
  const open = d.recs.filter((r) => r.priority === "High").length;
  return (
    <>
      <Suspense fallback={null}>
        <JumpRow sections={SECTIONS.map((s) => (s.id === "recommendations" ? { ...s, count: open } : s))} engines={{ connected, ran, failing, matching }} />
      </Suspense>
      <Section id="overview" title="Overview" desc="How often AI answers name you, how early, and in what tone. Click a card to chart that metric."><Overview d={d} /></Section>
      <Section id="prompts" title="Prompts" desc={`Every tracked prompt with its demand, results and position in each engine. ${d.prompts.length} shown.`}><PromptsSection d={d} engines={engines} /></Section>
      <Section id="competitors" title="Competitors" desc="Brands named in the same answers, found automatically."><CompetitorsSection d={d} canEdit={canEdit} onAction={competitorAction} /></Section>
      <Section id="citations" title="Citations" desc="The pages and sites AI engines link to in these answers."><CitationsSection d={d} /></Section>
      <Section id="sentiment" title="Sentiment" desc="How AI talks about you and the brands next to you."><SentimentSection d={d} rep={rep} canEdit={canEdit} /></Section>
      <Section id="fanouts" title="Fanouts" desc="The web searches engines run behind your prompts."><FanoutsSection d={d} engines={present} /></Section>
      <Section id="in-app" title="In-app results" desc="What the ChatGPT, Copilot and Google apps show that their APIs do not."><InAppSection d={inApp} /></Section>
      <Section id="traffic" title="AI traffic" desc="People who came to your site from AI answers, and which AI sent them."><TrafficSection d={d} /></Section>
      <Section id="bot-visits" title="AI bot visits" desc="AI bots and assistants reading your pages. These are machines, not people."><BotSection b={bots} canEdit={canEdit} /></Section>
      <Section id="recommendations" title="Recommendations" desc="What to fix first, with the evidence. Updated with every run."><RecsSection d={d} /></Section>
    </>
  );
}
