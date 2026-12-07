"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Loader2, RefreshCw, X } from "lucide-react";
import { syncAllAction, type SyncAllResult } from "@/app/(dashboard)/integrations/sync-all-actions";
import type { SyncOption } from "@/lib/integrations/sync-options";
import { cn } from "@/lib/utils";

/** "$0.0025", "$0.014", "$0.13" (like the dashboard's money()) */
const usd = (n: number) => `$${n.toFixed(n < 0.01 ? 4 : n < 0.1 ? 3 : 2).replace(/(\.\d\d\d*?)0+$/, "$1")}`;
const costText = (o: SyncOption) => (o.costUsd === 0 ? "Free" : o.costUsd == null ? "Varies" : `${o.upTo ? "up to " : "≈"}${usd(o.costUsd)}`);

/**
 * "Sync all platforms": every platform of the client (free imports) and every tool refresh (mostly paid), with what
 * each reads and costs. Free platforms are ticked by default; paid tools are left for the user to tick, so nothing is
 * charged without a choice. The total updates as boxes are ticked.
 */
export function SyncAll({ canEdit, options: platforms, tools }: { canEdit: boolean; options: SyncOption[]; tools: Promise<SyncOption[]> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // the tool checks stream in after the page (each asks the tool what it would fetch and cost now)
  const [toolList, setToolList] = useState<SyncOption[] | null>(null);
  useEffect(() => {
    let live = true;
    tools.then((t) => live && setToolList(t), () => live && setToolList([]));
    return () => { live = false; };
  }, [tools]);
  const options = toolList ? [...platforms, ...toolList] : platforms;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<SyncAllResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  // every free platform/tool that can run is ticked each time the menu opens (the list comes with the page)
  const openMenu = () => {
    setOpen(true); setResults(null); setError(null);
    setPicked(new Set(options.filter((o) => o.available && o.costUsd === 0).map((o) => o.key)));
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
  const total = chosen.reduce((s, o) => s + (o.costUsd ?? 0), 0);
  const upTo = chosen.some((o) => o.upTo && o.costUsd);
  const varies = chosen.some((o) => o.costUsd == null);
  const paidN = chosen.filter((o) => o.costUsd !== 0).length;
  const allOn = avail.length > 0 && chosen.length === avail.length;
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleAll = () => setPicked(allOn ? new Set() : new Set(avail.map((o) => o.key)));
  const toggleGroup = (keys: string[], on: boolean) => setPicked((p) => { const n = new Set(p); for (const k of keys) { if (on) n.add(k); else n.delete(k); } return n; });
  const totalText = !total && !varies ? "Free" : `${upTo ? "up to " : total ? "≈" : ""}${total ? usd(total) : ""}${varies ? `${total ? " + " : ""}varies` : ""}`;
  const groups = [
    { id: "platform", title: "Platforms", sub: "Free: each provider's own API", items: platforms, loading: false },
    { id: "tool", title: "Tools", sub: "Mostly paid: DataForSEO and AI, within the daily limit", items: toolList ?? [], loading: !toolList },
  ].filter((g) => g.items.length || g.loading);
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
        <div role="dialog" aria-label="Sync all platforms" className="absolute right-0 top-full z-40 mt-2 w-[min(92vw,34rem)] rounded-xl border border-border bg-surface shadow-lg">
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Sync platforms now</p>
              <p className="mt-0.5 text-xs text-muted">Free platforms are ticked; tick the paid tools you want too. Data also syncs automatically every day.</p>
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
                  <span>Cost per run</span>
                </div>
                <div className="max-h-[26rem] overflow-y-auto">
                  {groups.map((g) => {
                    const can = g.items.filter((o) => o.available);
                    const on = can.filter((o) => picked.has(o.key)).length;
                    return (
                      <section key={g.id} aria-label={g.title}>
                        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-hairline bg-surface-muted px-4 py-1.5">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-secondary">
                            <input type="checkbox" checked={can.length > 0 && on === can.length} disabled={!can.length || pending}
                              ref={(el) => { if (el) el.indeterminate = on > 0 && on < can.length; }}
                              onChange={() => toggleGroup(can.map((o) => o.key), on !== can.length)} className="size-4 accent-[var(--accent)]" />
                            {g.title} ({on}/{can.length})
                          </label>
                          <span className="text-[11px] text-muted">{g.sub}</span>
                        </div>
                        {g.loading && (
                          <p className="flex items-center gap-2 px-4 py-3 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" />Checking what each tool would fetch and cost now…</p>
                        )}
                        <ul className="py-1">
                          {g.items.map((o) => (
                            <li key={o.key}>
                              <label className={cn("flex items-start gap-3 px-4 py-2.5", o.available ? "cursor-pointer hover:bg-surface-muted/60" : "opacity-60")}>
                                <input type="checkbox" checked={o.available && picked.has(o.key)} disabled={!o.available || pending} onChange={() => toggle(o.key)}
                                  className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm font-medium">{o.label}{o.page && <span className="ml-1.5 text-[11px] font-normal text-faint">{o.page}</span>}</span>
                                  <span className="block text-xs text-muted">{o.available ? o.detail : `Can't run: ${o.reason}`}</span>
                                  {o.available && (
                                    <span className="mt-0.5 block text-[11px] text-faint">{o.timing}{o.waiting ? " · a sync is already queued or running" : ""}</span>
                                  )}
                                </span>
                                <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
                                  !o.available ? "bg-surface-muted text-muted" : o.costUsd === 0 ? "bg-positive-soft text-positive" : "bg-warn-soft text-warn")}>
                                  {o.available ? costText(o) : "—"}
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </div>
                <div className="border-t border-border px-4 py-3">
                  <div className="mb-2 flex items-center justify-between text-sm">
                    <span className="text-secondary">{chosen.length} of {avail.length} selected{paidN ? ` · ${paidN} paid` : ""}</span>
                    <span className={cn("font-semibold", (total || varies) && "text-warn")}>Total: {totalText}</span>
                  </div>
                  <p className="mb-3 text-[11px] text-muted">Platforms read each provider&apos;s own API, so they cost nothing in API fees (Clarity imports at most 3 times a day). Paid tools show the dashboard&apos;s rounded-up estimates; the actual charge is usually lower, and runs stop at the organization&apos;s DataForSEO daily limit.</p>
                  {error && <p role="alert" className="mb-2 text-sm text-negative">{error}</p>}
                  <button type="button" onClick={sync} disabled={pending || !chosen.length}
                    className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50">
                    {pending ? <><Loader2 className="size-4 animate-spin" />Syncing {chosen.length}…</> : <><RefreshCw className="size-4" />Sync {chosen.length} now{total || varies ? ` (${totalText})` : ""}</>}
                  </button>
                </div>
              </>
            )}
        </div>
      )}
    </div>
  );
}
