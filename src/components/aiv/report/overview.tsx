"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ENGINE, engineColor, engineName } from "@/lib/aiv/engines";
import type { Kpis } from "@/lib/aiv/metrics";
import type { ReportData } from "@/lib/aiv/report";
import { BarsFig } from "../charts";
import { Info } from "../info";
import { StatCards, type Kpi } from "../stat-cards";
import { Card, Delta, SourceLabel } from "../ui";

export const KPI_DEF: { key: keyof Kpis; term: string; label: string; helper: string; kind: "pct" | "pos" | "cnt"; color: string; invert?: boolean }[] = [
  { key: "visibility", term: "vis", label: "Visibility score", helper: "0 to 100 score", kind: "pct", color: "#2563eb" },
  { key: "detection", term: "det", label: "Detection rate", helper: "answers naming you", kind: "pct", color: "#0891b2" },
  { key: "top3", term: "top3", label: "Top 3 visibility", helper: "named in first three", kind: "pct", color: "#059669" },
  { key: "position", term: "pos", label: "Average position", helper: "place when named", kind: "pos", color: "#d97706", invert: true },
  { key: "latestPosition", term: "lpos", label: "Latest position", helper: "most recent run", kind: "pos", color: "#ea580c", invert: true },
  { key: "mentions", term: "men", label: "Mentions", helper: "times named", kind: "cnt", color: "#7c3aed" },
  { key: "citations", term: "cit", label: "Citations", helper: "links in those answers", kind: "cnt", color: "#db2777" },
  { key: "owned", term: "own", label: "Owned sources", helper: "links to your site", kind: "cnt", color: "#0d9488" },
  { key: "sentiment", term: "sent", label: "Sentiment score", helper: "positive share", kind: "pct", color: "#65a30d" },
  { key: "sov", term: "sov", label: "Share of voice", helper: "of all brand mentions", kind: "pct", color: "#dc2626" },
];
export const fmtK = (kind: "pct" | "pos" | "cnt", v: number | null | undefined) => (v == null ? "-" : kind === "pct" ? `${v.toFixed(1)}%` : kind === "pos" ? `#${v.toFixed(1)}` : Math.round(v).toLocaleString("en-US"));
const PER_BRAND = new Set(["visibility", "detection", "top3", "position", "mentions", "sov"]);
const BRAND_COLORS = ["#2563eb", "#7c4ddb", "#0e9f6e", "#d98a08", "#dc4a4a", "#8b95a1", "#0891b2", "#db2777", "#65a30d", "#ea580c"];

export function Overview({ d }: { d: ReportData }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [metric, setMetric] = useState<keyof Kpis>("visibility");
  const [top, setTop] = useState(5);
  const def = KPI_DEF.find((k) => k.key === metric)!;
  const perBrand = PER_BRAND.has(metric);

  // month to month: one group of bars per calendar month of the period, the brand first, then the competitors
  const shown = perBrand ? d.monthBrands.slice(0, top + 1) : d.monthBrands.slice(0, 1);
  const data = useMemo(() => d.months.map((month, i) => {
    const row: Record<string, number | string | null> = { date: month };
    if (perBrand) shown.forEach((b) => { row[b.name] = b.series[metric]?.[i] ?? null; });
    else row[d.meta.ownName] = d.monthKpi[metric]?.[i] ?? null;
    return row;
  }), [d, shown, metric, perBrand]);
  const lines = (perBrand ? shown : [{ name: d.meta.ownName, isOwn: true }]).map((b, i) => ({ key: b.name, label: b.name, color: BRAND_COLORS[i % BRAND_COLORS.length], me: b.isOwn }));
  const last = (name: string) => {
    const s = perBrand ? shown.find((b) => b.name === name)?.series[metric] : d.monthKpi[metric];
    const v = [...(s ?? [])].reverse().find((x) => x != null);
    return v == null ? null : v;
  };

  const items: Kpi[] = KPI_DEF.map((k) => {
    const v = d.kpis[k.key], p = d.prev[k.key];
    const delta = v != null && p != null && d.prev.runs ? v - p : null;
    return { key: k.key, label: k.label, info: k.term, value: fmtK(k.kind, v), helper: k.helper, source: "AI runs", color: k.color, delta: delta == null ? undefined : <Delta value={delta} invert={k.invert} /> };
  });

  const engBars = d.byEngine[metric] ?? [];
  const max = metric === "position" || metric === "latestPosition" ? Math.max(...engBars.map((b) => b.value ?? 0), 1) : def.kind === "pct" ? 100 : Math.max(...engBars.map((b) => b.value ?? 0), 1);
  const setEngine = (e: string) => { const q = new URLSearchParams(sp.toString()); if (sp.get("engine") === e) q.delete("engine"); else q.set("engine", e); router.replace(`${path}${q.size ? `?${q}` : ""}`, { scroll: false }); };
  const t = d.traffic;

  return (
    <>
      <StatCards items={items} selected={metric} onSelect={(k) => setMetric(k as keyof Kpis)} perRow={5} />
      <div className="aiv-g2" style={{ marginTop: 12 }}>
        <Card title={<>Month to month <Info term={def.term} /></>} helper={`${def.label} for each month of the period · hover a month for its values`}
          actions={<>
            <select className="aiv-dd" value={metric} onChange={(e) => setMetric(e.target.value as keyof Kpis)} aria-label="Metric">{KPI_DEF.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select>
            {perBrand && <select className="aiv-dd" value={top} onChange={(e) => setTop(Number(e.target.value))} aria-label="Competitors shown"><option value={3}>You + 3</option><option value={5}>You + 5</option><option value={10}>You + 10</option><option value={20}>You + 20</option></select>}
          </>}>
          <div className="aiv-cw">
            <BarsFig data={data} series={lines} unit={def.kind === "pct" ? "%" : ""} prefix={def.kind === "pos" ? "#" : ""} label={`${def.label} month to month`} empty="No run this month" />
            <div className="aiv-vl"><div className="aiv-src">Latest month</div>
              {lines.map((l) => <div key={l.key}><i style={{ background: l.color, width: 8, height: 8, borderRadius: "50%", flex: "none" }} /><span>{l.label}</span><b>{fmtK(def.kind, last(l.key))}</b></div>)}
            </div>
          </div>
          <SourceLabel>AI runs</SourceLabel>
        </Card>
        <Card title={<>By engine <Info term={def.term} /></>} helper={`${def.label} per engine · click a bar to filter the report`}>
          {engBars.length ? (
            <div className="aiv-bl">
              {engBars.map((b) => (
                <button key={b.engine} type="button" onClick={() => setEngine(b.engine)} aria-label={`Filter by ${engineName(b.engine)}`}>
                  <div className="rw"><span>{engineName(b.engine)}</span><span>{fmtK(def.kind, b.value)}</span></div>
                  <div className="tr"><i style={{ width: `${Math.max(1, ((b.value ?? 0) / max) * 100)}%`, background: engineColor(b.engine) }} /></div>
                </button>
              ))}
            </div>
          ) : <p className="aiv-hp">No engine has answers in this period yet.</p>}
          <SourceLabel>AI runs</SourceLabel>
        </Card>
      </div>
      {t.connected && (
        <div className="aiv-card mt">
          <div className="aiv-ct">Visitors from AI answers<span className="sp"><a className="aiv-btn sm" href="#traffic">See AI traffic</a></span></div>
          <div className="aiv-cs">People who clicked through to your site, by the AI that sent them</div>
          <div className="aiv-ms">
            {[["AI sessions", "ais", t.sessions.toLocaleString("en-US"), "Google Analytics", "#111827"], ["AI share of sessions", "aishare", `${t.share.toFixed(1)}%`, "Google Analytics", "#64748b"], ["Key events", "aikev", Math.round(t.keyEvents).toLocaleString("en-US"), "Google Analytics", "#7c3aed"],
              ...t.rows.slice(0, 4).map((r) => [r.source, "", r.sessions.toLocaleString("en-US"), "sessions", (r.engine && ENGINE[r.engine]?.color) || "#8b95a1"])]
              .map(([l, term, v, s, c]) => <div key={l} style={{ ["--kc" as string]: c }}><div className="l">{l} {term && <Info term={term} />}</div><b>{v}</b><div className="aiv-src">Source: {s}</div></div>)}
          </div>
        </div>
      )}
    </>
  );
}
