import { notFound } from "next/navigation";
import { Aiv, PageHead } from "@/components/aiv/ui";
import { ToastHost } from "@/components/aiv/dialog";
import { FilterBar } from "@/components/aiv/report/filters";
import { ReportBody } from "@/components/aiv/report/report-body";
import { ENGINES } from "@/lib/aiv/engines";
import { synthetic } from "./synthetic";

export const metadata = { title: "AI visibility report (synthetic preview)" };

/** Dev-only: the report's layout filled with obviously synthetic numbers, to check it against the reference. 404 in production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  const d = synthetic();
  return (
    <Aiv>
      <ToastHost>
        <div className="aiv-pc">
          <p className="aiv-note" style={{ marginBottom: 12 }}>Synthetic preview. Every number here is made up to check the layout. Real data is on /ai-visibility.</p>
          <PageHead title="AI visibility report" meta={<>Tracker <b>{d.meta.trackerName}</b> · Engines <b>{d.meta.engines} of {d.meta.enginesTotal}</b> · Prompts <b>{d.meta.prompts}</b> · Answers <b>{d.meta.answers}</b></>} filters={<FilterBar days={90} rangeLabel="Sep 15 to Dec 14, 2026" topic={null} tag={null} list={null} region={null} options={d.options} />} />
          <ReportBody d={d} engines={ENGINES.map((e) => ({ key: e.key, connected: ["chatgpt", "claude", "aio", "aim", "chatgpt_search"].includes(e.key) }))} canEdit={false}
            bots={{ connected: true, days: 30, total: 1240, live: 310, search: 520, training: 410, lastDay: "2026-12-13", byPlatform: [{ platform: "OpenAI", requests: 700 }, { platform: "Anthropic", requests: 300 }, { platform: "Perplexity", requests: 240 }], byBot: [{ bot: "GPTBot", platform: "OpenAI", category: "training", requests: 410, pages: 80, lastDay: "2026-12-13" }, { bot: "ChatGPT-User", platform: "OpenAI", category: "live", requests: 290, pages: 40, lastDay: "2026-12-13" }], notFound: [{ path: "/old-synthetic-page", requests: 12, bots: ["GPTBot"], suggest: "/synthetic-page" }], topPages: [{ path: "/synthetic-guide", requests: 120, live: 40, bots: 3 }], files: [{ bot: "GPTBot", robots: 6, sitemap: 2, lastDay: "2026-12-13" }], daily: Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, live: 8 + (i % 5), search: 15 + (i % 7), training: 12 + (i % 4) })) }}
            inApp={{ forms: [], shopping: [], places: [{ name: "Synthetic Place", position: 1, rating: 4.6, reviews: 120, isOwn: true, count: 3 }] }}
            rep={{ latest: { id: "x", status: "done", stage: "done", overall: 62, awareness: 75, lowData: false, pillars: ["Value", "Quality", "Trust", "Employees", "Care", "Innovation", "Reputation", "Principles"].map((p, i) => ({ pillar: p, score: i === 3 ? null : 40 + i * 6, note: null, topics: [] })), summary: ["Synthetic summary line one.", "Synthetic summary line two."], explanation: "Synthetic explanation.", cost: 0.4, startedAt: "2026-12-10T00:00:00Z", finishedAt: "2026-12-10T00:10:00Z", error: null, engines: ["claude"], progress: { done: 24, total: 24 } }, previous: { overall: 58, finishedAt: "2026-12-03T00:00:00Z" }, estimate: 0.45, engines: ["claude"], dropped: [], canRerunAt: null }} />
        </div>
      </ToastHost>
    </Aiv>
  );
}
