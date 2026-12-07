"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, RefreshCw } from "lucide-react";
import { syncAllAction } from "@/app/(dashboard)/integrations/sync-all-actions";

/** Copies a value (the Place ID) to the clipboard. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={`Copy ${label}`} title={`Copy ${label}`}
      onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => undefined)}
      className="inline-flex items-center gap-1.5 text-left font-medium text-accent hover:underline">
      <span className="break-all">{value}</span>
      {done ? <Check className="size-3.5 shrink-0 text-positive" /> : <Copy className="size-3.5 shrink-0 text-muted" />}
    </button>
  );
}

/** Syncs the client's Business Profile now (the same free import as Integrations → Sync). */
export function SyncLocation({ enabled, title }: { enabled: boolean; title?: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setMsg(null);
    const r = await syncAllAction(["business_profile"]).catch(() => ({ ok: false as const, error: "The sync request failed. Try again." }));
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    const res = r.results[0];
    setMsg({ ok: Boolean(res?.ok), text: res?.message ?? "Sync started." });
    router.refresh();
  });
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={run} disabled={!enabled || pending} title={title}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-50">
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}Sync
      </button>
      {msg && <p role="status" className={msg.ok ? "max-w-xs text-right text-xs text-positive" : "max-w-xs text-right text-xs text-negative"}>{msg.text}</p>}
    </div>
  );
}
