import "server-only";
import { pagedRows } from "@/lib/db/paged";
import { when, type AivContext } from "./context";
import { ENGINES } from "./engines";

export interface ConnectionRow { key: string; name: string; kind: "engine" | "data"; connected: boolean; off: boolean; feeds: string; price: string; spend: number; lastSync: string | null; note?: string }
export interface RunHistoryRow { id: string; started: string | null; tracker: string; trigger: string; engines: number; answers: number; failed: number; total: number; cost: number; seconds: number | null; status: "running" | "done" | "partial" }
export interface SpendLine { key: string; label: string; cost: number; calls: number }
export interface RunsData {
  connections: ConnectionRow[]; history: RunHistoryRow[]; byEngine: SpendLine[]; byFeature: SpendLine[]; unpriced: { model: string; calls: number }[];
  budget: { spent: number; budget: number | null; left: number | null; paused: boolean }; switches: { engines: Record<string, boolean>; claiming: boolean };
}

const FEATURE: Record<string, string> = { answer: "Answers", extract: "Reading answers", sentiment: "Sentiment", serp: "Google AI answers", research: "Prompt research", plan: "Page plans", page_fetch: "Page reads", deep: "Deep reputation" };

/** Connections, run history and this month's spend, read from the usage and snapshot tables. */
export async function loadRuns(ctx: AivContext): Promise<RunsData> {
  const { admin, client, brand, cfg } = ctx;
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
  const [{ data: usage }, { data: snaps }, { data: trackers }, { data: conns }, { data: set }, { data: sw }, { data: clarity }, { data: unp }] = await Promise.all([
    // every usage row of the month, page by page (one request returns at most 1,000 rows)
    pagedRows<{ engine: string | null; purpose: string; cost: number }>((from, to) => admin.from("aiv_usage").select("id, engine, purpose, cost").eq("client_id", client.id).gte("created_at", monthStart).order("id").range(from, to) as unknown as PromiseLike<{ data: { engine: string | null; purpose: string; cost: number }[] | null; error: unknown }>, 500_000),
    admin.from("aiv_snapshots").select("id, tracker_id, trigger, started_at, finished_at, answers, failed, total, cost").eq("brand_id", brand.id).order("started_at", { ascending: false }).limit(50),
    admin.from("aiv_trackers").select("id, name, engines").eq("brand_id", brand.id),
    admin.from("integration_connections").select("provider, status, last_synced_at").eq("client_id", client.id),
    admin.from("aiv_settings").select("monthly_budget, paused").eq("client_id", client.id).maybeSingle(),
    admin.from("aiv_switches").select("key, enabled"),
    admin.from("clarity_behavior_metrics").select("client_id").eq("client_id", client.id).limit(1),
    pagedRows<{ model: string | null }>((from, to) => admin.from("aiv_usage").select("id, model").eq("client_id", client.id).eq("pricing_mode", "unpriced").gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("id").range(from, to) as unknown as PromiseLike<{ data: { model: string | null }[] | null; error: unknown }>, 100_000),
  ]);

  const spendE = new Map<string, { cost: number; calls: number }>(), spendF = new Map<string, { cost: number; calls: number }>();
  for (const u of usage ?? []) {
    const c = Number(u.cost);
    const e = spendE.get(u.engine ?? "other") ?? { cost: 0, calls: 0 }; e.cost += c; e.calls++; spendE.set(u.engine ?? "other", e);
    const f = spendF.get(u.purpose) ?? { cost: 0, calls: 0 }; f.cost += c; f.calls++; spendF.set(u.purpose, f);
  }
  const conn = new Map((conns ?? []).map((c) => [c.provider, c]));
  const tname = new Map((trackers ?? []).map((t) => [t.id, { name: t.name || "Tracker", n: Array.isArray(t.engines) ? t.engines.length : 0 }]));
  const tz = client.timezone || "UTC";

  const connections: ConnectionRow[] = [
    ...ctx.engines.map((e): ConnectionRow => ({
      key: e.key, name: e.name, kind: "engine", connected: e.connected, off: e.off, feeds: e.blurb, price: e.app ? "needs app capture" : `${perUnit(e.price)} per answer`,
      spend: spendE.get(e.key)?.cost ?? 0, lastSync: null, note: e.app ? "No public API: needs an app capture source." : undefined,
    })),
    { key: "dataforseo", name: "DataForSEO", kind: "data", connected: cfg.has("DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD"), off: false, feeds: "Google AI Overview and AI Mode answers, AI keyword volumes", price: "per request", spend: sum(spendE, ["aio", "aim"]), lastSync: null },
    { key: "ga4", name: "Google Analytics 4", kind: "data", connected: conn.get("ga4")?.status === "connected", off: false, feeds: "AI traffic section", price: "free", spend: 0, lastSync: when(conn.get("ga4")?.last_synced_at, tz) },
    { key: "gsc", name: "Search Console", kind: "data", connected: conn.get("gsc")?.status === "connected", off: false, feeds: "Prompt research: your own queries", price: "free", spend: 0, lastSync: when(conn.get("gsc")?.last_synced_at, tz) },
    { key: "bing", name: "Bing Webmaster", kind: "data", connected: cfg.has("BING_WEBMASTER_API_KEY"), off: false, feeds: "Bing queries for prompt research", price: "free", spend: 0, lastSync: null },
    { key: "clarity", name: "Microsoft Clarity", kind: "data", connected: (clarity ?? []).length > 0, off: false, feeds: "Scroll depth on cited pages", price: "free", spend: 0, lastSync: null },
    { key: "cloudflare", name: "Cloudflare", kind: "data", connected: cfg.has("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ZONE_ID"), off: false, feeds: "AI bot visits section", price: "free", spend: 0, lastSync: null },
    { key: "app", name: "App capture", kind: "data", connected: false, off: false, feeds: "In-app results: follow-up forms, shopping and ads, local", price: "n/a", spend: 0, lastSync: null, note: "Not built yet." },
  ];

  const history: RunHistoryRow[] = (snaps ?? []).map((s) => ({
    id: s.id, started: when(s.started_at, tz), tracker: tname.get(s.tracker_id)?.name ?? "Tracker", trigger: s.trigger === "manual" ? "Manual" : "Schedule", engines: tname.get(s.tracker_id)?.n ?? 0,
    answers: s.answers, failed: s.failed, total: s.total, cost: Number(s.cost), seconds: s.finished_at ? Math.round((Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000) : null,
    status: !s.finished_at ? "running" : s.failed > 0 ? "partial" : "done",
  }));

  const engineName = (k: string) => ENGINES.find((e) => e.key === k)?.name ?? (k === "other" ? "Other calls" : k);
  const lines = (m: Map<string, { cost: number; calls: number }>, label: (k: string) => string): SpendLine[] => [...m].map(([key, v]) => ({ key, label: label(key), ...v })).sort((a, b) => b.cost - a.cost);
  const un = new Map<string, number>(); for (const u of unp ?? []) un.set(u.model ?? "unknown", (un.get(u.model ?? "unknown") ?? 0) + 1);
  const sws = new Map((sw ?? []).map((s) => [s.key, s.enabled]));

  return {
    connections, history, byEngine: lines(spendE, engineName), byFeature: lines(spendF, (k) => FEATURE[k] ?? k),
    unpriced: [...un].map(([model, calls]) => ({ model, calls })).sort((a, b) => b.calls - a.calls),
    budget: { spent: ctx.budget.spent, budget: set?.monthly_budget == null ? null : Number(set.monthly_budget), left: ctx.budget.left, paused: !!set?.paused },
    switches: { engines: Object.fromEntries(ENGINES.map((e) => [e.key, sws.get(`engine:${e.key}`) !== false])), claiming: sws.get("claiming") !== false },
  };
}
const sum = (m: Map<string, { cost: number }>, keys: string[]) => keys.reduce((s, k) => s + (m.get(k)?.cost ?? 0), 0);
const perUnit = (v: number) => (v >= 0.1 || v === 0 ? `$${v.toFixed(2)}` : `$${String(Number(v.toFixed(4)))}`);
