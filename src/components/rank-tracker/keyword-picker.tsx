"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ListFilter, Plus, Search, SlidersHorizontal } from "lucide-react";
import type { ResultInfo } from "@/lib/rank-tracker/load";
import { cn } from "@/lib/utils";
import { Delta, useDates } from "./ui";

export interface PickRow { k: { id: string; keyword: string; tags: string[]; tracking: boolean }; last: ResultInfo | null; before: ResultInfo | null; at: string | null; hist: ResultInfo[] }
type Sort = "worst" | "best" | "drop" | "gain" | "name";

/** "Avg rank" in the picker: the average over every searched point (a point outside the top 20 counts as 21). */
const avg = (r: ResultInfo | null) => r?.atgr ?? null;

/** The keyword switcher on the map: the chosen keyword with its average and change, and a searchable list with trends. */
export function KeywordPicker({ rows, value, onPick, canEdit, addKeywords, onManage }: {
  rows: PickRow[]; value: string | null; onPick: (id: string) => void; canEdit: boolean;
  /** adds the keywords and runs them right away */
  addKeywords: (text: string) => Promise<boolean>; onManage: () => void;
}) {
  const { fmtShort } = useDates();
  const [maxH, setMaxH] = useState<number | null>(null);
  const open = maxH !== null;
  const setOpen = (v: boolean) => {
    if (!v) return setMaxH(null);
    // fit the panel in the room left below the button inside the nearest clipping box (the map) and the window
    let box: HTMLElement | null = ref.current?.parentElement ?? null;
    while (box && getComputedStyle(box).overflow === "visible") box = box.parentElement;
    const top = ref.current?.getBoundingClientRect().bottom ?? 0;
    const bottom = Math.min(window.innerHeight, box?.getBoundingClientRect().bottom ?? window.innerHeight);
    setMaxH(Math.max(220, Math.min(520, bottom - top - 12)));
  };
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState<Sort>("worst");
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const tags = useMemo(() => [...new Set(rows.flatMap((r) => r.k.tags))].sort(), [rows]);
  const change = (r: PickRow) => { const a = avg(r.last), b = avg(r.before); return a != null && b != null ? b - a : null; }; // positive = better
  const shown = useMemo(() => rows
    .filter((r) => r.k.keyword.toLowerCase().includes(q.toLowerCase()) && (!tag || r.k.tags.includes(tag)))
    .sort((a, b) => {
      if (sort === "name") return a.k.keyword.localeCompare(b.k.keyword);
      if (sort === "drop" || sort === "gain") return (sort === "drop" ? 1 : -1) * ((change(a) ?? 0) - (change(b) ?? 0));
      return (sort === "worst" ? -1 : 1) * ((avg(a.last) ?? 99) - (avg(b.last) ?? 99));
    }), [rows, q, tag, sort]);
  const cur = rows.find((r) => r.k.id === value) ?? null;

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-9 max-w-[min(56vw,320px)] items-center gap-2 rounded-lg px-2.5 text-[13px] hover:bg-surface-muted">
        <span className="truncate font-semibold">{cur?.k.keyword ?? "Choose a keyword"}</span>
        {cur && <b className="tabular-nums">{avg(cur.last)?.toFixed(1) ?? "—"}</b>}
        {cur && <Delta now={avg(cur.last)} was={avg(cur.before)} />}
        <ChevronDown className="size-3.5 shrink-0 text-muted" />
      </button>
      {open && (
        <div style={{ maxHeight: maxH ?? undefined }} className="absolute left-0 top-full z-40 mt-1.5 flex w-[min(340px,calc(100vw-2rem))] flex-col rounded-xl border border-border bg-surface shadow-xl">
          <div className="flex items-center gap-2 p-2.5">
            <div className="relative flex-1"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search keywords" className="h-9 w-full rounded-lg border border-border pl-8 pr-2 text-[13px]" /></div>
            <label className="relative inline-flex h-9 items-center gap-1 rounded-lg border border-border px-2 text-[13px] text-secondary">
              <ListFilter className="size-3.5" />{tag || "Tags"}
              <select value={tag} onChange={(e) => setTag(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Filter by tag">
                <option value="">All tags</option>{tags.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between border-b border-hairline px-3 pb-1.5 text-[11px] text-muted">
            <label className="relative inline-flex items-center gap-1">Sort: <b className="font-medium text-secondary">{({ worst: "Worst first", best: "Best first", drop: "Biggest drop", gain: "Biggest gain", name: "A–Z" } as const)[sort]}</b><ChevronDown className="size-3" />
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Sort keywords">
                <option value="worst">Worst first</option><option value="best">Best first</option><option value="drop">Biggest drop</option><option value="gain">Biggest gain</option><option value="name">A–Z</option>
              </select>
            </label>
            <span>Avg rank</span>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            {!shown.length && <li className="px-3 py-4 text-center text-sm text-muted">No keywords match.</li>}
            {shown.map((r) => {
              const vals = r.hist.map(avg);
              return (
                <li key={r.k.id}>
                  <button type="button" onClick={() => { onPick(r.k.id); setOpen(false); }} className={cn("flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-muted", r.k.id === value && "bg-surface-muted")}>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-[13px]", r.k.id === value ? "font-semibold" : "font-medium")}>{r.k.keyword}</span>
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {r.at && <Pill>{fmtShort(r.at)}</Pill>}
                        {r.k.tags.slice(0, 2).map((t) => <Pill key={t}>{t}</Pill>)}
                        {!r.k.tracking && <Pill className="border-warn/40 text-warn">Paused</Pill>}
                        {!r.last && <Pill>Not run yet</Pill>}
                      </span>
                    </span>
                    <TrendLine values={vals} />
                    <span className="w-12 shrink-0 text-right">
                      <b className="block text-[13px] tabular-nums">{avg(r.last)?.toFixed(1) ?? "—"}</b>
                      <Delta now={avg(r.last)} was={avg(r.before)} className="justify-end" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {canEdit && adding && (
            <form className="flex gap-2 border-t border-hairline p-2.5" onSubmit={(e) => { e.preventDefault(); const t = text; if (!t.trim()) return; addKeywords(t).then((ok) => { if (ok) { setText(""); setAdding(false); setOpen(false); } }); }}>
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="New keywords: they run right away" className="h-8 flex-1 rounded-md border border-border px-2 text-[13px]" />
              <button type="submit" className="h-8 rounded-md bg-foreground px-3 text-xs font-medium text-surface">Add</button>
            </form>
          )}
          <div className="grid grid-cols-2 gap-2 border-t border-hairline p-2.5">
            {canEdit ? <button type="button" onClick={() => setAdding(!adding)} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border text-[13px] font-medium hover:bg-surface-muted"><Plus className="size-4" />Add</button> : <span />}
            <button type="button" onClick={() => { setOpen(false); onManage(); }} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border text-[13px] font-medium hover:bg-surface-muted"><SlidersHorizontal className="size-4" />Manage</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("rounded border border-border px-1 text-[10px] leading-4 text-secondary", className)}>{children}</span>;
}

/** The keyword's average rank over its runs (lower is drawn higher): green when it got better since the first run, red when worse. */
function TrendLine({ values }: { values: (number | null)[] }) {
  const v = values.map((x, i) => [i, x] as const).filter((p): p is readonly [number, number] => p[1] != null);
  const W = 56, H = 20;
  if (v.length < 2) return <span className="w-14 shrink-0 text-center text-[10px] text-faint">{v.length ? "1 run" : ""}</span>;
  const ys = v.map((p) => p[1]), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1, n = values.length - 1 || 1;
  const pts = v.map(([i, y]) => `${((i / n) * (W - 4) + 2).toFixed(1)},${(((y - min) / span) * (H - 4) + 2).toFixed(1)}`).join(" ");
  const d = ys[0] - ys[ys.length - 1];
  const color = Math.abs(d) < 0.05 ? "var(--muted)" : d > 0 ? "var(--positive)" : "var(--negative)";
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 overflow-visible" aria-hidden><polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
