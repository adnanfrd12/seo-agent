"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cancelRunAction, continueRunAction, progressAction, type RunProgressRow } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { runState, type RunState } from "@/lib/runs/state";
import { Dialog, useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import "./ort.css";

/** "Stop run" with a warning first: what is kept, what is lost and what cannot be refunded. */
function CancelRun({ trackerId, done, total }: { trackerId: string; done: number; total: number }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await cancelRunAction(trackerId).catch(() => null);
    setBusy(false); setOpen(false);
    toast(r ? (r.ok ? r.message : r.error) : "Could not stop the run. Try again.");
    router.refresh();
  };
  return (
    <>
      <button type="button" className="aiv-btn sm" style={{ whiteSpace: "nowrap" }} onClick={() => setOpen(true)}>Stop run</button>
      <Dialog open={open} onClose={() => (busy ? undefined : setOpen(false))} title="Stop this run?" actions={<>
        <button type="button" className="aiv-btn" disabled={busy} onClick={() => setOpen(false)}>Keep running</button>
        <button type="button" className="aiv-btn pri" disabled={busy} onClick={go}>{busy ? "Stopping" : "Stop run"}</button>
      </>}>
        <div style={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 440, display: "grid", gap: 10, lineHeight: 1.5 }}>
          <p style={{ margin: 0 }}>{done} of {total} checks have an answer. Those results are kept. The other {Math.max(0, total - done)} are stopped and their rankings are not saved.</p>
          <p style={{ margin: 0 }}><b>Searches already sent to DataForSEO are paid for and cannot be refunded.</b> Stopping now only stops anything more from being ordered. Answers already paid for are kept if they come back. You can start a new run at any time.</p>
        </div>
      </Dialog>
    </>
  );
}

function useElapsed(startedAt: string | null | undefined, on: boolean) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { if (!on) return; const t0 = setTimeout(() => setNow(Date.now()), 0); const t = setInterval(() => setNow(Date.now()), 1000); return () => { clearTimeout(t0); clearInterval(t); }; }, [on]);
  if (!startedAt || now == null) return null;
  const sec = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

/** The shared run state words (Running, Waiting for a provider, Not moving, Stopping, Background work has stopped) from one progress row. */
function useRunState(p: P): RunState | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const t0 = setTimeout(() => setNow(Date.now()), 0); const t = setInterval(() => setNow(Date.now()), 5000); return () => { clearTimeout(t0); clearInterval(t); }; }, []);
  if (!p || !p.startedAt || now == null) return null;
  return runState({
    total: p.total, done: p.done, now, startedAt: new Date(p.startedAt).getTime(), retriedAt: p.retriedAt ? new Date(p.retriedAt).getTime() : null,
    lastProgressAt: p.lastProgressAt ? new Date(p.lastProgressAt).getTime() : null, ending: p.ending, paidOut: p.paidOut,
    backgroundStopped: p.backgroundStopped, explainedWaiting: p.explained, noun: "checks",
  });
}

function ContinueRun({ trackerId }: { trackerId: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const r = await continueRunAction(trackerId).catch(() => null); setBusy(false); toast(r ? (r.ok ? r.message : r.error) : "Could not continue the run. Try again."); };
  return <button type="button" className="aiv-btn sm" style={{ whiteSpace: "nowrap" }} disabled={busy} onClick={go}>{busy ? "Continuing" : "Continue run"}</button>;
}

function StateWord({ st }: { st: RunState | null }) {
  const warn = st?.tone === "warn";
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, whiteSpace: "nowrap" }} title={st?.label}>
      {warn ? <i aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: "#d97706", display: "inline-block" }} /> : <i className="ort-pulse" aria-hidden />}
      <span style={warn ? { color: "#b45309" } : undefined}>{st ? st.label.split(" · ")[0] : "Running"}</span>
    </span>
  );
}

/** Progress of one running tracker inside the list: checks done of total, a bar, how long it has run, and a note on how long it usually takes. */
export function ListProgress({ trackerId, canEdit }: { trackerId: string; canEdit?: boolean }) {
  const router = useRouter();
  const [p, setP] = useState<P>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let stop = false, t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const r = await progressAction(trackerId).catch(() => null);
      if (stop) return;
      if (!r || !r.ok) { setErr(true); t = setTimeout(tick, 5000); return; }
      setErr(false); setP(r.run);
      const open = r.run && (r.run.status === "running" || r.run.status === "queued");
      if (!open) { router.refresh(); return; }
      t = setTimeout(tick, 2000);
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [trackerId, router]);
  const elapsed = useElapsed(p?.startedAt, !!p);
  const st = useRunState(p);
  const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <span role="status" aria-live="polite" style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
      <StateWord st={st} />
      <span className="tnum" style={{ whiteSpace: "nowrap" }} title={p ? `${p.done} of ${p.total} checks have an answer` : "Starting"}>{p ? <><b>{p.done}</b> / {p.total}</> : "Starting"}{p?.failed ? <span className="mute"> · {p.failed} failed</span> : null}</span>
      <span style={{ width: 96, height: 6, background: "var(--a-soft)", borderRadius: 3, overflow: "hidden", flex: "none" }} aria-hidden><i style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--a-accent, #4f46e5)", transition: "width .5s ease" }} /></span>
      <span className="tnum mute" style={{ minWidth: 34, whiteSpace: "nowrap" }}>{elapsed ?? "0:00"}</span>
      {canEdit && st?.key === "stuck" ? <ContinueRun trackerId={trackerId} /> : null}
      {canEdit && p && st?.key !== "ending" ? <CancelRun trackerId={trackerId} done={p.done} total={p.total} /> : null}
      {err ? <small className="mute">Reconnecting</small> : null}
    </span>
  );
}

type P = RunProgressRow | null;

/** Live progress of the latest run of one tracker: checks done of total, a bar, and the money spent when it closes. Polls only while a run is open. */
export function RunProgress({ trackerId, canEdit }: { trackerId: string; canEdit?: boolean }) {
  const router = useRouter();
  const [p, setP] = useState<P>(null);
  const was = useRef<string | null>(null);
  useEffect(() => {
    let stop = false, t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const r = await progressAction(trackerId).catch(() => null);
      if (stop || !r || !r.ok) return;
      setP(r.run);
      const open = r.run && (r.run.status === "running" || r.run.status === "queued");
      if (was.current === "open" && !open) router.refresh();
      was.current = open ? "open" : "closed";
      t = setTimeout(tick, open ? 3000 : 20000);
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [trackerId, router]);
  const elapsed = useElapsed(p?.startedAt, !!p && (p.status === "running" || p.status === "queued"));
  const st = useRunState(p);
  if (!p) return null;
  const open = p.status === "running" || p.status === "queued";
  if (open) {
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    return <span role="status" style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><StateWord st={st} /> <b className="tnum">{p.done.toLocaleString("en-US")}</b> of <b className="tnum">{p.total.toLocaleString("en-US")}</b> checks{elapsed ? <> · {elapsed}</> : null}
      <span style={{ width: 90, height: 6, background: "var(--a-soft)", borderRadius: 3, overflow: "hidden" }}><i style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--a-accent, #4f46e5)" }} /></span>
      {canEdit && st?.key === "stuck" ? <ContinueRun trackerId={trackerId} /> : null}
      {canEdit && st?.key !== "ending" && <CancelRun trackerId={trackerId} done={p.done} total={p.total} />}</span>;
  }
  const label: Record<string, string> = { done: "Last run finished", failed: "Last run failed", blocked_by_budget: "Last run blocked: budget", stopped_by_budget: "Last run stopped: budget reached", cancelled: "Last run stopped" };
  return <span>{label[p.status] ?? "Last run"}: <b className="tnum">{usd(p.cost)}</b> spent{p.failed ? <>, {p.failed} failed</> : null}</span>;
}
