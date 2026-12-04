"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

/** Refresh now, showing the estimated cost before anything is fetched. */
export function RefreshNow({ action, estimate }: { action: () => Promise<{ ok: boolean; message: string }>; estimate: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!ask ? (
        <button type="button" disabled={pending} onClick={() => setAsk(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted disabled:opacity-60">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {pending ? "Fetching… (up to 4 minutes)" : "Refresh now"}
        </button>
      ) : (
        <span className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs">
          Up to ${estimate.toFixed(2)} of DataForSEO credit; anything still fresh is skipped for free.
          <button type="button" className="rounded bg-accent px-2 py-0.5 font-medium text-white" onClick={() => { setAsk(false); start(async () => { const r = await action(); setMsg(r); router.refresh(); }); }}>Run</button>
          <button type="button" className="rounded border border-border px-2 py-0.5" onClick={() => setAsk(false)}>Cancel</button>
        </span>
      )}
      {msg && <span role="status" className={cn("max-w-md text-xs", msg.ok ? "text-positive" : "text-negative")}>{msg.message}</span>}
    </div>
  );
}
