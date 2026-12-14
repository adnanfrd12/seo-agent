import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AivContext } from "./context";
import { registrableDomain } from "./extract";
import { brandStats, type BrandRow, type CiteRow, type RunRow } from "./metrics";

export type PStatus = "missing" | "lead" | "win";
export interface CompRow { name: string; domain: string | null; confirmed: boolean; named: number; you: number; missing: number; lead: number; win: number; demand: number }
export interface PromptLine { id: string; text: string; status: PStatus; ai: number | null; google: number | null; yourPos: number | null; theirPos: number | null; yourEngines: string[]; theirEngines: string[]; winEngines: string[]; topic: string; page: string | null; site: string | null }
export interface EngineGap { engine: string; their: number; yours: number; gap: number; leader: "them" | "you" | "tie"; prompts: number }
export interface TopicLine { topic: string; prompts: number; missing: number; lead: number; win: number }
export interface PageLine { url: string; title: string | null; citations: number; prompts: number; engines: string[]; promptIds: string[] }
export interface SiteLine { domain: string; names: number; you: number; prompts: number; pages: number; both: "them" | "both" | "you"; gap: number; example: string | null }
export interface ScoreCol { name: string; isYou: boolean; visibility: number; position: number | null; top3: number; sites: number; citations: number; sentiment: number | null }
export interface ActionLine { id: string; type: "Get mentioned" | "Create page" | "Improve page"; action: string; prompts: number; demand: number; impact: "High" | "Medium" | "Low"; effort: "High" | "Medium" | "Low"; evidence: "Strong" | "Mixed"; why: string; steps: string[]; promptTexts: string[] }
export interface CompetitiveData {
  windowDays: number; own: string; ownDomain: string | null; runs: number;
  competitors: CompRow[]; selected: string | null;
  cards: { missing: number; lead: number; win: number; demand: number; pages: number; sites: number };
  byEngine: EngineGap[]; byTopic: TopicLine[]; prompts: PromptLine[]; pages: PageLine[]; sites: SiteLine[];
  scorecard: ScoreCol[]; why: string; plan: ActionLine[]; hasData: boolean;
}

const WINDOW = 90;
const CHUNK = 250;
const norm = (s: string) => s.trim().toLowerCase();
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && registrableDomain(a) === registrableDomain(b);

async function inChunks<T>(admin: SupabaseClient, table: string, cols: string, ids: string[]): Promise<T[]> {
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
  const out = await Promise.all(parts.map(async (p) => {
    const { data, error } = await admin.from(table).select(cols).in("run_id", p).limit(20000);
    if (error) throw error;
    return (data ?? []) as T[];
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
  const [{ data: runData }, { data: promptData }, { data: topicData }, { data: compData }] = await Promise.all([
    admin.from("aiv_runs").select("id, prompt_id, engine, run_at, batch_id, detected, mention_count, position, in_top3, owned_citation, sentiment, searched, cost").eq("brand_id", brand.id).is("error", null).gte("run_at", since).limit(20000),
    admin.from("aiv_prompts").select("id, text, ai_volume, search_volume, topic_id").eq("brand_id", brand.id).is("deleted_at", null).limit(20000),
    admin.from("aiv_topics").select("id, name").eq("brand_id", brand.id),
    admin.from("aiv_competitors").select("name, domain, is_confirmed, is_ignored").eq("brand_id", brand.id).limit(5000),
  ]);
  const runs = ((runData ?? []) as RunRow[]).map((r) => ({ ...r, cost: Number(r.cost) }));
  const empty: CompetitiveData = { windowDays: WINDOW, own: brand.brand_name, ownDomain: brand.domain || null, runs: runs.length, competitors: [], selected: null, cards: { missing: 0, lead: 0, win: 0, demand: 0, pages: 0, sites: 0 }, byEngine: [], byTopic: [], prompts: [], pages: [], sites: [], scorecard: [], why: "", plan: [], hasData: false };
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
  const pageLines: PageLine[] = [...pages.entries()].map(([url, e]) => ({ url, title: e.title, citations: e.n, prompts: e.prompts.size, engines: [...e.eng], promptIds: [...e.prompts] })).sort((a, b) => b.citations - a.citations);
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
  const missing = promptsAll.filter((p) => p.status === "missing"), leads = promptsAll.filter((p) => p.status === "lead");
  const groupBy = (ps: PromptLine[]) => { const m = new Map<string, PromptLine[]>(); for (const p of ps) { const a = m.get(p.topic) ?? []; a.push(p); m.set(p.topic, a); } return [...m.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5); };
  const demandOf = (ps: PromptLine[]) => ps.reduce((s, p) => s + (p.ai ?? 0), 0);
  const imp = (n: number): "High" | "Medium" | "Low" => (n >= 8 ? "High" : n >= 3 ? "Medium" : "Low");
  for (const [topic, ps] of groupBy(missing)) plan.push({ id: `create-${topic}`, type: "Create page", action: `Create a page that answers the ${topic} questions where ${selected} is named instead of you`, prompts: ps.length, demand: demandOf(ps), impact: imp(ps.length), effort: "Medium", evidence: "Strong", why: `${ps.length} prompt${ps.length === 1 ? "" : "s"} in ${topic} name ${selected} and not ${brand.brand_name}. ${ps.filter((p) => p.page).length ? `${ps.filter((p) => p.page).length} of them cite a ${selected} page.` : ""}`.trim(), steps: ["Open the prompts listed under this action and group them into one page or a small set of pages.", "Put the direct answer in the first third of the page, with the figures people ask for.", "Use headings that match the searches the engines run for these prompts (see the Fanouts section of the report).", "Run the tracker again after the page is live to see if you are named."], promptTexts: ps.map((p) => p.text) });
  for (const [topic, ps] of groupBy(leads)) plan.push({ id: `improve-${topic}`, type: "Improve page", action: `Improve your ${topic} pages so you rank above ${selected}`, prompts: ps.length, demand: demandOf(ps), impact: imp(ps.length), effort: "Low", evidence: "Strong", why: `You are named on ${ps.length} ${topic} prompt${ps.length === 1 ? "" : "s"} but ${selected} ranks higher.`, steps: ["Compare your answer with the page they get cited for on each prompt.", "Move the answer higher and add what theirs has that yours does not.", "Refresh the page date once the content is updated."], promptTexts: ps.map((p) => p.text) });
  const only = siteLines.filter((s) => s.both === "them").slice(0, 10);
  if (only.length) plan.push({ id: "mentioned", type: "Get mentioned", action: `Get named on the ${only.length} sites that name ${selected} and not you`, prompts: new Set(only.flatMap((s) => [...(sites.get(s.domain)?.prompts ?? [])])).size, demand: 0, impact: only.length >= 5 ? "High" : "Medium", effort: "High", evidence: "Strong", why: `Other sites naming a brand is one of the strongest signals AI engines use. ${only.map((s) => s.domain).slice(0, 4).join(", ")} name ${selected} and not ${brand.brand_name}.`, steps: ["Open each site in the Who mentions them table and read how it names them.", "Decide which ones accept contributions, listings or reviews.", "Prepare your pitch and send it yourself. Nothing is sent automatically."], promptTexts: [] });
  plan.sort((a, b) => b.demand - a.demand || b.prompts - a.prompts);

  return { ...empty, hasData: true, competitors: list, selected, cards, byEngine, byTopic, prompts: promptsAll.sort((a, b) => (b.ai ?? 0) - (a.ai ?? 0)), pages: pageLines, sites: siteLines, scorecard, why, plan };
}
