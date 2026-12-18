import { createHash } from "node:crypto";
import { defaultCompare } from "@/lib/ort/schedule";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ToastHost } from "@/components/aiv/dialog";
import { Aiv } from "@/components/aiv/ui";
import { TrackerView } from "@/components/ort/tracker-view";
import { loadKeywordRows, OrtLoadError, type OrtContext } from "@/lib/ort/data";
import { SCHEDULE_LABEL } from "@/lib/ort/schedule";
import { KIND_LABEL, type Kind } from "@/lib/ort/recs";
import { DEFAULT_RATES } from "@/lib/ort/prices";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
export const metadata: Metadata = { title: "Organic Rank Tracker report", robots: { index: false, follow: false } };

const fmt = (iso: string | null, tz: string) => iso ? new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", month: "short", day: "numeric" }).format(new Date(iso)) : null;

/** The read-only report of one tracker (brief 12): no run button, no costs, no edit buttons, no way to another tracker. Off means the same address shows nothing. */
export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ compare?: string }> }) {
  const { token } = await params;
  const asked = Number((await searchParams).compare);
  const admin = createAdminClient();
  const { data: share } = await admin.from("ort_shares").select("id, tracker_id, expires_at").eq("token_hash", createHash("sha256").update(token).digest("hex")).is("revoked_at", null).maybeSingle();
  if (!share || (share.expires_at && new Date(share.expires_at) < new Date())) notFound();
  const { data: t } = await admin.from("ort_trackers").select("*").eq("id", share.tracker_id).is("deleted_at", null).maybeSingle();
  if (!t) notFound();
  const compare = [1, 7, 30].includes(asked) ? asked : defaultCompare(t);
  await admin.from("ort_shares").update({ last_viewed_at: new Date().toISOString() }).eq("id", share.id);
  let rows;
  try { rows = await loadKeywordRows({ admin } as unknown as OrtContext, t, compare); }
  catch (e) {
    if (!(e instanceof OrtLoadError)) throw e;
    return <Aiv><div className="aiv-pc"><div className="aiv-state" role="alert"><b>{e.message}</b></div></div></Aiv>;
  }
  const { data: recs } = await admin.from("ort_recommendations").select("keyword_id, kind, priority, gain_estimate").eq("tracker_id", t.id).eq("status", "open").order("gain_estimate", { ascending: false, nullsFirst: false }).limit(25);
  const names = new Map(rows.map((r) => [r.id, r.keyword]));
  const meta = [t.location_name && `Searching from ${t.location_name}`, SCHEDULE_LABEL(t), t.last_run_at && `Last run ${fmt(t.last_run_at, t.timezone)}`].filter(Boolean).join(" · ");
  const recsNode = recs?.length ? (
    <div className="aiv-card flush"><table style={{ width: "100%" }}><thead><tr><th style={{ textAlign: "left", padding: 10 }}>Keyword</th><th style={{ textAlign: "left" }}>What we see</th><th style={{ textAlign: "right" }}>Possible gain</th><th style={{ textAlign: "left", padding: 10 }}>Priority</th></tr></thead>
      <tbody>{recs.map((r) => <tr key={`${r.keyword_id}`}><td style={{ padding: 10 }}>{names.get(r.keyword_id as string)}</td><td>{KIND_LABEL[r.kind as Kind] ?? r.kind}</td><td style={{ textAlign: "right" }}>{r.gain_estimate != null ? `about ${r.gain_estimate} clicks a month` : "-"}</td><td style={{ padding: 10 }}>{String(r.priority)[0].toUpperCase() + String(r.priority).slice(1)}</td></tr>)}</tbody></table></div>
  ) : <div className="aiv-state"><b>No recommendations right now</b></div>;
  return (
    <Aiv>
      <ToastHost>
        <div className="aiv-ops"><b>Organic Rank Tracker</b><span className="mute">Shared report, read only</span></div>
        <div className="aiv-pc">
          <TrackerView name={t.name} domain={t.domain} meta={meta} rows={rows} rates={DEFAULT_RATES} run={null} canEdit={false} competitorsOn={false} recCount={recs?.length ?? 0} share={null}
            estimate={{ perKeyword: 0, volumeCall: 0, runTotal: 0 }}
            t={{ id: t.id, domain: t.domain, placeName: t.location_name, countryCode: t.location_country_code, language: t.language_code, compare, checkCost: 0, canEdit: false, readOnly: true, gscOn: t.gsc_enabled, bingOn: t.bing_enabled, gaOn: t.ga_enabled, selfOn: t.self_enabled, timezone: t.timezone, depth: Number(t.depth ?? 20) }}
            extras={{ recommendations: recsNode, trending: <div className="aiv-state"><b>Trending searches are in the full report</b></div> }} />
        </div>
      </ToastHost>
    </Aiv>
  );
}
