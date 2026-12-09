"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronDown, Download, FileDown, Printer } from "lucide-react";
import { SourceNote } from "@/components/dashboard/source";
import type { Detail, ResultInfo } from "@/lib/rank-tracker/load";
import { dotColor, dotText, LISTS, pointDelta, type List } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { gridPng } from "./charts";
import { GMap, type MapDot } from "./gmap";
import { DotLegend, PointMap } from "./point-map";
import { downloadCsv, Menu, Switch, useDates } from "./ui";

const DONE = ["complete", "partial"];

/**
 * The comparison view: two to four runs of one search term side by side (oldest first), each with its date, AGR / ATGR / SoLV
 * and the change against the first, on the real map. With "Show change at each point", later maps show the change per point.
 */
export function CompareView({ d, apiKey }: { d: Detail; canEdit: boolean; apiKey?: string | null }) {
  const { fmtDate, fmtZoned } = useDates();
  const sp = useSearchParams();
  const done = d.runs.filter((r) => DONE.includes(r.status));
  const [kwId, setKw] = useState(sp.get("kw") || d.keywords[0]?.id || "");
  const [list, setList] = useState<List>((sp.get("list") as List) || "maps");
  const initial = (sp.get("runs") ?? "").split(",").filter((id) => done.some((r) => r.id === id));
  const [picked, setIds] = useState<string[] | null>(initial.length >= 2 ? initial.slice(0, 4) : null);
  const [deltas, setDeltas] = useState(false);
  const res = (runId: string) => d.results.find((r) => r.runId === runId && r.keywordId === kwId && r.list === list) as ResultInfo | undefined;
  // until runs are picked: the two latest runs that searched this term
  const ids = picked ?? done.filter((r) => res(r.id)).slice(0, 2).map((r) => r.id);
  // oldest first, so the change reads left to right
  const runs = useMemo(() => ids.map((id) => done.find((r) => r.id === id)!).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at)), [ids, done]);
  const base = runs[0], baseRes = base ? res(base.id) : undefined;
  const kw = d.keywords.find((k) => k.id === kwId)?.keyword ?? "";
  const listLabel = LISTS.find((l) => l.id === list)!.label;
  const lists = [...new Set(d.results.map((r) => r.list))] as List[];
  const b = d.scan.business;
  const tz = d.scan.schedule?.timezone;
  const ctl = "h-9 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted";

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={`/rank-tracker/${d.scan.id}`} className={cn(ctl, "inline-flex items-center gap-1.5")}><ArrowLeft className="size-4" />Back to scan</Link>
        <select value={kwId} onChange={(e) => setKw(e.target.value)} className="h-9 min-w-0 max-w-full rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Search term">{d.keywords.map((k) => <option key={k.id} value={k.id}>{k.keyword}</option>)}</select>
        {lists.length > 1 && <select value={list} onChange={(e) => setList(e.target.value as List)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm" aria-label="Result set">{lists.map((l) => <option key={l} value={l}>{LISTS.find((x) => x.id === l)!.label}</option>)}</select>}
        <Menu label="Choose runs" align="left" className={cn(ctl, "inline-flex items-center gap-1.5")} trigger={<>Runs ({ids.length} of up to 4)<ChevronDown className="size-3.5" /></>}>
          {() => <div className="max-h-80 w-64 overflow-y-auto py-1">
            {done.map((r) => (
              <label key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-surface-muted">
                <input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id) && ids.length >= 4} onChange={(e) => setIds(e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id))} className="accent-foreground" />
                {fmtDate(r.at, true)}{!res(r.id) && <span className="ml-auto text-[11px] text-faint">no data</span>}
              </label>
            ))}
          </div>}
        </Menu>
        <label className="inline-flex items-center gap-2 text-sm text-secondary"><Switch on={deltas} onChange={setDeltas} />Show change at each point</label>
        <button type="button" onClick={() => downloadCsv(`compare-${kw}`, [["Point", "Latitude", "Longitude", ...runs.map((r) => fmtDate(r.at))], ...(base?.config.points ?? []).map((p, i) => [i + 1, p.lat, p.lng, ...runs.map((r) => { const x = res(r.id)?.ranks[i]; return x == null ? "20+" : x === -1 ? "not searched" : x; })])])} className={cn(ctl, "ml-auto inline-flex items-center gap-1.5")}><Download className="size-4" />CSV</button>
      </div>

      {/* business */}
      <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold leading-tight">{b?.name ?? d.scan.name}</h1>
          {b?.cid && <p className="mt-1 break-all text-[13px] text-muted">{b.cid}</p>}
          {b?.place_id && <p className="break-all text-[13px] text-muted">{b.place_id}</p>}
          {b?.address && <p className="mt-1 text-[13px] font-medium">{b.address}</p>}
        </div>
        <button type="button" onClick={() => window.print()} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium shadow-sm hover:bg-surface-muted print:hidden"><Printer className="size-4" />Print PDF</button>
      </div>

      <div className="rounded-xl bg-surface-sunken p-3 sm:p-4">
        <p className="mb-3 text-sm text-secondary">Search Term: <b className="text-foreground">{kw}</b>{lists.length > 1 && <span className="text-muted"> · {listLabel}</span>}</p>
        {runs.length < 2 ? <p className="rounded-lg bg-surface p-6 text-center text-sm text-muted">Choose at least two completed runs to compare.</p> : (
          <div className={cn("grid gap-3 sm:gap-4", runs.length === 2 ? "md:grid-cols-2" : runs.length === 3 ? "md:grid-cols-2 xl:grid-cols-3" : "md:grid-cols-2")}>
            {runs.map((r, idx) => {
              const x = res(r.id);
              const delta = idx > 0 && deltas && x && baseRes ? pointDelta(base.config.points, baseRes.ranks, r.config.points, x.ranks) : null;
              const dots: MapDot[] = x ? r.config.points.map((p, i) => {
                if (delta) { const v = delta[i]; return { lat: p.lat, lng: p.lng, bg: v == null ? "#cbd5e1" : v > 0 ? "#16a34a" : v < 0 ? "#dc2626" : "#94a3b8", text: "#fff", label: v == null ? "–" : v > 0 ? `+${v}` : String(v) }; }
                const c = dotColor(x.ranks[i]);
                return { lat: p.lat, lng: p.lng, bg: c.bg, text: c.text, label: dotText(x.ranks[i]) };
              }) : [];
              return (
                <div key={r.id} className="break-inside-avoid rounded-xl border border-border bg-surface p-3 shadow-sm">
                  <p className="text-sm font-semibold">{fmtZoned(r.at, tz)}</p>
                  {x ? (
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-secondary">
                      <span>AGR <b className="text-foreground tabular-nums">{x.agr?.toFixed(2) ?? "—"}</b>{idx > 0 && <Change now={x.agr} was={baseRes?.agr ?? null} lowerBetter />}</span>
                      <span>ATGR <b className="text-foreground tabular-nums">{x.atgr?.toFixed(2) ?? "—"}</b>{idx > 0 && <Change now={x.atgr} was={baseRes?.atgr ?? null} lowerBetter />}</span>
                      <span>SoLV <b className="text-foreground tabular-nums">{x.solv?.toFixed(0) ?? 0}%</b>{idx > 0 && <Change now={x.solv} was={baseRes?.solv ?? null} pct />}</span>
                    </p>
                  ) : <p className="mt-1 text-[13px] text-muted">This search term wasn&apos;t in this run.</p>}
                  <div className="relative mt-3 aspect-square overflow-hidden rounded-lg border border-hairline">
                    {x && (apiKey ? <GMap apiKey={apiKey} center={r.config.center} business={b?.name} dots={dots} fitKey={`${r.id}-${kwId}-${list}-${deltas}`} fitPad={{ top: 16, bottom: 16, left: 16, right: 16 }} className="absolute inset-0" />
                      : <PointMap points={r.config.points} ranks={x.ranks} delta={delta} className="absolute inset-0" />)}
                  </div>
                  {x && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-secondary">
                      <span>Top 3 <b className="text-foreground tabular-nums">{x.top3}</b></span>
                      <span>Top 10 <b className="text-foreground tabular-nums">{x.top10}</b></span>
                      <span>Not in top 20 <b className="text-foreground tabular-nums">{x.searched - x.top20}</b></span>
                      {delta && <span><b className="text-positive">{delta.filter((v) => v != null && v > 0).length}</b> better · <b className="text-negative">{delta.filter((v) => v != null && v < 0).length}</b> worse</span>}
                      {idx > 0 && deltas && !delta && <span className="text-warn">Different grid: ranks shown</span>}
                      <button type="button" onClick={() => gridPng(`${kw} · ${listLabel}`, `${b?.name ?? ""} · ${fmtDate(r.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`, r.config.points, x.ranks, `${kw}-${r.at.slice(0, 10)}`)} className="ml-auto inline-flex items-center gap-1 font-medium text-accent print:hidden"><FileDown className="size-3.5" />PNG</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <DotLegend />
      <p className="text-[11px] text-muted">Change = the later value against the first run shown. AGR and ATGR: lower is better. Change at a point = earlier rank − later rank (not in the top 20 counts as 21), only when both runs used the same grid.</p>
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}

/** The change against the first run as a small badge: green when better, red when worse. */
function Change({ now, was, lowerBetter, pct }: { now: number | null; was: number | null; lowerBetter?: boolean; pct?: boolean }) {
  if (now == null || was == null) return null;
  const v = now - was;
  if (Math.abs(v) < (pct ? 0.5 : 0.005)) return <span className="ml-1 rounded bg-surface-muted px-1 py-px text-[11px] tabular-nums text-muted">0</span>;
  const good = lowerBetter ? v < 0 : v > 0;
  return <span className={cn("ml-1 rounded px-1 py-px text-[11px] font-medium tabular-nums", good ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{v > 0 ? "+" : ""}{pct ? `${v.toFixed(0)}%` : v.toFixed(2)}</span>;
}
