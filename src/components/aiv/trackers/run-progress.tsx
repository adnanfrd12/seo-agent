"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { cancelRunAction, continueRunAction, progressAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { ageText, runState } from "@/lib/runs/state";
import { Dialog, useToast } from "../dialog";

type P = { done: number; total: number; failed: number; startedAt: string | null; finished: boolean; lastProgressAt: string | null; explained: boolean; backgroundStopped: boolean } | null;

/** "Cancel run" with a warning first: what is kept, what is stopped and what cannot be refunded. */
export function CancelRun({ snapshotId, done, total }: { snapshotId: string; done: number; total: number }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await cancelRunAction(snapshotId).catch(() => null);
    setBusy(false); setOpen(false);
    toast(r ? (r.ok ? r.message : r.error) : "Could not stop the run. Try again.");
    router.refresh();
  };
  return (
    <>
      <button type="button" className="aiv-btn sm" style={{ whiteSpace: "nowrap" }} onClick={() => setOpen(true)}>Cancel run</button>
      <Dialog open={open} onClose={() => (busy ? undefined : setOpen(false))} title="Cancel this run?" actions={<>
        <button type="button" className="aiv-btn" disabled={busy} onClick={() => setOpen(false)}>Keep running</button>
        <button type="button" className="aiv-btn pri" disabled={busy} onClick={go}>{busy ? "Cancelling" : "Cancel run"}</button>
      </>}>
        <div style={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 440, display: "grid", gap: 10, lineHeight: 1.5 }}>
          <p style={{ margin: 0 }}>{done.toLocaleString("en-US")} of {total.toLocaleString("en-US")} answers are done. Those answers are kept. The other {Math.max(0, total - done).toLocaleString("en-US")} are stopped and will not be asked.</p>
          <p style={{ margin: 0 }}><b>Answers already being asked are paid for and cannot be refunded.</b> Cancelling only stops anything more from being ordered. You can run the tracker again at any time.</p>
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
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** One line for a running tracker: pulsing dot, answers done of total, a bar, the clock and Cancel run. Polls every 2 seconds and refreshes the page when the run ends. */
export function RunLine({ snapshotId, canEdit, start, onFinish }: { snapshotId: string; canEdit?: boolean; start?: { done: number; total: number }; onFinish?: (x: { done: number; failed: number; cost: number }) => void }) {
  const router = useRouter();
  const [p, setP] = useState<P>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let stop = false, t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const r = await progressAction([snapshotId]).catch(() => null);
      if (stop) return;
      const x = r && r.ok ? r.runs[0] : null;
      if (!x) { setErr(true); t = setTimeout(tick, 5000); return; }
      setErr(false); setP({ done: x.done, total: x.total, failed: x.failed, startedAt: x.startedAt, finished: x.finished, lastProgressAt: x.lastProgressAt, explained: x.explained, backgroundStopped: x.backgroundStopped });
      if (x.finished) { onFinish?.({ done: x.done, failed: x.failed, cost: x.cost }); router.refresh(); return; }
      t = setTimeout(tick, 2000);
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [snapshotId, router, onFinish]);
  const elapsed = useElapsed(p?.startedAt, !!p && !p.finished);
  const done = p?.done ?? start?.done ?? 0, total = p?.total ?? start?.total ?? 0;
  const pct = total ? Math.min(100, Math.floor((done / total) * 100)) : 0;
  const toast = useToast();
  const [continuing, setContinuing] = useState(false);
  const [tickNow, setTickNow] = useState<number | null>(null);
  useEffect(() => { const t0 = setTimeout(() => setTickNow(Date.now()), 0); const t = setInterval(() => setTickNow(Date.now()), 5000); return () => { clearTimeout(t0); clearInterval(t); }; }, []);
  const st = p && p.startedAt && tickNow != null
    ? runState({ total, done, now: tickNow, startedAt: new Date(p.startedAt).getTime(), lastProgressAt: p.lastProgressAt ? new Date(p.lastProgressAt).getTime() : null, backgroundStopped: p.backgroundStopped, explainedWaiting: p.explained })
    : null;
  const warn = st?.tone === "warn";
  const word = st ? st.label.split(" · ")[0] : "Running";
  const goOn = async () => { setContinuing(true); const r = await continueRunAction(snapshotId).catch(() => null); setContinuing(false); toast(r ? (r.ok ? r.message : r.error) : "Could not continue the run. Try again."); };
  return (
    <span role="status" aria-live="polite" style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, whiteSpace: "nowrap" }}>{warn ? <i aria-hidden style={{ width: 8, height: 8, borderRadius: "50%", background: "#d97706", display: "inline-block" }} /> : <i className="aiv-pulse" aria-hidden />}<span style={warn ? { color: "#b45309" } : undefined} title={st?.label}>{word}</span></span>
      <span className="tnum" style={{ whiteSpace: "nowrap" }} title={`${done} of ${total} answers are done`}><b>{done.toLocaleString("en-US")}</b> / {total ? total.toLocaleString("en-US") : "…"}{p?.failed ? <span className="mute"> · {p.failed} failed</span> : null}</span>
      <span style={{ width: 96, height: 6, background: "var(--a-soft)", borderRadius: 3, overflow: "hidden", flex: "none" }} aria-hidden><i style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--a-accent, #4f46e5)", transition: "width .5s ease" }} /></span>
      <span className="tnum mute" style={{ minWidth: 34, whiteSpace: "nowrap" }}>{elapsed ?? "0:00"}</span>
      {st && p?.lastProgressAt && st.key === "running" ? <span className="mute" style={{ whiteSpace: "nowrap" }}>last result {ageText((tickNow ?? 0) - new Date(p.lastProgressAt).getTime())} ago</span> : null}
      {st && warn && canEdit && st.key === "stuck" ? <button type="button" className="aiv-btn sm" disabled={continuing} onClick={goOn}>{continuing ? "Continuing" : "Continue run"}</button> : null}
      {canEdit ? <CancelRun snapshotId={snapshotId} done={done} total={total} /> : null}
      {err ? <small className="mute">Reconnecting</small> : null}
    </span>
  );
}
