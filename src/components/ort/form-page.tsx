import { notFound } from "next/navigation";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { ortContext, OrtSetupError } from "@/lib/ort/data";
import { loadRates } from "@/lib/ort/runs";
import { OrtShell } from "./shell";
import { TrackerForm, type FormInitial } from "./tracker-form";

/** The create and edit pages share this. */
export async function FormPage({ id, prefill }: { id: string | null; prefill?: string }) {
  let ctx;
  try { ctx = await ortContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof OrtSetupError ? e.message : "Organic Rank Tracker could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  if (!ctx.canEdit) return <Aiv><ErrorState title="Only owners and admins can create or change trackers." /></Aiv>;
  const [rates, res, langs] = await Promise.all([
    loadRates(ctx.admin),
    ctx.admin.from("integration_resources").select("id, provider, display_name, external_id").eq("client_id", ctx.client.id).in("provider", ["gsc", "bing"]).eq("is_selected", true),
    ctx.admin.from("ort_languages").select("language_code, language_name").order("language_name"),
  ]);
  const t = id ? (await ctx.admin.from("ort_trackers").select("*").eq("id", id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle()).data : null;
  if (id && !t) notFound();
  const count = id ? (await ctx.admin.from("ort_keywords").select("id", { head: true, count: "exact" }).eq("tracker_id", id).is("removed_at", null)).count ?? 0 : 0;
  const initial: FormInitial = t ? {
    id: t.id, name: t.name, domain: t.domain, matchMode: t.match_mode, selfEnabled: t.self_enabled, gscEnabled: t.gsc_enabled, bingEnabled: t.bing_enabled, gscResourceId: t.gsc_resource_id, bingResourceId: t.bing_resource_id,
    gscTop: t.gsc_top, bingTop: t.bing_top, engines: t.engines, locationCode: t.location_code, locationName: t.location_name, locationKind: t.location_type, languageCode: t.language_code, depth: t.depth, priority: t.priority,
    resolvePoisoned: t.resolve_poisoned, recheckPoisoned: t.recheck_poisoned, everyDays: t.schedule_every_days, weekday: t.schedule_weekday, monthDay: t.schedule_month_day, windowStart: t.window_start?.slice(0, 5) ?? null, windowEnd: t.window_end?.slice(0, 5) ?? null,
    timezone: t.timezone, competitors: t.competitors_enabled, ga: t.ga_enabled, trending: t.trending_enabled, emailWeekly: t.email_weekly, emailTop10: t.email_top10, emailRecipients: t.email_recipients ?? [], locked: !!t.settings_locked_at, keywordCount: count,
  } : {
    id: null, name: "", domain: "", matchMode: "domain", selfEnabled: true, gscEnabled: false, bingEnabled: false, gscResourceId: null, bingResourceId: null, gscTop: 100, bingTop: 100,
    engines: [{ engine: "google", device: "desktop" }], locationCode: null, locationName: null, locationKind: null, languageCode: "en", depth: 20, priority: "standard",
    resolvePoisoned: true, recheckPoisoned: true, everyDays: 7, weekday: 1, monthDay: null, windowStart: null, windowEnd: null, timezone: null, competitors: false, ga: true, trending: true,
    emailWeekly: false, emailTop10: false, emailRecipients: [], locked: false, keywordCount: 0, prefill,
  };
  const pick = (p: string) => (res.data ?? []).filter((r) => r.provider === p).map((r) => ({ id: r.id as string, name: (r.display_name as string) || (r.external_id as string) }));
  return (
    <OrtShell ctx={ctx} screen="Trackers" tracker={t ? { id: t.id, name: t.name } : null}>
      <TrackerForm initial={initial} rates={rates} gsc={pick("gsc")} bing={pick("bing")} languages={(langs.data ?? []).map((l) => ({ code: l.language_code as string, name: l.language_name as string }))} budgetLeft={ctx.budget.left} />
    </OrtShell>
  );
}
