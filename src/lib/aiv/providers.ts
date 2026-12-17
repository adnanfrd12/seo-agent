import "server-only";
import { z } from "zod";
import { anthropic } from "@/lib/ai/claude";
import type { OrgConfig } from "@/lib/org/config";
import { dfsPost, DfsError } from "@/lib/dataforseo/client";
import { MARKETS } from "@/lib/dataforseo/locations";
import { ENGINE, type Engine } from "./engines";

/**
 * Provider factory (brief section 4): every AI call of the tracker goes through `answer(engineKey, …)`.
 * Each engine returns the whole answer (not an excerpt), its sources, the web searches it ran where the API reports
 * them, token usage and the provider's own cost when it gives one. Models come from the engine config or the
 * organization's model setting, looked up by key, never through a dotted path.
 */
export interface Source { url: string; title: string | null; position: number }
export interface Usage { input: number; output: number; cached: number }
export interface AnswerResult {
  text: string; sources: Source[]; searchQueries: string[]; usage: Usage; vendorCost: number | null; model: string;
  /** search tool calls billed per use (priced on top of tokens) */
  searchCalls: number;
  /** Google showed no AI answer for this search (AI Overview / AI Mode): stored as "not shown", never scored as "not named" */
  notShown?: boolean;
}
export interface AskInput { prompt: string; country: string; language: string; location?: string | null; /** false: ask without the engine's web search (used by prompt research; only Gemini honours it today) */ search?: boolean }

/** A provider asked us to slow down: the job goes back to the queue without counting as an attempt. */
export class RateLimited extends Error { constructor(message: string, public retryAfterSeconds: number) { super(message); } }
/** The engine cannot answer here at all (no API, not connected): fail without retrying. */
export class NotAvailable extends Error {}
/** The account has no credit, or the key was refused: fail at once with a plain reason, no retries. */
export class AccountProblem extends Error { constructor(message: string, public kind: "NO_CREDIT" | "BAD_KEY") { super(message); } }
/** The engine answered, but the answer is cut off or was declined: fail without retrying, never score a partial answer. */
export class Incomplete extends Error {}

const TIMEOUT = 120_000;
/** Room for thinking models: a reasoning model spends much of its budget before it writes, so a low cap cuts answers off. */
const MAX_TOKENS = 16_000;
/** DeepSeek chat and Mistral cap output at 8K tokens and refuse a higher value. */
const MAX_TOKENS_SMALL = 8_000;
type J = Record<string, unknown>;
const obj = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => (x ?? "").trim()).filter(Boolean))];

function sourcesOf(list: { url: string; title: string | null }[]): Source[] {
  const seen = new Map<string, Source>();
  for (const s of list) if (/^https?:\/\//i.test(s.url) && !seen.has(s.url)) seen.set(s.url, { url: s.url, title: s.title, position: seen.size + 1 });
  return [...seen.values()].slice(0, 60);
}

async function post(url: string, headers: Record<string, string>, body: J, name: string): Promise<J> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
  if (res.ok) return (await res.json()) as J;
  const t = (await res.text().catch(() => "")).replace(/(sk|xai|pplx|AIza)[-_A-Za-z0-9]{8,}/g, "[key]").slice(0, 200);
  if (res.status === 402 || /insufficient_quota|exceeded your current quota|credit balance is too low|prepayment credits are depleted|insufficient (?:balance|credit)/i.test(t)) throw new AccountProblem(`${name} has no credit or quota left (${res.status}): ${t}`, "NO_CREDIT");
  if (res.status === 429) throw new RateLimited(`${name} is rate limiting (429).`, Number(res.headers.get("retry-after")) || 30);
  if (res.status === 401 || res.status === 403) throw new AccountProblem(`${name} rejected the API key (${res.status}). Check it in Integrations.`, "BAD_KEY");
  throw new Error(`${name} answered ${res.status}: ${t}`);
}

/** A provider failure in plain words for the screen: what failed, why, and what to do (the stored error keeps the provider's own text). */
export function plainReason(err: unknown, name: string): string {
  if (err instanceof RateLimited) return `${name} asked us to slow down. Try again in a minute.`;
  if (err instanceof NotAvailable || err instanceof AccountProblem || err instanceof Incomplete) return err.message;
  const m = err instanceof Error ? err.message : String(err);
  if ((err instanceof Error && /Timeout|Abort/i.test(err.name)) || /timed? ?out|aborted/i.test(m)) return `${name} did not answer within ${TIMEOUT / 1000} seconds.`;
  if (/credit balance is too low|prepayment credits are depleted|insufficient_quota|exceeded your current quota/i.test(m)) return `${name} has no credit or quota left. Add credit with the provider, then test again.`;
  const code = Number(/answered (\d{3})/.exec(m)?.[1]);
  const detail = m.replace(/^.*?answered \d{3}:\s*/, "").slice(0, 160);
  if (code === 404) return `The model set for ${name} no longer exists. Choose another on Runs and connections.`;
  if (code === 400) return `${name} refused the request: ${detail}`;
  if (code >= 500) return `${name} is having a problem on its side (${code}). Try again shortly.`;
  if (code) return `${name} answered ${code}: ${detail}`;
  return `${name} failed: ${m.slice(0, 160)}`;
}

/** An OpenAI-style Responses answer that stopped early (token cap, content filter) is failed, not scored. */
function checkResponses(j: J, name: string) {
  if (str(j.status) === "incomplete") {
    const why = str(obj(j.incomplete_details).reason) ?? "unknown reason";
    throw new Incomplete(why === "content_filter" ? `${name} declined to answer this prompt (content filter).` : `${name} stopped before the answer was complete (${why}), so it was not scored.`);
  }
  if (str(j.status) === "failed") throw new Error(`${name} failed: ${str(obj(j.error).message) ?? "no reason given"}`);
  for (const it of arr(j.output).map(obj)) for (const c of arr(it.content).map(obj)) if (c.type === "refusal") throw new Incomplete(`${name} declined to answer this prompt.`);
}

/** OpenAI-style Responses output (OpenAI, xAI, Perplexity Agent API): text, url annotations, web search calls. */
function readResponses(j: J): { text: string; sources: { url: string; title: string | null }[]; queries: string[]; calls: number } {
  const text: string[] = [], sources: { url: string; title: string | null }[] = [], queries: string[] = [];
  let calls = 0;
  for (const it of arr(j.output).map(obj)) {
    const type = str(it.type) ?? "";
    if (/search/i.test(type)) {
      calls++;
      const a = obj(it.action);
      queries.push(...[str(a.query), ...arr(a.queries).map(str), ...arr(it.queries).map(str), str(it.query)].filter((x): x is string => !!x));
      for (const s of [...arr(a.sources), ...arr(it.results)].map(obj)) if (str(s.url)) sources.push({ url: str(s.url)!, title: str(s.title) });
    }
    if (type === "message") for (const c of arr(it.content).map(obj)) {
      if (str(c.text)) text.push(str(c.text)!);
      for (const a of arr(c.annotations).map(obj)) if (str(a.url)) sources.unshift({ url: str(a.url)!, title: str(a.title) });
    }
  }
  if (!text.length && str(j.output_text)) text.push(str(j.output_text)!);
  for (const u of arr(j.citations)) { const o = obj(u); const url = str(u) ?? str(o.url); if (url) sources.push({ url, title: str(o.title) }); }
  return { text: text.join("\n").trim(), sources, queries: uniq(queries), calls };
}
const usageOf = (u: J): Usage => ({
  input: num(u.input_tokens ?? u.prompt_tokens), output: num(u.output_tokens ?? u.completion_tokens),
  cached: num(obj(u.input_tokens_details).cached_tokens ?? obj(u.prompt_tokens_details).cached_tokens ?? u.prompt_cache_hit_tokens),
});

const modelOf = (e: Engine, cfg: OrgConfig) => (e.modelKey ? cfg.get(e.modelKey) : undefined) || e.model;

/** Country (ISO code) to DataForSEO location; an unknown country uses the configured default, never a guess. */
const COUNTRY_CODE: Record<string, number> = { US: 2840, GB: 2826, UK: 2826, CA: 2124, AU: 2036, NZ: 2554, IE: 2372, IN: 2356, PK: 2586, PH: 2608, SG: 2702, AE: 2784, ZA: 2710, DE: 2276, FR: 2250, ES: 2724, MX: 2484 };
export function dfsLocation(country: string, cfg: OrgConfig): { code: number; language: string; fallback: boolean } {
  const code = COUNTRY_CODE[country.toUpperCase()];
  if (code) return { code, language: MARKETS.find((m) => m.code === code)?.lang ?? "en", fallback: false };
  const def = Number(cfg.get("AIV_DEFAULT_LOCATION_CODE")) || 2840;
  return { code: def, language: MARKETS.find((m) => m.code === def)?.lang ?? "en", fallback: true };
}

const isGoogle = (u: string) => { try { return /(^|\.)google\.[a-z.]+$|(^|\.)(gstatic|googleusercontent|ggpht)\.com$/.test(new URL(u).hostname); } catch { return true; } };

/** Google AI Overview / AI Mode block from a DataForSEO SERP result. */
export function readGoogleAi(result: J | null): { text: string; sources: { url: string; title: string | null }[]; shown: boolean } {
  const ov = arr(result?.items).map(obj).find((i) => i.type === "ai_overview");
  if (!ov) return { text: "", sources: [], shown: false };
  const parts = arr(ov.items).map(obj);
  const text = (parts.length ? parts.map((e) => [str(e.title), str(e.text)].filter(Boolean).join("\n")).join("\n\n") : str(ov.markdown) ?? "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
  const sources: { url: string; title: string | null }[] = [];
  for (const m of (str(ov.markdown) ?? "").matchAll(/(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) sources.push({ url: m[2], title: m[1] || null });
  for (const r of [...arr(ov.references), ...parts.flatMap((e) => arr(e.references))].map(obj)) if (str(r.url)) sources.push({ url: str(r.url)!, title: str(r.title) });
  return { text, sources: sources.filter((s) => !isGoogle(s.url)), shown: true };
}

async function dfs(cfg: OrgConfig, path: string, body: J): Promise<{ result: J | null; cost: number }> {
  try { return await dfsPost(cfg, path, body, { timeoutMs: TIMEOUT, attempts: 1 }); }
  catch (e) {
    if (e instanceof DfsError && e.kind === "rate_limit") throw new RateLimited(e.message, 60);
    if (e instanceof DfsError && e.kind === "payment") throw new AccountProblem(e.message, "NO_CREDIT");
    if (e instanceof DfsError && e.kind === "auth") throw new AccountProblem(e.message, "BAD_KEY");
    if (e instanceof DfsError && e.kind === "config") throw new NotAvailable(e.message);
    throw e;
  }
}

/** Anthropic SDK errors in the same classes as the other providers: no credit and a refused key fail at once, 429 waits. */
export function anthropicError(err: unknown): unknown {
  const status = (err as { status?: unknown })?.status;
  const msg = err instanceof Error ? err.message : String(err);
  if (typeof status !== "number") return err;
  if (status === 402 || /credit balance is too low/i.test(msg)) return new AccountProblem(`Anthropic has no credit left (${status}): ${msg.slice(0, 200)}`, "NO_CREDIT");
  if (status === 401 || status === 403) return new AccountProblem(`Anthropic rejected the API key (${status}). Check it in Integrations.`, "BAD_KEY");
  if (status === 429) {
    const ra = Number((err as { headers?: { get?: (k: string) => string | null } })?.headers?.get?.("retry-after"));
    return new RateLimited("Anthropic is rate limiting (429).", Number.isFinite(ra) && ra > 0 ? ra : 30);
  }
  if (status === 404) return new NotAvailable(`The Claude model set for this engine does not exist (404): ${msg.slice(0, 160)}`);
  return err;
}

type Asker = (e: Engine, input: AskInput, cfg: OrgConfig) => Promise<AnswerResult>;
const userText = (i: AskInput) => (i.location ? `${i.prompt}\n\n(I am in ${i.location}.)` : i.prompt);

const ASK: Record<string, Asker> = {
  /** OpenAI model answer, no web search (answers from model knowledge). */
  async chatgpt(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.openai.com/v1/responses", { authorization: `Bearer ${cfg.require("OPENAI_API_KEY")}` },
      { model, input: userText(i), max_output_tokens: MAX_TOKENS }, "OpenAI");
    checkResponses(j, "ChatGPT");
    const r = readResponses(j);
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: [], usage: usageOf(obj(j.usage)), vendorCost: null, model, searchCalls: 0 };
  },
  /** OpenAI Responses API with the web_search tool forced on. */
  async chatgpt_search(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.openai.com/v1/responses", { authorization: `Bearer ${cfg.require("OPENAI_API_KEY")}` },
      { model, input: userText(i), max_output_tokens: MAX_TOKENS, tools: [{ type: "web_search", user_location: { type: "approximate", country: i.country } }], tool_choice: "required", include: ["web_search_call.action.sources"] }, "OpenAI");
    checkResponses(j, "ChatGPT Search");
    const r = readResponses(j);
    if (!r.calls && !r.queries.length) throw new Incomplete("ChatGPT Search did not search the web for this prompt, so the answer was not scored.");
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: r.queries, usage: usageOf(obj(j.usage)), vendorCost: null, model, searchCalls: r.calls };
  },
  /**
   * Anthropic Messages with the web search server tool. A paused turn (pause_turn) is continued up to three times; an answer cut off
   * at the token cap or declined is failed, never scored. No sampling settings: current Claude models refuse them. The call has its
   * own time limit and no SDK retries, so it can never outlive the worker that paid for it; the queue owns retries.
   */
  async claude(e, i, cfg) {
    const client = anthropic(cfg);
    const model = modelOf(e, cfg);
    const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: userText(i) }];
    const text: string[] = [], sources: { url: string; title: string | null }[] = [], queries: string[] = [];
    const usage: Usage = { input: 0, output: 0, cached: 0 };
    let calls = 0;
    for (let turn = 0; ; turn++) {
      let res;
      try {
        res = await client.messages.create({
          model, max_tokens: MAX_TOKENS, messages: messages as never,
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 5, user_location: { type: "approximate", country: i.country } } as never],
        }, { timeout: TIMEOUT, maxRetries: 0 });
      } catch (err) { throw anthropicError(err); }
      // input_tokens leaves out cache reads; the rate card subtracts cached tokens from input, so both are counted here
      const cachedNow = res.usage.cache_read_input_tokens ?? 0;
      usage.input += res.usage.input_tokens + cachedNow + (res.usage.cache_creation_input_tokens ?? 0); usage.output += res.usage.output_tokens; usage.cached += cachedNow;
      calls += res.usage.server_tool_use?.web_search_requests ?? 0;
      for (const b of res.content as unknown as J[]) {
        if (b.type === "server_tool_use" && b.name === "web_search") { const q = str(obj(b.input).query); if (q) queries.push(q); }
        if (b.type === "web_search_tool_result") for (const r of arr(b.content).map(obj)) if (r.type === "web_search_result" && str(r.url)) sources.push({ url: str(r.url)!, title: str(r.title) });
        if (b.type === "text") {
          text.push(str(b.text) ?? "");
          for (const c of arr(b.citations).map(obj)) if (str(c.url)) sources.unshift({ url: str(c.url)!, title: str(c.title) });
        }
      }
      if (res.stop_reason === "max_tokens") throw new Incomplete(`Claude stopped at its ${MAX_TOKENS.toLocaleString("en-US")} token limit before the answer was complete, so it was not scored.`);
      if (res.stop_reason === "refusal") throw new Incomplete("Claude declined to answer this prompt.");
      if (res.stop_reason !== "pause_turn") break;
      if (turn >= 3) throw new Incomplete("Claude paused its web search more than 3 times without finishing, so the answer was not scored.");
      messages.push({ role: "assistant", content: res.content });
    }
    return { text: text.join("").trim(), sources: sourcesOf(sources), searchQueries: uniq(queries), usage, vendorCost: null, model, searchCalls: calls };
  },
  /** Gemini with Google Search grounding: groundingMetadata.webSearchQueries and groundingChunks. */
  async gemini(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": cfg.require("GEMINI_API_KEY") },
      { contents: [{ role: "user", parts: [{ text: userText(i) }] }], ...(i.search === false ? {} : { tools: [{ google_search: {} }] }), generationConfig: { maxOutputTokens: MAX_TOKENS } }, "Gemini");
    const c = obj(arr(j.candidates)[0]);
    const block = str(obj(j.promptFeedback).blockReason);
    if (block) throw new Incomplete(`Gemini declined to answer this prompt (${block.toLowerCase()}).`);
    const finish = str(c.finishReason);
    if (finish === "MAX_TOKENS") throw new Incomplete("Gemini stopped at its token limit before the answer was complete, so it was not scored.");
    if (finish && finish !== "STOP" && finish !== "FINISH_REASON_UNSPECIFIED") throw new Incomplete(`Gemini stopped without a full answer (${finish.toLowerCase()}), so it was not scored.`);
    const g = obj(c.groundingMetadata);
    const queries = uniq(arr(g.webSearchQueries).map(str));
    const sources = arr(g.groundingChunks).map((x) => obj(obj(x).web)).filter((w) => str(w.uri)).map((w) => ({ url: str(w.uri)!, title: str(w.title) }));
    const u = obj(j.usageMetadata);
    return { text: arr(obj(c.content).parts).map((p) => str(obj(p).text) ?? "").join("").trim(), sources: sourcesOf(sources), searchQueries: queries,
      usage: { input: num(u.promptTokenCount), output: num(u.candidatesTokenCount), cached: num(u.cachedContentTokenCount) }, vendorCost: null, model, searchCalls: queries.length ? 1 : 0 };
  },
  /** xAI Responses API with web search; xAI reports its own cost in usage when available. */
  async grok(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.x.ai/v1/responses", { authorization: `Bearer ${cfg.require("XAI_API_KEY")}` },
      { model, input: userText(i), max_output_tokens: MAX_TOKENS, tools: [{ type: "web_search" }, { type: "x_search" }] }, "xAI");
    checkResponses(j, "Grok");
    const r = readResponses(j);
    const u = obj(j.usage);
    const ticks = num(u.cost_in_usd_ticks);
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: r.queries, usage: usageOf(u), vendorCost: ticks ? ticks / 1e10 : null, model, searchCalls: r.calls };
  },
  /** Perplexity Agent API with web search; its usage carries a cost total. */
  async perplexity(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.perplexity.ai/v1/agent", { authorization: `Bearer ${cfg.require("PERPLEXITY_API_KEY")}` },
      { model, input: userText(i), max_output_tokens: MAX_TOKENS, tools: [{ type: "web_search" }] }, "Perplexity");
    checkResponses(j, "Perplexity");
    const r = readResponses(j);
    const u = obj(j.usage);
    const vc = num(obj(u.cost).total_cost) || num(u.total_cost);
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: r.queries, usage: usageOf(u), vendorCost: vc || null, model, searchCalls: r.calls };
  },
  /** DeepSeek chat (OpenAI-compatible), no web search: answers from model knowledge. */
  async deepseek(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.deepseek.com/chat/completions", { authorization: `Bearer ${cfg.require("DEEPSEEK_API_KEY")}` },
      { model, messages: [{ role: "user", content: userText(i) }], max_tokens: MAX_TOKENS_SMALL }, "DeepSeek");
    const choice = obj(arr(j.choices)[0]);
    if (str(choice.finish_reason) === "length") throw new Incomplete("DeepSeek stopped at its token limit before the answer was complete, so it was not scored.");
    if (str(choice.finish_reason) === "content_filter") throw new Incomplete("DeepSeek declined to answer this prompt.");
    const text = str(obj(choice.message).content) ?? "";
    return { text: text.trim(), sources: [], searchQueries: [], usage: usageOf(obj(j.usage)), vendorCost: null, model, searchCalls: 0 };
  },
  /** Mistral Conversations API with the built-in web_search tool; sources arrive as tool_reference chunks. */
  async mistral(e, i, cfg) {
    const model = modelOf(e, cfg);
    const j = await post("https://api.mistral.ai/v1/conversations", { authorization: `Bearer ${cfg.require("MISTRAL_API_KEY")}` },
      { model, inputs: userText(i), tools: [{ type: "web_search" }], completion_args: { max_tokens: MAX_TOKENS_SMALL }, store: false }, "Mistral");
    const text: string[] = [], sources: { url: string; title: string | null }[] = [];
    let calls = 0;
    for (const o of arr(j.outputs).map(obj)) {
      if (str(o.type) === "tool.execution") calls++;
      const content = o.content;
      if (typeof content === "string") text.push(content);
      for (const ch of arr(content).map(obj)) {
        if (ch.type === "text" && str(ch.text)) text.push(str(ch.text)!);
        if (ch.type === "tool_reference" && str(ch.url)) sources.push({ url: str(ch.url)!, title: str(ch.title) });
      }
    }
    return { text: text.join("").trim(), sources: sourcesOf(sources), searchQueries: [], usage: usageOf(obj(j.usage)), vendorCost: null, model, searchCalls: calls };
  },
  /** Google AI Overview through DataForSEO's Google organic SERP (Google has no API for it). */
  async aio(e, i, cfg) {
    const loc = dfsLocation(i.country, cfg);
    const { result, cost } = await dfs(cfg, "/serp/google/organic/live/advanced", { keyword: i.prompt.slice(0, 700), location_code: loc.code, language_code: i.language || loc.language, load_async_ai_overview: true, depth: 10 });
    const r = readGoogleAi(result);
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: [], usage: { input: 0, output: 0, cached: 0 }, vendorCost: cost, model: e.model, searchCalls: 1, notShown: !r.shown || !r.text };
  },
  /** Google AI Mode through DataForSEO's AI Mode SERP. */
  async aim(e, i, cfg) {
    const loc = dfsLocation(i.country, cfg);
    const { result, cost } = await dfs(cfg, "/serp/google/ai_mode/live/advanced", { keyword: i.prompt.slice(0, 700), location_code: loc.code, language_code: i.language || loc.language });
    const r = readGoogleAi(result);
    return { text: r.text, sources: sourcesOf(r.sources), searchQueries: [], usage: { input: 0, output: 0, cached: 0 }, vendorCost: cost, model: e.model, searchCalls: 1, notShown: !r.shown || !r.text };
  },
  /** Consumer Copilot has no public API: it needs an app capture source, which is not connected. */
  async copilot() { throw new NotAvailable("Microsoft Copilot needs app capture, which is not connected."); },
};

const ResultSchema = z.object({
  text: z.string(), model: z.string(), searchCalls: z.number().nonnegative(), vendorCost: z.number().nonnegative().nullable(),
  searchQueries: z.array(z.string().max(500)).max(100), notShown: z.boolean().optional(),
  sources: z.array(z.object({ url: z.string().url(), title: z.string().nullable(), position: z.number().int() })).max(60),
  usage: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative(), cached: z.number().nonnegative() }),
});

/** True when every key the engine needs is set for this organization. */
export const engineConnected = (key: string, cfg: OrgConfig) => !!ENGINE[key] && ENGINE[key].capture !== "app" && cfg.has(...ENGINE[key].keys);

/** Ask one engine one prompt. The result is checked against a schema before anything stores it. */
export async function answer(engineKey: string, input: AskInput, cfg: OrgConfig): Promise<AnswerResult> {
  const e = ENGINE[engineKey];
  const ask = ASK[engineKey];
  if (!e || !ask) throw new NotAvailable(`Unknown engine ${engineKey}.`);
  if (!engineConnected(engineKey, cfg) && e.capture !== "app") throw new NotAvailable(`${e.name} is not connected.`);
  const r = await ask(e, input, cfg);
  return ResultSchema.parse({ ...r, text: r.text.slice(0, 60_000), searchQueries: r.searchQueries.slice(0, 100).map((q) => q.slice(0, 500)) });
}
