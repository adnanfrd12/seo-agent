"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Check, CheckCircle2, Circle, Clock, Loader2, Play, X } from "lucide-react";
import { readSetupRun, saveSetupSchedule, startSetupRun } from "@/app/(dashboard)/integrations/setup-actions";
import { ConfirmButton } from "@/components/dashboard/dialog";
import type { SyncOption } from "@/lib/integrations/sync-options";
import type { RunState, Schedule } from "@/lib/integrations/setup-run";
import { cn } from "@/lib/utils";

const usd = (n: number) => `$${n.toFixed(n < 0.01 ? 4 : n < 0.1 ? 3 : 2).replace(/(\.\d\d\d*?)0+$/, "$1")}`;
const costText = (o: SyncOption) => (o.costUsd === 0 ? "Free" : o.costUsd == null ? "Varies" : `${o.upTo ? "up to " : "≈"}${usd(o.costUsd)}`);
const btn = "inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium outline-none hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const btnPrimary = "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export interface ConnectStep { label: string; done: boolean; detail: string }

function StepHead({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {done ? <CheckCircle2 className="size-5 shrink-0 text-positive" aria-label="Done" /> : <span className="grid size-5 shrink-0 place-items-center rounded-full border border-border-strong text-[11px] font-semibold text-secondary">{n}</span>}
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/**
 * Integrations → First-time setup, in order: connect the accounts, set up competitors, sync every free platform,
 * then the paid tools (each with its price, and in red what it needs first). Runs continue in the background; the
 * list shows their progress. A schedule repeats the chosen syncs weekly or monthly.
 */
export function SetupChecklist({ canEdit, connect, competitors, platforms, tools, schedule, nextRun, initialRun }: {
  canEdit: boolean; connect: ConnectStep[]; competitors: string[]; platforms: SyncOption[]; tools: Promise<SyncOption[]>;
  schedule: Schedule; nextRun: string | null; initialRun: RunState | null;
}) {
  const router = useRouter();
  const [toolList, setToolList] = useState<SyncOption[] | null>(null);
  useEffect(() => {
    let live = true;
    tools.then((t) => live && setToolList(t), () => live && setToolList([]));
    return () => { live = false; };
  }, [tools]);
  const [run, setRun] = useState<RunState | null>(initialRun);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [mode, setMode] = useState(schedule.mode);
  const [schedKeys, setSchedKeys] = useState<Set<string>>(new Set(schedule.keys));
  const [next, setNext] = useState(nextRun);
  const [schedMsg, setSchedMsg] = useState<string | null>(null);

  // progress: poll while a run is active; when it finishes, the cards and menus reload with the new data
  const poll = useCallback(async () => {
    const r = await readSetupRun().catch(() => null);
    setRun(r);
    if (r && !r.active) router.refresh();
  }, [router]);
  useEffect(() => {
    if (!run?.active) return;
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [run?.active, poll]);

  const go = (keys: string[]) => start(async () => {
    setError(null);
    const r = await startSetupRun(keys).catch(() => ({ ok: false as const, error: "Couldn't start. Try again." }));
    if (!r.ok) setError(r.error); else setRun(r.run);
  });

  const statusOf = (key: string) => (run ? run.items.find((i) => i.key === key) : undefined);
  const busy = pending || Boolean(run?.active);
  const freeOk = platforms.filter((o) => o.available);
  const paidOk = (toolList ?? []).filter((o) => o.available);
  const paidTotal = paidOk.reduce((s, o) => s + (o.costUsd ?? 0), 0);
  const paidVaries = paidOk.some((o) => o.costUsd == null);
  const paidUpTo = paidOk.some((o) => o.upTo && o.costUsd);
  const totalText = `${paidUpTo ? "up to " : "≈"}${usd(paidTotal)}${paidVaries ? " + varies" : ""}`;
  const connected = connect.filter((c) => c.done).length;
  const steps = [connected > 0, competitors.length > 0, platforms.some((o) => statusOf(o.key)?.status === "done"), (toolList ?? []).some((o) => statusOf(o.key)?.status === "done")];
  const doneN = steps.filter(Boolean).length;

  const row = (o: SyncOption) => {
    const st = statusOf(o.key);
    const fresh = !o.available && /still fresh/i.test(o.reason ?? "");
    const unknown = !o.available && /in time/i.test(o.reason ?? "");
    const paid = o.costUsd !== 0;
    return (
      <li key={o.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
        <span className="mt-0.5 shrink-0">
          {st?.status === "running" ? <Loader2 className="size-4 animate-spin text-accent" aria-label="Running" />
            : st?.status === "queued" ? <Clock className="size-4 text-muted" aria-label="Waiting" />
            : st?.status === "done" ? <Check className="size-4 text-positive" aria-label="Done" />
            : st?.status === "failed" || st?.status === "stopped" ? <X className="size-4 text-negative" aria-label="Failed" />
            : o.available ? <Circle className="size-4 text-faint" aria-hidden /> : fresh ? <Check className="size-4 text-positive" aria-label="Up to date" /> : unknown ? <Clock className="size-4 text-muted" aria-hidden /> : <AlertCircle className="size-4 text-negative" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{o.label}{o.page && <span className="ml-1.5 text-[11px] font-normal text-faint">{o.page}</span>}</span>
          {!o.available ? <span className={cn("block text-xs", fresh || unknown ? "text-muted" : "text-negative")}>{fresh || unknown ? o.reason : `Needs first: ${o.reason}`}</span>
            : st?.message ? <span className={cn("block text-xs", st.status === "failed" || st.status === "stopped" ? "text-negative" : "text-secondary")}>{st.message}</span>
            : o.detail ? <span className="block text-xs text-muted">{o.detail}</span> : null}
        </span>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", !o.available ? "bg-surface-muted text-muted" : paid ? "bg-warn-soft text-warn" : "bg-positive-soft text-positive")}>
          {o.available ? costText(o) : fresh ? "Up to date" : "—"}
        </span>
        {canEdit && o.available && (paid ? (
          <ConfirmButton className={btn} disabled={busy} title={`Run ${o.label}?`} confirmLabel={`Run (${costText(o)})`} tone="primary" onConfirm={() => go([o.key])}
            icon={<span className="grid size-10 shrink-0 place-items-center rounded-full bg-warn-soft text-warn"><Play className="size-5" aria-hidden /></span>}
            body={<p>{o.detail ? `${o.detail}. ` : ""}Estimated cost {costText(o)} (rounded up; usually less). {o.timing}.</p>}>
            <Play className="size-3" aria-hidden /> Sync now
          </ConfirmButton>
        ) : (
          <button type="button" className={btn} disabled={busy} onClick={() => go([o.key])}><Play className="size-3" aria-hidden /> Sync now</button>
        ))}
      </li>
    );
  };

  const runDone = run ? run.items.filter((i) => !["queued", "running"].includes(i.status)).length : 0;

  return (
    <details open={doneN < 4} className="group mb-6 rounded-[10px] border border-border bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span>
          <span className="block text-[15px] font-semibold">First-time setup</span>
          <span className="block text-xs text-muted">Connect, choose competitors, then load every report once. {doneN} of 4 steps done.</span>
        </span>
        <span className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-muted" aria-hidden><span className="block h-full rounded-full bg-positive" style={{ width: `${(doneN / 4) * 100}%` }} /></span>
      </summary>

      <div className="space-y-6 border-t border-border px-5 py-4">
        {run && (
          <div className={cn("rounded-lg border p-3 text-sm", run.active ? "border-accent/40 bg-surface-muted" : "border-border")} role="status">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{run.active ? <><Loader2 className="mr-1.5 inline size-4 animate-spin" />Running in the background: {runDone} of {run.items.length} finished</> : `Last run ${when(run.head.startedAt)}${run.head.trigger === "schedule" ? " (scheduled)" : ""}: ${run.items.filter((i) => i.status === "done").length} of ${run.items.length} done`}</span>
              {run.active && <span className="text-xs text-muted">You can leave this page; it keeps going.</span>}
            </div>
            <span className="block h-1.5 overflow-hidden rounded-full bg-surface" aria-hidden><span className="block h-full rounded-full bg-accent transition-all" style={{ width: `${(runDone / Math.max(1, run.items.length)) * 100}%` }} /></span>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-negative">{error}</p>}

        <section className="space-y-2">
          <StepHead n={1} title="Connect the accounts" done={connected > 0}><span className="text-xs text-muted">{connected} of {connect.length} connected</span></StepHead>
          <ul className="ml-7 flex flex-wrap gap-1.5">
            {connect.map((c) => (
              <li key={c.label} title={c.detail} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs", c.done ? "bg-positive-soft text-positive" : "bg-surface-muted text-secondary")}>
                {c.done ? <Check className="size-3" aria-hidden /> : <Circle className="size-3" aria-hidden />}{c.label}
              </li>
            ))}
          </ul>
          <p className="ml-7 text-xs text-muted">Use the cards below (<a className="underline" href="#client-connections">Client connections</a>). An account already signed in for another client can be reused without signing in again.</p>
        </section>

        <section className="space-y-2">
          <StepHead n={2} title="Set up competitors" done={competitors.length > 0} />
          <p className="ml-7 text-sm">
            {competitors.length ? <>Tracking {competitors.join(", ")}. <Link className="text-accent underline-offset-2 hover:underline" href="/competitors/setup">Change</Link></>
              : <><span className="text-negative">Needed before the competitor tools can run.</span> <Link className="font-medium text-accent underline-offset-2 hover:underline" href="/competitors/setup">Set up competitors</Link></>}
          </p>
        </section>

        <section className="space-y-1">
          <StepHead n={3} title="Sync every free platform" done={steps[2]}>
            {canEdit && <button type="button" className={cn(btnPrimary, "ml-auto")} disabled={busy || !freeOk.length} onClick={() => go(freeOk.map((o) => o.key))}>Sync all free ({freeOk.length})</button>}
          </StepHead>
          <ul className="ml-7 divide-y divide-hairline">{platforms.map(row)}</ul>
        </section>

        <section className="space-y-1">
          <StepHead n={4} title="Load the paid tools (and the free checks beside them)" done={steps[3]}>
            {canEdit && toolList && (
              <ConfirmButton className={cn(btnPrimary, "ml-auto")} disabled={busy || !paidOk.length} title={`Run ${paidOk.length} tools?`} confirmLabel={`Run all (${totalText})`} tone="primary" onConfirm={() => go(paidOk.map((o) => o.key))}
                icon={<span className="grid size-10 shrink-0 place-items-center rounded-full bg-warn-soft text-warn"><Play className="size-5" aria-hidden /></span>}
                body={<><p>Runs {paidOk.map((o) => o.label).join(", ")}.</p><p className="mt-2">Estimated total {totalText}: the dashboard&apos;s rounded-up estimates, usually less, and runs stop at the organization&apos;s daily DataForSEO limit. Tools that still need something first are left out.</p></>}>
                Sync all available tools ({paidOk.length}{paidOk.length ? `, ${totalText}` : ""})
              </ConfirmButton>
            )}
          </StepHead>
          {!toolList ? <p className="ml-7 flex items-center gap-2 py-2 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" />Checking what each tool would fetch and cost now…</p>
            : <ul className="ml-7 divide-y divide-hairline">{toolList.map(row)}</ul>}
          <p className="ml-7 text-[11px] text-muted">Each page keeps its own sync button too.</p>
        </section>

        <section className="space-y-2 border-t border-border pt-4">
          <h3 className="text-sm font-semibold">Repeat automatically</h3>
          <div className="flex flex-wrap items-center gap-2">
            {(["manual", "weekly", "monthly"] as const).map((m) => (
              <label key={m} className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm", mode === m ? "border-accent" : "border-border")}>
                <input type="radio" name="setup-schedule" className="accent-[var(--accent)]" checked={mode === m} onChange={() => setMode(m)} disabled={!canEdit} />
                {m === "manual" ? "Manual only" : m === "weekly" ? "Weekly" : "Monthly"}
              </label>
            ))}
          </div>
          {mode !== "manual" && (
            <div className="space-y-1">
              <p className="text-xs text-muted">What it runs (free platforms already import every day on their own):</p>
              <ul className="flex flex-wrap gap-1.5">
                {[...platforms, ...(toolList ?? [])].map((o) => (
                  <li key={o.key}>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs">
                      <input type="checkbox" className="accent-[var(--accent)]" checked={schedKeys.has(o.key)} disabled={!canEdit}
                        onChange={(e) => setSchedKeys((p) => { const n = new Set(p); if (e.target.checked) n.add(o.key); else n.delete(o.key); return n; })} />
                      {o.label}<span className="text-faint">{o.available ? costText(o) : ""}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canEdit && (
            <button type="button" className={btn} disabled={pending} onClick={() => start(async () => {
              setSchedMsg(null);
              const r = await saveSetupSchedule(mode, [...schedKeys]);
              if (!r.ok) setSchedMsg(r.error); else { setNext(r.next); setSchedMsg("Saved."); }
            })}>Save schedule</button>
          )}
          <p className="text-xs text-muted">
            {mode === "manual" ? "Nothing repeats; use the buttons above when you want fresh data." : `Runs ${mode === "weekly" ? "every 7 days" : "every 30 days"} on the first visit by an owner or admin after it is due (paid tools run with their rights, so not at a fixed hour)${next ? `. Next: ${new Date(next) <= new Date() ? "on the next visit" : when(next)}` : ""}. Tools that are still fresh or over the daily limit are skipped, so nothing is paid for twice.`}
            {schedule.lastRun && ` Last scheduled run ${when(schedule.lastRun)}.`}
          </p>
          {schedMsg && <p role="status" className="text-xs text-secondary">{schedMsg}</p>}
        </section>
      </div>
    </details>
  );
}
