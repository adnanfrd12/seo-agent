/**
 * Every AI answer surface the tracker knows (brief section 2 and 4). Kept as config so another engine (Meta AI, …)
 * can be added here without code changes elsewhere. One fixed colour per engine is used everywhere: its chip dot,
 * bar, table column, chart series and cost line.
 */
export type CaptureMode = "api" | "api_search" | "serp" | "app";
export type Badge = "Answers every time" | "Google decides" | "Model knowledge only" | "Needs app capture";

export interface Engine {
  key: string;
  name: string;
  /** one line for the tracker form */
  blurb: string;
  badge: Badge;
  capture: CaptureMode;
  color: string;
  /** org credential keys that must all be set for the engine to be connected */
  keys: string[];
  /** default model id (looked up in a map, never a dotted path); the org may override it with `modelKey` */
  model: string;
  modelKey?: string;
  /**
   * fallback price of one answer in US dollars, until 5 priced answers in the last 30 days exist (the real average is used then).
   * Claude: up to 5 web searches at $0.01 each plus the search results it reads as input tokens (about 15,000 at $2 per million)
   * and its answer, so about $0.06; the old $0.017 was below the cost of its searches alone.
   */
  pricePerAnswer: number;
  /** weight in the visibility score when several engines are selected (renormalised over the selected ones) */
  weight: number;
  /** searches the web while answering */
  searches: boolean;
}

export const ENGINES: Engine[] = [
  { key: "chatgpt", name: "ChatGPT", blurb: "OpenAI model, answers from its own knowledge", badge: "Model knowledge only", capture: "api", color: "#10a37f", keys: ["OPENAI_API_KEY"], model: "gpt-6.2-astra", modelKey: "OPENAI_ANSWER_MODEL", pricePerAnswer: 0.01, weight: 0.3, searches: false },
  { key: "chatgpt_search", name: "ChatGPT Search", blurb: "ChatGPT with web search forced on", badge: "Answers every time", capture: "api_search", color: "#0a6e58", keys: ["OPENAI_API_KEY"], model: "gpt-6.2-astra", modelKey: "OPENAI_SEARCH_MODEL", pricePerAnswer: 0.017, weight: 0, searches: true },
  { key: "claude", name: "Claude", blurb: "Anthropic Claude with web search", badge: "Answers every time", capture: "api_search", color: "#d97757", keys: ["ANTHROPIC_API_KEY"], model: "claude-sonnet-5-5", modelKey: "ANTHROPIC_SEARCH_MODEL", pricePerAnswer: 0.06, weight: 0.1, searches: true },
  { key: "gemini", name: "Gemini", blurb: "Google Gemini with Google Search grounding", badge: "Answers every time", capture: "api_search", color: "#4285f4", keys: ["GEMINI_API_KEY"], model: "gemini-4-hydrogen", modelKey: "GEMINI_SEARCH_MODEL", pricePerAnswer: 0.009, weight: 0.15, searches: true },
  { key: "perplexity", name: "Perplexity", blurb: "Answers with live web sources", badge: "Answers every time", capture: "api_search", color: "#20808d", keys: ["PERPLEXITY_API_KEY"], model: "openai/gpt-5.6-luna", modelKey: "PERPLEXITY_SEARCH_MODEL", pricePerAnswer: 0.0155, weight: 0.2, searches: true },
  { key: "grok", name: "Grok", blurb: "xAI Grok with web and X search", badge: "Answers every time", capture: "api_search", color: "#737b87", keys: ["XAI_API_KEY"], model: "grok-4.7", modelKey: "XAI_SEARCH_MODEL", pricePerAnswer: 0.015, weight: 0.1, searches: true },
  { key: "copilot", name: "Microsoft Copilot", blurb: "Bing-based assistant, no public API", badge: "Needs app capture", capture: "app", color: "#8b5cf6", keys: ["AIV_APP_CAPTURE"], model: "copilot", pricePerAnswer: 0.0125, weight: 0, searches: true },
  { key: "deepseek", name: "DeepSeek", blurb: "Answers from its own knowledge", badge: "Model knowledge only", capture: "api", color: "#4d6bfe", keys: ["DEEPSEEK_API_KEY"], model: "deepseek-chat", modelKey: "DEEPSEEK_MODEL", pricePerAnswer: 0.003, weight: 0, searches: false },
  { key: "mistral", name: "Mistral", blurb: "Le Chat model with web search", badge: "Answers every time", capture: "api_search", color: "#fa520f", keys: ["MISTRAL_API_KEY"], model: "mistral-medium-latest", modelKey: "MISTRAL_MODEL", pricePerAnswer: 0.0075, weight: 0, searches: true },
  { key: "aio", name: "Google AI Overview", blurb: "AI summary above Google results", badge: "Google decides", capture: "serp", color: "#ea4335", keys: ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"], model: "dataforseo/google-organic", pricePerAnswer: 0.0026, weight: 0.1, searches: false },
  { key: "aim", name: "Google AI Mode", blurb: "Google's AI search tab", badge: "Google decides", capture: "serp", color: "#e0a100", keys: ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"], model: "dataforseo/google-ai-mode", pricePerAnswer: 0.002, weight: 0.05, searches: false },
];

export const ENGINE: Record<string, Engine> = Object.fromEntries(ENGINES.map((e) => [e.key, e]));
export const engineName = (k: string) => ENGINE[k]?.name ?? k;
export const engineColor = (k: string) => ENGINE[k]?.color ?? "#8b95a1";

/** Visibility score points by place among the brands an answer names (brief section 5). */
export const POINTS = [{ upTo: 1, pts: 100 }, { upTo: 2, pts: 85 }, { upTo: 3, pts: 70 }, { upTo: 5, pts: 50 }, { upTo: 10, pts: 30 }, { upTo: Infinity, pts: 15 }];
export const runScore = (position: number | null) => (position == null ? 0 : POINTS.find((p) => position <= p.upTo)!.pts);

/** Weights renormalised over the selected engines; engines with weight 0 share equally when nothing selected has a weight. */
export function weightsFor(keys: string[]): Record<string, number> {
  const ws = keys.map((k) => ENGINE[k]?.weight ?? 0);
  const sum = ws.reduce((a, b) => a + b, 0);
  return Object.fromEntries(keys.map((k, i) => [k, sum > 0 ? ws[i] / sum : 1 / keys.length]));
}

/** Fixed series colours after the brand's blue (brief section 7). */
export const SERIES = ["#7c4ddb", "#0e9f6e", "#d98a08", "#dc4a4a", "#8b95a1"];
export const KPI_COLOR: Record<string, string> = {
  vis: "#2563eb", det: "#7c4ddb", top3: "#0e9f6e", pos: "#d98a08", lpos: "#dc4a4a", men: "#7c4ddb", cit: "#dc4a4a", own: "#0e9f6e", sent: "#0e9f6e", sov: "#dc4a4a",
};

/** Dollars as the owner wants them: under $0.10 up to four decimals. */
export function usd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1000) return `$${Math.round(v).toLocaleString("en-US")}`;
  if (v >= 0.1 || v === 0) return `$${v.toFixed(2)}`;
  return `$${String(Number(v.toFixed(4)))}`;
}
