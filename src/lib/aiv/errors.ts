/**
 * Provider failures in plain words, sorted into classes the screens can group (pure, so the worker, the report and the
 * tests share one rule). NO_CREDIT and BAD_KEY fail at once: trying again cannot help and only burns attempts.
 * RATE_LIMITED goes back in the queue. NOT_AVAILABLE fails at once. OTHER is retried by the queue.
 */
export type FailKind = "NO_CREDIT" | "BAD_KEY" | "RATE_LIMITED" | "NOT_AVAILABLE" | "OTHER";
export const FAIL_KINDS: FailKind[] = ["NO_CREDIT", "BAD_KEY", "RATE_LIMITED", "NOT_AVAILABLE", "OTHER"];

/** Whose account an engine bills: the name a person knows from their own invoices. */
export const PROVIDER_OF: Record<string, string> = {
  chatgpt: "OpenAI", chatgpt_search: "OpenAI", claude: "Anthropic", gemini: "Google Gemini", grok: "xAI", perplexity: "Perplexity",
  deepseek: "DeepSeek", mistral: "Mistral", aio: "DataForSEO", aim: "DataForSEO", copilot: "Microsoft",
};

const CREDIT = /credit balance is too low|prepayment credits are depleted|insufficient_quota|exceeded your current quota|out of credits|no credits|payment required|insufficient (?:balance|funds|credit)|billing (?:hard )?limit|balance is (?:too low|insufficient)|\b40200\b|\b40210\b/i;
const KEY = /invalid[ _-]?(?:x-)?api[ _-]?key|incorrect api key|authentication_error|unauthori[sz]ed|permission_error|api key not valid|rejected (?:the|this organization's) api (?:key|login)|\b40100\b|\b40101\b|\b40102\b/i;
const MISSING = /model[^.]{0,60}(?:not found|does not exist|not available|is not supported|deprecated)|not_found_error|no longer exists|not connected|needs app capture|unknown engine|isn't set up/i;

/** The HTTP status a provider error carries: the SDK's `status`, or "answered 402" / "(401)" in our own messages. */
export function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown })?.status;
  if (typeof s === "number" && s >= 100) return s;
  const m = /answered (\d{3})|\((\d{3})\)/.exec(err instanceof Error ? err.message : String(err ?? ""));
  return m ? Number(m[1] ?? m[2]) : null;
}

/**
 * The class of one failure. `rateLimited` is true when the code already recognised a 429 without a quota message
 * (the RateLimited error), so it is never mistaken for an empty account.
 */
export function classifyFailure(err: unknown, o: { rateLimited?: boolean; notAvailable?: boolean } = {}): FailKind {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const st = statusOf(err);
  const dfsKind = (err as { kind?: unknown })?.kind;
  if (dfsKind === "payment" || st === 402 || CREDIT.test(msg)) return "NO_CREDIT";
  if (dfsKind === "auth" || st === 401 || st === 403 || KEY.test(msg)) return "BAD_KEY";
  if (o.rateLimited || st === 429 || dfsKind === "rate_limit") return "RATE_LIMITED";
  if (o.notAvailable || dfsKind === "config" || st === 404 || MISSING.test(msg)) return "NOT_AVAILABLE";
  return "OTHER";
}

/** One failed answer in a sentence a person can act on, e.g. "ChatGPT: the OpenAI account has no credit left, so this answer was not run." */
export function plainFailure(kind: FailKind, engineName: string, engineKey: string | null, raw: string): string {
  const who = (engineKey && PROVIDER_OF[engineKey]) || "provider";
  const detail = raw.replace(/\s+/g, " ").trim().slice(0, 160);
  switch (kind) {
    case "NO_CREDIT": return `${engineName}: the ${who} account has no credit left, so this answer was not run. Add credit with ${who}, then rerun.`;
    case "BAD_KEY": return `${engineName}: the ${who} API key was refused, so this answer was not run. Check the key in Integrations, then rerun.`;
    case "RATE_LIMITED": return `${engineName}: ${who} kept asking us to slow down, so this answer was not run.`;
    case "NOT_AVAILABLE": return `${engineName}: the model or engine is not available. ${detail}`;
    default: return `${engineName}: ${detail || "the answer failed."}`;
  }
}

/** True for classes that must not be retried by the queue (no money is spent on a call that cannot succeed). */
export const failsAtOnce = (k: FailKind) => k === "NO_CREDIT" || k === "BAD_KEY" || k === "NOT_AVAILABLE";

/** One line per engine and class for the failure banner, e.g. "ChatGPT: no credit left on the OpenAI account. 48 answers were not run." */
export function groupLine(kind: FailKind, engineName: string, engineKey: string, count: number, sample: string): string {
  const who = PROVIDER_OF[engineKey] ?? "the provider";
  const n = `${count.toLocaleString("en-US")} answer${count === 1 ? " was" : "s were"} not run.`;
  switch (kind) {
    case "NO_CREDIT": return `${engineName}: no credit left on the ${who} account. ${n}`;
    case "BAD_KEY": return `${engineName}: the ${who} API key was refused. ${n}`;
    case "RATE_LIMITED": return `${engineName}: ${who} kept asking us to slow down. ${n}`;
    case "NOT_AVAILABLE": return `${engineName}: the model or engine is not available. ${n}`;
    default: {
      const s = sample.replace(new RegExp(`^${engineName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*`), "").replace(/\s+/g, " ").trim().slice(0, 160);
      return `${engineName}: ${s || "the answer failed"}${/[.!?]$/.test(s) ? "" : "."} ${count.toLocaleString("en-US")} answer${count === 1 ? "" : "s"} failed.`;
    }
  }
}

/** The class of a stored job failure that has no class yet (rows from before fail_kind existed), read from its message. */
export function kindOfStored(lastError: string | null, failKind: string | null): FailKind {
  if (failKind && (FAIL_KINDS as string[]).includes(failKind)) return failKind as FailKind;
  const m = lastError ?? "";
  if (/has no credit|no credit or quota/i.test(m)) return "NO_CREDIT";
  if (/key was refused|rejected the API key/i.test(m)) return "BAD_KEY";
  if (/rate limit|slow down/i.test(m)) return "RATE_LIMITED";
  return classifyFailure(new Error(m));
}
