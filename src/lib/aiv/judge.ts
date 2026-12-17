import "server-only";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { anthropic } from "@/lib/ai/claude";
import type { OrgConfig } from "@/lib/org/config";
import type { Usage } from "./providers";

/**
 * One cheap model call per answer (brief section 6, steps 1 and 4): the brands the answer names (exact matching in
 * extract.ts then decides their order and counts, so the model cannot invent a position), and the tone of each
 * brand mention with up to 5 keywords that drive it. No web search and no sampling settings (current Claude models refuse them).
 * The call has a 60 second limit and no SDK retries: the answer job must finish inside its worker, and a failed judge only
 * leaves the answer waiting for the re-judge step, it never hides the answer.
 */
export const JUDGE_MODEL = "claude-haiku-5-5";
// $ per 1k tokens for claude-haiku-5-5 (Anthropic list price $0.10 / $0.50 per million), used when the rate card has no row for it
export const JUDGE_RATE = { input_per_1k: 0.0001, output_per_1k: 0.0005, cached_per_1k: 0.00001, request_fee: 0 };

const tone = z.enum(["positive", "neutral", "negative"]);
// what the model is asked to return: no item limits and "neutral" allowed on a keyword, because a structured answer that
// breaks a limit fails to parse and the whole answer is lost. The limits are applied after parsing (see tidy).
const wire = z.object({
  brands: z.array(z.object({
    name: z.string().describe("The brand or business name exactly as written in the answer"),
    domain: z.string().nullable().describe("Its website domain if the answer gives or clearly implies it, else null"),
    sentiment: tone,
    keywords: z.array(z.object({ phrase: z.string(), tone }))
      .describe("Up to 5 short phrases from the answer that drive the tone about this brand"),
  })),
});
const schema = z.object({
  brands: z.array(z.object({
    name: z.string(), domain: z.string().nullable(), sentiment: tone,
    keywords: z.array(z.object({ phrase: z.string(), tone: z.enum(["positive", "negative"]) })).max(5),
  })).max(40),
});
/** The parsed answer within the limits the rest of the code expects: 40 brands, 5 keywords each, keywords positive or negative only. */
export function tidy(raw: z.infer<typeof wire>): Judged {
  return {
    brands: raw.brands.filter((b) => b.name?.trim()).slice(0, 40).map((b) => ({
      name: b.name.trim(), domain: b.domain?.trim() || null, sentiment: b.sentiment,
      keywords: b.keywords.filter((k): k is { phrase: string; tone: "positive" | "negative" } => k.tone !== "neutral" && !!k.phrase?.trim()).slice(0, 5),
    })),
  };
}
export type Judged = z.infer<typeof schema>;

const SYSTEM = `You read one AI assistant answer and list the companies, products, services or businesses it names as options for the reader.
- Only names that actually appear in the answer text. Never add brands that are not written there.
- Do not list the AI assistant itself, generic categories ("a local dentist"), review sites or directories used only as sources (Yelp, Google, Reddit) unless the answer recommends them as an option.
- For each brand, judge the tone of what the answer says about it: positive, neutral or negative.
- Keywords: up to 5 short phrases (2 to 5 words) copied from the answer that drive that tone, e.g. "friendly staff", "long wait times".`;

export async function judgeAnswer(cfg: OrgConfig, o: { prompt: string; answer: string; ownBrand: string; timeoutMs?: number }): Promise<{ out: Judged; usage: Usage; model: string }> {
  if (!o.answer.trim()) return { out: { brands: [] }, usage: { input: 0, output: 0, cached: 0 }, model: JUDGE_MODEL };
  const ai = anthropic(cfg);
  const res = await ai.beta.messages.parse({
    model: JUDGE_MODEL, max_tokens: 8000, system: SYSTEM,
    output_config: { format: betaZodOutputFormat(wire) },
    messages: [{ role: "user", content: `The user asked: ${o.prompt.slice(0, 1000)}\nThe brand we track is: ${o.ownBrand}\n\n<answer>\n${o.answer.slice(0, 40_000)}\n</answer>` }],
  }, { timeout: Math.min(60_000, Math.max(5_000, o.timeoutMs ?? 60_000)), maxRetries: 0 });
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens" || !res.parsed_output) throw new Error("The brand extraction did not return a usable result.");
  const u = res.usage;
  const cached = u.cache_read_input_tokens ?? 0;
  return { out: tidy(res.parsed_output), usage: { input: u.input_tokens + cached, output: u.output_tokens, cached }, model: JUDGE_MODEL };
}
