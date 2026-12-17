import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dfsBalance } from "@/lib/dataforseo/client";
import { configForClient } from "@/lib/org/config";
import { emailConfigured } from "@/lib/notify";
import { appUrl } from "@/lib/app-url";
import { pingbackBase } from "./runs";

export interface HealthLine { key: string; label: string; ok: boolean; text: string }
const ago = (iso: string | null) => (iso ? `${Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))} min ago` : null);

/** System health (brief 8.5): one line per background piece, "Working" or "Needs attention" with one plain sentence. A first event that has not happened yet counts as Working. */
export async function healthLines(admin: SupabaseClient, clientId: string): Promise<HealthLine[]> {
  const day = new Date(Date.now() - 864e5).toISOString(), month = new Date(Date.now() - 30 * 864e5).toISOString();
  const [{ data: hb }, { data: next }, { count: waiting }, { count: running }, { count: failed }, { data: oldest }, { data: lastUsage }, { data: imp }, { data: ai }, cfg, probe, checks, nextImport] = await Promise.all([
    admin.from("ort_heartbeat").select("last_tick_at, last_worker_at, tick_interval_seconds").eq("id", 1).maybeSingle(),
    admin.from("ort_trackers").select("name, next_run_at").eq("client_id", clientId).eq("status", "active").is("deleted_at", null).not("next_run_at", "is", null).order("next_run_at").limit(1),
    admin.from("aiv_jobs").select("id", { head: true, count: "exact" }).like("kind", "ort_%").eq("status", "queued"),
    admin.from("aiv_jobs").select("id", { head: true, count: "exact" }).like("kind", "ort_%").eq("status", "running"),
    admin.from("aiv_jobs").select("id", { head: true, count: "exact" }).like("kind", "ort_%").in("status", ["failed", "dead"]).gte("finished_at", day),
    admin.from("aiv_jobs").select("created_at").like("kind", "ort_%").eq("status", "queued").lte("run_after", new Date().toISOString()).order("created_at").limit(1),
    admin.from("ort_checks").select("checked_at").eq("client_id", clientId).eq("status", "ok").order("checked_at", { ascending: false }).limit(1),
    admin.from("ort_import_runs").select("source, day, status, error").eq("client_id", clientId).order("created_at", { ascending: false }).limit(6),
    admin.from("ort_ai_analyses").select("created_at, status").eq("client_id", clientId).order("created_at", { ascending: false }).limit(1),
    configForClient(clientId),
    admin.from("ort_trackers").select("id", { head: true, count: "exact" }).limit(1),
    admin.from("ort_checks").select("status, restored_count, second_look, possibly_poisoned").eq("client_id", clientId).gte("checked_at", month).limit(50000),
    admin.from("ort_trackers").select("id", { head: true, count: "exact" }).eq("client_id", clientId).is("deleted_at", null).or("gsc_enabled.eq.true,bing_enabled.eq.true"),
  ]);
  const interval = (hb?.tick_interval_seconds ?? 60) * 1000;
  const workerAge = hb?.last_worker_at ? Date.now() - new Date(hb.last_worker_at).getTime() : null;
  const lines: HealthLine[] = [];
  lines.push({ key: "worker", label: "Background worker", ok: workerAge == null ? true : workerAge < interval * 5, text: workerAge == null ? "Working: waiting for the first tick." : workerAge < interval * 5 ? `Working: last ran ${ago(hb!.last_worker_at)}.` : `Needs attention: it last ran ${ago(hb!.last_worker_at)}. Scheduled checks are not running. Check the Supabase schedule (see OPERATIONS.md).` });
  lines.push({ key: "schedule", label: "Schedule", ok: true, text: next?.[0]?.next_run_at ? `Working: next run is ${next[0].name} on ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(next[0].next_run_at))} UTC${nextImport.count ? "; imports run daily at 04:00 UTC" : ""}.` : "Working: no scheduled run yet." });
  const oldAge = oldest?.[0] ? Date.now() - new Date(oldest[0].created_at).getTime() : 0;
  lines.push({ key: "queue", label: "Job queue", ok: oldAge < 15 * 60_000 && (failed ?? 0) < 20, text: `${oldAge < 15 * 60_000 && (failed ?? 0) < 20 ? "Working" : "Needs attention"}: ${waiting ?? 0} waiting, ${running ?? 0} running, ${failed ?? 0} failed in the last 24 hours${oldAge ? `, the oldest waiting job is ${Math.round(oldAge / 60000)} min old` : ""}.` });
  lines.push({ key: "dfs", label: "DataForSEO results", ok: true, text: lastUsage?.[0] ? `Working: the last result came back ${ago(lastUsage[0].checked_at)}.` : "Working: waiting for the first run." });
  const bad = (imp ?? []).filter((i) => i.status === "failed");
  lines.push({ key: "imports", label: "Imports", ok: bad.length === 0, text: (imp ?? []).length ? (bad.length ? `Needs attention: the last ${bad[0].source} import failed. ${bad[0].error ?? ""}` : `Working: last sync ${[...new Set((imp ?? []).map((i) => `${i.source} ${i.day}`))].slice(0, 3).join(", ")}.`) : "Working: waiting for the first import." });
  const aiOn = cfg.has("ANTHROPIC_API_KEY");
  lines.push({ key: "ai", label: "AI connection", ok: true, text: aiOn ? `Working: connected${ai?.[0] ? `; last analysis ${ago(ai[0].created_at)}` : ""}.` : "Working: not connected. Analyse with AI is off until a key is added in Integrations." });
  lines.push({ key: "db", label: "Database", ok: !probe.error, text: probe.error ? "Needs attention: the module's migrations are not all applied." : "Working: the module's migrations are applied." });
  const cs = checks.data ?? [], bad2 = cs.filter((c) => c.status === "carried" || c.status === "failed").length;
  lines.push({ key: "accuracy", label: "Result accuracy", ok: !cs.length || bad2 / cs.length <= 0.02, text: cs.length ? `${cs.length > 0 && bad2 / cs.length > 0.02 ? "Needs attention" : "Working"}: last 30 days, ${cs.length.toLocaleString("en-US")} checks, ${cs.filter((c) => c.restored_count > 0).length} pages fixed by DataForSEO, ${cs.filter((c) => c.second_look).length} second looks, ${cs.filter((c) => c.status === "carried").length} kept their last good ranking, ${cs.filter((c) => c.status === "failed").length} failed.` : "Working: waiting for the first run." });
  return lines;
}

export interface SelfTestLine { name: string; ok: boolean; detail: string }
/** The free self-test (brief 8.5): never a paid call. */
export async function selfTest(admin: SupabaseClient, clientId: string, origin: string): Promise<SelfTestLine[]> {
  const out: SelfTestLine[] = [];
  const add = (name: string, ok: boolean, detail: string) => out.push({ name, ok, detail });
  const tables = ["ort_trackers", "ort_keywords", "ort_checks", "ort_serps", "ort_runs", "ort_recommendations", "ort_shares"];
  const missing: string[] = [];
  for (const t of tables) if ((await admin.from(t).select("id", { head: true, count: "exact" }).limit(1)).error) missing.push(t);
  const rpc = await admin.rpc("ort_run_progress", { p_run: "00000000-0000-0000-0000-000000000000" });
  add("Migrations are applied", !missing.length && !rpc.error, missing.length ? `Missing: ${missing.join(", ")}` : rpc.error ? "The query layer (migration 20261217000054) is missing." : "All tables and query functions exist.");
  const { data: hb } = await admin.from("ort_heartbeat").select("last_tick_at, last_worker_at, tick_interval_seconds").eq("id", 1).maybeSingle();
  const age = hb?.last_tick_at ? Date.now() - new Date(hb.last_tick_at).getTime() : null;
  add("The schedule is running", age != null && age < (hb?.tick_interval_seconds ?? 60) * 2000 + 30_000, age == null ? "The tick has never run. Check the Supabase schedule." : `The tick ran ${Math.round(age / 1000)} seconds ago.`);
  const { enqueue } = await import("@/lib/aiv/queue");
  const { runWorker } = await import("@/lib/aiv/jobs");
  const key = `ort-selftest:${Date.now()}`;
  await enqueue(admin, [{ client_id: clientId, kind: "ort_noop", payload: {}, idempotency_key: key, max_attempts: 1, timeout_seconds: 30 }]);
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 45_000 && !done) {
    await runWorker(admin, 8_000).catch(() => {});
    const { data } = await admin.from("aiv_jobs").select("status").eq("idempotency_key", key).maybeSingle();
    done = data?.status === "done";
    if (!done) await new Promise((r) => setTimeout(r, 1500));
  }
  add("A test job is picked up and finished", done, done ? `Finished in ${Math.round((Date.now() - t0) / 1000)} seconds.` : "The test job did not finish in 45 seconds.");
  try { const b = await dfsBalance(clientId); add("DataForSEO login is accepted", b != null, b != null ? "The account endpoint answered." : "DataForSEO did not accept the login. Check it in Integrations."); } catch (e) { add("DataForSEO login is accepted", false, e instanceof Error ? e.message : "The account endpoint failed."); }
  // DataForSEO calls the app's public address when a task is ready; without one every task waits for the poll
  const pb = pingbackBase();
  add("Tasks carry a pingback address", !!pb, pb ? `DataForSEO calls ${pb} when a result is ready.` : appUrl() ? `The app address is ${appUrl()}, which DataForSEO cannot reach. Set NEXT_PUBLIC_APP_URL to the public address.` : "The app has no public address. Set NEXT_PUBLIC_APP_URL to the public address.");
  try {
    const un = await fetch(`${origin}/api/ort/pingback?id=x&tag=y&sig=bad`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    const { pingbackSig } = await import("./provider");
    const sig = pingbackSig("selftest");
    const ok = await fetch(`${origin}/api/ort/pingback?id=selftest&tag=selftest&sig=${encodeURIComponent(sig)}`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    add("The pingback route checks its signature", un.status === 401 && ok.ok, `Unsigned call: ${un.status}. Signed call: ${ok.status}.`);
  } catch { add("The pingback route checks its signature", false, "The route could not be reached from the server."); }
  const cfg = await configForClient(clientId);
  const { data: res } = await admin.from("integration_resources").select("provider").eq("client_id", clientId).eq("is_selected", true);
  const connected = [...new Set((res ?? []).map((r) => r.provider as string))];
  add("Search Console, Bing and Analytics connections", true, connected.length ? `Connected: ${connected.join(", ")}.` : "None connected. That is fine if you use only checked rankings.");
  if (cfg.has("ANTHROPIC_API_KEY")) {
    try { const { anthropic } = await import("@/lib/ai/claude"); await anthropic(cfg).models.list({ limit: 1 }); add("The AI key is accepted", true, "Listing models worked (a free call)."); } catch { add("The AI key is accepted", false, "Anthropic did not accept the key. Check it in Integrations."); }
  } else add("The AI key is accepted", true, "No AI key is connected, so nothing to check.");
  add("Email", true, emailConfigured() ? "Email is configured." : "Email is not configured, so weekly summaries are not sent.");
  return out;
}
