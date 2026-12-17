"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Building2, Check, ChevronsUpDown, LayoutGrid, Loader2, Plus } from "lucide-react";
import { createAndSwitchClient, setActiveClient } from "@/app/(dashboard)/client-actions";
import { samePageForClient } from "@/lib/nav/same-page";
import { cn } from "@/lib/utils";

interface Item { id: string; name: string; role: string }

/** Sidebar client picker: switch between clients you belong to, or create a new one. */
export function ClientSwitcher({ clients, activeId, lastSyncedAt }: {
  clients: Item[]; activeId: string; lastSyncedAt: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  // on the All clients page no single client is open
  const pathname = usePathname();
  const all = pathname === "/all-clients";
  const active = all ? null : clients.find((c) => c.id === activeId) ?? clients[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) return setError(r.error ?? "Something went wrong.");
      setOpen(false); setCreating(false); setName("");
      // stay on the same page for the new client; one item of the old client (a tracker, a location) goes up to its list,
      // and query params (property/site/filters) are dropped because they belong to the old client
      router.push(samePageForClient(pathname));
      router.refresh();
    });

  return (
    <div ref={root} className="relative min-w-0">
      <button
        onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open} aria-label={all ? "All clients. Switch client" : `Client: ${active?.name ?? ""}. Switch client`}
        title={lastSyncedAt ? `Last synced ${lastSyncedAt.replace("T", " ").slice(0, 16)} UTC` : "Not synced yet"}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface-sunken px-2.5 py-2 text-left outline-none transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-surface-muted text-secondary">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : all ? <LayoutGrid className="size-3.5" aria-hidden /> : <Building2 className="size-3.5" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{all ? "All clients" : active?.name}</span>
          <span className="block truncate text-[11px] text-muted">{all ? `${clients.length} clients` : <span className="capitalize">{active?.role ?? "member"}</span>}</span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted" aria-hidden />
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-1.5 w-[260px] overflow-hidden rounded-lg border border-border bg-surface shadow-[0_12px_32px_-12px_rgb(0_0_0/0.25)]">
          {clients.length > 1 && (
            // pinned: every client of the organization on one page
            <div className="border-b border-border p-1">
              <Link href="/all-clients" onClick={() => setOpen(false)} aria-current={all ? "page" : undefined}
                className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium outline-none hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent">
                <LayoutGrid className="size-4 text-accent" aria-hidden /> <span className="flex-1">All clients overview</span>
                {all && <Check className="size-4 text-accent" aria-hidden />}
              </Link>
            </div>
          )}
          <p className="px-3 pb-1 pt-2.5 text-[11px] font-medium text-faint">Clients</p>
          <ul role="listbox" aria-label="Clients" className="max-h-72 overflow-y-auto p-1">
            {clients.map((c) => (
              <li key={c.id}>
                <button
                  role="option" aria-selected={c.id === active?.id} disabled={pending}
                  onClick={() => (c.id === active?.id ? setOpen(false) : c.id === activeId ? run(async () => ({ ok: true })) : run(() => setActiveClient(c.id)))}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-muted",
                    c.id === active?.id && "font-medium")}
                >
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="text-xs capitalize text-muted">{c.role}</span>
                  {c.id === active?.id && <Check className="size-4 text-accent" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-border p-2">
            {creating ? (
              <form onSubmit={(e) => { e.preventDefault(); if (!pending) run(() => createAndSwitchClient(name)); }} className="space-y-2">
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Client name"
                  aria-label="New client name"
                  className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" />
                <div className="flex gap-2">
                  <button disabled={pending} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-60">Create</button>
                  <button type="button" onClick={() => setCreating(false)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-surface-muted">Cancel</button>
                </div>
              </form>
            ) : (
              <button onClick={() => setCreating(true)} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium text-secondary hover:bg-surface-muted hover:text-foreground">
                <Plus className="size-4" aria-hidden /> New client
              </button>
            )}
            {error && <p role="alert" className="px-1 pt-2 text-xs text-negative">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
