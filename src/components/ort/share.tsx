"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setShareAction } from "@/app/(dashboard)/organic-rank-tracker/share-actions";
import { Dialog, useToast } from "@/components/aiv/dialog";

/** Share (brief section 12): a read-only link to this one tracker's report. Switching it off makes the same address show nothing. */
export function ShareButton({ trackerId, active, url }: { trackerId: string; active: boolean; url: string | null }) {
  const router = useRouter(), toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [link, setLink] = useState(url);
  const [on, setOn] = useState(active);
  const flip = (v: boolean) => start(async () => {
    const r = await setShareAction(trackerId, v);
    if (!r.ok) { toast(r.error); return; }
    setOn(v); setLink(r.url); toast(v ? "The read-only link is on." : "The link is off. The same address now shows nothing."); router.refresh();
  });
  return (
    <>
      <button type="button" className="aiv-btn" onClick={() => setOpen(true)}>Share</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Share this tracker" actions={<button type="button" className="aiv-btn" onClick={() => setOpen(false)}>Close</button>}>
        <p style={{ marginTop: 0 }}>A read-only link to this one tracker&apos;s report. It has no run button, no costs, no edit buttons and no way to another tracker.</p>
        <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "10px 0" }}><input type="checkbox" className="aiv-cb" checked={on} disabled={busy} onChange={(e) => flip(e.target.checked)} />Read-only link is on</label>
        {on && link && <div style={{ display: "flex", gap: 8 }}><input className="aiv-in" style={{ flex: 1 }} readOnly value={link} aria-label="Read-only link" onFocus={(e) => e.currentTarget.select()} /><button type="button" className="aiv-btn" onClick={() => { navigator.clipboard.writeText(link); toast("Link copied."); }}>Copy</button></div>}
      </Dialog>
    </>
  );
}
