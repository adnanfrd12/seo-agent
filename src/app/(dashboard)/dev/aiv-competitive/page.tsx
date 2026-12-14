import { notFound } from "next/navigation";
import { Glance, HeadToHead, Plan, PagesTable, PromptsTable, SitesTable, Why, MarketPrompts, RescanButton } from "@/components/aiv/competitive/competitive-view";
import { ToastHost } from "@/components/aiv/dialog";
import { Aiv, PageHead, Section } from "@/components/aiv/ui";
import type { CompetitiveData, PromptLine } from "@/lib/aiv/competitive";

export const metadata = { title: "AI visibility competitive research (synthetic preview)" };

const eng = ["chatgpt", "claude", "aio", "aim", "chatgpt_search"];
const prompts: PromptLine[] = Array.from({ length: 24 }, (_, i) => {
  const status = i % 3 === 0 ? "missing" : i % 3 === 1 ? "lead" : "win";
  return { id: `p${i}`, text: `Synthetic prompt number ${i + 1} about sample topic ${(i % 4) + 1}`, status, ai: 40 + i * 7, google: 90 + i * 11, yourPos: status === "missing" ? null : 1 + (i % 4), theirPos: status === "win" ? null : 1 + (i % 3), yourEngines: status === "missing" ? [] : eng.slice(0, 2), theirEngines: status === "win" ? [] : eng.slice(1, 4), winEngines: status === "win" ? [] : eng.slice(1, 3), topic: `Topic ${(i % 4) + 1}`, page: status === "win" ? null : `https://competitor.example/page-${i}`, site: status === "win" ? null : "directory.example" } as PromptLine;
});
const d: CompetitiveData = {
  windowDays: 90, own: "Sample Brand", ownDomain: "brand.example", runs: 480, selected: "Rival One", hasData: true,
  competitors: [
    { name: "Rival One", domain: "rival-one.example", confirmed: true, named: 210, you: 160, missing: 8, lead: 8, win: 8, demand: 1200 },
    { name: "Rival Two", domain: "rival-two.example", confirmed: true, named: 120, you: 160, missing: 3, lead: 5, win: 16, demand: 340 },
  ],
  cards: { missing: 8, lead: 8, win: 8, demand: 1200, pages: 5, sites: 4 },
  byEngine: eng.map((e, i) => ({ engine: e, their: 60 - i * 8, yours: 40 + i * 3, gap: 20 - i * 11, leader: (i < 2 ? "them" : i === 2 ? "tie" : "you") as "them" | "tie" | "you", prompts: 24 })),
  byTopic: [1, 2, 3, 4].map((t) => ({ topic: `Topic ${t}`, prompts: 6, missing: 4 - t + 1, lead: 2, win: t })),
  prompts,
  pages: Array.from({ length: 5 }, (_, i) => ({ url: `https://rival-one.example/guide-${i}`, title: `Synthetic guide ${i}`, citations: 30 - i * 4, prompts: 9 - i, engines: eng.slice(0, 3), promptIds: [],
    scan: { read: true, error: null, type: i % 2 ? "pricing guide" : "guide", words: 1800 - i * 200, updated: "2026-11-01T00:00:00Z", answerEarly: i < 3, hasTable: i % 2 === 0, hasList: true, figures: 14 - i, schema: ["Article"], headings: [{ level: 1, text: `Synthetic heading ${i}` }], scannedAt: "2026-12-10T00:00:00Z" },
    closest: i < 3 ? { url: `https://brand.example/page-${i}`, overlap: 0.5, scan: { read: true, error: null, type: "service page", words: 700, updated: "2026-05-01T00:00:00Z", answerEarly: false, hasTable: false, hasList: true, figures: 3, schema: [], headings: [], scannedAt: "2026-12-10T00:00:00Z" } } : null,
    gap: (i < 3 ? "Thinner" : "No page") as "Thinner" | "No page" })),
  sites: ["directory.example", "reviews.example", "forum.example", "news.example", "blog.example"].map((domain, i) => ({ domain, names: 12 - i * 2, you: i > 2 ? 3 : 0, prompts: 8 - i, pages: 4, example: `https://${domain}/article`, both: (i > 2 ? "both" : "them") as "both" | "them", gap: 12 - i * 2 - (i > 2 ? 3 : 0) })),
  scorecard: [
    { name: "Sample Brand", isYou: true, visibility: 33, position: 2.4, top3: 22, sites: 9, citations: 40, sentiment: 61 },
    { name: "Rival One", isYou: false, visibility: 44, position: 1.9, top3: 31, sites: 18, citations: 77, sentiment: 58 },
    { name: "Rival Two", isYou: false, visibility: 25, position: 3.1, top3: 12, sites: 6, citations: 21, sentiment: null },
  ],
  compDomain: "rival-one.example", scan: { read: 5, total: 5, lastRead: "2026-12-10T00:00:00Z" },
  market: { fetchedAt: "2026-12-10T00:00:00Z", rows: [1, 2, 3].map((i) => ({ question: `Synthetic market question ${i}`, platform: i % 2 ? "google" : "chat_gpt", ai: 900 - i * 200, google: 400, cited: i !== 3, sources: [{ url: "https://rival-one.example/guide-1", domain: "rival-one.example", title: null }], tracked: i === 1 })) },
  why: "Rival One is named in 44% of answers against 33% for Sample Brand, and you are missing from 8 prompts where they appear. When named, they average position 1.9 against 2.4 for you.",
  plan: [
    { id: "a", type: "Create page", action: "Create a page that answers the Topic 1 questions where Rival One is named instead of you", prompts: 4, demand: 640, impact: "Medium", effort: "Medium", evidence: "Strong", why: "4 prompts in Topic 1 name Rival One and not Sample Brand.", steps: ["Group the prompts into one page.", "Put the answer in the first third."], promptTexts: ["Synthetic prompt A", "Synthetic prompt B"], promptIds: [], current: { you: 20, them: 60, runs: 40 }, status: "done", doneAt: "2026-11-20T00:00:00Z", baseline: { you: 10, them: 65, runs: 30, at: "2026-11-20T00:00:00Z" }, after: { you: 30, them: 55, runs: 10 } },
    { id: "b", type: "Get mentioned", action: "Get named on the 4 sites that name Rival One and not you", prompts: 6, demand: 0, impact: "Medium", effort: "High", evidence: "Strong", why: "Other sites naming a brand is a strong signal.", steps: ["Open each site.", "Send your own pitch."], promptTexts: [], promptIds: [], current: { you: 10, them: 50, runs: 20 }, status: "suggested", doneAt: null, baseline: null, after: null },
  ],
};

/** Dev-only: the Competitive research screen filled with obviously synthetic numbers, to check its layout. 404 in production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Aiv><ToastHost><div className="aiv-pc">
      <p className="aiv-note" style={{ marginBottom: 12 }}>Synthetic preview. Every number here is made up to check the layout. Real data is on /ai-visibility/competitive.</p>
      <PageHead title="Competitive research" meta={<>Brand <b>{d.own}</b> · Competitor <b>{d.selected}</b></>} />
      <Section id="head" title="Head to head"><Glance d={d} /><div className="mt" /><HeadToHead d={d} /></Section>
      <Section id="prompts" title="Prompts they win"><PromptsTable d={d} /><MarketPrompts d={d} /></Section>
      <Section id="pages" title="Their cited pages" actions={<RescanButton d={d} />}><PagesTable d={d} /></Section>
      <Section id="sites" title="Who mentions them"><SitesTable d={d} /></Section>
      <Section id="why" title="Why they win"><Why d={d} /></Section>
      <Section id="plan" title="Game plan"><Plan d={d} /></Section>
    </div></ToastHost></Aiv>
  );
}
