"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Download, Printer } from "lucide-react";
import { SourceNote } from "@/components/dashboard/source";
import type { Detail, ResultInfo } from "@/lib/rank-tracker/load";
import { LISTS, pointDelta, type List } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { gridPng } from "./charts";
import { DotLegend, PointMap } from "./point-map";
import { Delta, downloadCsv, fmtDate, RankPill } from "./ui";

const DONE = ["complete", "partial"];

/** Two to four runs of one keyword side by side, with the change at every point when the grids match. */
export function CompareView({ d }: { d: Detail; canEdit: boolean }) {
  const sp = useSearchParams();
  const done = d.runs.filter((r) => DONE.includes(r.status));
  const [kwId, setKw] = useState(sp.get("kw") || d.keywords[0]?.id || "");
  const [list, setList] = useState<List>((sp.get("list") as List) || "maps");
  const initial = (sp.get("runs") ?? "").split(",").filter((id) => done.some((r) => r.id === id));
  const [ids, setIds] = useState<string[]>(initial.length >= 2 ? initial.slice(0, 4) : done.slice(0, 2).map((r) => r.id).reverse());
  const [deltas, setDeltas] = useState(true);
  const res = (runId: string) => d.results.find((r) => r.runId === runId && r.keywordId === kwId && r.list === list) as ResultInfo | undefined;
  // oldest first, so the change reads left to right
  const runs = useMemo(() => ids.map((id) => done.find((r) => r.id === id)!).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at)), [ids, done]);
  const base = runs[0], baseRes = base ? res(base.id) : undefined;
  const kw = d.keywords.find((k) => k.id === kwId)?.keyword ?? "";
  const listLabel = LISTS.find((l) => l.id === list)!.label;
  const lists = [...new Set(d.results.map((r) => r.list))] as List[];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Link href={`/rank-tracker/${d.scan.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><ArrowLeft className="size-4" />Back to scan</Link>
        <select value={kwId} onChange={(e) => setKw(e.target.value)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Keyword">{d.keywords.map((k) => <option key={k.id} value={k.id}>{k.keyword}</option>)}</select>
        <select value={list} onChange={(e) => setList(e.target.value as List)} className="h-9 rounded-lg border border-border px-2 text-sm" aria-label="Result set">{(lists.length ? lists : ["maps" as List]).map((l) => <option key={l} value={l}>{LISTS.find((x) => x.id === l)!.label}</option>)}</select>
        <label className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={deltas} onChange={(e) => setDeltas(e.target.checked)} className="accent-foreground" />Show change at each point</label>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={() => downloadCsv(`compare-${kw}`, [["Point", "Latitude", "Longitude", ...runs.map((r) => fmtDate(r.at))], ...(base?.config.points ?? []).map((p, i) => [i + 1, p.lat, p.lng, ...runs.map((r) => { const x = res(r.id)?.ranks[i]; return x == null ? "20+" : x === -1 ? "not searched" : x; })])])} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted"><Download className="size-4" />CSV</button>
          <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-surface"><Printer className="size-4" />Print / PDF</button>
        </div>
      </div>
      <div>
        <h1 className="text-lg font-semibold">{d.scan.name}: “{kw}” · {listLabel}</h1>
        <p className="text-xs text-secondary">{d.scan.business?.name} · comparing {runs.length} runs. Every map shows the real date the scan ran.</p>
      </div>
      <details className="rounded-lg border border-border p-3 text-sm print:hidden">
        <summary className="cursor-pointer font-medium">Choose runs ({ids.length} of up to 4)</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {done.map((r) => (
            <label key={r.id} className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs", ids.includes(r.id) ? "border-foreground" : "border-border")}>
              <input type="checkbox" checked={ids.includes(r.id)} disabled={!ids.includes(r.id) && ids.length >= 4} onChange={(e) => setIds(e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id))} className="accent-foreground" />
              {fmtDate(r.at, true)}
            </label>
          ))}
        </div>
      </details>
      {runs.length < 2 ? <p className="text-sm text-muted">Choose at least two completed runs.</p> : (
        <div className={cn("grid gap-4", runs.length === 2 ? "md:grid-cols-2" : runs.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2 xl:grid-cols-4")}>
          {runs.map((r, idx) => {
            const x = res(r.id);
            const delta = idx > 0 && deltas && x && baseRes ? pointDelta(base.config.points, baseRes.ranks, r.config.points, x.ranks) : null;
            return (
              <div key={r.id} className="rounded-xl border border-border bg-surface p-3">
                <div className="flex items-center justify-between"><p className="text-sm font-semibold">{fmtDate(r.at, true)}</p>{idx === 0 ? <span className="text-[11px] text-muted">Baseline</span> : delta ? <span className="text-[11px] text-muted">Change vs baseline</span> : deltas && <span className="text-[11px] text-warn">Different grid: ranks shown</span>}</div>
                {x ? <PointMap points={r.config.points} ranks={x.ranks} delta={delta} className="mt-2 rounded-lg" /> : <p className="mt-2 grid aspect-square place-items-center rounded-lg bg-surface-sunken text-sm text-muted">This keyword wasn&apos;t in this run.</p>}
                {x && (
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    <div><dt className="text-muted">AGR</dt><dd className="flex items-center gap-1"><RankPill value={x.agr} />{idx > 0 && <Delta now={x.agr} was={baseRes?.agr ?? null} />}</dd></div>
                    <div><dt className="text-muted">ATGR</dt><dd className="flex items-center gap-1 font-semibold tabular-nums">{x.atgr?.toFixed(2) ?? "—"}{idx > 0 && <Delta now={x.atgr} was={baseRes?.atgr ?? null} />}</dd></div>
                    <div><dt className="text-muted">SoLV</dt><dd className="flex items-center gap-1 font-semibold tabular-nums">{x.solv?.toFixed(0) ?? 0}%{idx > 0 && <Delta now={x.solv} was={baseRes?.solv ?? null} pct />}</dd></div>
                    <div><dt className="text-muted">Top 3</dt><dd className="font-semibold tabular-nums">{x.top3}</dd></div>
                    <div><dt className="text-muted">Top 10</dt><dd className="font-semibold tabular-nums">{x.top10}</dd></div>
                    <div><dt className="text-muted">Not in top 20</dt><dd className="font-semibold tabular-nums">{x.searched - x.top20}</dd></div>
                  </dl>
                )}
                {delta && <p className="mt-2 text-[11px] text-secondary"><b className="text-positive">{delta.filter((v) => v != null && v > 0).length}</b> improved · <b className="text-negative">{delta.filter((v) => v != null && v < 0).length}</b> declined · {delta.filter((v) => v === 0).length} unchanged</p>}
                {x && <button type="button" onClick={() => gridPng(`${kw} · ${listLabel}`, `${d.scan.business?.name ?? ""} · ${fmtDate(r.at, true)} · AGR ${x.agr?.toFixed(2) ?? "—"} · SoLV ${x.solv?.toFixed(0) ?? 0}%`, r.config.points, x.ranks, `${kw}-${r.at.slice(0, 10)}`)} className="mt-2 text-xs font-medium text-accent print:hidden">Download PNG</button>}
              </div>
            );
          })}
        </div>
      )}
      <DotLegend />
      <p className="text-[11px] text-muted">Change at a point = earlier rank − later rank (a point not in the top 20 counts as 21). Points are only compared one by one when both runs used the same grid.</p>
      <SourceNote src="dfs" kind="calc" />
    </div>
  );
}
