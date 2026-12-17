"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { rerunAction, rerunPreviewAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import type { RunPanelData } from "@/lib/aiv/rerun";
import { Dialog, useToast } from "../dialog";
import { RunLine } from "../trackers/run-progress";

type Mode = "failed" | "all";
const n = (x: number) => x.toLocaleString("en-US");

/**
 * The latest run under the report header: how many answers came back, failures grouped by engine and reason (each with a
 * Rerun button for that engine), and Rerun, which opens the engine picker. Right after a run ends with failures the groups
 * also open once as a pop-up. A rerun works on the same run, so the report fills in where it is.
 */
export function RunPanel({ d, canEdit }: { d: RunPanelData; canEdit: boolean }) {
  const [pick, setPick] = useState<string[] | null>(null);
  const [popup, setPopup] = useState(false);
  const failedLines = d.groups.length > 0;

  // the pop-up: once per run, only when the run ended in the last day with failures
  useEffect(() => {
    if (d.open || !failedLines || !d.finishedIso) return;
    if (Date.now() - new Date(d.finishedIso).getTime() > 864e5) return;
    const key = `aiv-run-failed-${d.snapshotId}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch { return; }
    const t = setTimeout(() => setPopup(true), 0);
    return () => clearTimeout(t);
  }, [d.open, d.finishedIso, d.snapshotId, failedLines]);

  const open = (engines: string[]) => { setPopup(false); setPick(engines); };
  const share = d.total ? Math.round(((d.answered + d.notShown) / d.total) * 100) : 0;
  const tone = d.open ? "var(--a-you, #2563eb)" : failedLines ? (d.answered < d.total / 2 ? "var(--aiv-neg, #dc2626)" : "var(--aiv-warn, #d97706)") : "var(--a-line, #d4d4d8)";

  const groups = (
    <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "grid", gap: 6 }}>
      {d.groups.map((g) => (
        <li key={`${g.engine}-${g.kind}`} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ flex: "1 1 280px" }}>{g.line}</span>
          {canEdit && <button type="button" className="aiv-btn sm" onClick={() => open([g.engine])}>Rerun {g.engineName}</button>}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="aiv-card" role="status" style={{ marginTop: 14, borderLeft: `4px solid ${tone}` }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 320px" }}>
          <b>{d.open ? "A run is going" : failedLines ? (d.answered < d.total / 2 ? "The latest run mostly failed" : "The latest run is partial") : "The latest run is complete"}.</b>{" "}
          <span className="mute">{d.trackerName}, started {d.startedAt}{d.finishedAt ? `, ended ${d.finishedAt}` : ""}.</span>{" "}
          {n(d.answered)} answered{d.notShown ? `, ${n(d.notShown)} with no Google AI answer` : ""}{d.failed ? `, ${n(d.failed)} failed` : ""} of {n(d.total)} ({share}%).
        </div>
        {canEdit && <button type="button" className="aiv-btn sm" onClick={() => open(d.lastEngines)}>Rerun</button>}
        <Link className="aiv-btn sm" href="/ai-visibility/runs#history">Run log</Link>
      </div>
      {d.open && <div style={{ marginTop: 8 }}><RunLine snapshotId={d.snapshotId} canEdit={canEdit} start={{ done: d.done + d.failed, total: d.total }} /></div>}
      {d.notShown > 0 && <p className="mute" style={{ margin: "6px 0 0" }}>Google showed no AI answer for {n(d.notShown)} search{d.notShown === 1 ? "" : "es"}. They are left out of every share, not counted as &quot;not named&quot;.</p>}
      {failedLines && groups}

      <Dialog open={popup} onClose={() => setPopup(false)} title="Some answers were not run" actions={<>
        <button type="button" className="aiv-btn" onClick={() => setPopup(false)}>Close</button>
        {canEdit && <button type="button" className="aiv-btn pri" onClick={() => open([...new Set(d.groups.map((g) => g.engine))])}>Rerun failed answers</button>}
      </>}>
        <div style={{ maxWidth: 480, lineHeight: 1.5 }}>
          <p style={{ margin: 0 }}>The run of {d.trackerName} ended with {n(d.failed)} failed answer{d.failed === 1 ? "" : "s"}. They are left out of the report.</p>
          {groups}
        </div>
      </Dialog>

      {pick && <RerunDialog d={d} initial={pick} onClose={() => setPick(null)} />}
    </div>
  );
}

/** Pick engines and what to ask again; the price is checked on the server as the choice changes. */
function RerunDialog({ d, initial, onClose }: { d: RunPanelData; initial: string[]; onClose: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const usable = useMemo(() => d.engines.filter((e) => e.runnable), [d.engines]);
  const [sel, setSel] = useState<string[]>(() => initial.filter((k) => usable.some((e) => e.key === k)));
  const [mode, setMode] = useState<Mode>("failed");
  const [est, setEst] = useState<{ text: string; answers: number; skipped: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const my = ++seq.current;
    const t = setTimeout(async () => {
      if (!sel.length) { setEst(null); return; }
      const r = await rerunPreviewAction({ snapshotId: d.snapshotId, engines: sel, mode }).catch(() => null);
      if (my !== seq.current) return;
      if (!r) setEst({ text: "Could not work out the price. Try again.", answers: 0, skipped: "" });
      else if (!r.ok) setEst({ text: r.error, answers: 0, skipped: "" });
      else setEst({
        text: r.answers ? `${n(r.answers)} answer${r.answers === 1 ? "" : "s"}, about ${r.costText}` : mode === "failed" ? "Nothing to rerun: every answer on these engines is in or still waiting." : "Nothing to rerun on these engines.",
        answers: r.answers, skipped: r.skipped.length ? `Not rerun: ${r.skipped.map((s) => `${s.engine} (${s.reason})`).join(", ")}.` : "",
      });
    }, 250);
    return () => clearTimeout(t);
  }, [sel, mode, d.snapshotId]);

  const all = usable.length > 0 && usable.every((e) => sel.includes(e.key));
  const toggle = (k: string, on: boolean) => setSel((s) => (on ? [...new Set([...s, k])] : s.filter((x) => x !== k)));
  const go = async () => {
    setBusy(true);
    const r = await rerunAction({ snapshotId: d.snapshotId, engines: sel, mode }).catch(() => null);
    setBusy(false);
    toast(r ? (r.ok ? r.message : r.error) : "Could not start the rerun. Try again.");
    if (r?.ok) { onClose(); router.refresh(); }
  };

  return (
    <Dialog open onClose={() => (busy ? undefined : onClose())} title="Rerun this run" actions={<>
      <button type="button" className="aiv-btn" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="aiv-btn pri" disabled={busy || !sel.length || !est?.answers} onClick={go}>{busy ? "Starting" : est?.answers ? `Rerun ${n(est.answers)} answer${est.answers === 1 ? "" : "s"}` : "Rerun"}</button>
    </>}>
      <div style={{ display: "grid", gap: 12, maxWidth: 480, lineHeight: 1.45 }}>
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: "grid", gap: 6 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>Engines</legend>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" className="aiv-cb" checked={all} onChange={(e) => setSel(e.target.checked ? usable.map((x) => x.key) : [])} /> All engines
            </label>
            <button type="button" className="aiv-btn sm" onClick={() => setSel(d.lastEngines.filter((k) => usable.some((e) => e.key === k)))}>Same engines as last run</button>
          </div>
          {d.engines.map((e) => (
            <label key={e.key} style={{ display: "flex", gap: 6, alignItems: "center", opacity: e.runnable ? 1 : 0.55 }}>
              <input type="checkbox" className="aiv-cb" disabled={!e.runnable} checked={sel.includes(e.key)} onChange={(x) => toggle(e.key, x.target.checked)} />
              <span style={{ width: 8, height: 8, borderRadius: 4, background: e.color, flex: "none" }} aria-hidden />
              <span>{e.name}</span>
              <span className="mute" style={{ fontSize: 12 }}>
                {e.runnable ? `${n(e.answered)} answered${e.notShown ? `, ${n(e.notShown)} not shown` : ""}${e.failedOrMissing ? `, ${n(e.failedOrMissing)} failed or not run` : ""}${e.waiting ? `, ${n(e.waiting)} waiting` : ""}` : `cannot run: ${e.reason ?? "not available"}`}
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: "grid", gap: 6 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>What to ask again</legend>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="rerun-mode" checked={mode === "failed"} onChange={() => setMode("failed")} /> Only answers that failed or were not run</label>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="rerun-mode" checked={mode === "all"} onChange={() => setMode("all")} /> All prompts for these engines again</label>
          {mode === "all" && <p className="mute" style={{ margin: 0, fontSize: 13 }}>New answers replace the ones stored for this run.</p>}
        </fieldset>
        <p style={{ margin: 0 }} aria-live="polite"><b>{sel.length ? est?.text ?? "Working out the price" : "Pick at least one engine."}</b>{est?.skipped ? <span className="mute"> {est.skipped}</span> : null}</p>
      </div>
    </Dialog>
  );
}
