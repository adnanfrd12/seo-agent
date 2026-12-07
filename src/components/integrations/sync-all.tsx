"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Loader2, RefreshCw, X } from "lucide-react";
import { syncAllAction, type SyncAllResult } from "@/app/(dashboard)/integrations/sync-all-actions";
import type { SyncOption } from "@/lib/integrations/sync-options";
import { cn } from "@/lib/utils";

/**
 * "Sync all platforms": a menu of every platform of the client with what a sync reads and costs. Everything that can
 * sync is ticked by default; untick what to leave out, then sync the rest at once.
 */
export function SyncAll({ canEdit, options }: { canEdit: boolean; options: SyncOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<SyncAllResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  // every platform that can sync is ticked each time the menu opens (the list comes with the page)
  const openMenu = () => {
    setOpen(true); setResults(null); setError(null);
    setPicked(new Set(options.filter((o) => o.available).map((o) => o.key)));
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!pending && box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !pending) setOpen(false); };
    document.addEventListener("mousedown", onDown); document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, pending]);

  const avail = options.filter((o) => o.available);
  const chosen = avail.filter((o) => picked.has(o.key));
  const total = chosen.reduce((s, o) => s + o.costUsd, 0);
  const allOn = avail.length > 0 && chosen.length === avail.length;
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleAll = () => setPicked(allOn ? new Set() : new Set(avail.map((o) => o.key)));
  const sync = () => start(async () => {
    setError(null);
    const r = await syncAllAction(chosen.map((o) => o.key)).catch(() => ({ ok: false as const, error: "The sync request failed. Try again." }));
    if (!r.ok) return setError(r.error);
    setResults(r.results);
    router.refresh();
  });

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => (open ? setOpen(false) : openMenu())} disabled={!canEdit} aria-expanded={open} aria-haspopup="dialog"
        title={canEdit ? "Choose platforms to sync now" : "Only owners and admins can sync"}
        className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground shadow-sm hover:opacity-90 disabled:opacity-50">
        {pending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Sync all platforms <ChevronDown className="size-4" />
      </button>

      {open && (
        <div role="dialog" aria-label="Sync all platforms" className="absolute right-0 top-full z-40 mt-2 w-[min(92vw,30rem)] rounded-xl border border-border bg-surface shadow-lg">
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Sync platforms now</p>
              <p className="mt-0.5 text-xs text-muted">Untick any platform to leave it out. Data also syncs automatically every day.</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => !pending && setOpen(false)} className="rounded-md p-1 text-muted hover:bg-surface-muted"><X className="size-4" /></button>
          </div>

          {results ? (
              <div className="px-4 py-3">
                <p className="mb-2 text-sm font-medium">{results.filter((r) => r.ok).length} of {results.length} started</p>
                <ul className="space-y-1.5">
                  {results.map((r) => (
                    <li key={r.key} className="flex items-start gap-2 text-sm">
                      {r.ok ? <Check className="mt-0.5 size-4 shrink-0 text-positive" /> : <X className="mt-0.5 size-4 shrink-0 text-negative" />}
                      <span><span className="font-medium">{r.label}:</span> <span className="text-secondary">{r.message}</span></span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-muted">Queued imports run in the background; each card&apos;s Last sync updates when it finishes.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-hairline px-4 py-2 text-xs text-muted">
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-secondary">
                    <input type="checkbox" checked={allOn} onChange={toggleAll} disabled={!avail.length || pending} className="size-4 accent-[var(--accent)]" />
                    Select all ({avail.length})
                  </label>
                  <span>Cost per sync</span>
                </div>
                <ul className="max-h-[22rem] overflow-y-auto py-1">
                  {options.map((o) => (
                    <li key={o.key}>
                      <label className={cn("flex items-start gap-3 px-4 py-2.5", o.available ? "cursor-pointer hover:bg-surface-muted/60" : "opacity-60")}>
                        <input type="checkbox" checked={o.available && picked.has(o.key)} disabled={!o.available || pending} onChange={() => toggle(o.key)}
                          className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{o.label}</span>
                          <span className="block text-xs text-muted">{o.available ? o.detail : `Can't sync: ${o.reason}`}</span>
                          {o.available && (
                            <span className="mt-0.5 block text-[11px] text-faint">{o.timing}{o.waiting ? " · a sync is already queued or running" : ""}</span>
                          )}
                        </span>
                        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", o.available ? "bg-positive-soft text-positive" : "bg-surface-muted text-muted")}>
                          {o.available ? (o.costUsd ? `$${o.costUsd.toFixed(3)}` : o.cost) : "—"}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-border px-4 py-3">
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span className="text-secondary">{chosen.length} of {avail.length} platform{avail.length === 1 ? "" : "s"} selected</span>
                    <span className="font-semibold">Total: {total ? `$${total.toFixed(3)}` : "Free"}</span>
                  </div>
                  <p className="mb-3 text-[11px] text-muted">These syncs read each provider&apos;s own API, so they cost nothing in API fees. Clarity imports at most 3 times a day.</p>
                  {error && <p role="alert" className="mb-2 text-sm text-negative">{error}</p>}
                  <button type="button" onClick={sync} disabled={pending || !chosen.length}
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50">
                    {pending ? <><Loader2 className="size-4 animate-spin" />Syncing {chosen.length} platform{chosen.length === 1 ? "" : "s"}…</> : <><RefreshCw className="size-4" />Sync {chosen.length} platform{chosen.length === 1 ? "" : "s"} now</>}
                  </button>
                </div>
              </>
            )}
        </div>
      )}
    </div>
  );
}
