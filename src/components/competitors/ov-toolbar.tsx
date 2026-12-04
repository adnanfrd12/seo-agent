"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Calendar, ChevronDown, Download, FileSpreadsheet, Info, Loader2, MapPin, Monitor, Plus, Printer, SlidersHorizontal, X } from "lucide-react";
import { saveCompetitors } from "@/app/(dashboard)/research-actions";
import { cn } from "@/lib/utils";
import { OV_DEFAULTS, OV_SECTIONS, useOvPrefs, type OvPrefs } from "./ov-prefs";

type Site = { domain: string; name: string; color: string; own: boolean };
export type ExportData = {
  file: string; months: string[];
  traffic: { name: string; values: (number | null)[] }[]; keywords: { name: string; values: (number | null)[] }[];
  comparison: Record<string, string | number | null>[]; wins: Record<string, string | number | null>[];
};

const btn2 = "inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-muted disabled:opacity-60";
const btn = "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-60";
const select = "w-full appearance-none rounded-lg border border-border bg-surface py-2 pl-9 pr-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:bg-surface-muted disabled:text-muted";

/* ------------------------------------------------------------------ export */

const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function download(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const head = Object.keys(rows[0]);
  const csv = [head.map(csvCell).join(","), ...rows.map((r) => head.map((h) => csvCell(r[h])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
const byMonth = (months: string[], series: { name: string; values: (number | null)[] }[]) => months.map((mo, i) => ({ Month: mo, ...Object.fromEntries(series.map((s) => [s.name, s.values[i] == null ? "" : Math.round(s.values[i] as number)])) }));

function ExportMenu({ data }: { data: ExportData }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const items: [string, string, React.ReactNode, () => void][] = [
    ["PDF report", "Print or save the page as PDF", <Printer key="p" className="size-4" />, () => { setOpen(false); setTimeout(() => window.print(), 50); }],
    ["Competitor comparison", "CSV · one row per site", <FileSpreadsheet key="c" className="size-4" />, () => download(`${data.file}-comparison.csv`, data.comparison)],
    ["Traffic and keywords, 12 months", "CSV · one row per month", <FileSpreadsheet key="t" className="size-4" />, () => download(`${data.file}-history.csv`, byMonth(data.months, [...data.traffic.map((s) => ({ ...s, name: `${s.name} visits` })), ...data.keywords.map((s) => ({ ...s, name: `${s.name} keywords` }))]))],
    ["Quick wins", "CSV · every quick win", <FileSpreadsheet key="q" className="size-4" />, () => download(`${data.file}-quick-wins.csv`, data.wins)],
  ];
  return (
    <div ref={ref} className="relative">
      <button type="button" className={btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Download className="size-4" />Export report<ChevronDown className="size-3.5 opacity-80" /></button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1.5 w-72 overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-xl">
          {items.map(([t, s, icon, go]) => (
            <button key={t} role="menuitem" type="button" onClick={() => { go(); if (t !== "PDF report") setOpen(false); }} className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-surface-muted">
              <span className="mt-0.5 text-accent">{icon}</span><span><span className="block text-sm font-medium">{t}</span><span className="block text-xs text-muted">{s}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ settings panel */

function Toggle({ on, set, label, sub }: { on: boolean; set: (v: boolean) => void; label: string; sub?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-3">
      <span><span className="block text-sm font-medium">{label}</span>{sub && <span className="block text-xs text-muted">{sub}</span>}</span>
      <button type="button" role="switch" aria-checked={on} onClick={() => set(!on)} className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", on ? "bg-accent" : "bg-border-strong")}>
        <span className={cn("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
      </button>
    </label>
  );
}
function Field({ label, icon, children }: { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block text-xs font-medium text-secondary">{label}
      <span className="relative mt-1 block"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">{icon}</span>{children}
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" /></span>
    </label>
  );
}
const H = ({ children, sub }: { children: React.ReactNode; sub?: string }) => <div className="mb-2 mt-6 first:mt-0"><h3 className="text-[15px] font-semibold">{children}</h3>{sub && <p className="text-xs text-muted">{sub}</p>}</div>;

function SettingsPanel({ scope, sites, market, canEdit, mode, excluded, suggestions, onClose }: {
  scope: string; sites: Site[]; market: string; canEdit: boolean; mode: "auto" | "manual"; manual: string[]; excluded: string[]; suggestions: string[]; onClose: () => void;
}) {
  const router = useRouter();
  const [saved, save] = useOvPrefs(scope);
  const [p, setP] = useState<OvPrefs>(saved);
  const [tab, setTab] = useState<"general" | "charts" | "sections">("general");
  const shown = sites.filter((s) => !s.own).map((s) => s.domain);
  const [list, setList] = useState(shown);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const me = sites.find((s) => s.own)!;
  const upd = <K extends keyof OvPrefs>(k: K, v: OvPrefs[K]) => setP({ ...p, [k]: v });
  const listChanged = list.join() !== shown.join();
  const add = () => {
    const v = draft.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (v.length < 4 || !v.includes(".")) { setErr("Type a domain, like competitor.com."); return; }
    if (v === me.domain || list.includes(v)) { setErr("That site is already in the list."); return; }
    if (list.length >= 4) { setErr("Up to 4 competitors are compared on these screens. Remove one first."); return; }
    setList([...list, v]); setDraft(""); setErr(null);
  };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, [onClose]);

  const submit = () => start(async () => {
    save(p);
    if (canEdit && listChanged) {
      const removed = shown.filter((d) => !list.includes(d));
      const r = await saveCompetitors({ mode, competitors: list.join(","), excluded: [...new Set([...excluded.filter((d) => !list.includes(d)), ...(mode === "auto" ? removed : [])])] });
      if (!r.ok) { setErr(r.error); return; }
      router.refresh();
    }
    onClose();
  });

  return (
    <div className="fixed inset-0 z-50 print:hidden" role="dialog" aria-modal="true" aria-label="Overview settings">
      <div className="absolute inset-0 bg-black/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col bg-surface shadow-2xl">
        <div className="flex items-start gap-3 px-6 pb-2 pt-6">
          <SlidersHorizontal className="mt-1 size-5 text-accent" />
          <div className="flex-1"><h2 className="text-xl font-semibold">Overview settings</h2><p className="text-sm text-muted">Choose what you compare and how you see it.</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 hover:bg-surface-muted"><X className="size-5" /></button>
        </div>
        <div className="flex gap-6 border-b border-border px-6 text-sm" role="tablist">
          {([["general", "General"], ["charts", "Chart display"], ["sections", "Sections"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("-mb-px border-b-2 py-2.5 font-medium", tab === k ? "border-accent text-accent" : "border-transparent text-secondary hover:text-foreground")}>{l}</button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {tab === "general" && (
            <>
              <H>Your website</H>
              <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-muted px-3 py-2.5 text-sm"><span className="size-2.5 rounded-full" style={{ background: me.color }} /><span className="flex-1 font-medium">{me.name}</span><span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">Your site</span></div>

              <H sub="Choose the businesses shown in your comparisons (up to 4).">Tracked competitors</H>
              <ul className="divide-y divide-hairline rounded-lg border border-border">
                {list.map((d) => { const s = sites.find((x) => x.domain === d); return (
                  <li key={d} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <span className="size-2.5 rounded-full" style={{ background: s?.color ?? "var(--cat-other)" }} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{s?.name ?? d}</span>{!s && <span className="text-xs text-muted">{d} · data after the next refresh</span>}</span>
                    {canEdit && <button type="button" aria-label={`Remove ${d}`} onClick={() => setList(list.filter((x) => x !== d))} className="rounded-md p-1 text-muted hover:bg-surface-muted hover:text-foreground"><X className="size-4" /></button>}
                  </li>
                ); })}
                {!list.length && <li className="px-3 py-2.5 text-sm text-muted">No competitors. Add one below.</li>}
              </ul>
              {canEdit ? (
                <div className="mt-2">
                  <div className="flex gap-2">
                    <input value={draft} onChange={(e) => { setDraft(e.target.value); setErr(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} list="ov-sugg" placeholder="competitor.com" aria-label="Competitor domain"
                      className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" />
                    <button type="button" onClick={add} className="inline-flex items-center gap-1.5 rounded-lg border border-accent px-3 py-2 text-sm font-medium text-accent hover:bg-accent-soft"><Plus className="size-4" />Add competitor</button>
                  </div>
                  <datalist id="ov-sugg">{suggestions.filter((d) => !list.includes(d)).map((d) => <option key={d} value={d} />)}</datalist>
                  {mode === "auto" && <p className="mt-1.5 text-xs text-muted">Automatic mode: a removed competitor is hidden from the automatic picks, and the strongest overlapping site can fill an empty slot.</p>}
                </div>
              ) : <p className="mt-1.5 text-xs text-muted">Only organization owners and admins can change the competitors.</p>}
              {err && <p role="alert" className="mt-1.5 text-sm text-negative">{err}</p>}

              <H>Default filters</H>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Location" icon={<MapPin className="size-4" />}><select disabled className={select}><option>{market}</option></select></Field>
                <Field label="Device" icon={<Monitor className="size-4" />}><select disabled className={select}><option>Desktop</option></select></Field>
                <Field label="Date range" icon={<Calendar className="size-4" />}>
                  <select className={select} value={p.range} onChange={(e) => upd("range", e.target.value as OvPrefs["range"])}><option value="3">Last 3 months</option><option value="6">Last 6 months</option><option value="12">Last 12 months</option></select></Field>
                <Field label="Compare with" icon={<SlidersHorizontal className="size-4" />}>
                  <select className={select} value={p.compare} onChange={(e) => upd("compare", e.target.value as OvPrefs["compare"])}><option value="1">Previous month</option><option value="3">3 months earlier</option><option value="11">11 months earlier</option></select></Field>
              </div>
              <p className="mt-1.5 text-xs text-muted">Location and device are fixed by the research settings (rank checks use desktop results); change the market under <Link href="/backlinks" className="text-accent underline-offset-2 hover:underline">Backlinks → Change</Link>. Changing it clears the stored research data.</p>

              <H>Page preferences</H>
              <div className="divide-y divide-hairline">
                <Toggle on={p.remember} set={(v) => upd("remember", v)} label="Remember my filters" sub="Range and chart type you pick on a chart become the default." />
                <Toggle on={p.deltas} set={(v) => upd("deltas", v)} label="Show comparison values" sub="Change on each site card against the comparison month." />
              </div>
            </>
          )}

          {tab === "charts" && (
            <>
              <H sub="How the trend charts look when the page opens.">Trend charts</H>
              <div className="mb-2 grid grid-cols-2 gap-3">
                <Field label="Chart type (ranking keywords)" icon={<SlidersHorizontal className="size-4" />}>
                  <select className={select} value={p.kind} onChange={(e) => upd("kind", e.target.value as OvPrefs["kind"])}><option value="line">Line</option><option value="bar">Bar</option></select></Field>
                <Field label="Range" icon={<Calendar className="size-4" />}>
                  <select className={select} value={p.range} onChange={(e) => upd("range", e.target.value as OvPrefs["range"])}><option value="3">3 months</option><option value="6">6 months</option><option value="12">12 months</option></select></Field>
              </div>
              <div className="divide-y divide-hairline">
                <Toggle on={p.endLabels} set={(v) => upd("endLabels", v)} label="Values at the end of each line" sub="The latest value next to each site's line." />
                <Toggle on={p.hover} set={(v) => upd("hover", v)} label="Hover readout" sub="All sites' values for the month under the pointer." />
              </div>
              <H sub="Each site keeps its colour on every Competitors screen.">Site colours</H>
              <ul className="space-y-1.5 text-sm">{sites.map((s) => <li key={s.domain} className="flex items-center gap-2"><span className="size-3 rounded-full" style={{ background: s.color }} />{s.name}{s.own && <span className="text-xs text-muted">(you)</span>}</li>)}</ul>
            </>
          )}

          {tab === "sections" && (
            <>
              <H sub="Turn off the parts of the page you don't need. They stay available on the other Competitors screens.">Sections on the page</H>
              <div className="divide-y divide-hairline">
                {OV_SECTIONS.map(([k, l]) => <Toggle key={k} on={!p.hide.includes(k)} set={(v) => upd("hide", v ? p.hide.filter((x) => x !== k) : [...p.hide, k])} label={l} />)}
              </div>
            </>
          )}

          <p className="mt-6 flex items-center gap-2.5 rounded-lg bg-accent-soft px-3 py-2.5 text-sm"><Info className="size-4 shrink-0 text-accent" />Display settings are saved in this browser. Tracked competitors apply to the whole workspace.</p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
          <button type="button" onClick={() => { setP(OV_DEFAULTS); setList(shown); setErr(null); }} className="text-sm font-medium text-accent underline underline-offset-2">Restore defaults</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className={btn2}>Cancel</button>
            <button type="button" onClick={submit} disabled={pending} className={btn}>{pending && <Loader2 className="size-4 animate-spin" />}Save changes</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Customize + Export report, next to Refresh now in the Overview header. */
export function OverviewToolbar(props: { scope: string; sites: Site[]; market: string; canEdit: boolean; mode: "auto" | "manual"; manual: string[]; excluded: string[]; suggestions: string[]; data: ExportData }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button type="button" className={btn2} onClick={() => setOpen(true)}><SlidersHorizontal className="size-4" />Customize</button>
      <ExportMenu data={props.data} />
      {open && <SettingsPanel {...props} onClose={() => setOpen(false)} />}
    </div>
  );
}
