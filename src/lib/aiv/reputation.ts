import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { anthropic } from "@/lib/ai/claude";
import { configForClient, type OrgConfig } from "@/lib/org/config";
import { ENGINE } from "./engines";
import { JUDGE_MODEL, JUDGE_RATE } from "./judge";
import { budgetBlock, budgetOf, priceCall, ratesFor, recordUsage } from "./pricing";
import { answer, engineConnected, NotAvailable } from "./providers";
import { Blocked, enqueue, type Job, type Outcome } from "./queue";

/**
 * The deep reputation run (brief section 10): eight pillars, 3 topics each (24), one web-search retrieval prompt per
 * topic on every connected engine that can search, one scoring call per stored answer, then scores rolled up in code:
 * engine → topic → pillar → overall. Every step is a job, so a run survives function time limits and resumes.
 * The prompts are the templates below (the file fallback); each stored answer and score carries the template hash.
 */
export const PILLARS = ["Value", "Quality", "Trust", "Employees", "Care", "Innovation", "Reputation", "Principles"] as const;
export type Pillar = (typeof PILLARS)[number];
export const TOPICS_PER_PILLAR = 3;
export const TOPIC_COUNT = PILLARS.length * TOPICS_PER_PILLAR;
const MANUAL_GAP_MIN = 60;
const MIN_ANSWER = 400;

/** About 10 topics per pillar, each with a one-line explanation. */
export const TAXONOMY: Record<Pillar, { topic: string; why: string }[]> = {
  Value: [
    { topic: "pricing", why: "Whether prices are seen as fair for what is delivered." },
    { topic: "value for money", why: "Whether customers feel they get more than they pay for." },
    { topic: "hidden fees", why: "Surprise charges, add-ons or unclear quotes." },
    { topic: "quotes and estimates", why: "How clear and accurate quotes are." },
    { topic: "discounts and offers", why: "Deals, promotions and loyalty pricing." },
    { topic: "payment options", why: "Financing, payment plans and accepted methods." },
    { topic: "price transparency", why: "Whether prices are published and easy to understand." },
    { topic: "cost compared to competitors", why: "How the price stacks up against alternatives." },
    { topic: "warranty value", why: "What the guarantee or warranty is worth in practice." },
    { topic: "long-term cost", why: "Maintenance, durability and total cost over time." },
  ],
  Quality: [
    { topic: "product quality", why: "How good the products or materials are." },
    { topic: "workmanship", why: "Skill and care in the work itself." },
    { topic: "durability", why: "How long the result lasts." },
    { topic: "consistency", why: "Whether quality is the same every time." },
    { topic: "attention to detail", why: "Finish, neatness and small things done right." },
    { topic: "results", why: "Whether the outcome matches what was promised." },
    { topic: "materials and suppliers", why: "The brands and parts used." },
    { topic: "speed of delivery", why: "Turnaround time and meeting deadlines." },
    { topic: "defects and returns", why: "How often things go wrong and need redoing." },
    { topic: "expertise", why: "Knowledge and qualifications behind the work." },
  ],
  Trust: [
    { topic: "honesty", why: "Whether the business tells the truth to customers." },
    { topic: "reliability", why: "Showing up and doing what was agreed." },
    { topic: "licensing and insurance", why: "Proper licences, certifications and cover." },
    { topic: "complaints", why: "The volume and nature of complaints." },
    { topic: "online reviews", why: "What review sites say overall." },
    { topic: "contracts and terms", why: "Fair, clear agreements." },
    { topic: "data and privacy", why: "How customer information is handled." },
    { topic: "scam or fraud reports", why: "Any reports of deceptive practices." },
    { topic: "keeping promises", why: "Delivering on guarantees and commitments." },
    { topic: "accreditations", why: "BBB, trade bodies and other endorsements." },
  ],
  Employees: [
    { topic: "staff friendliness", why: "How pleasant the team is to deal with." },
    { topic: "staff knowledge", why: "Whether staff know their products and services." },
    { topic: "professionalism", why: "Conduct, punctuality and presentation." },
    { topic: "workplace culture", why: "What it is like to work there." },
    { topic: "employee reviews", why: "What employees say on job sites." },
    { topic: "training", why: "How well staff are trained." },
    { topic: "staff turnover", why: "Whether people stay or leave quickly." },
    { topic: "management", why: "How the business is led." },
    { topic: "pay and benefits", why: "How employees are rewarded." },
    { topic: "communication with staff", why: "How the team keeps customers informed." },
  ],
  Care: [
    { topic: "customer service", why: "Overall service experience." },
    { topic: "responsiveness", why: "How quickly calls and messages are answered." },
    { topic: "after-sales support", why: "Help after the sale or job is done." },
    { topic: "complaint handling", why: "How problems are resolved." },
    { topic: "refunds", why: "Willingness to refund or make things right." },
    { topic: "communication", why: "Updates and clarity during the work." },
    { topic: "accessibility", why: "Ease of reaching and dealing with the business." },
    { topic: "personal attention", why: "Whether customers feel listened to." },
    { topic: "booking and scheduling", why: "How easy it is to arrange a time." },
    { topic: "follow-up", why: "Checking in after the job is done." },
  ],
  Innovation: [
    { topic: "new products", why: "Fresh products or services on offer." },
    { topic: "technology", why: "Use of modern tools and equipment." },
    { topic: "online experience", why: "Website, online booking and digital tools." },
    { topic: "design", why: "Style and modern design choices." },
    { topic: "industry leadership", why: "Whether it sets trends others follow." },
    { topic: "custom solutions", why: "Tailoring work to each customer." },
    { topic: "efficiency", why: "Smarter, faster ways of working." },
    { topic: "eco-friendly options", why: "Green products and methods." },
    { topic: "awards", why: "Recognition for new ideas or quality." },
    { topic: "partnerships", why: "Notable suppliers or collaborators." },
  ],
  Reputation: [
    { topic: "brand awareness", why: "How well known the business is." },
    { topic: "word of mouth", why: "Recommendations from people who used it." },
    { topic: "media coverage", why: "Press and news mentions." },
    { topic: "history and experience", why: "Years in business and track record." },
    { topic: "notable clients", why: "Well-known customers or projects." },
    { topic: "social media", why: "Presence and tone on social platforms." },
    { topic: "community standing", why: "How locals see the business." },
    { topic: "comparison with rivals", why: "How it is ranked against competitors." },
    { topic: "expert opinions", why: "What industry experts say." },
    { topic: "controversies", why: "Disputes, lawsuits or public problems." },
  ],
  Principles: [
    { topic: "ethics", why: "Doing business the right way." },
    { topic: "sustainability", why: "Environmental responsibility." },
    { topic: "community involvement", why: "Charity, sponsorships and local support." },
    { topic: "diversity and inclusion", why: "Fair and inclusive practices." },
    { topic: "fair treatment of customers", why: "Treating every customer fairly." },
    { topic: "local ownership", why: "Whether it is locally owned and run." },
    { topic: "safety", why: "Safety standards for staff and customers." },
    { topic: "compliance", why: "Following laws and industry rules." },
    { topic: "mission and values", why: "What the business says it stands for." },
    { topic: "supplier standards", why: "Responsible sourcing." },
  ],
};

const TEMPLATES = {
  retrieval: { key: "reputation.retrieval.v1", body: "What do customers, reviewers and the web say about {brand} ({domain}) regarding {topic}? Search the web. Give specific, sourced points, both positive and negative, and say plainly if little is known." },
  evaluation: { key: "reputation.evaluation.v1", body: "You judge how an AI answer portrays a business on one reputation topic. Read the answer and score the portrayal of {brand} on \"{topic}\" ({pillar}) from -10 (very negative) to +10 (very positive); 0 when neutral or nothing specific is said. Give the sentiment and a one-sentence rationale that quotes or paraphrases the answer. Judge only what the answer says, never outside knowledge." },
  topics: { key: "reputation.topics.v1", body: "Pick exactly 3 topics per pillar, only from the list given, that matter most for people choosing {brand} ({industry}). Return the exact topic names." },
  summary: { key: "reputation.summary.v1", body: "Write three short bullets summarising this business's AI reputation and one short note per pillar, from the scores and rationales only." },
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

/** The engines a reputation run uses: connected, able to search, and not switched off. */
export async function reputationEngines(admin: SupabaseClient, cfg: OrgConfig): Promise<{ use: string[]; dropped: { engine: string; reason: string }[] }> {
  const { data: sw } = await admin.from("aiv_switches").select("key, enabled").like("key", "engine:%");
  const off = new Set((sw ?? []).filter((s) => !s.enabled).map((s) => String(s.key).slice(7)));
  const use: string[] = [], dropped: { engine: string; reason: string }[] = [];
  for (const e of Object.values(ENGINE)) {
    if (e.capture === "app") { dropped.push({ engine: e.key, reason: "needs app capture" }); continue; }
    if (!e.searches) { dropped.push({ engine: e.key, reason: "cannot search the web" }); continue; }
    if (!engineConnected(e.key, cfg)) { dropped.push({ engine: e.key, reason: "not connected" }); continue; }
    if (off.has(e.key)) { dropped.push({ engine: e.key, reason: "switched off by an admin" }); continue; }
    use.push(e.key);
  }
  return { use, dropped };
}

/** Dollars a run is expected to cost: every retrieval answer plus one scoring call each, plus topic picking and the summary. */
export function reputationEstimate(engines: string[]) {
  const answers = engines.reduce((s, k) => s + TOPIC_COUNT * (ENGINE[k]?.pricePerAnswer ?? 0), 0);
  const scoring = engines.length * TOPIC_COUNT * 0.002;
  return Math.round((answers + scoring + 0.02) * 100) / 100;
}

export const fingerprintOf = (b: { brand_name: string; domain: string | null; brand_variants: string[] }) =>
  createHash("sha256").update([b.brand_name, b.domain ?? "", ...[...b.brand_variants].map((v) => v.toLowerCase()).sort()].join("|")).digest("hex");

const touch = (admin: SupabaseClient, runId: string, patch: Record<string, unknown> = {}) =>
  admin.from("aiv_reputation_runs").update({ ...patch, last_activity_at: new Date().toISOString() }).eq("id", runId);

/**
 * The one entry point for every run (manual Re-run, weekly schedule, admin action). Enforces the global switch, one live
 * run per brand, and 60 minutes between manual runs. Returns the run id or an error a person can read.
 */
export async function startReputation(admin: SupabaseClient, clientId: string, brandId: string, trigger: "manual" | "weekly" | "admin"): Promise<{ ok: true; runId: string; estimate: number; engines: string[] } | { ok: false; error: string }> {
  const { data: sw } = await admin.from("aiv_switches").select("enabled").eq("key", "reputation").maybeSingle();
  if (sw && !sw.enabled) return { ok: false, error: "The deep reputation run is switched off by an admin." };
  const { data: b } = await admin.from("aiv_brands").select("id, brand_name, domain, brand_variants, industry, is_active, deleted_at").eq("id", brandId).maybeSingle();
  if (!b || b.deleted_at || !b.is_active) return { ok: false, error: "The brand is switched off." };
  const { data: last } = await admin.from("aiv_reputation_runs").select("id, status, started_at, trigger, fingerprint, topics").eq("brand_id", brandId).order("started_at", { ascending: false }).limit(10);
  if ((last ?? []).some((r) => r.status === "running")) return { ok: false, error: "A reputation run for this brand is already going." };
  const lastManual = (last ?? []).find((r) => r.trigger === "manual");
  if (trigger === "manual" && lastManual && Date.now() - new Date(lastManual.started_at as string).getTime() < MANUAL_GAP_MIN * 60_000)
    return { ok: false, error: `Re-run is allowed once every ${MANUAL_GAP_MIN} minutes. Try again later.` };
  const cfg = await configForClient(clientId);
  const { use } = await reputationEngines(admin, cfg);
  if (!use.length) return { ok: false, error: "No connected engine can search the web. Connect Claude, ChatGPT, Gemini, Perplexity or another search engine in Integrations." };
  if (!cfg.has("ANTHROPIC_API_KEY")) return { ok: false, error: "The scoring model needs the Anthropic key in Integrations." };
  const estimate = reputationEstimate(use);
  const block = budgetBlock(await budgetOf(admin, clientId), estimate);
  if (block) return { ok: false, error: block };

  const fingerprint = fingerprintOf({ brand_name: b.brand_name as string, domain: b.domain as string | null, brand_variants: (b.brand_variants as string[]) ?? [] });
  const reuse = (last ?? []).find((r) => r.status === "done" && r.fingerprint === fingerprint && Array.isArray(r.topics) && (r.topics as unknown[]).length === TOPIC_COUNT);
  const { data: run, error } = await admin.from("aiv_reputation_runs").insert({
    client_id: clientId, brand_id: brandId, trigger, fingerprint, engines: use, judge_model: JUDGE_MODEL,
    topics: reuse?.topics ?? [], stage: reuse ? "retrieve" : "topics",
  }).select("id").single();
  if (error) return { ok: false, error: /duplicate|unique/i.test(error.message) ? "A reputation run for this brand is already going." : `Couldn't start the run: ${error.message}` };
  const runId = run.id as string;
  if (reuse) await queueRetrieval(admin, clientId, brandId, runId, reuse.topics as Topic[], use);
  else await enqueue(admin, [{ client_id: clientId, brand_id: brandId, kind: "reputation_step", payload: { run_id: runId, step: "topics" }, idempotency_key: `rep:${runId}:topics`, timeout_seconds: 120 }]);
  return { ok: true, runId, estimate, engines: use };
}

type Topic = { pillar: Pillar; topic: string; why: string };

async function queueRetrieval(admin: SupabaseClient, clientId: string, brandId: string, runId: string, topics: Topic[], engines: string[]) {
  await enqueue(admin, topics.flatMap((t) => engines.map((engine) => ({
    client_id: clientId, brand_id: brandId, kind: "reputation_step", engine, payload: { run_id: runId, step: "retrieve", pillar: t.pillar, topic: t.topic },
    idempotency_key: `rep:${runId}:r:${t.topic}:${engine}`, max_attempts: 3, timeout_seconds: 135,
  }))));
}

/** Validates the model's pick against the taxonomy and tops it up so there are always 3 per pillar (24 in all). */
export function validateTopics(picked: { pillar: string; topics: string[] }[]): Topic[] {
  const out: Topic[] = [];
  for (const p of PILLARS) {
    const allowed = TAXONOMY[p];
    const chosen = (picked.find((x) => x.pillar.toLowerCase() === p.toLowerCase())?.topics ?? [])
      .map((t) => allowed.find((a) => a.topic.toLowerCase() === t.trim().toLowerCase())).filter((a): a is { topic: string; why: string } => !!a);
    const uniq = [...new Map(chosen.map((c) => [c.topic, c])).values()].slice(0, TOPICS_PER_PILLAR);
    for (const a of allowed) { if (uniq.length >= TOPICS_PER_PILLAR) break; if (!uniq.some((u) => u.topic === a.topic)) uniq.push(a); }
    out.push(...uniq.map((u) => ({ pillar: p, topic: u.topic, why: u.why })));
  }
  return out;
}

// no item or length limits in what the model is asked to return (an answer that breaks one fails to parse and is lost);
// the limits are applied after parsing where each answer is used
const topicSchema = z.object({ pillars: z.array(z.object({ pillar: z.string(), topics: z.array(z.string()) })) });
const scoreSchema = z.object({ sentiment: z.enum(["positive", "neutral", "negative"]), score: z.number(), rationale: z.string() });
const summarySchema = z.object({ bullets: z.array(z.string()), notes: z.array(z.object({ pillar: z.string(), note: z.string() })) });

async function claude<T extends z.ZodTypeAny>(cfg: OrgConfig, schema: T, system: string, user: string, maxTokens = 1500): Promise<{ out: z.infer<T>; cost: number; usage: { input: number; output: number; cached: number } }> {
  const res = await anthropic(cfg).beta.messages.parse({
    model: JUDGE_MODEL, max_tokens: maxTokens, system, output_config: { format: betaZodOutputFormat(schema) },
    messages: [{ role: "user", content: user }],
  }, { timeout: 120_000, maxRetries: 1 });
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error("The scoring model did not return a usable result.");
  const usage = { input: res.usage.input_tokens, output: res.usage.output_tokens, cached: res.usage.cache_read_input_tokens ?? 0 };
  return { out: res.parsed_output as z.infer<T>, cost: priceCall({ usage, vendorCost: null, searchCalls: 0, rate: JUDGE_RATE }).cost, usage };
}

/** The reputation_step job: topics, retrieve, score or finalize. */
export async function reputationStep(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const runId = String(job.payload.run_id ?? ""), step = String(job.payload.step ?? "");
  const { data: run } = await admin.from("aiv_reputation_runs").select("id, client_id, brand_id, status, topics, engines, cost").eq("id", runId).maybeSingle();
  if (!run || run.status !== "running") throw new Blocked("The reputation run is no longer going.");
  const { data: b } = await admin.from("aiv_brands").select("brand_name, domain, industry").eq("id", run.brand_id).maybeSingle();
  if (!b) throw new Blocked("The brand no longer exists.");
  const cfg = await configForClient(job.client_id);
  const vars = { brand: String(b.brand_name), domain: String(b.domain ?? ""), industry: String(b.industry ?? "local business") };
  const addCost = async (c: number) => { if (c) await touch(admin, runId, { cost: Number(run.cost ?? 0) + c }); else await touch(admin, runId); };
  const isLast = job.attempts >= job.max_attempts;

  if (step === "topics") {
    let topics: Topic[]; let cost = 0;
    try {
      const list = PILLARS.map((p) => `${p}: ${TAXONOMY[p].map((t) => t.topic).join("; ")}`).join("\n");
      const r = await claude(cfg, topicSchema, fill(TEMPLATES.topics.body, vars), `Business: ${vars.brand} (${vars.domain}), ${vars.industry}.\n\nPillars and their topics:\n${list}`);
      topics = validateTopics(r.out.pillars.slice(0, 10)); cost = r.cost;
      await recordUsage(admin, { clientId: job.client_id, brandId: run.brand_id, provider: "anthropic", model: JUDGE_MODEL, engine: null, purpose: "research", jobId: job.id, usage: r.usage, cost, mode: "split" });
    } catch (e) {
      if (!isLast) throw e;
      topics = validateTopics([]);   // the model failed every try: fall back to the first 3 topics of each pillar
    }
    await admin.from("aiv_reputation_runs").update({ topics, stage: "retrieve" }).eq("id", runId);
    await addCost(cost);
    await queueRetrieval(admin, job.client_id, run.brand_id as string, runId, topics, run.engines as string[]);
    return { cost };
  }

  if (step === "retrieve") {
    const engine = job.engine!, topic = String(job.payload.topic), pillar = String(job.payload.pillar);
    const { data: have } = await admin.from("aiv_reputation_cells").select("id").eq("run_id", runId).eq("topic", topic).eq("engine", engine).maybeSingle();
    if (have) return { cost: 0 };
    const isSerp = ENGINE[engine]?.capture === "serp";
    const prompt = isSerp ? `${vars.brand} ${topic}` : fill(TEMPLATES.retrieval.body, { ...vars, topic });
    let cell: Record<string, unknown>; let cost = 0;
    try {
      const res = await answer(engine, { prompt, country: "US", language: "en" }, cfg);
      const rates = await ratesFor(admin, [res.model]);
      cost = priceCall({ engine, usage: res.usage, vendorCost: res.vendorCost, searchCalls: res.searchCalls, rate: rates.get(res.model) ?? null }).cost;
      await recordUsage(admin, { clientId: job.client_id, brandId: run.brand_id, provider: isSerp ? "dataforseo" : engine, model: res.model, engine, purpose: "research", jobId: job.id, usage: res.usage, cost, mode: "split" });
      const text = res.text.trim();
      cell = { answer: text.slice(0, 20_000), has_data: text.length >= MIN_ANSWER, cost, error: null };
    } catch (e) {
      if (e instanceof NotAvailable) cell = { answer: null, has_data: false, error: e.message.slice(0, 300) };
      else if (!isLast) throw e;
      else cell = { answer: null, has_data: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
    }
    await admin.from("aiv_reputation_cells").upsert({ client_id: job.client_id, run_id: runId, pillar, topic, engine, template_hash: hash(TEMPLATES.retrieval.body), ...cell }, { onConflict: "run_id,topic,engine", ignoreDuplicates: true });
    await addCost(cost);
    if (cell.has_data) await enqueue(admin, [{ client_id: job.client_id, brand_id: run.brand_id as string, kind: "reputation_step", payload: { run_id: runId, step: "score", topic, engine }, idempotency_key: `rep:${runId}:s:${topic}:${engine}`, max_attempts: 3, timeout_seconds: 120 }]);
    await maybeFinalize(admin, job.client_id, run.brand_id as string, runId);
    return { cost };
  }

  if (step === "score") {
    const topic = String(job.payload.topic), engine = String(job.payload.engine);
    const { data: c } = await admin.from("aiv_reputation_cells").select("id, pillar, answer, score").eq("run_id", runId).eq("topic", topic).eq("engine", engine).maybeSingle();
    if (!c || c.score != null || !c.answer) { await maybeFinalize(admin, job.client_id, run.brand_id as string, runId); return { cost: 0 }; }
    let cost = 0;
    try {
      const r = await claude(cfg, scoreSchema, fill(TEMPLATES.evaluation.body, { ...vars, topic, pillar: String(c.pillar) }), `<answer>\n${String(c.answer).slice(0, 8000)}\n</answer>`, 600);
      cost = r.cost;
      await recordUsage(admin, { clientId: job.client_id, brandId: run.brand_id, provider: "anthropic", model: JUDGE_MODEL, engine, purpose: "sentiment", jobId: job.id, usage: r.usage, cost, mode: "split" });
      await admin.from("aiv_reputation_cells").update({ score: Math.max(-10, Math.min(10, r.out.score)), sentiment: r.out.sentiment, rationale: r.out.rationale.slice(0, 600), template_hash: hash(TEMPLATES.evaluation.body) }).eq("id", c.id);
    } catch (e) {
      if (!isLast) throw e;
      await admin.from("aiv_reputation_cells").update({ has_data: false, error: `scoring: ${(e instanceof Error ? e.message : String(e)).slice(0, 250)}` }).eq("id", c.id);
    }
    await addCost(cost);
    await maybeFinalize(admin, job.client_id, run.brand_id as string, runId);
    return { cost };
  }

  if (step === "finalize") return finalize(admin, job, runId, vars, cfg);
  throw new Blocked(`Unknown reputation step ${step}.`);
}

/** When every cell has an answer state and every answer with data has a score, queue the finalize step once. */
async function maybeFinalize(admin: SupabaseClient, clientId: string, brandId: string, runId: string) {
  const { data: run } = await admin.from("aiv_reputation_runs").select("topics, engines").eq("id", runId).maybeSingle();
  const expected = ((run?.topics as unknown[]) ?? []).length * ((run?.engines as unknown[]) ?? []).length;
  const { data: cells } = await admin.from("aiv_reputation_cells").select("has_data, score").eq("run_id", runId);
  const all = cells ?? [];
  if (!expected || all.length < expected || all.some((c) => c.has_data && c.score == null)) return;
  await enqueue(admin, [{ client_id: clientId, brand_id: brandId, kind: "reputation_step", payload: { run_id: runId, step: "finalize" }, idempotency_key: `rep:${runId}:finalize`, timeout_seconds: 120 }]);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** -10..+10 to 0..100. */
export const to100 = (s: number | null) => (s == null ? null : Math.round((s + 10) * 5));

/** Roll-up in code (pure, tested): engine scores → topic → pillar → overall. An empty pillar is excluded, not zero. */
export function rollUp(topics: Topic[], cells: { topic: string; engine: string; has_data: boolean; score: number | null }[], engines: string[]) {
  const topicScore = new Map<string, number | null>();
  for (const t of topics) topicScore.set(t.topic, mean(cells.filter((c) => c.topic === t.topic && c.has_data && c.score != null).map((c) => Number(c.score))));
  const pillars = PILLARS.map((p) => {
    const ts = topics.filter((t) => t.pillar === p);
    const scored = ts.map((t) => topicScore.get(t.topic)).filter((x): x is number => x != null);
    return { pillar: p, score: to100(mean(scored)), topics: ts.map((t) => ({ topic: t.topic, score: to100(topicScore.get(t.topic) ?? null) })) };
  });
  const overall = to100(mean(pillars.map((p) => p.score).filter((x): x is number => x != null).map((x) => x / 5 - 10)));
  const noData = topics.filter((t) => topicScore.get(t.topic) == null).length;
  const cellsAll = topics.length * engines.length;
  const awareness = cellsAll ? Math.round((cells.filter((c) => c.has_data).length / cellsAll) * 1000) / 10 : 0;
  return { pillars, overall, awareness, lowData: noData >= 12, noData };
}

async function finalize(admin: SupabaseClient, job: Job, runId: string, vars: Record<string, string>, cfg: OrgConfig): Promise<Outcome> {
  const { data: run } = await admin.from("aiv_reputation_runs").select("topics, engines, cost, brand_id").eq("id", runId).maybeSingle();
  const { data: cells } = await admin.from("aiv_reputation_cells").select("pillar, topic, engine, has_data, score, rationale").eq("run_id", runId);
  const topics = (run?.topics as Topic[]) ?? [], engines = (run?.engines as string[]) ?? [];
  const r = rollUp(topics, (cells ?? []).map((c) => ({ ...c, score: c.score == null ? null : Number(c.score) })) as { topic: string; engine: string; has_data: boolean; score: number | null }[], engines);
  const explanation = `Each answer was scored from -10 to +10 on its topic, averaged per topic across ${engines.length} engine${engines.length === 1 ? "" : "s"}, then per pillar, then across pillars, and shown on a 0 to 100 scale (50 is neutral). ${r.noData} of ${topics.length} topics had no usable answer${r.lowData ? ", so this run is flagged as low data" : ""}. Awareness is the share of topic and engine pairs with an answer of at least ${MIN_ANSWER} characters.`;
  let summary: { bullets: string[]; notes: { pillar: string; note: string }[] } = { bullets: [], notes: [] }; let cost = 0;
  try {
    const lines = r.pillars.map((p) => `${p.pillar}: ${p.score ?? "no data"} — ${(cells ?? []).filter((c) => c.pillar === p.pillar && c.rationale).slice(0, 6).map((c) => c.rationale).join(" | ")}`).join("\n");
    const s = await claude(cfg, summarySchema, TEMPLATES.summary.body, `Business: ${vars.brand}. Overall ${r.overall ?? "no data"} of 100 (50 neutral).\n${lines}`, 1200);
    summary = { bullets: s.out.bullets.slice(0, 3).map((b) => b.slice(0, 300)), notes: s.out.notes.slice(0, 8).map((n) => ({ pillar: n.pillar, note: n.note.slice(0, 300) })) }; cost = s.cost;
    await recordUsage(admin, { clientId: job.client_id, brandId: run?.brand_id as string, provider: "anthropic", model: JUDGE_MODEL, engine: null, purpose: "research", jobId: job.id, usage: s.usage, cost, mode: "split" });
  } catch { /* the numbers stand without the written summary */ }
  const pillars = r.pillars.map((p) => ({ ...p, note: summary.notes.find((n) => n.pillar.toLowerCase() === p.pillar.toLowerCase())?.note ?? null }));
  await admin.from("aiv_reputation_runs").update({
    status: "done", stage: "done", overall: r.overall, pillars, summary: summary.bullets, explanation, awareness: r.awareness, low_data: r.lowData,
    cost: Number(run?.cost ?? 0) + cost, finished_at: new Date().toISOString(), last_activity_at: new Date().toISOString(),
  }).eq("id", runId);
  return { cost };
}

/** Weekly heartbeat (Monday 01:30 UTC): brands whose last finished run is 7+ days old, when the weekly switch is on. */
export async function enqueueWeeklyReputation(admin: SupabaseClient): Promise<number> {
  // weekly runs spend money on their own, so they only happen after an admin turns the weekly switch on
  const { data: sw } = await admin.from("aiv_switches").select("enabled").eq("key", "reputation:weekly").maybeSingle();
  if (!sw?.enabled) return 0;
  const { data: brands } = await admin.from("aiv_brands").select("id, client_id").eq("is_active", true).is("deleted_at", null).limit(500);
  let n = 0;
  for (const b of brands ?? []) {
    const { data: last } = await admin.from("aiv_reputation_runs").select("finished_at").eq("brand_id", b.id).eq("status", "done").order("finished_at", { ascending: false }).limit(1).maybeSingle();
    if (last?.finished_at && Date.now() - new Date(last.finished_at as string).getTime() < 7 * 864e5) continue;
    if (!last) continue;   // the first run of a brand is always started by a person, who sees its cost
    const r = await startReputation(admin, b.client_id as string, b.id as string, "weekly");
    if (r.ok) n++;
  }
  return n;
}

/* ------------------------------------------------------------------ the report block */

export interface RepPillar { pillar: string; score: number | null; note: string | null; topics: { topic: string; score: number | null }[] }
export interface ReputationData {
  latest: { id: string; status: string; stage: string; overall: number | null; awareness: number | null; lowData: boolean; pillars: RepPillar[]; summary: string[]; explanation: string | null; cost: number; startedAt: string; finishedAt: string | null; error: string | null; engines: string[]; progress: { done: number; total: number } } | null;
  previous: { overall: number | null; finishedAt: string | null } | null;
  estimate: number; engines: string[]; dropped: { engine: string; reason: string }[]; canRerunAt: string | null;
}

export async function loadReputation(admin: SupabaseClient, clientId: string, brandId: string, cfg: OrgConfig): Promise<ReputationData> {
  const { use, dropped } = await reputationEngines(admin, cfg);
  const base: ReputationData = { latest: null, previous: null, estimate: reputationEstimate(use), engines: use, dropped, canRerunAt: null };
  const { data, error } = await admin.from("aiv_reputation_runs").select("id, status, stage, overall, awareness, low_data, pillars, summary, explanation, cost, started_at, finished_at, error, engines, topics, trigger").eq("brand_id", brandId).order("started_at", { ascending: false }).limit(5);
  if (error) { if (/does not exist|schema cache/.test(error.message)) return base; throw error; }
  const runs = data ?? [];
  if (!runs.length) return base;
  const r = runs[0];
  let progress = { done: 0, total: ((r.topics as unknown[]) ?? []).length * ((r.engines as unknown[]) ?? []).length };
  if (r.status === "running") {
    const { count } = await admin.from("aiv_reputation_cells").select("id", { count: "exact", head: true }).eq("run_id", r.id);
    progress = { ...progress, done: count ?? 0 };
  }
  const prev = runs.find((x) => x.id !== r.id && x.status === "done");
  const manual = runs.find((x) => x.trigger === "manual");
  const next = manual ? new Date(new Date(manual.started_at as string).getTime() + MANUAL_GAP_MIN * 60_000) : null;
  return {
    ...base,
    latest: {
      id: r.id as string, status: r.status as string, stage: r.stage as string, overall: r.overall == null ? null : Number(r.overall), awareness: r.awareness == null ? null : Number(r.awareness),
      lowData: !!r.low_data, pillars: (r.pillars as RepPillar[]) ?? [], summary: (r.summary as string[]) ?? [],
      explanation: (r.explanation as string) ?? null, cost: Number(r.cost ?? 0), startedAt: r.started_at as string, finishedAt: (r.finished_at as string) ?? null,
      error: (r.error as string) ?? null, engines: (r.engines as string[]) ?? [], progress,
    },
    previous: prev ? { overall: prev.overall == null ? null : Number(prev.overall), finishedAt: prev.finished_at as string } : null,
    canRerunAt: next && next.getTime() > Date.now() ? next.toISOString() : null,
  };
}
