"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, FileUp, Loader2, XCircle } from "lucide-react";
import { importSeoUtilsAction, setRunDateAction, type ImportSnapshot } from "@/app/(dashboard)/rank-tracker/import-actions";
import { Dialog, DialogBody, DialogFooter, dialogBtn } from "@/components/dashboard/dialog";
import { parseGenerated, parseSeoUtils } from "@/lib/rank-tracker/seo-utils";

/** a Date as the value of <input type="datetime-local"> in the browser's own time zone */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const fromLocal = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

type Row = { file: string; snap?: ImportSnapshot; at: string; error?: string; state: "ready" | "busy" | "done" | "failed"; note?: string; keywords: number; points: number };

/**
 * Import SEO Utils snapshots (the HTML export of one snapshot, every keyword) into this scan. Each file becomes one run on
 * the Google Maps list, dated by the file. The files are read here in the browser; only the ranks are sent.
 */
export function ImportSnapshots({ scanId, open, onClose, allowDates }: { scanId: string; open: boolean; onClose: () => void; allowDates: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [trackNew, setTrackNew] = useState(false);
  const [working, setWorking] = useState(false);
  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    const read = await Promise.all([...files].map(async (f): Promise<Row> => {
      try {
        const s = parseSeoUtils(await f.text());
        if (!s.keywords.length) return { file: f.name, at: "", state: "failed", error: "No keyword maps found. Export the snapshot from SEO Utils as HTML.", keywords: 0, points: 0 };
        const when = parseGenerated(s.generatedText);
        const snap: ImportSnapshot = {
          fileName: f.name.slice(0, 300), title: s.title.slice(0, 300), generatedText: s.generatedText, generatedAt: when?.toISOString() ?? null, comparisonText: s.comparisonText,
          keywords: s.keywords.map((k) => ({ keyword: k.keyword, points: k.points.map((p) => [p.lat, p.lng, p.rank] as [number, number, number | null]), businesses: k.businesses })),
        };
        return { file: f.name, snap, at: when ? localInput(when) : "", state: "ready", keywords: s.keywords.length, points: s.keywords[0].points.length };
      } catch { return { file: f.name, at: "", state: "failed", error: "This file couldn't be read.", keywords: 0, points: 0 }; }
    }));
    // newest first, as the files will sit in the scan's history
    setRows((old) => [...old, ...read].sort((a, b) => b.at.localeCompare(a.at)));
  };

  const run = async () => {
    setWorking(true);
    let ok = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.state !== "ready" || !r.snap) continue;
      set(i, { state: "busy" });
      const at = r.at ? fromLocal(r.at) : null;
      const res = await importSeoUtilsAction(scanId, r.snap, { at: allowDates ? at : null, trackNew }).catch(() => ({ ok: false as const, error: "The connection dropped. Try this file again." }));
      if (res.ok) { ok++; set(i, { state: "done", note: res.message }); } else set(i, { state: "failed", error: res.error });
    }
    setWorking(false);
    if (ok) router.refresh();
  };
  const ready = rows.filter((r) => r.state === "ready").length;
  const close = () => { if (!working) { setRows([]); onClose(); } };

  return (
    <Dialog open={open} onClose={close} busy={working} size="lg" title="Import SEO Utils snapshots"
      description="Export each snapshot from SEO Utils as HTML (one date, all keywords), then pick the files here. Each file becomes one run of this scan on the Google Maps list.">
      <DialogBody className="space-y-3 text-sm">
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border px-4 py-5 text-secondary hover:bg-surface-muted">
          <FileUp className="size-4" aria-hidden />Choose HTML files
          <input type="file" accept=".html,.htm,text/html" multiple className="sr-only" disabled={working} onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
        </label>
        {rows.length > 0 && (
          <ul className="divide-y divide-hairline rounded-lg border border-border">
            {rows.map((r, i) => (
              <li key={`${r.file}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[13px]">{r.snap?.title ?? r.file}</b>
                  <span className="text-xs text-muted">{r.file}{r.keywords ? ` · ${r.keywords} keywords × ${r.points} points` : ""}{r.snap?.generatedText ? ` · in the file: ${r.snap.generatedText}` : ""}</span>
                  {r.error && <span className="block text-xs text-negative">{r.error}</span>}
                  {r.note && <span className="block text-xs text-positive">{r.note}</span>}
                </span>
                {r.snap && (allowDates
                  ? <input type="datetime-local" aria-label={`Date of ${r.file}`} className="h-8 rounded-md border border-border bg-surface px-2 text-xs" value={r.at} disabled={r.state !== "ready" || working} onChange={(e) => set(i, { at: e.target.value })} />
                  : <span className="text-xs text-secondary">{r.at ? r.at.replace("T", " ") : "No date in the file"}</span>)}
                {r.state === "busy" && <Loader2 className="size-4 animate-spin text-accent" aria-label="Importing" />}
                {r.state === "done" && <CheckCircle2 className="size-4 text-positive" aria-label="Imported" />}
                {r.state === "failed" && <XCircle className="size-4 text-negative" aria-label="Not imported" />}
                {r.state !== "busy" && !working && <button type="button" className="text-xs text-secondary hover:text-negative" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>}
              </li>
            ))}
          </ul>
        )}
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="mt-0.5" checked={trackNew} disabled={working} onChange={(e) => setTrackNew(e.target.checked)} />
          <span>Also check new keywords in this scan&apos;s future runs<br /><small className="text-muted">Keywords in a file that this scan doesn&apos;t have yet are always added with their history. Ticked, they are searched in future runs too, which costs credits.</small></span>
        </label>
        <p className="text-xs text-muted">
          {allowDates ? "Each run gets the date you set above, in your time zone." : "Each run gets the date written in its file, in your time zone."} A file already imported into this scan is skipped. Snapshots that use this scan&apos;s grid compare point by point with its other runs. SEO Utils exports give only your business&apos;s rank at each point, so the Competitors tab of an imported run lists the file&apos;s top businesses without their points.
        </p>
      </DialogBody>
      <DialogFooter>
        <button type="button" className={dialogBtn.secondary} disabled={working} onClick={close}>Close</button>
        <button type="button" className={dialogBtn.primary} disabled={working || !ready || (!allowDates && rows.some((r) => r.state === "ready" && !r.at))} onClick={run}>
          {working ? <Loader2 className="size-4 animate-spin" /> : null}Import {ready || ""} snapshot{ready === 1 ? "" : "s"}
        </button>
      </DialogFooter>
    </Dialog>
  );
}

/** Change a finished run's date and time (only when the platform administrators switched it on for the organization). */
export function RunDateDialog({ run, onClose }: { run: { id: string; at: string } | null; onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = useState(run ? localInput(new Date(run.at)) : "");
  const [shownFor, setShownFor] = useState(run?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if ((run?.id ?? null) !== shownFor) { setShownFor(run?.id ?? null); setV(run ? localInput(new Date(run.at)) : ""); setErr(null); }
  const save = async () => {
    const at = fromLocal(v); if (!run || !at) return;
    setBusy(true); setErr(null);
    const r = await setRunDateAction(run.id, at).catch(() => ({ ok: false as const, error: "The connection dropped. Try again." }));
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.refresh(); onClose();
  };
  return (
    <Dialog open={!!run} onClose={() => { if (!busy) onClose(); }} busy={busy} size="sm" title="Change the run's date" description="The run and every keyword's result in it move to this date and time, in your time zone.">
      <DialogBody className="space-y-2 text-sm">
        <input type="datetime-local" data-autofocus aria-label="New date and time" className="h-9 w-full rounded-md border border-border bg-surface px-2" value={v} onChange={(e) => setV(e.target.value)} />
        {err && <p className="text-xs text-negative">{err}</p>}
      </DialogBody>
      <DialogFooter>
        <button type="button" className={dialogBtn.secondary} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className={dialogBtn.primary} disabled={busy || !fromLocal(v)} onClick={save}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}Save date</button>
      </DialogFooter>
    </Dialog>
  );
}
