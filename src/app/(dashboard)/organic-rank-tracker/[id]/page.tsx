import type { Metadata } from "next";
import { defaultCompare } from "@/lib/ort/schedule";
import { notFound } from "next/navigation";
import { Aiv, ErrorState } from "@/components/aiv/ui";
import { decryptSecret } from "@/lib/crypto";
import { OrtShell } from "@/components/ort/shell";
import { TrackerView } from "@/components/ort/tracker-view";
import { loadKeywordRows, OrtLoadError, ortContext, OrtSetupError } from "@/lib/ort/data";
import { checkPrice, estimateRun } from "@/lib/ort/prices";
import { loadRates, trackerPairs } from "@/lib/ort/runs";
import { SCHEDULE_LABEL } from "@/lib/ort/schedule";
import type { RunTracker } from "@/components/ort/run-box";
import { Recommendations } from "@/components/ort/recommendations";
import { Trending } from "@/components/ort/trending";
import { CompetitorsView } from "@/components/ort/competitors-view";
import { SerpView } from "@/components/ort/serp-view";
import { headers } from "next/headers";

export const metadata: Metadata = { title: "Organic Rank Tracker" };
export const maxDuration = 300;

const fmt = (iso: string | null, tz: string) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : null;

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ compare?: string }> }) {
  const { id } = await params;
  const asked = Number((await searchParams).compare);
  let ctx;
  try { ctx = await ortContext(); } catch (e) { return <Aiv><ErrorState title={e instanceof OrtSetupError ? e.message : "Organic Rank Tracker could not be loaded."} /></Aiv>; }
  if (!ctx) return <Aiv><ErrorState title="No client selected." /></Aiv>;
  const { data: t } = await ctx.admin.from("ort_trackers").select("*").eq("id", id).eq("client_id", ctx.client.id).is("deleted_at", null).maybeSingle();
  if (!t) notFound();
  const compare = [1, 7, 30].includes(asked) ? asked : defaultCompare(t);
  let rows;
  try { rows = await loadKeywordRows(ctx, t, compare); }
  catch (e) {
    if (!(e instanceof OrtLoadError)) throw e;
    return <OrtShell ctx={ctx} screen="Trackers" tracker={{ id: t.id, name: t.name }}><ErrorState title={e.message} /></OrtShell>;
  }
  const [rates, shareRow] = await Promise.all([
    loadRates(ctx.admin),
    ctx.admin.from("ort_shares").select("token_encrypted").eq("tracker_id", id).is("revoked_at", null).limit(1).maybeSingle(),
  ]);
  const pairs = trackerPairs(t);
  const selfCount = rows.filter((r) => r.selfTracked && !r.paused).length;
  const est = estimateRun(rates, { depth: t.depth, priority: t.priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, lines: pairs.map((p) => ({ ...p, keywords: selfCount })) });
  const perKeyword = pairs.reduce((s, p) => s + checkPrice(rates, { depth: t.depth, priority: t.priority, engine: p.engine, resolvePoisoned: t.resolve_poisoned }), 0);
  const run: RunTracker | null = t.self_enabled ? { id: t.id, name: t.name, keywords: selfCount, pairs, depth: t.depth, priority: t.priority, resolvePoisoned: t.resolve_poisoned, recheck: t.recheck_poisoned, competitors: t.competitors_enabled, monthLeft: ctx.budget.left } : null;
  const h = await headers();
  const shareUrl = shareRow.data ? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}/ort-share/${decryptSecret(shareRow.data.token_encrypted)}` : null;
  const meta = [t.location_name && `Searching from ${t.location_name}`, SCHEDULE_LABEL(t), t.last_run_at && `Last run ${fmt(t.last_run_at, t.timezone)}`, t.next_run_at && t.status === "active" && `Next run ${fmt(t.next_run_at, t.timezone)}`].filter(Boolean).join(" · ");
  return (
    <OrtShell ctx={ctx} screen="Trackers" tracker={{ id: t.id, name: t.name }}>
      <TrackerView name={t.name} domain={t.domain} meta={meta} rows={rows} rates={rates} run={run} canEdit={ctx.canEdit} competitorsOn={t.competitors_enabled} recCount={0}
        share={{ active: !!shareRow.data, url: shareUrl }} estimate={{ perKeyword, volumeCall: 0.09, runTotal: est.total }}
        t={{ id: t.id, domain: t.domain, placeName: t.location_name, countryCode: t.location_country_code, language: t.language_code, compare, checkCost: perKeyword, canEdit: ctx.canEdit, gscOn: t.gsc_enabled, bingOn: t.bing_enabled, gaOn: t.ga_enabled, selfOn: t.self_enabled, timezone: t.timezone, depth: Number(t.depth) }}
        extras={{ recommendations: <Recommendations trackerId={t.id} />, trending: <Trending trackerId={t.id} />, serp: <SerpView trackerId={t.id} />, competitors: t.competitors_enabled ? <CompetitorsView trackerId={t.id} /> : undefined }} />
    </OrtShell>
  );
}
