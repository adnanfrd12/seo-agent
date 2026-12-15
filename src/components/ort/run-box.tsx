"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { runTrackerAction, setCompetitorsAction } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { usd } from "@/lib/aiv/engines";
import { estimateRun, type Priority, type Rates } from "@/lib/ort/prices";
import { Dialog, useToast } from "@/components/aiv/dialog";

export interface RunTracker {
  id: string; name: string; keywords: number; pairs: { engine: string; device: "desktop" | "mobile" }[]; depth: number; priority: Priority;
  resolvePoisoned: boolean; recheck: boolean; competitors: boolean; monthLeft: number | null;
}
const label = (p: { engine: string; device: string }) => `${p.engine === "bing" ? "Bing" : "Google"} ${p.device === "mobile" ? "on a phone" : "on a computer"}`;

/** The box that opens when a tracker is run (brief 8.1): a tick box per search engine and device with its price, competitors with its price, the total. */
export function RunBox({ tracker, rates, open, onClose }: { tracker: RunTracker; rates: Rates; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, start] = useTransition();
  const [ticked, setTicked] = useState(() => new Set(tracker.pairs.map((p) => `${p.engine}:${p.device}`)));
  const [comp, setComp] = useState(tracker.competitors);
  const chosen = tracker.pairs.filter((p) => ticked.has(`${p.engine}:${p.device}`));
  const est = estimateRun(rates, { depth: tracker.depth, priority: tracker.priority, resolvePoisoned: tracker.resolvePoisoned, recheck: tracker.recheck, lines: chosen.map((p) => ({ ...p, keywords: tracker.keywords })) });
  const over = tracker.monthLeft != null && est.total > tracker.monthLeft;
  const go = () => start(async () => {
    if (comp !== tracker.competitors) await setCompetitorsAction(tracker.id, comp);
    const r = await runTrackerAction(tracker.id, chosen);
    toast(r.ok ? r.message : r.error);
    if (r.ok) { onClose(); router.refresh(); }
  });
  return (
    <Dialog open={open} onClose={onClose} title={`Run ${tracker.name}`}
      actions={<><button type="button" className="aiv-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="aiv-btn pri" disabled={busy || !chosen.length || !tracker.keywords || over} onClick={go}>Run now <small>{usd(est.total)}</small></button></>}>
      <p className="aiv-hp" style={{ marginTop: 0 }}>{tracker.keywords.toLocaleString("en-US")} keyword{tracker.keywords === 1 ? "" : "s"} are checked on each ticked search engine. You pay only for what is ticked.</p>
      <div style={{ display: "grid", gap: 8, margin: "10px 0" }}>
        {tracker.pairs.map((p) => {
          const k = `${p.engine}:${p.device}`;
          const line = est.lines.find((l) => l.engine === p.engine && l.device === p.device);
          const on = ticked.has(k);
          return (
            <label key={k} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" className="aiv-cb" checked={on} onChange={() => setTicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
              <span style={{ flex: 1 }}>{label(p)}</span>
              <span className="tnum">{on && line ? usd(line.total) : <span className="mute">Not this time</span>}</span>
            </label>
          );
        })}
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" className="aiv-cb" checked={comp} onChange={(e) => setComp(e.target.checked)} />
          <span style={{ flex: 1 }}>Compare with competitors <small className="mute">What you pay extra: nothing.</small></span>
          <span className="tnum">$0.00</span>
        </label>
      </div>
      {est.secondLook > 0 && <div className="aiv-hp" style={{ display: "flex", justifyContent: "space-between" }}><span>Second look at suspicious results (estimated)</span><span className="tnum">{usd(est.secondLook)}</span></div>}
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, marginTop: 6 }}><span>Total for this run</span><span className="tnum">{usd(est.total)}</span></div>
      {over && <p className="aiv-hp" style={{ color: "var(--a-bad, #b00020)" }}>This run would cost {usd(est.total)}, but only {usd(tracker.monthLeft!)} of this month&apos;s budget is left. Change the budget on Runs and connections.</p>}
    </Dialog>
  );
}
