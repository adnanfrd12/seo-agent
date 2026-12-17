import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pagedRows } from "@/lib/db/paged";
import type { AivContext } from "./context";
import { registrableDomain } from "./extract";
import { brandStats, type BrandRow, type CiteRow, type RunRow } from "./metrics";

export type PStatus = "missing" | "lead" | "win";
export interface CompRow { name: string; domain: string | null; confirmed: boolean; named: number; you: number; missing: number; lead: number; win: number; demand: number }
export interface PromptLine { id: string; text: string; status: PStatus; ai: number | null; google: number | null; yourPos: number | null; theirPos: number | null; yourEngines: string[]; theirEngines: string[]; winEngines: string[]; topic: string; page: string | null; site: string | null }
export interface EngineGap { engine: string; their: number; yours: number; gap: number; leader: "them" | "you" | "tie"; prompts: number }
export interface TopicLine { topic: string; prompts: number; missing: number; lead: number; win: number }
export type Gap = "No page" | "Thinner" | "Older" | "Answer buried" | "Match" | "Not read";
export interface PageScan { read: boolean; error: string | null; type: string | null; words: number | null; updated: string | null; answerEarly: boolean | null; hasTable: boolean | null; hasList: boolean | null; figures: number | null; schema: string[]; headings: { level: number; text: string }[]; scannedAt: string | null }
export interface PageLine {
  url: string; title: string | null; citations: number; prompts: number; engines: string[]; promptIds: string[];
  scan: PageScan; closest: { url: string; overlap: number; scan: PageScan } | null; gap: Gap;
}
export interface MarketLine { question: string; platform: string; ai: number | null; google: number | null; cited: boolean; sources: { url: string; domain: string; title: string | null }[]; tracked: boolean }
export interface SiteLine { domain: string; names: number; you: number; prompts: number; pages: number; both: "them" | "both" | "you"; gap: number; example: string | null }
export interface ScoreCol { name: string; isYou: boolean; visibility: number; position: number | null; top3: number; sites: number; citations: number; sentiment: number | null }
export type ActionStatus = "suggested" | "planned" | "in_progress" | "done" | "dismissed";
export interface Share { you: number; them: number; runs: number }
export interface ActionLine {
  id: string; type: "Get mentioned" | "Create page" | "Improve page"; action: string; prompts: number; demand: number; impact: "High" | "Medium" | "Low"; effort: "High" | "Medium" | "Low"; evidence: "Strong" | "Mixed"; why: string; steps: string[]; promptTexts: string[];
  promptIds: string[]; current: Share; status: ActionStatus; doneAt: string | null; baseline: (Share & { at: string }) | null; after: Share | null;
}
export interface CompetitiveData {
  windowDays: number; own: string; ownDomain: string | null; runs: number;
  competitors: CompRow[]; selected: string | null;
  cards: { missing: number; lead: number; win: number; demand: number; pages: number; sites: number };
  byEngine: EngineGap[]; byTopic: TopicLine[]; prompts: PromptLine[]; pages: PageLine[]; sites: SiteLine[];
  scorecard: ScoreCol[]; why: string; plan: ActionLine[]; hasData: boolean;
  compDomain: string | null; scan: { read: number; total: number; lastRead: string | null };
  market: { rows: MarketLine[]; fetchedAt: string | null };
}

const WINDOW = 90;
const NO_SCAN: PageScan = { read: false, error: null, type: null, words: null, updated: null, answerEarly: null, hasTable: null, hasList: null, figures: null, schema: [], headings: [], scannedAt: null };
type PageRow = { url: string; page_type: string | null; word_count: number | null; last_modified: string | null; answer_early: boolean | null; has_table: boolean | null; has_list: boolean | null; figures: number | null; schema_types: string[] | null; headings: { level: number; text: string }[] | null; fetch_error: string | null; scanned_at: string | null; fetched_at: string | null; title: string | null };
const scanOf = (r: PageRow | undefined): PageScan => (!r ? NO_SCAN : {
  read: !!r.scanned_at, error: r.fetch_error, type: r.page_type, words: r.word_count, updated: r.last_modified, answerEarly: r.answer_early, hasTable: r.has_table,
  hasList: r.has_list, figures: r.figures, schema: r.schema_types ?? [], headings: r.headings ?? [], scannedAt: r.scanned_at,
});
/** How your closest page compares with theirs on what can be measured from both pages. */
export function gapOf(their: PageScan, mine: PageScan | null): Gap {
  if (!mine) return "No page";
  if (!their.read || !mine.read) return "Not read";
  if (their.words && mine.words != null && mine.words < their.words * 0.7) return "Thinner";
  if (their.updated && mine.updated && new Date(their.updated).getTime() - new Date(mine.updated).getTime() > 90 * 864e5) return "Older";
  if (their.answerEarly && mine.answerEarly === false) return "Answer buried";
  return "Match";
}
const CHUNK = 250;
const norm = (s: string) => s.trim().toLowerCase();
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && registrableDomain(a) === registrableDomain(b);

async function inChunks<T>(admin: SupabaseClient, table: string, cols: string, ids: string[]): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
  // read page by page: the database returns at most 1,000 rows per request
  const out = await Promise.all(parts.map(async (p) => {
    const { data, error } = await pagedRows<T>((from, to) => admin.from(table).select(cols).in("run_id", p).order("id").range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: unknown }>, 200_000);
    if (error) throw error;
    return data;
  }));
  return out.flat();
}

/**
 * Competitive research from the client's own runs: who is named instead of the brand, on which prompts and engines,
 * which of their pages and which other sites sit behind it, and a rule-based plan. Page reading, page scans and the wider
 * prompt database are separate paid steps and are not part of this loader.
 */
export async function loadCompetitive(ctx: AivContext, pick: string | null): Promise<CompetitiveData> {
  const { admin, brand } = ctx;
  const since = new Date(Date.now() - WINDOW * 864e5).toISOString();
  type Q = PromiseLike<{ data: never[] | null; error: unknown }>;
  const [{ data: runData }, { data: promptData }, { data: topicData }, { data: compData }] = await Promise.all([
    // answered rows only: "not shown" Google answers and stored errors never count as "not named"
    pagedRows<RunRow>((from, to) => admin.from("aiv_runs").select("id, prompt_id, engine, run_at, batch_id, detected, mention_count, position, in_top3, owned_citation, sentiment, searched, cost").eq("brand_id", brand.id).is("error", null).eq("outcome", "answered").gte("run_at", since).order("run_at").order("id").range(from, to) as unknown as Q, 200_000),
    pagedRows<{ id: string; text: string; ai_volume: number | null; search_volume: number | null; topic_id: string | null }>((from, to) => admin.from("aiv_prompts").select("id, text, ai_volume, search_volume, topic_id").eq("brand_id", brand.id).is("deleted_at", null).order("id").range(from, to) as unknown as Q),
    admin.from("aiv_topics").select("id, name").eq("brand_id", brand.id),
    admin.from("aiv_competitors").select("name, domain, is_confirmed, is_ignored").eq("brand_id", brand.id).limit(5000),
  ]);
  const runs = ((runData ?? []) as RunRow[]).map((r) => ({ ...r, cost: Number(r.cost) }));
  const empty: CompetitiveData = { windowDays: WINDOW, own: brand.brand_name, ownDomain: brand.domain || null, runs: runs.length, competitors: [], selected: null, cards: { missing: 0, lead: 0, win: 0, demand: 0, pages: 0, sites: 0 }, byEngine: [], byTopic: [], prompts: [], pages: [], sites: [], scorecard: [], why: "", plan: [], hasData: false, compDomain: null, scan: { read: 0, total: 0, lastRead: null }, market: { rows: [], fetchedAt: null } };
  if (!runs.length) return empty;

  const ids = runs.map((r) => r.id);
  const [brands, cites] = await Promise.all([
    inChunks<BrandRow>(admin, "aiv_run_brands", "run_id, brand_name, domain, position, mention_count, is_own, sentiment", ids),
    inChunks<CiteRow>(admin, "aiv_run_citations", "run_id, url, canonical_url, domain, title, is_owned, near_brand_mention", ids),
  ]);
  const topicName = new Map((topicData ?? []).map((t) => [t.id, t.name as string]));
  const promptBy = new Map((promptData ?? []).map((p) => [p.id, p]));
  const runBy = new Map(runs.map((r) => [r.id, r]));
  const ignored = new Set((compData ?? []).filter((c) => c.is_ignored).map((c) => norm(c.name)));
  const confirmed = new Set((compData ?? []).filter((c) => c.is_confirmed && !c.is_ignored).map((c) => norm(c.name)));
  const domainOfComp = new Map((compData ?? []).filter((c) => c.domain).map((c) => [norm(c.name), c.domain as string]));

  // every competitor named in these runs, keyed by lower-case name; own brand rows are not competitors
  const byComp = new Map<string, { name: string; domain: string | null; rows: BrandRow[] }>();
  for (const b of brands) {
    if (b.is_own) continue;
    const k = norm(b.brand_name);
    if (ignored.has(k)) continue;
    const e = byComp.get(k) ?? { name: b.brand_name, domain: b.domain ?? domainOfComp.get(k) ?? null, rows: [] };
    if (!e.domain && b.domain) e.domain = b.domain;
    e.rows.push(b);
    byComp.set(k, e);
  }
  const ownRuns = new Set(runs.filter((r) => r.detected).map((r) => r.id));

  const statusFor = (rows: BrandRow[]) => {
    const perPrompt = new Map<string, { their: Map<string, number>; mine: Map<string, number | null> }>();
    for (const r of runs) {
      const e = perPrompt.get(r.prompt_id) ?? { their: new Map(), mine: new Map() };
      perPrompt.set(r.prompt_id, e);
      if (r.detected) { const cur = e.mine.get(r.engine); const p = r.position; e.mine.set(r.engine, cur == null ? p : p == null ? cur : Math.min(cur, p)); }
    }
    for (const b of rows) {
      const run = runBy.get(b.run_id); if (!run) continue;
      const e = perPrompt.get(run.prompt_id)!;
      const cur = e.their.get(run.engine);
      e.their.set(run.engine, cur == null ? b.position : Math.min(cur, b.position));
    }
    return perPrompt;
  };

  const lines = (rows: BrandRow[], comp: { name: string; domain: string | null }): PromptLine[] => {
    const perPrompt = statusFor(rows);
    const citedByPrompt = new Map<string, Map<string, number>>();
    const siteByPrompt = new Map<string, Map<string, number>>();
    const runIdsNaming = new Set(rows.map((b) => b.run_id));
    for (const c of cites) {
      if (!runIdsNaming.has(c.run_id)) continue;
      const run = runBy.get(c.run_id)!;
      const into = same(c.domain, comp.domain) ? citedByPrompt : !c.is_owned && !same(c.domain, brand.domain) ? siteByPrompt : null;
      if (!into) continue;
      const key = same(c.domain, comp.domain) ? c.canonical_url : c.domain;
      const m = into.get(run.prompt_id) ?? new Map(); m.set(key, (m.get(key) ?? 0) + 1); into.set(run.prompt_id, m);
    }
    const top = (m?: Map<string, number>) => (m ? [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null : null);
    const out: PromptLine[] = [];
    for (const [pid, e] of perPrompt) {
      const p = promptBy.get(pid); if (!p) continue;
      const theirEng = [...e.their.keys()], myEng = [...e.mine.keys()];
      if (!theirEng.length && !myEng.length) continue;
      const theirPos = theirEng.length ? Math.min(...[...e.their.values()]) : null;
      const myPosList = [...e.mine.values()].filter((x): x is number => x != null);
      const yourPos = myPosList.length ? Math.min(...myPosList) : null;
      let status: PStatus;
      if (theirEng.length && !myEng.length) status = "missing";
      else if (theirEng.length && myEng.length) status = theirPos != null && (yourPos == null || theirPos < yourPos) ? "lead" : "win";
      else status = "win";
      if (!theirEng.length && status === "win" && !myEng.length) continue;
      const winEng = theirEng.filter((eng) => !e.mine.has(eng) || ((e.their.get(eng) ?? 99) < (e.mine.get(eng) ?? 99)));
      out.push({
        id: pid, text: p.text, status, ai: p.ai_volume, google: p.search_volume, yourPos, theirPos, yourEngines: myEng, theirEngines: theirEng, winEngines: winEng,
        topic: p.topic_id ? topicName.get(p.topic_id) ?? "Other" : "No topic", page: top(citedByPrompt.get(pid)), site: top(siteByPrompt.get(pid)),
      });
    }
    return out;
  };

  const allRows: CompRow[] = [];
  const cache = new Map<string, PromptLine[]>();
  for (const [k, c] of byComp) {
    const ls = lines(c.rows, c); cache.set(k, ls);
    const sum = (s: PStatus) => ls.filter((x) => x.status === s);
    allRows.push({ name: c.name, domain: c.domain, confirmed: confirmed.has(k), named: new Set(c.rows.map((b) => b.run_id)).size, you: ownRuns.size, missing: sum("missing").length, lead: sum("lead").length, win: sum("win").length, demand: sum("missing").reduce((s, x) => s + (x.ai ?? 0), 0) });
  }
  // the tracked list: confirmed competitors; with none confirmed yet, the most named ones, flagged so the screen can say so
  let list = allRows.filter((r) => r.confirmed);
  if (!list.length) list = [...allRows].sort((a, b) => b.named - a.named).slice(0, 8);
  list.sort((a, b) => b.missing - a.missing || b.named - a.named);
  const selected = list.find((r) => norm(r.name) === norm(pick ?? ""))?.name ?? list[0]?.name ?? null;
  if (!selected) return { ...empty, hasData: true, competitors: [] };
  const key = norm(selected);
  const comp = byComp.get(key)!;
  const promptsAll = cache.get(key) ?? [];

  const cards = { missing: 0, lead: 0, win: 0, demand: 0, pages: 0, sites: 0 };
  for (const p of promptsAll) { if (p.status === "missing") { cards.missing++; cards.demand += p.ai ?? 0; } else if (p.status === "lead") cards.lead++; else cards.win++; }

  const namedRuns = new Set(comp.rows.map((b) => b.run_id));
  // by engine: share of the prompts asked on that engine that name each brand
  const eng = new Map<string, { prompts: Set<string>; their: Set<string>; mine: Set<string> }>();
  for (const r of runs) { const e = eng.get(r.engine) ?? { prompts: new Set(), their: new Set(), mine: new Set() }; eng.set(r.engine, e); e.prompts.add(r.prompt_id); if (namedRuns.has(r.id)) e.their.add(r.prompt_id); if (r.detected) e.mine.add(r.prompt_id); }
  const byEngine: EngineGap[] = [...eng.entries()].map(([engine, e]) => {
    const their = (e.their.size / e.prompts.size) * 100, yours = (e.mine.size / e.prompts.size) * 100;
    const leader: EngineGap["leader"] = Math.abs(their - yours) < 1 ? "tie" : their > yours ? "them" : "you";
    return { engine, their, yours, gap: their - yours, leader, prompts: e.prompts.size };
  }).sort((a, b) => b.gap - a.gap);
  const tp = new Map<string, TopicLine>();
  for (const p of promptsAll) { const t = tp.get(p.topic) ?? { topic: p.topic, prompts: 0, missing: 0, lead: 0, win: 0 }; t.prompts++; t[p.status]++; tp.set(p.topic, t); }
  const byTopic = [...tp.values()].sort((a, b) => b.missing - a.missing || b.prompts - a.prompts);

  // their cited pages: pages of their own domain that were cited in runs that name them
  const pages = new Map<string, { title: string | null; n: number; prompts: Set<string>; eng: Set<string> }>();
  const sites = new Map<string, { them: Set<string>; you: Set<string>; prompts: Set<string>; urls: Set<string>; example: string | null }>();
  for (const c of cites) {
    const run = runBy.get(c.run_id); if (!run) continue;
    if (same(c.domain, comp.domain) && namedRuns.has(c.run_id)) {
      const e = pages.get(c.canonical_url) ?? { title: c.title, n: 0, prompts: new Set(), eng: new Set() };
      e.n++; e.prompts.add(run.prompt_id); e.eng.add(run.engine); pages.set(c.canonical_url, e);
    }
    if (c.is_owned || same(c.domain, brand.domain) || same(c.domain, comp.domain)) continue;
    const s = sites.get(c.domain) ?? { them: new Set(), you: new Set(), prompts: new Set(), urls: new Set(), example: c.url };
    if (namedRuns.has(c.run_id)) s.them.add(c.run_id);
    if (ownRuns.has(c.run_id)) s.you.add(c.run_id);
    if (namedRuns.has(c.run_id) || ownRuns.has(c.run_id)) { s.prompts.add(run.prompt_id); s.urls.add(c.canonical_url); }
    sites.set(c.domain, s);
  }
  // your pages cited on each prompt (any engine, any run in the window): the candidates for "your closest page"
  const ownByPrompt = new Map<string, Map<string, number>>();
  for (const c of cites) {
    if (!(c.is_owned || same(c.domain, brand.domain))) continue;
    const run = runBy.get(c.run_id); if (!run) continue;
    const m = ownByPrompt.get(run.prompt_id) ?? new Map(); m.set(c.canonical_url, (m.get(c.canonical_url) ?? 0) + 1); ownByPrompt.set(run.prompt_id, m);
  }
  const closestFor = (promptIds: string[]): { url: string; overlap: number } | null => {
    const score = new Map<string, number>();
    for (const pid of promptIds) for (const [u] of ownByPrompt.get(pid) ?? []) score.set(u, (score.get(u) ?? 0) + 1);
    const best = [...score].sort((a, b) => b[1] - a[1])[0];
    // below one shared prompt there is no closest page
    return best && best[1] >= 1 ? { url: best[0], overlap: best[1] / Math.max(promptIds.length, 1) } : null;
  };
  const pageBase = [...pages.entries()].map(([url, e]) => ({ url, title: e.title, citations: e.n, prompts: e.prompts.size, engines: [...e.eng], promptIds: [...e.prompts], closestUrl: closestFor([...e.prompts]) })).sort((a, b) => b.citations - a.citations);
  const scanUrls = [...new Set(pageBase.flatMap((p) => [p.url, ...(p.closestUrl ? [p.closestUrl.url] : [])]))];
  const scanRows = new Map<string, PageRow>();
  for (let i = 0; i < scanUrls.length; i += 200) {
    const { data } = await admin.from("aiv_citation_pages").select("url, title, page_type, word_count, last_modified, answer_early, has_table, has_list, figures, schema_types, headings, fetch_error, scanned_at, fetched_at").eq("brand_id", brand.id).in("url", scanUrls.slice(i, i + 200));
    for (const r of (data ?? []) as PageRow[]) scanRows.set(r.url, r);
  }
  const pageLines: PageLine[] = pageBase.map(({ closestUrl, ...p }) => {
    const scan = scanOf(scanRows.get(p.url));
    const closest = closestUrl ? { url: closestUrl.url, overlap: closestUrl.overlap, scan: scanOf(scanRows.get(closestUrl.url)) } : null;
    return { ...p, title: p.title ?? scanRows.get(p.url)?.title ?? null, scan, closest, gap: gapOf(scan, closest?.scan ?? null) };
  });
  const readTimes = [...scanRows.values()].map((r) => r.fetched_at).filter((x): x is string => !!x).sort();
  const scanInfo = { read: pageLines.filter((p) => p.scan.read || p.scan.error).length, total: pageLines.length, lastRead: readTimes[readTimes.length - 1] ?? null };
  const siteLines: SiteLine[] = [...sites.entries()].filter(([, s]) => s.them.size || s.you.size).map(([domain, s]) => ({
    domain, names: s.them.size, you: s.you.size, prompts: s.prompts.size, pages: s.urls.size, example: s.example,
    both: s.them.size && s.you.size ? "both" as const : s.them.size ? "them" as const : "you" as const, gap: s.them.size - s.you.size,
  })).sort((a, b) => b.gap - a.gap || b.names - a.names);
  cards.pages = pageLines.length; cards.sites = siteLines.filter((s) => s.both === "them").length;

  // the scorecard: the brand and every tracked competitor on what the runs can measure
  const stats = brandStats(runs, brands, cites, brand.brand_name);
  const sitesCiting = (b: BrandRow[]) => { const rids = new Set(b.map((x) => x.run_id)); return new Set(cites.filter((c) => rids.has(c.run_id) && !same(c.domain, comp.domain)).map((c) => c.domain)).size; };
  const col = (name: string, isYou: boolean, rowsOf: BrandRow[]): ScoreCol => {
    const s = stats.find((x) => (isYou ? x.isOwn : norm(x.name) === norm(name)));
    return { name, isYou, visibility: s?.visibility ?? 0, position: s?.position ?? null, top3: s?.top3 ?? 0, sites: sitesCiting(isYou ? brands.filter((b) => b.is_own) : rowsOf), citations: s?.citations ?? 0, sentiment: s?.sentiment ?? null };
  };
  const scorecard: ScoreCol[] = [col(brand.brand_name, true, []), ...list.map((c) => col(c.name, false, byComp.get(norm(c.name))?.rows ?? []))];

  const sel = scorecard.find((c) => !c.isYou && norm(c.name) === key)!;
  const me = scorecard[0];
  const why = [
    `${selected} is named in ${sel.visibility.toFixed(0)}% of answers against ${me.visibility.toFixed(0)}% for ${brand.brand_name}, and you are missing from ${cards.missing} prompt${cards.missing === 1 ? "" : "s"} where they appear.`,
    sel.position != null && me.position != null ? `When named, they average position ${sel.position.toFixed(1)} against ${me.position.toFixed(1)} for you.` : null,
    `${sel.sites} other site${sel.sites === 1 ? "" : "s"} appear in the answers that name them${siteLines.filter((s) => s.both === "them").length ? `, and ${siteLines.filter((s) => s.both === "them").length} of those never appear next to you` : ""}.`,
    cards.demand ? `The prompts you miss carry about ${cards.demand.toLocaleString("en-US")} of estimated AI demand.` : null,
  ].filter(Boolean).join(" ");

  // the plan: one action per group, built from the tables above and kept short
  const plan: ActionLine[] = [];
  const fresh = () => ({ promptIds: [] as string[], current: { you: 0, them: 0, runs: 0 }, status: "suggested" as ActionStatus, doneAt: null, baseline: null, after: null });
  const missing = promptsAll.filter((p) => p.status === "missing"), leads = promptsAll.filter((p) => p.status === "lead");
  const groupBy = (ps: PromptLine[]) => { const m = new Map<string, PromptLine[]>(); for (const p of ps) { const a = m.get(p.topic) ?? []; a.push(p); m.set(p.topic, a); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5); };
  const demandOf = (ps: PromptLine[]) => ps.reduce((s, p) => s + (p.ai ?? 0), 0);
  const imp = (n: number): "High" | "Medium" | "Low" => (n >= 8 ? "High" : n >= 3 ? "Medium" : "Low");
  for (const [topic, ps] of groupBy(missing)) plan.push({ id: `create-${topic}`, type: "Create page", action: `Create a page that answers the ${topic} questions where ${selected} is named instead of you`, prompts: ps.length, demand: demandOf(ps), impact: imp(ps.length), effort: "Medium", evidence: "Strong", why: `${ps.length} prompt${ps.length === 1 ? "" : "s"} in ${topic} name ${selected} and not ${brand.brand_name}. ${ps.filter((p) => p.page).length ? `${ps.filter((p) => p.page).length} of them cite a ${selected} page.` : ""}`.trim(), steps: ["Open the prompts listed under this action and group them into one page or a small set of pages.", "Put the direct answer in the first third of the page, with the figures people ask for.", "Use headings that match the searches the engines run for these prompts (see the Fanouts section of the report).", "Run the tracker again after the page is live to see if you are named."], promptTexts: ps.map((p) => p.text), ...fresh() });
  for (const [topic, ps] of groupBy(leads)) plan.push({ id: `improve-${topic}`, type: "Improve page", action: `Improve your ${topic} pages so you rank above ${selected}`, prompts: ps.length, demand: demandOf(ps), impact: imp(ps.length), effort: "Low", evidence: "Strong", why: `You are named on ${ps.length} ${topic} prompt${ps.length === 1 ? "" : "s"} but ${selected} ranks higher.`, steps: ["Compare your answer with the page they get cited for on each prompt.", "Move the answer higher and add what theirs has that yours does not.", "Refresh the page date once the content is updated."], promptTexts: ps.map((p) => p.text), ...fresh() });
  const only = siteLines.filter((s) => s.both === "them").slice(0, 10);
  if (only.length) plan.push({ id: "mentioned", type: "Get mentioned", action: `Get named on the ${only.length} sites that name ${selected} and not you`, prompts: new Set(only.flatMap((s) => [...(sites.get(s.domain)?.prompts ?? [])])).size, demand: 0, impact: only.length >= 5 ? "High" : "Medium", effort: "High", evidence: "Strong", why: `Other sites naming a brand is one of the strongest signals AI engines use. ${only.map((s) => s.domain).slice(0, 4).join(", ")} name ${selected} and not ${brand.brand_name}.`, steps: ["Open each site in the Who mentions them table and read how it names them.", "Decide which ones accept contributions, listings or reviews.", "Prepare your pitch and send it yourself. Nothing is sent automatically."], promptTexts: [], ...fresh() });
  plan.sort((a, b) => b.demand - a.demand || b.prompts - a.prompts);

  // saved status and before/after: share of answers on the action's prompts naming you and naming them
  const textToId = new Map(promptsAll.map((p) => [p.text, p.id]));
  const shareOf = (pids: Set<string>, after: string | null): Share => {
    const rs = runs.filter((r) => pids.has(r.prompt_id) && (!after || r.run_at > after));
    if (!rs.length) return { you: 0, them: 0, runs: 0 };
    const pct = (n: number) => Math.round((n / rs.length) * 1000) / 10;
    return { you: pct(rs.filter((r) => r.detected).length), them: pct(rs.filter((r) => namedRuns.has(r.id)).length), runs: rs.length };
  };
  const { data: saved } = await admin.from("aiv_plan_actions").select("action_key, status, done_at, baseline").eq("brand_id", brand.id).eq("competitor", key);
  const savedBy = new Map((saved ?? []).map((a) => [a.action_key as string, a]));
  for (const a of plan) {
    const pids = a.type === "Get mentioned" ? new Set(only.flatMap((x) => [...(sites.get(x.domain)?.prompts ?? [])])) : new Set(a.promptTexts.map((t) => textToId.get(t)).filter((x): x is string => !!x));
    a.promptIds = [...pids];
    a.current = shareOf(pids, null);
    const sv = savedBy.get(a.id);
    a.status = (sv?.status as ActionStatus) ?? "suggested";
    a.doneAt = (sv?.done_at as string) ?? null;
    a.baseline = (sv?.baseline as ActionLine["baseline"]) ?? null;
    a.after = a.status === "done" && a.doneAt ? shareOf(pids, a.doneAt) : null;
  }

  // the wider prompt database rows for this competitor's site (DataForSEO LLM Mentions)
  const compDomain = comp.domain ? registrableDomain(comp.domain) : null;
  let market: CompetitiveData["market"] = { rows: [], fetchedAt: null };
  if (compDomain) {
    const { data: mm, error: me } = await admin.from("aiv_market_mentions").select("question, platform, ai_search_volume, monthly_searches, cited, sources, fetched_at").eq("brand_id", brand.id).eq("competitor_domain", compDomain).order("ai_search_volume", { ascending: false, nullsFirst: false }).limit(2000);
    if (!me) {
      const tracked = new Set((promptData ?? []).map((p) => norm(p.text as string)));
      market = {
        rows: (mm ?? []).map((m) => ({ question: m.question as string, platform: m.platform as string, ai: m.ai_search_volume as number | null, google: m.monthly_searches as number | null, cited: !!m.cited, sources: (m.sources as MarketLine["sources"]) ?? [], tracked: tracked.has(norm(m.question as string)) })),
        fetchedAt: (mm ?? []).map((m) => m.fetched_at as string).sort().pop() ?? null,
      };
    }
  }

  return { ...empty, hasData: true, competitors: list, selected, cards, byEngine, byTopic, prompts: promptsAll.sort((a, b) => (b.ai ?? 0) - (a.ai ?? 0)), pages: pageLines, sites: siteLines, scorecard, why, plan, compDomain, scan: scanInfo, market };
}
