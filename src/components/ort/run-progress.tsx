"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { progressAction } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { usd } from "@/lib/aiv/engines";

function useElapsed(startedAt: string | null | undefined, on: boolean) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { if (!on) return; const t0 = setTimeout(() => setNow(Date.now()), 0); const t = setInterval(() => setNow(Date.now()), 1000); return () => { clearTimeout(t0); clearInterval(t); }; }, [on]);
  if (!startedAt || now == null) return null;
  const sec = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, "0")}s`;
}

/** Progress of one running tracker inside the list: checks done of total, a bar, how long it has run, and a note on how long it usually takes. */
export function ListProgress({ trackerId }: { trackerId: string }) {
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
      t = setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [trackerId, router]);
  const elapsed = useElapsed(p?.startedAt, !!p);
  const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <span role="status" style={{ display: "grid", gap: 3, minWidth: 190, fontSize: 12.5 }}>
      <span><b>Running</b>{p ? <> · <b className="tnum">{p.done}</b> of <b className="tnum">{p.total}</b> checks{p.failed ? `, ${p.failed} failed` : ""}</> : " · starting"}{elapsed ? <> · {elapsed}</> : null}</span>
      <span style={{ height: 6, background: "var(--a-soft)", borderRadius: 3, overflow: "hidden" }}><i style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--a-accent, #4f46e5)", transition: "width .4s" }} /></span>
      <small className="mute">{err ? "Cannot read progress right now. Trying again." : "Rankings come back from the search engine in a few minutes. This page updates by itself."}</small>
    </span>
  );
}

type P = { id: string; status: string; done: number; total: number; failed: number; cost: number; estimated: number; startedAt: string | null } | null;

/** Live progress of the latest run of one tracker: checks done of total, a bar, and the money spent when it closes. Polls only while a run is open. */
export function RunProgress({ trackerId }: { trackerId: string }) {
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
  if (!p) return null;
  const open = p.status === "running" || p.status === "queued";
  if (open) {
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    return <span role="status" style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>Running: <b className="tnum">{p.done.toLocaleString("en-US")}</b> of <b className="tnum">{p.total.toLocaleString("en-US")}</b> checks{elapsed ? <> · {elapsed}</> : null}
      <span style={{ width: 90, height: 6, background: "var(--a-soft)", borderRadius: 3, overflow: "hidden" }}><i style={{ display: "block", width: `${pct}%`, height: "100%", background: "var(--a-accent, #4f46e5)" }} /></span></span>;
  }
  const label: Record<string, string> = { done: "Last run finished", failed: "Last run failed", blocked_by_budget: "Last run blocked: budget", stopped_by_budget: "Last run stopped: budget reached", cancelled: "Last run cancelled" };
  return <span>{label[p.status] ?? "Last run"}: <b className="tnum">{usd(p.cost)}</b> spent{p.failed ? <>, {p.failed} failed</> : null}</span>;
}
