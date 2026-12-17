"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { addTrendingAction, type AddOrigin } from "@/app/(dashboard)/organic-rank-tracker/rec-actions";
import { pickerDataAction, type PickerTracker } from "@/app/(dashboard)/organic-rank-tracker/research-actions";
import { Dialog, useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";

/** The one "Add to tracker" dialog of the module (brief 9): every tracker with what a run costs now and after adding. */
export function TrackerPicker({ open, onClose, words, origin, onDone, preferId }: { open: boolean; onClose: () => void; words: string[]; origin: AddOrigin; onDone?: () => void; preferId?: string }) {
  const toast = useToast();
  const [rows, setRows] = useState<PickerTracker[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [see, setSee] = useState(false);
  const [now, setNow] = useState(true);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(null); setErr(null); setPick(null); setSee(false);
    void pickerDataAction(words).then((r) => { if (r.ok) { setRows(r.trackers); if (preferId && r.trackers.some((x) => x.id === preferId)) setPick(preferId); } else setErr(r.error); });
  }, [open, words, preferId]);
  const chosen = rows?.find((r) => r.id === pick);
  const add = () => start(async () => {
    if (!chosen) return;
    const r = await addTrendingAction(chosen.id, words, origin, now);
    toast(r.ok ? r.message : r.error);
    if (r.ok) { onDone?.(); onClose(); }
  });
  return (
    <Dialog open={open} onClose={onClose} title={`Add ${words.length} keyword${words.length === 1 ? "" : "s"} to which tracker?`}
      actions={<><button type="button" className="aiv-btn" onClick={onClose}>Cancel</button><button type="button" className="aiv-btn pri" disabled={!chosen || busy} onClick={add}>Add to tracker</button></>}>
      {err && <p role="alert" style={{ color: "#c62828" }}>{err}</p>}
      {!rows && !err && <p className="mute">Loading trackers</p>}
      <div style={{ display: "grid", gap: 8 }}>
        {rows?.map((r) => (
          <label key={r.id} className="aiv-card" style={{ padding: 10, display: "flex", gap: 10, cursor: "pointer", outline: pick === r.id ? "2px solid var(--a-c1, #4f46e5)" : undefined }}>
            <input type="radio" name="tracker" checked={pick === r.id} onChange={() => setPick(r.id)} />
            <span><b>{r.name}</b> <span className="mute">· {r.keywords} keywords · {r.sources}</span><br />
              <small className="mute">{r.engines} · {r.place} · {r.schedule}{r.holds ? ` · already holds ${r.holds}` : ""}</small><br />
              <small>{r.selfOn ? `${usd(r.now)} to ${usd(r.after)} a run` : `Self-tracking is off. Adding switches it on. A run will then cost about ${usd(r.after)}.`}</small></span>
          </label>))}
        <Link className="aiv-btn" href={`/organic-rank-tracker/new?kw=${encodeURIComponent(words.slice(0, 200).join("\n"))}`}>New tracker from these keywords</Link>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 10, fontSize: 13 }}>
        <input type="checkbox" className="aiv-cb" checked={now} onChange={(e) => setNow(e.target.checked)} />
        <span><b>Check their rankings now, as part of the last run</b>{chosen ? <> · about {usd(Math.max(0, chosen.after - chosen.now))}</> : null}<br />
          <small className="mute">The last run&apos;s list then holds them too. Untick to wait for the next run.</small></span>
      </label>
      <button type="button" className="aiv-lk" style={{ marginTop: 8 }} onClick={() => setSee((s) => !s)}>{see ? "Hide" : "See"} the {words.length} keywords</button>
      {see && <ul style={{ maxHeight: 160, overflow: "auto", margin: "6px 0 0", paddingLeft: 18 }}>{words.map((w) => <li key={w}>{w}</li>)}</ul>}
    </Dialog>
  );
}
