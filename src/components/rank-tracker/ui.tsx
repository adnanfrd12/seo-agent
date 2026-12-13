"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { avgTone } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";

/**
 * A small popover menu: a button, and a panel that closes on an outside click, Escape, scrolling or resizing.
 * The panel is drawn in a layer of its own (a portal on <body>), so a scrolling table or the map never clips it;
 * it opens upwards when there is more room above the button.
 */
export function Menu({ trigger, children, align = "right", className, label }: { trigger: React.ReactNode; children: (close: () => void) => React.ReactNode; align?: "left" | "right"; className?: string; label: string }) {
  const [pos, setPos] = useState<React.CSSProperties | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = pos !== null;
  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!btn.current?.contains(t) && !panel.current?.contains(t)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const scroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    window.addEventListener("scroll", scroll, true); window.addEventListener("resize", close);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", close); };
  }, [open]);
  // once drawn, nudge the panel back inside the window if it is wider than the room beside the button
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const r = el.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    if (r.right > vw - 8) { el.style.right = "8px"; el.style.left = "auto"; }
    else if (r.left < 8) { el.style.left = "8px"; el.style.right = "auto"; }
    el.style.maxWidth = `${vw - 16}px`;
  }, [pos]);
  function toggle() {
    if (open || !btn.current) return setPos(null);
    const r = btn.current.getBoundingClientRect(), below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < 240 && above > below;
    setPos({
      position: "fixed", zIndex: 60, maxHeight: Math.max(160, (up ? above : below) - 4), overflowY: "auto",
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
      ...(align === "right" ? { right: Math.max(8, window.innerWidth - r.right) } : { left: Math.max(8, r.left) }),
    });
  }
  return (
    <>
      <button ref={btn} type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={toggle} className={className}>{trigger}</button>
      {pos && createPortal(<div ref={panel} role="menu" style={pos} className="min-w-48 rounded-lg border border-border bg-surface py-1 shadow-lg">{children(() => setPos(null))}</div>, document.body)}
    </>
  );
}
export function MenuItem({ onClick, children, danger, disabled }: { onClick: () => void; children: React.ReactNode; danger?: boolean; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted disabled:opacity-40", danger && "text-negative")}>{children}</button>;
}

/** An average-rank pill (lower is better), coloured like the dots. */
export function RankPill({ value, className, digits = 1 }: { value: number | null; className?: string; digits?: number }) {
  return <span className={cn("inline-flex min-w-9 justify-center rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums", avgTone(value), className)}>{value == null ? "—" : value.toFixed(digits)}</span>;
}

/** The change of a rank (lower is better): ↑ green when it went down, ↓ red when up. `pct` for shares (higher is better). */
export function Delta({ now, was, pct = false, className }: { now: number | null; was: number | null; pct?: boolean; className?: string }) {
  if (now == null || was == null) return null;
  const d = pct ? now - was : was - now; // positive = better
  if (Math.abs(d) < 0.05) return <span className={cn("text-[11px] text-muted", className)}>±0</span>;
  const Icon = d > 0 ? ArrowUp : ArrowDown;
  return <span className={cn("inline-flex items-center text-[11px] font-medium tabular-nums", d > 0 ? "text-positive" : "text-negative", className)}><Icon className="size-3" aria-hidden />{Math.abs(d).toFixed(pct ? 0 : 1)}{pct ? "%" : ""}</span>;
}

/** A tiny trend line. `invert` draws lower values higher (ranks). */
export function Spark({ values, invert = true, className, w = 64, h = 22, color = "currentColor" }: { values: (number | null)[]; invert?: boolean; className?: string; w?: number; h?: number; color?: string }) {
  const v = values.map((x, i) => [i, x] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (v.length < 2) return <span className={cn("inline-block text-xs text-faint", className)} style={{ width: w }}>{v.length ? "1 run" : "—"}</span>;
  const ys = v.map((p) => p[1]), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const n = values.length - 1 || 1;
  const pts = v.map(([i, y]) => `${((i / n) * (w - 4) + 2).toFixed(1)},${(invert ? ((y - min) / span) * (h - 4) + 2 : h - 2 - ((y - min) / span) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={cn("overflow-visible text-secondary", className)} aria-hidden><polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 text-[11px] text-secondary", className)}>{children}</span>;
}

/** Live status of a run: a progress bar while it runs. */
export function RunProgress({ status, done, failed, total }: { status: string; done: number; failed: number; total: number }) {
  const pct = total ? Math.round(((done + failed) / total) * 100) : 0;
  if (status === "queued" || status === "running") {
    return (
      <div className="min-w-32">
        <div className="flex items-center justify-between text-[11px] text-secondary"><span className="inline-flex items-center gap-1"><span className="size-1.5 animate-pulse rounded-full bg-accent" />Running {pct}%</span><span className="tabular-nums text-muted">{done + failed} / {total}</span></div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} /></div>
        {failed > 0 && <p className="mt-0.5 text-[10px] text-negative">{failed} failed</p>}
      </div>
    );
  }
  const tone = status === "complete" ? "text-positive" : status === "partial" ? "text-warn" : status === "cancelled" ? "text-muted" : "text-negative";
  const text = status === "complete" ? "Complete" : status === "partial" ? `Partly complete (${failed} failed)` : status === "cancelled" ? "Cancelled" : "Failed";
  return <span className={cn("text-[11px] font-medium", tone)}>{text}</span>;
}

export const fmtDate = (iso: string | null | undefined, withTime = false, tz?: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}), timeZone: tz }) : "—");
export const fmtShort = (iso: string, tz?: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz });
export const fmtTime = (iso: string, tz?: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });

const noSubscribe = () => () => {};
/**
 * Date formatters that agree between the server and the browser. The server can't know the reader's time zone, so
 * the first draw (server, then hydration) uses UTC and the browser then redraws in its own time zone. Without this,
 * React reports a hydration mismatch (#418) whenever the two zones put a run on different days or hours.
 */
export function useDates() {
  const local = useSyncExternalStore(noSubscribe, () => true, () => false);
  return useMemo(() => {
    const tz = local ? undefined : "UTC";
    return {
      fmtDate: (iso: string | null | undefined, withTime = false) => fmtDate(iso, withTime, tz),
      fmtShort: (iso: string) => fmtShort(iso, tz),
      fmtTime: (iso: string) => fmtTime(iso, tz),
      fmtZoned: (iso: string, zone?: string) => fmtZoned(iso, zone || tz),
      tz,
    };
  }, [local]);
}

export function downloadCsv(name: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `${name.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** A date and time with its UTC offset, in the scan's time zone when it has one (e.g. "Nov 4, 2026 7:21 AM -06:00"). */
export function fmtZoned(iso: string, tz?: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "longOffset" }).formatToParts(new Date(iso));
    const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const off = v("timeZoneName").replace("GMT", "") || "+00:00";
    return `${v("month")} ${v("day")}, ${v("year")} ${v("hour")}:${v("minute")} ${v("dayPeriod")} ${off}`;
  } catch { return fmtDate(iso, true, tz); }
}

/** An on/off switch. */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={cn("relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60", on ? "bg-foreground" : "bg-border")}>
      <span className={cn("inline-block size-4 rounded-full bg-surface shadow transition-transform", on ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

/** A calendar date ("Dec 5, 2026") that matches between server and browser: UTC first, then the reader's time zone. */
export function LocalDay({ iso }: { iso: string | null | undefined }) {
  const { fmtDate } = useDates();
  return <>{iso ? fmtDate(iso) : ""}</>;
}
