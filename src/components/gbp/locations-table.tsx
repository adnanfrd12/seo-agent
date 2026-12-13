"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setLocationTracked } from "@/app/(dashboard)/business-profile/actions";
import { ArrowDownAZ, ArrowUpAZ, ChevronLeft, ChevronRight, Eraser, Loader2, MapPin, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type LocationListItem = {
  id: string; clientName: string | null; name: string; address: string | null; state: string | null; category: string | null; categories: string[];
  tags: string[]; accounts: string[]; enabled: boolean | null; verified: boolean | null; tracked: boolean; keywords: string[];
  /** the location belongs to the open client, so it can be tracked / untracked here */
  mine?: boolean;
};

const PAGE_SIZES = [10, 25, 50, 100];
const input = "h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

function Pick({ label, value, onChange, options, placeholder }: { label: string; value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-secondary">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={!options.length} className={cn(input, "pr-8 disabled:opacity-60")}>
        <option value="">{options.length ? placeholder : `No ${label.toLowerCase()}`}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="inline-flex items-center gap-2 text-sm text-secondary">
      {label}
      <span className={cn("relative h-5 w-9 rounded-full transition-colors", on ? "bg-accent" : "bg-border-strong")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-surface shadow-sm transition-[left]", on ? "left-[18px]" : "left-0.5")} />
      </span>
    </button>
  );
}

/** Initials of a Google account e-mail, as the avatar in the Accounts column. */
const initial = (email: string) => email.replace(/@.*/, "").replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase() || "?";

/**
 * Every Business Profile location the user can open, with search and filters (tags, categories, states, accounts,
 * enabled, unverified, with keywords). A row opens the location's own page.
 */
export function LocationsTable({ rows, canEdit = false, showClient = true }: { rows: LocationListItem[]; canEdit?: boolean; showClient?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [, start] = useTransition();
  // untracked locations (not picked for this client) stay hidden unless asked for; nothing is deleted
  const [showUntracked, setShowUntracked] = useState(false);
  const untracked = rows.filter((r) => !r.tracked).length;
  const track = (id: string, on: boolean) => { setBusy(id); setErr(null); start(async () => {
    const r = await setLocationTracked({ id, tracked: on });
    if (!r.ok) setErr(r.error); else router.refresh();
    setBusy(null);
  }); };
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [cat, setCat] = useState("");
  const [st, setSt] = useState("");
  const [acct, setAcct] = useState("");
  const [status, setStatus] = useState<"all" | "enabled" | "disabled">("all");
  const [unverified, setUnverified] = useState(false);
  const [withKw, setWithKw] = useState(false);
  const [desc, setDesc] = useState(false);
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);

  const opts = useMemo(() => {
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => Boolean(x)))].sort((a, b) => a.localeCompare(b));
    return { tags: uniq(rows.flatMap((r) => r.tags)), cats: uniq(rows.flatMap((r) => r.categories)), states: uniq(rows.map((r) => r.state)), accounts: uniq(rows.flatMap((r) => r.accounts)) };
  }, [rows]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = rows.filter((r) => (showUntracked || r.tracked) &&
      (!s || [r.name, r.address, r.category, r.clientName].some((v) => v?.toLowerCase().includes(s)))
      && (!tag || r.tags.includes(tag)) && (!cat || r.categories.includes(cat)) && (!st || r.state === st) && (!acct || r.accounts.includes(acct))
      && (status === "all" || (status === "enabled" ? r.enabled !== false : r.enabled === false))
      && (!unverified || r.verified === false) && (!withKw || r.keywords.length > 0));
    return out.sort((a, b) => (desc ? -1 : 1) * a.name.localeCompare(b.name));
  }, [rows, q, tag, cat, st, acct, status, unverified, withKw, desc, showUntracked]);

  const pages = Math.max(1, Math.ceil(shown.length / size));
  const cur = Math.min(page, pages - 1);
  const slice = shown.slice(cur * size, cur * size + size);
  const filtered = Boolean(q || tag || cat || st || acct || status !== "all" || unverified || withKw);
  const reset = () => { setQ(""); setTag(""); setCat(""); setSt(""); setAcct(""); setStatus("all"); setUnverified(false); setWithKw(false); setPage(0); };
  const set = <T,>(f: (v: T) => void) => (v: T) => { f(v); setPage(0); };

  return (
    <div>
      <div className="rounded-[10px] border border-border bg-surface p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-secondary">Search</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input type="text" inputMode="search" aria-label="Search locations" value={q} onChange={(e) => set(setQ)(e.target.value)} placeholder="Name, address, client" className={cn(input, "pl-8 pr-8")} />
              {q && <button type="button" aria-label="Clear search" onClick={() => set(setQ)("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-foreground"><X className="size-4" /></button>}
            </span>
          </label>
          <Pick label="Tags" value={tag} onChange={set(setTag)} options={opts.tags} placeholder="All tags" />
          <Pick label="Categories" value={cat} onChange={set(setCat)} options={opts.cats} placeholder="All categories" />
          <Pick label="States" value={st} onChange={set(setSt)} options={opts.states} placeholder="All states" />
          <Pick label="Accounts" value={acct} onChange={set(setAcct)} options={opts.accounts} placeholder="All accounts" />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          <div role="radiogroup" aria-label="Status" className="inline-flex rounded-lg border border-border p-0.5">
            {(["all", "enabled", "disabled"] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => set(setStatus)(s)}
                className={cn("rounded-md px-3 py-1 text-sm capitalize", status === s ? "bg-accent-soft font-medium text-accent" : "text-secondary hover:bg-surface-muted")}>{s}</button>
            ))}
          </div>
          <Toggle on={unverified} onChange={set(setUnverified)} label="Unverified only" />
          <Toggle on={withKw} onChange={set(setWithKw)} label="With keywords only" />
          {untracked > 0 && <Toggle on={showUntracked} onChange={set(setShowUntracked)} label={`Show ${untracked} not tracked`} />}
          {filtered && <button type="button" onClick={reset} className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"><Eraser className="size-4" />Clear filters</button>}
        {err && <p role="alert" className="mt-2 text-sm text-negative">{err}</p>}
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-[10px] border border-border bg-surface">
        <table className="w-full min-w-[52rem] text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-muted/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
              <th className="px-4 py-2.5">
                <button type="button" onClick={() => setDesc((d) => !d)} className="inline-flex items-center gap-1.5 uppercase hover:text-foreground" aria-label={`Sort by location ${desc ? "A to Z" : "Z to A"}`}>
                  Locations {desc ? <ArrowUpAZ className="size-3.5" /> : <ArrowDownAZ className="size-3.5" />}
                </button>
              </th>
              {showClient && <th className="px-4 py-2.5">Client</th>}
              <th className="px-4 py-2.5">Keywords</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Accounts</th>
            </tr>
          </thead>
          <tbody>
            {slice.map((r) => (
              <tr key={r.id} className="border-b border-hairline last:border-0 hover:bg-surface-muted/50">
                <td className="px-4 py-3 align-top">
                  <Link href={`/business-profile/locations/${r.id}`} className="font-medium text-accent hover:underline">{r.name}</Link>
                  {r.address && <p className="mt-0.5 text-xs text-secondary">{r.address}</p>}
                  {r.category && <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted"><MapPin className="size-3" aria-hidden />{r.category}</p>}
                </td>
                {showClient && <td className="px-4 py-3 align-top text-secondary">{r.clientName ?? "—"}</td>}
                <td className="px-4 py-3 align-top">
                  {r.keywords.length ? (
                    <span title={r.keywords.join(", ")} className="text-secondary">
                      <span className="font-medium tabular-nums text-foreground">{r.keywords.length}</span> tracked · <span className="text-muted">{r.keywords.slice(0, 2).join(", ")}{r.keywords.length > 2 ? "…" : ""}</span>
                    </span>
                  ) : <span className="text-muted">—</span>}
                </td>
                <td className="px-4 py-3 align-top">
                  <div className="flex flex-wrap gap-1">
                    {r.enabled != null && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", r.enabled ? "bg-positive-soft text-positive" : "bg-surface-muted text-muted")}>{r.enabled ? "Enabled" : "Disabled"}</span>}
                    {r.verified != null && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", r.verified ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn")}>{r.verified ? "Verified" : "Unverified"}</span>}
                    {!r.tracked && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted" title="Not picked for this client: not synced and not on the overview">Not tracked</span>}
                  </div>
                  {canEdit && r.mine && (
                    <button type="button" disabled={busy === r.id} onClick={() => track(r.id, !r.tracked)}
                      title={r.tracked ? "Hide this location from this client (stops syncing it; nothing is deleted)" : "Add this location to this client (it syncs and shows on the overview)"}
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline disabled:opacity-60">
                      {busy === r.id && <Loader2 className="size-3 animate-spin" />}{r.tracked ? "Stop tracking" : "Track for this client"}
                    </button>
                  )}
                </td>
                <td className="px-4 py-3 align-top">
                  <div className="flex -space-x-1.5">
                    {r.accounts.slice(0, 4).map((a) => (
                      <span key={a} title={a} className="grid size-7 place-items-center rounded-full border-2 border-surface bg-accent text-[11px] font-semibold text-accent-foreground">{initial(a)}</span>
                    ))}
                    {!r.accounts.length && <span className="text-muted">—</span>}
                  </div>
                </td>
              </tr>
            ))}
            {!slice.length && (
              <tr><td colSpan={showClient ? 5 : 4} className="px-4 py-10 text-center text-sm text-muted">{rows.length ? "No locations match these filters." : "No Business Profile locations are connected yet."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-secondary">
        <span>Showing {shown.length ? cur * size + 1 : 0} to {Math.min(shown.length, cur * size + size)} of {shown.length} location{shown.length === 1 ? "" : "s"}</span>
        <div className="flex items-center gap-2">
          <select aria-label="Rows per page" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }} className="h-8 rounded-lg border border-border bg-surface px-2 text-sm">
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </select>
          <button type="button" aria-label="Previous page" disabled={cur === 0} onClick={() => setPage(cur - 1)} className="grid size-8 place-items-center rounded-lg border border-border disabled:opacity-40"><ChevronLeft className="size-4" /></button>
          <span className="tabular-nums">{cur + 1} / {pages}</span>
          <button type="button" aria-label="Next page" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} className="grid size-8 place-items-center rounded-lg border border-border disabled:opacity-40"><ChevronRight className="size-4" /></button>
        </div>
      </div>
    </div>
  );
}
