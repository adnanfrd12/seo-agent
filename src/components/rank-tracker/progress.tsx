"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarRange, ChevronDown, Columns2, Columns3, Columns4, Download, Info, Pin, Printer, Search, Tag, X } from "lucide-react";
import { saveReportAction } from "@/app/(dashboard)/rank-tracker/actions";
import type { KeywordInfo, ResultInfo, RunInfo } from "@/lib/rank-tracker/load";
import { distanceM, LISTS, type List } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { DotLegend, PointMap } from "./point-map";
import type { ViewCtx } from "./scan-view";
import { Menu, MenuItem, Switch } from "./ui";

/* ------------------------------------------------------------------ settings */
export interface Range { from: string; to: string; pin?: string | null; date?: string | null }
export interface ProgressCfg {
  type: "progress"; months: number; maps: number; rolling: boolean; showDates: boolean; showSummary: boolean;
  /** auto: the ranges are rebuilt from months / maps every time (pins and edited dates are kept while a range stays the same) */
  auto: boolean; ranges: Range[]; cols: 2 | 3 | 4;
}
export const PROGRESS_DEFAULT: ProgressCfg = { type: "progress", months: 12, maps: 4, rolling: true, showDates: true, showSummary: true, auto: true, ranges: [], cols: 3 };
export const isProgress = (c: Record<string, unknown>) => c?.type === "progress";

const DONE = ["complete", "partial"];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const day = (at: string) => iso(new Date(at)); // the run's local calendar day
const nice = (s: string, year = true) => parse(s).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
export const rangeLabel = (r: Range) => { const a = parse(r.from), b = parse(r.to); return a.getFullYear() === b.getFullYear() ? `${nice(r.from, false)} – ${nice(r.to)}` : `${nice(r.from)} – ${nice(r.to)}`; };

/** `maps` back-to-back ranges covering `months` whole months, ending with the month of `end`. */
export function autoRanges(months: number, maps: number, end: Date): Range[] {
  const last = new Date(end.getFullYear(), end.getMonth() + 1, 0);
  const first = new Date(end.getFullYear(), end.getMonth() - months + 1, 1);
  const out: Range[] = [];
  if (months % maps === 0) {
    const step = months / maps;
    for (let i = 0; i < maps; i++) {
      const a = new Date(first.getFullYear(), first.getMonth() + i * step, 1), b = new Date(first.getFullYear(), first.getMonth() + (i + 1) * step, 0);
      out.push({ from: iso(a), to: iso(b) });
    }
  } else {
    const total = Math.round((last.getTime() - first.getTime()) / 86_400_000) + 1;
    for (let i = 0; i < maps; i++) {
      const a = new Date(first.getFullYear(), first.getMonth(), first.getDate() + Math.round((i * total) / maps));
      const b = new Date(first.getFullYear(), first.getMonth(), first.getDate() + Math.round(((i + 1) * total) / maps) - 1);
      out.push({ from: iso(a), to: iso(b) });
    }
  }
  return out;
}

/** The ranges the view uses now: auto ones carry over the pin / shown date of a saved range with the same dates. */
export function liveRanges(cfg: ProgressCfg, runs: RunInfo[]): Range[] {
  if (!cfg.auto) return cfg.ranges;
  const latest = runs.find((r) => DONE.includes(r.status));
  const end = cfg.rolling || !latest ? new Date() : new Date(latest.at);
  return autoRanges(cfg.months, cfg.maps, end).map((r) => { const k = cfg.ranges.find((x) => x.from === r.from && x.to === r.to); return k ? { ...r, pin: k.pin, date: k.date } : r; });
}

/** The scan shown for a range: the pinned one, or the latest finished scan inside it that searched this keyword. */
export function pickRun(r: Range, runs: RunInfo[], has: (runId: string) => boolean): RunInfo | null {
  if (r.pin) { const p = runs.find((x) => x.id === r.pin); if (p && has(p.id)) return p; }
  return runs.find((x) => DONE.includes(x.status) && day(x.at) >= r.from && day(x.at) <= r.to && has(x.id)) ?? null;
}

const counts = (ranks: (number | null)[]) => {
  let t3 = 0, t10 = 0, t20 = 0;
  for (const r of ranks) { if (typeof r !== "number" || r < 1) continue; if (r <= 3) t3++; else if (r <= 10) t10++; else if (r <= 20) t20++; }
  return { t3, t10, t20 };
};
const coverKm2 = (pts: { lat: number; lng: number }[]) => {
  if (pts.length < 2) return 0;
  const lat = pts.map((p) => p.lat), lng = pts.map((p) => p.lng);
  const s = Math.min(...lat), n = Math.max(...lat), w = Math.min(...lng), e = Math.max(...lng), mid = (s + n) / 2;
  return (distanceM({ lat: s, lng: w }, { lat: n, lng: w }) * distanceM({ lat: mid, lng: w }, { lat: mid, lng: e })) / 1e6;
};

/* ------------------------------------------------------------------ one keyword: the stats strip and the large maps */
export interface Col { range: Range; run: RunInfo | null; res: ResultInfo | null }

function Change({ now, was, lowerBetter, digits = 0 }: { now: number | null | undefined; was: number | null | undefined; lowerBetter?: boolean; digits?: number }) {
  if (now == null || was == null) return null;
  const d = Math.round((now - was) * 10 ** digits) / 10 ** digits;
  if (!d) return <span className="text-[11px] text-muted">same</span>;
  const good = lowerBetter ? d < 0 : d > 0;
  return <span className={cn("text-[11px] font-semibold tabular-nums", good ? "text-positive" : "text-negative")}>{d > 0 ? "↑" : "↓"} {Math.abs(d).toFixed(digits)}</span>;
}

export function KeywordProgress({ cols, cfg, editable, perRow, title }: {
  cols: Col[]; cfg: Pick<ProgressCfg, "showDates" | "showSummary">; editable?: boolean; perRow: number; title?: React.ReactNode;
}) {
  const withData = cols.filter((c) => c.res && c.run);
  const newest = withData[withData.length - 1], oldest = withData[0];
  const n = newest?.res ? counts(newest.res.ranks) : null, o = oldest?.res ? counts(oldest.res.ranks) : null;
  const ed = editable ? { contentEditable: true, suppressContentEditableWarning: true, spellCheck: false, className: "rounded px-0.5 outline-none hover:bg-[#2563eb]/[0.06] focus:bg-[#2563eb]/[0.08] focus:ring-1 focus:ring-[#2563eb]/40" } : {};
  const shown = (c: Col) => c.range.date || (c.run ? day(c.run.at) : null);
  return (
    <div className="space-y-3">
      {title}
      {cfg.showSummary && (
        <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-border sm:grid-cols-4 print:grid-cols-4">
          {([
            ["Avg Rank", newest?.res?.agr != null ? newest.res.agr.toFixed(1) : "—", <Change key="a" now={newest?.res?.agr} was={oldest?.res?.agr} lowerBetter digits={1} />, "Average position where the business was found in the top 20 (newest map)."],
            ["Top 3", n ? String(n.t3) : "—", <Change key="b" now={n?.t3} was={o?.t3} />, "Grid points where the business is in positions 1–3."],
            ["Top 4–10", n ? String(n.t10) : "—", <Change key="c" now={n?.t10} was={o?.t10} />, "Grid points in positions 4–10."],
            ["Top 11–20", n ? String(n.t20) : "—", <Change key="d" now={n?.t20} was={o?.t20} />, "Grid points in positions 11–20."],
          ] as const).map(([l, v, ch, tip], i) => (
            <div key={l} className={cn("p-3", i > 0 && "border-l border-hairline", i === 2 && "max-sm:border-l-0 max-sm:border-t print:border-l print:border-t-0", i === 3 && "max-sm:border-t print:border-t-0")}>
              <div className="flex items-center justify-between gap-2 text-[12px] text-secondary"><span className="inline-flex items-center gap-1">{l}<span title={tip}><Info className="size-3 text-muted print:hidden" /></span></span>{withData.length > 1 && ch}</div>
              <p className="mt-1 flex items-center gap-2 text-2xl font-semibold tabular-nums">{v}{l === "Top 3" && newest?.res?.solv != null && <span className="rounded-full bg-[#2563eb] px-2 py-0.5 text-[11px] font-semibold text-white">SoLV {newest.res.solv.toFixed(1)}%</span>}</p>
            </div>
          ))}
        </div>
      )}
      {cfg.showSummary && withData.length > 1 && <p className="text-[12px] text-secondary">Changes compare the newest map ({nice(shown(newest)!)}) with the oldest one in this view ({nice(shown(oldest)!)}).</p>}
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => {
          const pts = c.run?.config.points ?? [];
          return (
            <figure key={`${c.range.from}-${i}`} className="min-w-0 break-inside-avoid">
              <figcaption className="mb-1.5 flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate">{c.run ? <><b className="font-semibold">Covers ~{Math.max(1, Math.round(coverKm2(pts))).toLocaleString()} km²</b><span className="text-muted"> · {c.run.config.size}×{c.run.config.size}</span></> : <span className="text-muted">No scan</span>}</span>
                <span className="text-muted">#{i + 1}</span>
              </figcaption>
              {c.run && c.res ? <PointMap points={pts} ranks={c.res.ranks} className="rounded-lg ring-1 ring-border" />
                : <div className="grid aspect-square place-items-center rounded-lg border border-dashed border-border bg-surface-muted p-4 text-center text-[12px] text-muted">No scan of this keyword in this range</div>}
              <p className="mt-1.5 text-center text-[12px] text-secondary">Range: <span {...ed}>{rangeLabel(c.range)}</span></p>
              {cfg.showDates && c.run && <p className="text-center text-[12px] font-semibold">Scan date: <span {...ed}>{nice(shown(c)!)}</span></p>}
            </figure>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the progress view inside the History tab */
export function ProgressView({ c, cfg, setCfg, onConfigure, onExport }: { c: ViewCtx; cfg: ProgressCfg; setCfg: (p: Partial<ProgressCfg>) => void; onConfigure: () => void; onExport: () => void }) {
  const kw = c.d.keywords.find((k) => k.id === c.kwId);
  const ranges = useMemo(() => liveRanges(cfg, c.d.runs), [cfg, c.d.runs]);
  if (!kw) return <p className="text-sm text-muted">Pick a keyword to see its progress.</p>;
  const has = (runId: string) => !!c.res(runId);
  const cols: Col[] = ranges.map((r) => { const run = pickRun(r, c.d.runs, has); return { range: r, run, res: run ? c.res(run.id) : null }; });
  const perRow = Math.min(cfg.cols, Math.max(1, cols.length));
  return (
    <div className="space-y-3">
      <p className="rounded-lg bg-surface-muted px-3 py-2 text-[12px] text-secondary">
        {cfg.auto ? <>Showing {cfg.rolling ? "the last" : "the"} {cfg.months} months in {cfg.maps} maps{cfg.rolling ? ", always ending with the current month" : ""}.</> : <>Showing {ranges.length} custom ranges.</>} Each map is the latest scan in its range unless you pin one. Use <button type="button" onClick={onConfigure} className="font-medium text-foreground underline underline-offset-2">Configure</button> to change the span, the number of maps, the ranges and pinned scans, then save it for this report.
      </p>
      <div className="rounded-xl border border-border p-4">
        <KeywordProgress cols={cols} cfg={cfg} perRow={perRow} title={
          <div className="flex flex-wrap items-center gap-2">
            <Menu label="Keyword" align="left" className="inline-flex min-w-0 items-center gap-1 rounded-md px-1 text-lg font-semibold hover:bg-surface-muted" trigger={<><span className="truncate">Keyword: {kw.keyword}</span><ChevronDown className="size-4 shrink-0 text-secondary" /></>}>
              {(close) => <div className="max-h-80 w-80 overflow-y-auto">{c.d.keywords.map((k) => <MenuItem key={k.id} onClick={() => { close(); c.setKw(k.id); }}><span className="min-w-0 flex-1 truncate">{k.id === kw.id ? <b>{k.keyword}</b> : k.keyword}</span>{!k.tracking && <span className="text-[10px] text-muted">paused</span>}</MenuItem>)}</div>}
            </Menu>
            {kw.tags.map((t) => <span key={t} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px] text-secondary"><Tag className="size-3" />{t}</span>)}
            <div className="ml-auto flex items-center gap-2 text-[12px]">
              <span className="rounded-md bg-surface-muted px-2 py-1 font-medium">{cfg.auto ? `Auto · last ${cfg.months} months` : "Custom ranges"}</span>
              <span className="text-muted">Columns</span>
              <div className="flex rounded-md border border-border p-0.5">
                {([[2, Columns2], [3, Columns3], [4, Columns4]] as const).map(([n, I]) => <button key={n} type="button" title={`${n} per row`} aria-label={`${n} maps per row`} aria-pressed={cfg.cols === n} onClick={() => setCfg({ cols: n })} className={cn("grid size-7 place-items-center rounded", cfg.cols === n ? "bg-surface-muted text-foreground" : "text-muted hover:text-foreground")}><I className="size-3.5" /></button>)}
              </div>
            </div>
          </div>
        } />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2"><DotLegend /><button type="button" onClick={onExport} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-surface-muted"><Download className="size-3.5" />Export progress report</button></div>
    </div>
  );
}

/* ------------------------------------------------------------------ Configure progress view (side panel) */
export function ConfigurePanel({ c, cfg, reportId, onClose, onApply, onSaved }: {
  c: ViewCtx; cfg: ProgressCfg; reportId: string | null; onClose: () => void; onApply: (cfg: ProgressCfg) => void; onSaved: (id: string) => void;
}) {
  const [draft, setDraft] = useState<ProgressCfg>(() => ({ ...cfg, ranges: liveRanges(cfg, c.d.runs) }));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<ProgressCfg>) => setDraft((d) => ({ ...d, ...p }));
  const done = c.d.runs.filter((r) => DONE.includes(r.status));
  const span = done.length ? `${nice(day(done[done.length - 1].at))} to ${nice(day(done[0].at))}` : null;
  const regen = (p: Partial<ProgressCfg> = {}) => { const n = { ...draft, ...p, auto: true }; setDraft({ ...n, ranges: liveRanges({ ...n, ranges: [] }, c.d.runs) }); };
  const setRange = (i: number, p: Partial<Range>, custom = false) => setDraft((d) => ({ ...d, auto: custom ? false : d.auto, ranges: d.ranges.map((r, j) => (j === i ? { ...r, ...p } : r)) }));
  const step = draft.months % draft.maps === 0 ? `${draft.maps} ranges of ${draft.months / draft.maps} month${draft.months / draft.maps === 1 ? "" : "s"} each` : `${draft.maps} ranges of about ${Math.round((draft.months * 30.4) / draft.maps)} days each`;
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const save = async () => {
    setSaving(true); setErr(null);
    const r = await saveReportAction(c.d.scan.id, { id: reportId, name: "Progress view", config: draft as unknown as Record<string, unknown> });
    setSaving(false);
    if (!r.ok) return setErr(r.error);
    onSaved(r.id); onApply(draft); onClose(); c.refresh();
  };
  const field = "h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm";
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end bg-black/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-label="Configure progress view" className="flex h-full w-full max-w-[420px] flex-col bg-surface shadow-2xl">
        <div className="flex items-start gap-2 border-b border-hairline p-4">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-base font-semibold">Configure progress view <span className="rounded-full bg-[#2563eb] px-2 py-0.5 text-[11px] font-medium text-white">{draft.auto ? "Auto ranges" : "Custom ranges"}</span></h2>
            <p className="mt-1 text-[12px] text-secondary">Choose how far back the view looks and how many grid maps it shows. Each map shows the latest scan in its range; pin a specific scan when you want a different one.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-md text-secondary hover:bg-surface-muted"><X className="size-4" /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1"><span className="text-[12px] text-muted">Span</span>
              <select value={draft.months} onChange={(e) => regen({ months: Number(e.target.value) })} className={field}>{[1, 2, 3, 6, 9, 12, 18, 24].map((m) => <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>)}</select></label>
            <label className="space-y-1"><span className="text-[12px] text-muted">Maps</span>
              <input type="number" min={1} max={8} value={draft.maps} onChange={(e) => regen({ maps: Math.max(1, Math.min(8, Number(e.target.value) || 1)) })} className={field} /></label>
          </div>
          <div className="space-y-2.5">
            <label className="flex items-center gap-2.5"><Switch on={draft.rolling} onChange={(v) => regen({ rolling: v })} label="Rolling" /><span>Rolling: always ends with the current month</span></label>
            <label className="flex items-center gap-2.5"><Switch on={draft.showDates} onChange={(v) => set({ showDates: v })} label="Show scan dates" /><span>Show scan dates under each map</span></label>
            <label className="flex items-center gap-2.5"><Switch on={draft.showSummary} onChange={(v) => set({ showSummary: v })} label="Show summary" /><span>Show summary numbers above the maps</span></label>
          </div>
          <div className="flex items-center gap-3"><button type="button" onClick={() => regen()} className="h-8 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-surface-muted">Generate ranges</button><span className="text-[12px] text-muted">{step}</span></div>
          <p className="text-[12px] text-muted">With auto ranges the view rebuilds them from these settings every time it opens, so a monthly client report never goes stale. Editing a range below switches to custom, which keeps the exact dates you set.</p>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-secondary">Ranges &amp; pinned scans</p>
            {span ? <p className="mt-0.5 text-[12px] text-muted">Scans available from {span}.</p> : <p className="mt-0.5 text-[12px] text-muted">No finished scans yet.</p>}
            <ol className="mt-2 space-y-2">
              {draft.ranges.map((r, i) => {
                const inside = done.filter((x) => day(x.at) >= r.from && day(x.at) <= r.to);
                const auto = inside[0];
                return (
                  <li key={i} className="space-y-2 rounded-xl border border-border p-2.5">
                    <div className="flex items-center gap-2">
                      <span className="w-4 text-center text-[12px] font-semibold text-muted">{i + 1}</span>
                      <CalendarRange className="size-4 shrink-0 text-muted" />
                      <input type="date" value={r.from} max={r.to} onChange={(e) => e.target.value && setRange(i, { from: e.target.value }, true)} className="h-8 min-w-0 flex-1 rounded-md border border-border px-1.5 text-[13px]" aria-label={`Range ${i + 1} start`} />
                      <span className="text-muted">–</span>
                      <input type="date" value={r.to} min={r.from} onChange={(e) => e.target.value && setRange(i, { to: e.target.value }, true)} className="h-8 min-w-0 flex-1 rounded-md border border-border px-1.5 text-[13px]" aria-label={`Range ${i + 1} end`} />
                    </div>
                    <div className="flex items-center gap-2 pl-6">
                      <Pin className="size-3.5 shrink-0 text-muted" />
                      <select value={r.pin ?? ""} onChange={(e) => setRange(i, { pin: e.target.value || null })} className="h-8 min-w-0 flex-1 rounded-md border border-border px-1.5 text-[13px]" aria-label={`Scan for range ${i + 1}`}>
                        <option value="">{auto ? `Auto: latest scan (${nice(day(auto.at))})` : "Auto: no scan in this range"}</option>
                        {inside.map((x) => <option key={x.id} value={x.id}>Pin the scan from {nice(day(x.at))}</option>)}
                        {done.filter((x) => !inside.includes(x)).map((x) => <option key={x.id} value={x.id}>Pin the scan from {nice(day(x.at))} (outside the range)</option>)}
                      </select>
                    </div>
                    <label className="flex items-center gap-2 pl-6 text-[12px] text-secondary">
                      <span className="w-24 shrink-0">Date shown</span>
                      <input type="date" value={r.date ?? ""} onChange={(e) => setRange(i, { date: e.target.value || null })} className="h-8 min-w-0 flex-1 rounded-md border border-border px-1.5 text-[13px]" aria-label={`Scan date shown for range ${i + 1}`} />
                      {r.date && <button type="button" onClick={() => setRange(i, { date: null })} className="text-[11px] font-medium hover:text-foreground">Use real date</button>}
                    </label>
                  </li>
                );
              })}
            </ol>
            <p className="mt-2 text-[11px] text-muted">&quot;Date shown&quot; changes only the date printed under the map (for example when a monthly scan ran on the 4th instead of the 3rd). The scan&apos;s real date stays in the history.</p>
          </div>
          {err && <p className="text-sm text-negative">{err}</p>}
        </div>
        <div className="flex items-center gap-2 border-t border-hairline p-3">
          <button type="button" onClick={() => setDraft({ ...PROGRESS_DEFAULT, cols: draft.cols, ranges: liveRanges({ ...PROGRESS_DEFAULT }, c.d.runs) })} className="h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted">Reset</button>
          <span className="flex-1" />
          <button type="button" onClick={() => { onApply(draft); onClose(); }} className="h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted">Preview</button>
          {c.canEdit && <button type="button" disabled={saving} onClick={save} className="h-9 rounded-lg bg-foreground px-4 text-sm font-medium text-surface disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ choose keywords (export, run) */
export function KeywordChooser({ keywords, title, desc, initial, max = 100, confirm, note, onConfirm, onClose }: {
  keywords: KeywordInfo[]; title: string; desc: string; initial: string[]; max?: number; confirm: string; note?: (n: number) => string | null;
  onConfirm: (ids: string[]) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>(initial);
  const [tag, setTag] = useState("");
  const tags = [...new Set(keywords.flatMap((k) => k.tags))].sort();
  const rows = keywords.filter((k) => (!q || k.keyword.toLowerCase().includes(q.toLowerCase())) && (!tag || k.tags.includes(tag)));
  const allOn = rows.length > 0 && rows.every((k) => sel.includes(k.id));
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const toggle = (id: string, on: boolean) => setSel((s) => (on ? (s.length >= max ? s : [...s, id]) : s.filter((x) => x !== id)));
  const extra = note?.(sel.length);
  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} className="flex max-h-[min(640px,90dvh)] w-full max-w-xl flex-col rounded-2xl bg-surface shadow-2xl">
        <div className="flex items-start gap-2 p-5 pb-3">
          <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{title}</h2><p className="mt-1 text-[13px] text-secondary">{desc}</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-md text-secondary hover:bg-surface-muted"><X className="size-4" /></button>
        </div>
        <div className="flex gap-2 px-5">
          <label className="relative flex-1"><Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search keywords…" className="h-9 w-full rounded-lg border border-border pl-8 pr-2 text-sm" /></label>
          {tags.length > 0 && <select value={tag} onChange={(e) => setTag(e.target.value)} className="h-9 max-w-40 rounded-lg border border-border px-2 text-sm" aria-label="Tag"><option value="">All tags</option>{tags.map((t) => <option key={t} value={t}>{t}</option>)}</select>}
        </div>
        <div className="flex items-center justify-between px-5 pb-1 pt-3 text-[13px]">
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={allOn} onChange={(e) => setSel((s) => (e.target.checked ? [...new Set([...s, ...rows.map((k) => k.id)])].slice(0, max) : s.filter((id) => !rows.some((k) => k.id === id))))} className="size-4 accent-foreground" />Select all{q || tag ? " shown" : ""}</label>
          <span className="text-muted">{sel.length} selected{max < keywords.length ? ` · up to ${max}` : ""}</span>
        </div>
        <ul className="mx-5 min-h-0 flex-1 divide-y divide-hairline overflow-y-auto rounded-xl border border-border">
          {rows.map((k) => {
            const on = sel.includes(k.id);
            return (
              <li key={k.id}>
                <label className={cn("flex cursor-pointer items-center gap-2.5 px-3 py-2.5 text-sm hover:bg-surface-muted", on && "bg-[#2563eb]/[0.05]")}>
                  <input type="checkbox" checked={on} onChange={(e) => toggle(k.id, e.target.checked)} className="size-4 shrink-0 accent-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={k.keyword}>{k.keyword}</span>
                  {!k.tracking && <span className="shrink-0 rounded bg-warn-soft px-1.5 text-[10px] font-medium text-warn">Paused</span>}
                  <span className="flex max-w-[45%] shrink-0 flex-wrap justify-end gap-1">{k.tags.slice(0, 3).map((t) => <span key={t} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 text-[11px] text-secondary"><Tag className="size-3" />{t}</span>)}{k.tags.length > 3 && <span className="text-[11px] text-muted">+{k.tags.length - 3}</span>}</span>
                </label>
              </li>
            );
          })}
          {!rows.length && <li className="px-3 py-6 text-center text-sm text-muted">No keywords match.</li>}
        </ul>
        <div className="flex flex-wrap items-center justify-end gap-2 p-5 pt-4">
          {extra && <span className="mr-auto text-[12px] text-secondary">{extra}</span>}
          <button type="button" onClick={onClose} className="h-9 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-muted">Cancel</button>
          <button type="button" disabled={!sel.length} onClick={() => onConfirm(keywords.filter((k) => sel.includes(k.id)).map((k) => k.id))} className="h-9 rounded-lg bg-foreground px-4 text-sm font-medium text-surface disabled:opacity-40">{confirm}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ export preview: one page per keyword, editable, printed to PDF */
const PRINT_CSS = `
@media print {
  @page { size: A4 portrait; margin: 12mm; }
  body.rt-print > *:not(#rt-export) { display: none !important; }
  body.rt-print #rt-export { position: static !important; overflow: visible !important; background: #fff !important; }
  body.rt-print #rt-export .rt-page { box-shadow: none !important; border: 0 !important; margin: 0 !important; padding: 0 !important; max-width: none !important; break-after: page; }
  body.rt-print #rt-export .rt-page:last-child { break-after: auto; }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
}`;

export function ExportPreview({ c, cfg, keywordIds, list, onClose }: { c: ViewCtx; cfg: ProgressCfg; keywordIds: string[]; list: List; onClose: () => void }) {
  const ranges = useMemo(() => liveRanges(cfg, c.d.runs), [cfg, c.d.runs]);
  const kws = c.d.keywords.filter((k) => keywordIds.includes(k.id));
  const biz = c.d.scan.business?.name ?? c.d.scan.name;
  const listLabel = LISTS.find((l) => l.id === list)!.label;
  const perRow = ranges.length <= 4 ? 2 : 3;
  const today = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  useEffect(() => {
    document.body.classList.add("rt-print");
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => { document.body.classList.remove("rt-print"); document.body.style.overflow = prev; window.removeEventListener("keydown", k); };
  }, [onClose]);
  const ed = { contentEditable: true, suppressContentEditableWarning: true, spellCheck: false, className: "rounded px-0.5 outline-none hover:bg-[#2563eb]/[0.06] focus:bg-[#2563eb]/[0.08] focus:ring-1 focus:ring-[#2563eb]/40" };
  return createPortal(
    <div id="rt-export" className="fixed inset-0 z-[70] overflow-y-auto bg-[#eef0f3]">
      <style>{PRINT_CSS}</style>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-surface/95 px-4 py-2.5 backdrop-blur print:hidden">
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold">Export preview · {kws.length} keyword{kws.length === 1 ? "" : "s"}</p><p className="text-[12px] text-secondary">Click any text (title, dates, ranges) to edit it before saving. Then use Download PDF and choose &quot;Save as PDF&quot;.</p></div>
        <button type="button" onClick={onClose} className="h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted">Close</button>
        <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-sm font-medium text-surface"><Printer className="size-4" />Download PDF</button>
      </div>
      <div className="mx-auto max-w-[900px] space-y-6 p-4 sm:p-8">
        {kws.map((k) => {
          const has = (runId: string) => !!c.res(runId, k.id, list);
          const cols: Col[] = ranges.map((r) => { const run = pickRun(r, c.d.runs, has); return { range: r, run, res: run ? c.res(run.id, k.id, list) : null }; });
          const newest = [...cols].reverse().find((x) => x.run);
          return (
            <section key={k.id} className="rt-page rounded-xl bg-white p-6 text-[#111827] shadow-sm ring-1 ring-black/5 sm:p-8">
              <p className="text-[11px] text-[#6b7280]"><span {...ed}>{biz}</span> · <span {...ed}>{listLabel} rank report</span></p>
              <KeywordProgress cols={cols} cfg={cfg} perRow={perRow} editable title={
                <div className="mt-1">
                  <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold"><span {...ed}>Keyword: {k.keyword}</span></h2>{k.tags.map((t) => <span key={t} className="inline-flex items-center gap-1 rounded-md border border-[#e5e7eb] px-1.5 text-[11px] text-[#4b5563]"><Tag className="size-3" />{t}</span>)}</div>
                  <p className="text-[13px] text-[#4b5563]"><span {...ed}>{newest ? nice(newest.range.date || day(newest.run!.at)) : today}</span></p>
                </div>
              } />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#f1f5f9] pt-3"><DotLegend /><span className="text-[10px] text-[#9ca3af]">Ranks from Google search results at each grid point (DataForSEO). Map © OpenStreetMap.</span></div>
            </section>
          );
        })}
        {!kws.length && <p className="text-center text-sm text-muted">No keywords selected.</p>}
      </div>
    </div>,
    document.body,
  );
}

