import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiErrorMessage, anthropic } from "@/lib/ai/claude";
import { configForClient } from "@/lib/org/config";
import { budgetBlock, budgetOf, recordUsage } from "@/lib/aiv/pricing";
import { Blocked, enqueue, type Job, type Outcome } from "@/lib/aiv/queue";
import { getOutcome, runPool } from "./collect-rules";
import { featureLabel, readFeatures, type Feature, type FeatureItem } from "./features";
import { provider } from "./provider";
import type { SerpItem } from "./reader";

/**
 * Fills the Google features of pages saved before they were kept: DataForSEO holds each answer for 30 days and reading it
 * again (task_get) is free. A page whose answer is gone gets an empty list, so it is never asked for again.
 */
export async function featuresBackfillJob(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const trackerId = String(job.payload.tracker_id);
  const { data: t } = await admin.from("ort_trackers").select("id, client_id, domain, match_mode").eq("id", trackerId).maybeSingle();
  if (!t) return { cost: 0 };
  const since = new Date(Date.now() - 29 * 864e5).toISOString();
  const deadline = Date.now() + 90_000;
  const p = provider();
  const site = { domain: t.domain as string, mode: t.match_mode as "domain" | "subdomains" };
  while (Date.now() < deadline) {
    const { data: rows } = await admin.from("ort_serps").select("check_id").eq("tracker_id", trackerId).is("features", null).gte("created_at", since).limit(100);
    if (!rows?.length) break;
    const { data: checks } = await admin.from("ort_checks").select("id, client_id, engine, provider_task_id").in("id", rows.map((r) => r.check_id as string));
    const byId = new Map((checks ?? []).map((c) => [c.id as string, c]));
    await runPool(rows, 10, () => Date.now() < deadline, async (r) => {
      const c = byId.get(r.check_id as string);
      let feats: Feature[] = [];
      if (c?.provider_task_id && !String(c.provider_task_id).startsWith("live-")) {
        try {
          const got = await p.get(c.client_id as string, c.engine as string, String(c.provider_task_id));
          const what = getOutcome(got.status);
          if (what === "wait") return;                                                      // asked again on the next pass
          if (what === "ready") feats = readFeatures(got.result?.items as SerpItem[] | undefined, site);
        } catch { /* the answer can't be read again: left empty */ }
      }
      await admin.from("ort_serps").update({ features: feats, feature_types: feats.map((f) => f.type) }).eq("check_id", r.check_id as string);
    });
  }
  const { count } = await admin.from("ort_serps").select("check_id", { head: true, count: "exact" }).eq("tracker_id", trackerId).is("features", null).gte("created_at", since);
  if (count) await enqueue(admin, [{ client_id: t.client_id as string, kind: "ort_features_backfill", payload: { tracker_id: trackerId }, idempotency_key: `ort-features:${trackerId}:${Date.now()}`, max_attempts: 3, timeout_seconds: 120 }]);
  return { cost: 0 };
}

/* ---------------------------------------------------------------- AI: which features you are missing, and what to do */
const planSchema = z.object({
  summary: z.string(),
  actions: z.array(z.object({
    feature: z.string(),
    missing: z.string(),
    steps: z.array(z.string()),
    keywords: z.array(z.string()),
    impact: z.enum(["biggest", "big", "medium", "small"]),
    effort: z.string(),
  })),
  cautions: z.array(z.string()),
});
export type FeaturePlan = z.infer<typeof planSchema>;

const SYSTEM = `You help a business owner with no SEO knowledge win more of what Google shows on their searches, besides the ten blue links: People also ask, the AI overview, the local pack, images, videos, featured snippets, reviews and the rest.
You get, for one website and its tracked keywords: how often each feature appears, how often the website is in it, and the items Google shows (questions, cited pages, businesses, images, videos).
- Write in plain, short sentences. No jargon: if a term is needed, explain it in a few words.
- Work only from the facts given. Never invent numbers, rankings, competitors or pages.
- Put the features worth most first: those shown on many searches where the website is missing.
- For each action: which feature, what exactly is missing (quote the real questions, sources or businesses given), 3 to 5 concrete steps, up to 8 keywords it applies to (from those given), how big the gain is likely to be (biggest, big, medium, small) and roughly how long it takes.
- People also ask: say which questions the site should answer and where (an FAQ section, a guide page). AI overview: say which kinds of pages it cites and what the site's page would need. Local pack: point to the Google Business Profile. Images and videos: say what to make and how to name it.
- Never suggest buying links, fake reviews, copying text, hidden text or anything against Google's spam policies.
- At most 8 actions and 3 cautions.`;

export async function featureAnalysisJob(admin: SupabaseClient, job: Job): Promise<Outcome> {
  const id = String(job.payload.analysis_id);
  const { data: a } = await admin.from("ort_feature_analyses").select("*").eq("id", id).maybeSingle();
  if (!a || a.status === "done") return { cost: 0 };
  const fail = async (error: string): Promise<never> => { await admin.from("ort_feature_analyses").update({ status: "failed", error }).eq("id", id); throw new Blocked(error); };
  await admin.from("ort_feature_analyses").update({ status: "running" }).eq("id", id);
  const { data: t } = await admin.from("ort_trackers").select("domain, location_name").eq("id", a.tracker_id).maybeSingle();
  if (!t) return fail("The tracker no longer exists.");
  const content = await featureFacts(admin, a.tracker_id as string, a.engine as string, a.device as string, t.domain as string, t.location_name as string | null);
  if (!content) return fail("No results pages with Google features are stored yet. Run the tracker first.");
  const { data: s } = await admin.from("ort_settings").select("value").eq("key", "ai_model").maybeSingle();
  const model = (s?.value as string | undefined) ?? "claude-opus-5-5";
  const rates = Object.fromEntries(((await admin.from("ort_rates").select("key, price").in("key", ["ai_input_per_million", "ai_output_per_million"])).data ?? []).map((r) => [r.key as string, Number(r.price)]));
  const inRate = rates.ai_input_per_million ?? 4, outRate = rates.ai_output_per_million ?? 20;
  const ai = anthropic(await configForClient(a.client_id as string));
  try {
    const counted = await ai.messages.countTokens({ model, system: SYSTEM, messages: [{ role: "user", content }] });
    const est = (counted.input_tokens / 1e6) * inRate + (6000 / 1e6) * outRate;
    const bb = budgetBlock(await budgetOf(admin, a.client_id as string), est);
    if (bb) return fail(bb);
    const res = await ai.beta.messages.parse({ model, max_tokens: 16000, system: SYSTEM, output_config: { effort: "high", format: betaZodOutputFormat(planSchema) }, messages: [{ role: "user", content }] }, { timeout: 280_000, maxRetries: 2 });
    const u = res.usage;
    const cost = (u.input_tokens / 1e6) * inRate + (u.output_tokens / 1e6) * outRate + ((u.cache_read_input_tokens ?? 0) / 1e6) * inRate * 0.1;
    await recordUsage(admin, { clientId: a.client_id as string, brandId: null, provider: "anthropic", model, engine: null, purpose: "ort_feature_analysis", jobId: job.id, usage: { input: u.input_tokens, output: u.output_tokens, cached: u.cache_read_input_tokens ?? 0 }, cost, mode: "vendor" });
    const base = { model, input_tokens: u.input_tokens, output_tokens: u.output_tokens, cost };
    if (res.stop_reason === "refusal") { await admin.from("ort_feature_analyses").update({ ...base, status: "refused", error: "The AI could not analyse this." }).eq("id", id); return { cost }; }
    if (res.stop_reason === "max_tokens" || !res.parsed_output) { await admin.from("ort_feature_analyses").update({ ...base, status: "failed", error: "The answer was cut off. Ask again." }).eq("id", id); return { cost }; }
    await admin.from("ort_feature_analyses").update({ ...base, result: res.parsed_output, status: "done", error: null }).eq("id", id);
    return { cost };
  } catch (e) {
    if (e instanceof Blocked) throw e;
    const msg = aiErrorMessage(e);
    await admin.from("ort_feature_analyses").update({ status: "failed", error: msg.slice(0, 300) }).eq("id", id);
    throw new Blocked(msg);
  }
}

/** The facts the AI reads: each feature's reach and your share of it, with its most common items. */
export async function featureFacts(admin: SupabaseClient, trackerId: string, engine: string, device: string, domain: string, place: string | null): Promise<string | null> {
  const { data: ov } = await admin.rpc("ort_serp_overview", { p_tracker: trackerId, p_engine: engine, p_device: device });
  const o = ov as { searches: number; read: number; domains: { domain: string; keywords: number; avg: number }[]; features: { type: string; searches: number; mine: number }[] } | null;
  if (!o?.features?.length) return null;
  const parts: string[] = [`Website: ${domain}${place ? `\nPlace: ${place}` : ""}\nTracked searches with a stored results page: ${o.searches}`,
    `Who ranks in the top 10 most often (site, keywords, average place): ${o.domains.slice(0, 12).map((d) => `${d.domain} ${d.keywords} ${d.avg}`).join("; ")}`];
  for (const f of o.features.filter((x) => x.type !== "paid").slice(0, 12)) {
    const { data } = await admin.rpc("ort_feature_items", { p_tracker: trackerId, p_engine: engine, p_device: device, p_type: f.type });
    const rows = (data ?? []) as { keyword: string; pos: number | null; mine: boolean; items: FeatureItem[] }[];
    const tally = new Map<string, { n: number; site: string | null; mine: boolean }>();
    for (const r of rows) for (const it of r.items ?? []) { const k = (it.title ?? it.domain ?? "").toLowerCase(); if (!k) continue; const x = tally.get(k) ?? { n: 0, site: it.domain, mine: it.mine }; x.n++; tally.set(k, x); }
    const common = [...tally.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([k, v]) => `"${k}" (${v.n}x${v.site ? `, ${v.site}` : ""}${v.mine ? ", yours" : ""})`).join("; ");
    const missingOn = rows.filter((r) => !r.mine).sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99)).slice(0, 15).map((r) => `${r.keyword} (you rank ${r.pos ?? "not in top 20"})`).join("; ");
    parts.push(`<feature name="${featureLabel(f.type)}">\nShown on ${f.searches} of ${o.searches} searches. Your site is in it on ${f.mine}.\nMost common items: ${common || "none recorded"}\nSearches where you are missing from it: ${missingOn || "none"}\n</feature>`);
  }
  return parts.join("\n\n");
}
