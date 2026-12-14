import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { configForClient, type OrgConfig } from "@/lib/org/config";
import { Blocked, enqueue, type Job, type Outcome } from "./queue";

/**
 * AI bot visits (brief section 9 and 11): requests by known AI bots to the site, from Cloudflare's GraphQL Analytics
 * API (httpRequestsAdaptiveGroups, which Cloudflare keeps for at least 31 days on every plan). Machines, not people,
 * so they are counted apart from visitors. Free: the token only reads analytics.
 *
 * Live fetch = an assistant opening a page for a person right now. Search crawl = bots indexing for AI search.
 * Training crawl = bots collecting pages for model training. Order matters: the more specific name is checked first.
 */
export type BotCategory = "live" | "search" | "training";
export interface BotDef { name: string; match: string; platform: string; category: BotCategory }
export const BOTS: BotDef[] = [
  { name: "ChatGPT-User", match: "chatgpt-user", platform: "OpenAI", category: "live" },
  { name: "Claude-User", match: "claude-user", platform: "Anthropic", category: "live" },
  { name: "Perplexity-User", match: "perplexity-user", platform: "Perplexity", category: "live" },
  { name: "OAI-SearchBot", match: "oai-searchbot", platform: "OpenAI", category: "search" },
  { name: "Claude-SearchBot", match: "claude-searchbot", platform: "Anthropic", category: "search" },
  { name: "PerplexityBot", match: "perplexitybot", platform: "Perplexity", category: "search" },
  { name: "Bingbot", match: "bingbot", platform: "Microsoft", category: "search" },
  { name: "Amazonbot", match: "amazonbot", platform: "Amazon", category: "search" },
  { name: "GPTBot", match: "gptbot", platform: "OpenAI", category: "training" },
  { name: "ClaudeBot", match: "claudebot", platform: "Anthropic", category: "training" },
  { name: "Meta-ExternalAgent", match: "meta-externalagent", platform: "Meta", category: "training" },
  { name: "CCBot", match: "ccbot", platform: "Common Crawl", category: "training" },
  { name: "Bytespider", match: "bytespider", platform: "ByteDance", category: "training" },
];
export const CATEGORY_LABEL: Record<BotCategory, string> = { live: "Live fetch", search: "Search crawl", training: "Training crawl" };

/** Which known AI bot a user agent belongs to, or null. */
export function classifyBot(userAgent: string): BotDef | null {
  const ua = userAgent.toLowerCase();
  return BOTS.find((b) => ua.includes(b.match)) ?? null;
}

export const cloudflareConnected = (cfg: OrgConfig) => cfg.has("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ZONE_ID");

type Group = { count: number; dimensions: { date?: string; userAgent?: string; clientRequestPath?: string; edgeResponseStatus?: number } };

/** One day of AI bot requests for the zone, grouped by date, user agent, path and status. */
export async function cloudflareDay(cfg: OrgConfig, day: string): Promise<Group[]> {
  const token = cfg.require("CLOUDFLARE_API_TOKEN").trim(), zone = cfg.require("CLOUDFLARE_ZONE_ID").trim();
  const from = `${day}T00:00:00Z`, to = new Date(new Date(from).getTime() + 864e5).toISOString().replace(/\.\d{3}Z$/, "Z");
  const or = BOTS.map((b) => `{ userAgent_like: "%${b.match}%" }`).join(", ");
  const query = `query AivBots($zone: string, $from: Time, $to: Time) { viewer { zones(filter: { zoneTag: $zone }) {
    httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $from, datetime_lt: $to, OR: [${or}] }) {
      count dimensions { date userAgent clientRequestPath edgeResponseStatus } } } } }`;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { zone, from, to } }), signal: AbortSignal.timeout(60_000), cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) throw new Blocked("Cloudflare rejected the API token. Create a token with Zone · Analytics · Read and save it in Integrations.");
  if (res.status === 429) throw new Error("Cloudflare is rate limiting analytics queries. It will try again.");
  const json = (await res.json().catch(() => null)) as { data?: { viewer?: { zones?: { httpRequestsAdaptiveGroups?: Group[] }[] } }; errors?: { message?: string }[] | null } | null;
  if (!res.ok || !json) throw new Error(`Cloudflare answered ${res.status}.`);
  if (json.errors?.length) {
    const msg = json.errors.map((e) => e.message ?? "").join("; ").slice(0, 300);
    // permission and schema problems will not fix themselves on a retry
    if (/auth|permission|not authorized|zone|unknown field|cannot query|does not have access/i.test(msg)) throw new Blocked(`Cloudflare: ${msg}`);
    throw new Error(`Cloudflare: ${msg}`);
  }
  const zones = json.data?.viewer?.zones ?? [];
  if (!zones.length) throw new Blocked("Cloudflare found no zone with that Zone ID for this token. Check the Zone ID in Integrations.");
  return zones[0].httpRequestsAdaptiveGroups ?? [];
}

/** The bot_import job: one day of AI bot visits, replacing what was stored for that day. */
export async function botImport(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const day = String(job.payload.day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Blocked("No day to import.");
  const cfg = await configForClient(job.client_id);
  if (!cloudflareConnected(cfg)) throw new Blocked("Cloudflare is not connected. Add the token and Zone ID in Integrations.");
  const groups = await cloudflareDay(cfg, day);
  const rows = new Map<string, { client_id: string; day: string; bot: string; category: BotCategory; path: string; status: number; requests: number }>();
  for (const g of groups) {
    const bot = classifyBot(g.dimensions.userAgent ?? "");
    if (!bot) continue;
    const path = (g.dimensions.clientRequestPath ?? "/").slice(0, 500), status = Number(g.dimensions.edgeResponseStatus ?? 0);
    const k = `${bot.name}|${path}|${status}`;
    const r = rows.get(k) ?? { client_id: job.client_id, day, bot: bot.name, category: bot.category, path, status, requests: 0 };
    r.requests += Number(g.count ?? 0); rows.set(k, r);
  }
  const { error: de } = await admin.from("aiv_bot_visits").delete().eq("client_id", job.client_id).eq("day", day);
  if (de) throw new Error(`Couldn't clear the day: ${de.message}`);
  const all = [...rows.values()];
  for (let i = 0; i < all.length; i += 500) {
    const { error } = await admin.from("aiv_bot_visits").insert(all.slice(i, i + 500));
    if (error) throw new Error(`Couldn't store the visits: ${error.message}`);
  }
  return { cost: 0 };
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Queues imports for the given days of one client (idempotent per day and stamp). */
export async function queueBotDays(admin: SupabaseClient, clientId: string, days: number, stamp: string) {
  const jobs = Array.from({ length: days }, (_, i) => isoDay(new Date(Date.now() - (i + (days === 1 ? 1 : 0)) * 864e5))).map((day) => ({
    client_id: clientId, kind: "bot_import", payload: { day }, idempotency_key: `bots:${clientId}:${day}:${stamp}`, max_attempts: 3, timeout_seconds: 90,
  }));
  return enqueue(admin, jobs);
}

/** Nightly: yesterday for every client with Cloudflare connected; the last 30 days the first time. */
export async function enqueueBotImports(admin: SupabaseClient): Promise<number> {
  const { data: brands } = await admin.from("aiv_brands").select("client_id").eq("is_active", true).is("deleted_at", null).limit(1000);
  const stamp = isoDay(new Date());
  let n = 0;
  for (const clientId of new Set((brands ?? []).map((b) => b.client_id as string))) {
    try {
      if (!cloudflareConnected(await configForClient(clientId))) continue;
      const { count } = await admin.from("aiv_bot_visits").select("id", { count: "exact", head: true }).eq("client_id", clientId);
      n += await queueBotDays(admin, clientId, count ? 1 : 30, stamp);
    } catch { /* a client whose settings can't be read is skipped tonight */ }
  }
  return n;
}

/* ------------------------------------------------------------------ the report section */

export interface BotsData {
  connected: boolean; days: number; total: number; live: number; search: number; training: number; lastDay: string | null;
  byPlatform: { platform: string; requests: number }[];
  byBot: { bot: string; platform: string; category: BotCategory; requests: number; pages: number; lastDay: string }[];
  notFound: { path: string; requests: number; bots: string[]; suggest: string | null }[];
  topPages: { path: string; requests: number; live: number; bots: number }[];
  files: { bot: string; robots: number; sitemap: number; lastDay: string | null }[];
  daily: { day: string; live: number; search: number; training: number }[];
}

const tokens = (p: string) => new Set(p.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2));
/** The closest page that answered 200, by shared words in the address; null below a small overlap. */
export function suggestRedirect(path: string, good: string[]): string | null {
  const t = tokens(path); if (!t.size) return null;
  let best: string | null = null, score = 0;
  for (const g of good) {
    const u = tokens(g); let s = 0; for (const x of t) if (u.has(x)) s++;
    const ratio = s / Math.max(t.size, 1);
    if (ratio > score) { score = ratio; best = g; }
  }
  return score >= 0.5 ? best : null;
}

export async function loadBots(admin: SupabaseClient, clientId: string, cfg: OrgConfig, days: number): Promise<BotsData> {
  const connected = cloudflareConnected(cfg);
  const empty: BotsData = { connected, days, total: 0, live: 0, search: 0, training: 0, lastDay: null, byPlatform: [], byBot: [], notFound: [], topPages: [], files: [], daily: [] };
  if (!connected) return empty;
  const since = isoDay(new Date(Date.now() - days * 864e5));
  const { data, error } = await admin.from("aiv_bot_visits").select("day, bot, category, path, status, requests").eq("client_id", clientId).gte("day", since).limit(50000);
  if (error) { if (/does not exist|schema cache/.test(error.message)) return empty; throw error; }
  const rows = (data ?? []) as { day: string; bot: string; category: BotCategory; path: string; status: number; requests: number }[];
  if (!rows.length) return empty;
  const out = { ...empty };
  const plat = new Map<string, number>(), bot = new Map<string, BotsData["byBot"][number] & { set: Set<string> }>();
  const nf = new Map<string, { requests: number; bots: Set<string> }>(), pages = new Map<string, { requests: number; live: number; bots: Set<string> }>();
  const files = new Map<string, { robots: number; sitemap: number; lastDay: string | null }>(), daily = new Map<string, BotsData["daily"][number]>();
  const good = new Set<string>();
  for (const r of rows) {
    const def = BOTS.find((b) => b.name === r.bot);
    out.total += r.requests; out[r.category] += r.requests;
    if (!out.lastDay || r.day > out.lastDay) out.lastDay = r.day;
    plat.set(def?.platform ?? "Other", (plat.get(def?.platform ?? "Other") ?? 0) + r.requests);
    const b = bot.get(r.bot) ?? { bot: r.bot, platform: def?.platform ?? "Other", category: r.category, requests: 0, pages: 0, lastDay: r.day, set: new Set() };
    b.requests += r.requests; b.set.add(r.path); if (r.day > b.lastDay) b.lastDay = r.day; bot.set(r.bot, b);
    const d = daily.get(r.day) ?? { day: r.day, live: 0, search: 0, training: 0 }; d[r.category] += r.requests; daily.set(r.day, d);
    const isFile = /^\/robots\.txt$/i.test(r.path) || /sitemap[^/]*\.xml/i.test(r.path);
    if (isFile) {
      const f = files.get(r.bot) ?? { robots: 0, sitemap: 0, lastDay: null };
      if (/robots/i.test(r.path)) f.robots += r.requests; else f.sitemap += r.requests;
      if (!f.lastDay || r.day > f.lastDay) f.lastDay = r.day; files.set(r.bot, f);
      continue;
    }
    if (r.status === 404) { const n = nf.get(r.path) ?? { requests: 0, bots: new Set() }; n.requests += r.requests; n.bots.add(r.bot); nf.set(r.path, n); }
    else if (r.status >= 200 && r.status < 300) {
      good.add(r.path);
      const p = pages.get(r.path) ?? { requests: 0, live: 0, bots: new Set() }; p.requests += r.requests; if (r.category === "live") p.live += r.requests; p.bots.add(r.bot); pages.set(r.path, p);
    }
  }
  const goodList = [...good];
  out.byPlatform = [...plat].map(([platform, requests]) => ({ platform, requests })).sort((a, b) => b.requests - a.requests);
  out.byBot = [...bot.values()].map(({ set, ...b }) => ({ ...b, pages: set.size })).sort((a, b) => b.requests - a.requests);
  out.notFound = [...nf].map(([path, n]) => ({ path, requests: n.requests, bots: [...n.bots], suggest: suggestRedirect(path, goodList) })).sort((a, b) => b.requests - a.requests).slice(0, 500);
  out.topPages = [...pages].map(([path, p]) => ({ path, requests: p.requests, live: p.live, bots: p.bots.size })).sort((a, b) => b.requests - a.requests).slice(0, 500);
  out.files = BOTS.map((b) => ({ bot: b.name, ...(files.get(b.name) ?? { robots: 0, sitemap: 0, lastDay: null }) })).filter((f) => bot.has(f.bot) || f.robots || f.sitemap);
  out.daily = [...daily.values()].sort((a, b) => a.day.localeCompare(b.day));
  return out;
}
