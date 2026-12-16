"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Download, ImageOff, LayoutGrid, Rows3, SlidersHorizontal } from "lucide-react";
import { toCsv } from "@/lib/analytics/csv";
import { cn } from "@/lib/utils";
import { SourceNote, type SourceProp } from "@/components/dashboard/source";
import type { SourceKind } from "@/lib/source-name";
import { keywordHref } from "@/lib/keyword-href";

export type ColType = "text" | "int" | "dec" | "usd" | "date" | "url" | "link" | "open" | "bool" | "badge" | "spark" | "change" | "spam" | "delta" | "keyword";
export interface Col { key: string; label: string; type?: ColType; hint?: string }
export interface Preset { label: string; where: { key: string; op: "lte" | "gte" | "eq" | "true"; value?: number | string | boolean }[] }
type Row = Record<string, unknown>;
/** one line of a row's "View full description" table (row["<key>_facts"]) */
export interface Fact { label: string; value: string; href?: string }
/** Table / Grid toggle: the grid shows each row as a card with its image, title (a "link" column) and a few values */
/** table: columns shown as a small label / value table on every card, under the thumbnail (in place of meta) */
export interface GridConfig { title: string; meta?: string[]; table?: string[] }

const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="text-muted">—</span>;
  const max = Math.max(...values, 1), w = 64, h = 18;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * (h - 2) - 1}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`12-month trend, latest ${values.at(-1)}`} className="inline-block align-middle">
      <polyline points={pts} fill="none" stroke="var(--series)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** small, cropped image; a quiet placeholder keeps rows aligned when a post has none */
function Thumb({ src, alt, className }: { src: unknown; alt: string; className: string }) {
  const [broken, setBroken] = useState(false);
  return typeof src === "string" && src && !broken
    // eslint-disable-next-line @next/next/no-img-element -- images from the client's own site and Google; any host
    ? <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn("shrink-0 border border-hairline bg-surface-muted object-cover", className)} />
    : <span className={cn("grid shrink-0 place-items-center border border-hairline bg-surface-muted text-faint", className)} aria-hidden><ImageOff className="size-4" /></span>;
}

/** A compact label / value table (a row's facts); a value with an address is a link. */
function FactsTable({ list, className }: { list: Fact[]; className?: string }) {
  return (
    <table className={cn("w-full", className)}>
      <tbody>
        {list.map((f, i) => (
          <tr key={`${f.label}-${i}`} className="border-t border-hairline align-top first:border-t-0">
            <th scope="row" className="w-[8.5rem] py-1 pr-2 text-left font-medium text-muted">{f.label}</th>
            <td className="py-1 [overflow-wrap:anywhere]">{f.href ? <a href={f.href} target={/^https?:/.test(f.href) ? "_blank" : undefined} rel="noopener noreferrer" className="font-medium underline-offset-2 hover:underline">{f.value}</a> : f.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** "View full description": the text, plus (when the row has facts) a compact table of its values */
function Details({ desc, facts }: { desc: unknown; facts: unknown }) {
  const list = Array.isArray(facts) ? (facts as Fact[]).filter((f) => f && f.value) : [];
  const text = typeof desc === "string" ? desc.trim() : "";
  if (!list.length && !text) return null;
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex cursor-pointer list-none items-center gap-0.5 text-xs font-medium text-accent hover:underline [&::-webkit-details-marker]:hidden">
        View full description <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="mt-2 max-w-[28rem] space-y-2 rounded-lg border border-hairline bg-surface-sunken p-2.5 text-xs">
        {text && <p className="whitespace-pre-line text-secondary">{text}</p>}
        {list.length > 0 && <FactsTable list={list} />}
      </div>
    </details>
  );
}

function Cell({ col, row }: { col: Col; row: Row }) {
  const v = row[col.key];
  switch (col.type) {
    case "int": return <>{isNum(v) ? nf.format(v) : "—"}</>;
    case "dec": return <>{isNum(v) ? v.toFixed(1) : "—"}</>;
    case "usd": return <>{isNum(v) ? `$${v.toFixed(2)}` : "—"}</>;
    case "bool": return <>{v === true ? "Yes" : v === false ? "No" : "—"}</>;
    case "date": return <>{typeof v === "string" ? v : "—"}</>;
    case "spark": return <Spark values={Array.isArray(v) ? (v as number[]) : []} />;
    case "badge": return typeof v === "string" && v ? <span className="whitespace-nowrap rounded-md bg-surface-muted px-1.5 py-0.5 text-[11px] font-medium capitalize text-secondary">{v}</span> : <>—</>;
    case "spam":
      return isNum(v) ? <span className={cn("tabular-nums", v >= 50 ? "font-medium text-negative" : v >= 30 ? "text-warn" : "")}>{v}</span> : <>—</>;
    case "delta": // positive = you rank better than the competitor by N positions
      return isNum(v) && v !== 0 ? <span className={v > 0 ? "text-positive" : "text-negative"}>{v > 0 ? "▲" : "▼"} {Math.abs(v)}</span> : <span className="text-muted">—</span>;
    case "change": {
      // v = previous position; row.position = current. Lower position number is better.
      const cur = row.position;
      if (row.is_new === true) return <span className="text-positive">new</span>;
      if (!isNum(v) || !isNum(cur) || v === cur) return <span className="text-muted">—</span>;
      const d = v - cur;
      return <span className={d > 0 ? "text-positive" : "text-negative"}>{d > 0 ? "▲" : "▼"} {Math.abs(d)}</span>;
    }
    // a search keyword that opens the keyword detail page (/keyword?q=...)
    case "keyword": {
      const text = v == null || v === "" ? "" : String(v);
      return text ? <a href={keywordHref(text)} className="break-words font-medium underline-offset-2 hover:underline">{text}</a> : <>—</>;
    }
    // text that opens a page inside the app; the address is in the row's "<key>_href"
    // optional: "<key>_img" (thumbnail; null = placeholder), "<key>_desc" and "<key>_facts" (View full description)
    case "link": {
      const href = row[`${col.key}_href`];
      const text = v == null || v === "" ? "—" : String(v);
      const ext = row[`${col.key}_ext`] === true;
      const link = typeof href === "string" && href ? <a href={href} {...(ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="inline-block min-w-[16rem] max-w-[24rem] break-words font-medium underline-offset-2 hover:underline">{text}</a> : <span className="inline-block min-w-[16rem] break-words">{text}</span>;
      const hasImg = `${col.key}_img` in row, desc = row[`${col.key}_desc`], facts = row[`${col.key}_facts`];
      if (!hasImg && desc == null && facts == null) return link;
      return (
        <div className="flex min-w-[20rem] max-w-[30rem] items-start gap-3">
          {hasImg && <Thumb src={row[`${col.key}_img`]} alt="" className="h-12 w-[4.5rem] rounded-md" />}
          <div className="min-w-0">{link}<Details desc={desc} facts={facts} /></div>
        </div>
      );
    }
    // a short "Open" link to the address (the CSV still has the full address)
    case "open":
      return typeof v === "string" && /^https?:\/\//.test(v)
        ? <a href={v} target="_blank" rel="noopener noreferrer" title={v} className="whitespace-nowrap underline-offset-2 hover:underline">Open ↗</a> : <>—</>;
    case "url": {
      if (typeof v !== "string" || !v) return <>—</>;
      let label = v;
      try { const u = new URL(v); label = `${u.host}${u.pathname}${u.search}`; } catch { /* plain text */ }
      return /^https?:\/\//.test(v)
        ? <a href={v} target="_blank" rel="noopener noreferrer" title={v} className="break-all underline-offset-2 hover:underline">{label.length > 70 ? `${label.slice(0, 70)}…` : label}</a>
        : <span className="break-all">{v}</span>;
    }
    default: return <span className="break-words">{v == null || v === "" ? "—" : String(v)}</span>;
  }
}

const passes = (row: Row, p: Preset) => p.where.every((w) => {
  const v = row[w.key];
  if (w.op === "true") return v === true;
  if (w.op === "eq") return v === w.value;
  if (!isNum(v)) return false;
  return w.op === "lte" ? v <= Number(w.value) : v >= Number(w.value);
});

/**
 * Client-side table for stored research data: search, sort, filter presets, "show more" and CSV export.
 * Everything is already in the page, so none of this ever calls an API.
 */
export function ResearchTable({ title, rows, columns, searchKeys = [], presets = [], ranges = [], facets = [], initialSort, pageSize = 25, empty = "No data yet.", csvName, note, grid, defaultLayout = "table", source, sourceKind }: {
  title: string; source?: SourceProp; sourceKind?: SourceKind; rows: Row[]; columns: Col[]; searchKeys?: string[]; presets?: Preset[];
  /** numeric columns that get min / max inputs */
  ranges?: { key: string; label: string }[];
  /** text columns (intent, type...) that get a dropdown of the values present in the data */
  facets?: { key: string; label: string }[];
  initialSort?: { key: string; dir: "asc" | "desc" }; pageSize?: number; empty?: string; csvName?: string; note?: string;
  /** adds a Table / Grid toggle; a row's "<title>_table" (Fact[]) shows as a table on its card, "<title>_ext" opens its link in a new tab */
  grid?: GridConfig; defaultLayout?: "table" | "grid";
}) {
  const [layout, setLayout] = useState<"table" | "grid">(defaultLayout);
  const [q, setQ] = useState("");
  const [range, setRange] = useState<Record<string, { min: string; max: string }>>({});
  const [facet, setFacet] = useState<Record<string, string>>({});
  const [preset, setPreset] = useState<number>(-1);
  const [sort, setSort] = useState(initialSort ?? null);
  const [shown, setShown] = useState(pageSize);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = rows;
    if (preset >= 0) list = list.filter((r) => passes(r, presets[preset]));
    if (needle) list = list.filter((r) => searchKeys.some((k) => String(r[k] ?? "").toLowerCase().includes(needle)));
    for (const [key, { min, max }] of Object.entries(range)) {
      const lo = min.trim() === "" ? null : Number(min), hi = max.trim() === "" ? null : Number(max);
      if (lo === null && hi === null) continue;
      list = list.filter((r) => { const v = r[key]; return isNum(v) && (lo === null || Number.isNaN(lo) || v >= lo) && (hi === null || Number.isNaN(hi) || v <= hi); });
    }
    for (const [key, want] of Object.entries(facet)) if (want) list = list.filter((r) => String(r[key] ?? "") === want);
    if (sort) {
      const { key, dir } = sort, m = dir === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => {
        const x = a[key], y = b[key];
        if (x == null && y == null) return 0;
        if (x == null) return 1; // empty values always last
        if (y == null) return -1;
        return (isNum(x) && isNum(y) ? x - y : String(x).localeCompare(String(y))) * m;
      });
    }
    return list;
  }, [rows, q, range, facet, preset, sort, presets, searchKeys]);
  const facetValues = useMemo(() => Object.fromEntries(facets.map((f) => [f.key, [...new Set(rows.map((r) => r[f.key]).filter((v): v is string => typeof v === "string" && v !== ""))].sort()])), [rows, facets]);
  const filtered = q.trim() !== "" || Object.values(range).some((r) => r.min !== "" || r.max !== "") || Object.values(facet).some(Boolean) || preset >= 0;
  const reset = () => { setQ(""); setRange({}); setFacet({}); setPreset(-1); setShown(pageSize); };

  const exportCsv = () => {
    // toCsv defuses spreadsheet formulas (=, +, -, @) in untrusted text such as anchors and keywords
    const csv = toCsv(columns.map((c) => c.label), view.map((r) => columns.map((c) => { const v = r[c.key]; return Array.isArray(v) ? v.join(" ") : v; })));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${csvName ?? title.toLowerCase().replace(/\W+/g, "-")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="overflow-hidden rounded-[10px] border border-border bg-surface" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3 sm:px-5">
        <h2 className="text-[15px] font-semibold">{title} <span className="ml-1 text-[13px] font-normal tabular-nums text-muted">{nf.format(view.length)}{view.length !== rows.length ? ` of ${nf.format(rows.length)}` : ""}</span></h2>
        <div className="flex flex-wrap items-center gap-2">
          {searchKeys.length > 0 && (
            <input value={q} onChange={(e) => { setQ(e.target.value); setShown(pageSize); }} placeholder="Search…" aria-label={`Search ${title}`}
              className="h-8 w-44 rounded-md border border-border-strong bg-surface px-2.5 text-[13px] outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-accent" />
          )}
          {(ranges.length > 0 || facets.some((f) => (facetValues[f.key] ?? []).length > 1)) && rows.length > 0 && (
            <button onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors",
                filtersOpen || filtered ? "border-foreground/40 text-foreground" : "border-border-strong text-secondary hover:bg-surface-muted hover:text-foreground")}>
              <SlidersHorizontal className="size-3.5" aria-hidden /> Filters{filtered && <span className="size-1.5 rounded-full bg-accent" aria-label="active" />}
            </button>
          )}
          {grid && rows.length > 0 && (
            <div className="inline-flex h-8 overflow-hidden rounded-md border border-border-strong" role="group" aria-label="Layout">
              {([["table", Rows3, "Table"], ["grid", LayoutGrid, "Grid"]] as const).map(([k, Icon, l]) => (
                <button key={k} type="button" onClick={() => setLayout(k)} aria-pressed={layout === k}
                  className={cn("inline-flex items-center gap-1.5 px-2.5 text-[13px] font-medium", layout === k ? "bg-foreground text-surface" : "text-secondary hover:bg-surface-muted hover:text-foreground")}>
                  <Icon className="size-3.5" aria-hidden /> {l}
                </button>
              ))}
            </div>
          )}
          {rows.length > 0 && (
            <button onClick={exportCsv} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[13px] font-medium text-secondary hover:bg-surface-muted hover:text-foreground" title="Download the filtered rows as CSV">
              <Download className="size-3.5" aria-hidden /> CSV
            </button>
          )}
        </div>
      </div>
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-hairline px-4 py-2.5 sm:px-5" role="group" aria-label="Quick filters">
          {[{ label: "All", where: [] } as Preset, ...presets].map((p, i) => (
            <button key={p.label} onClick={() => { setPreset(i - 1); setShown(pageSize); }} aria-pressed={preset === i - 1}
              className={cn("h-7 rounded-md px-2.5 text-xs transition-colors", preset === i - 1 ? "bg-foreground font-medium text-surface" : "bg-surface-muted text-secondary hover:text-foreground")}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      {filtersOpen && (ranges.length > 0 || facets.length > 0) && rows.length > 0 && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-hairline bg-surface-sunken px-4 py-3 sm:px-5" role="group" aria-label="Custom filters">
          {ranges.map((f) => (
            <fieldset key={f.key} className="text-xs text-muted">
              <legend className="mb-0.5">{f.label}</legend>
              <span className="flex items-center gap-1">
                <input inputMode="decimal" aria-label={`${f.label} minimum`} placeholder="min" value={range[f.key]?.min ?? ""} onChange={(e) => { setRange({ ...range, [f.key]: { min: e.target.value, max: range[f.key]?.max ?? "" } }); setShown(pageSize); }}
                  className="w-16 rounded-md border border-border bg-surface px-1.5 py-1 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent" />
                <span aria-hidden>–</span>
                <input inputMode="decimal" aria-label={`${f.label} maximum`} placeholder="max" value={range[f.key]?.max ?? ""} onChange={(e) => { setRange({ ...range, [f.key]: { min: range[f.key]?.min ?? "", max: e.target.value } }); setShown(pageSize); }}
                  className="w-16 rounded-md border border-border bg-surface px-1.5 py-1 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent" />
              </span>
            </fieldset>
          ))}
          {facets.filter((f) => (facetValues[f.key] ?? []).length > 1).map((f) => (
            <label key={f.key} className="text-xs text-muted">{f.label}
              <select value={facet[f.key] ?? ""} onChange={(e) => { setFacet({ ...facet, [f.key]: e.target.value }); setShown(pageSize); }}
                className="mt-0.5 block rounded-md border border-border bg-surface px-1.5 py-1 text-xs capitalize text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <option value="">All</option>
                {facetValues[f.key].map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
          ))}
          {filtered && <button onClick={reset} className="pb-1.5 text-xs font-medium text-secondary underline underline-offset-2 hover:text-foreground">Clear filters</button>}
        </div>
      )}
      {rows.length === 0 ? <p className="px-5 py-10 text-center text-sm text-muted">{empty}</p> : view.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted">Nothing matches these filters. <button onClick={reset} className="font-medium text-foreground underline underline-offset-2">Clear filters</button></p>
      ) : (
        <>
          {grid && layout === "grid" ? (
            <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3 2xl:grid-cols-4">
              {view.slice(0, shown).map((r, i) => {
                const k = grid.title, href = r[`${k}_href`], text = String(r[k] ?? "—");
                const tab = r[`${k}_table`], newTab = r[`${k}_ext`] === true ? { target: "_blank", rel: "noopener noreferrer" } as const : {};
                const inline = Array.isArray(tab) ? (tab as Fact[]).filter((f) => f && f.value) : [];
                const meta = (grid.meta ?? []).map((m) => ({ col: columns.find((c) => c.key === m), v: r[m] })).filter((x) => x.col && x.v != null && x.v !== "" && x.v !== 0);
                return (
                  <article key={i} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface transition-shadow hover:shadow-md">
                    {typeof href === "string" && href
                      ? <a href={href} {...newTab} tabIndex={-1} aria-hidden><Thumb src={r[`${k}_img`]} alt="" className="aspect-[16/9] w-full border-0 border-b" /></a>
                      : <Thumb src={r[`${k}_img`]} alt="" className="aspect-[16/9] w-full border-0 border-b" />}
                    <div className="flex min-w-0 flex-1 flex-col p-3">
                      {typeof href === "string" && href
                        ? <a href={href} {...newTab} className="line-clamp-2 text-sm font-semibold leading-snug underline-offset-2 hover:underline" title={text}>{text}</a>
                        : <p className="line-clamp-2 text-sm font-semibold leading-snug">{text}</p>}
                      {inline.length > 0 && <FactsTable list={inline} className="mt-2 text-xs" />}
                      {grid.table && (
                        <table className="mt-2 w-full text-xs">
                          <tbody>
                            {grid.table.map((m) => columns.find((c) => c.key === m)).filter((c): c is Col => Boolean(c)).map((c) => (
                              <tr key={c.key} className="border-t border-hairline first:border-t-0">
                                <th scope="row" className="w-[45%] py-1 pr-2 text-left align-top font-medium text-muted">{c.label}</th>
                                <td className="py-1 align-top tabular-nums [overflow-wrap:anywhere]">{r[c.key] == null || r[c.key] === "" ? "—" : <Cell col={c} row={r} />}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {!grid.table && meta.length > 0 && (
                        <dl className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                          {meta.map(({ col, v }) => (
                            <div key={col!.key} className="max-w-full truncate rounded-md bg-surface-muted px-1.5 py-0.5 text-secondary" title={`${col!.label}: ${String(v)}`}>
                              <dt className="inline text-muted">{col!.label} </dt><dd className="inline font-medium">{col!.type === "int" && isNum(v) ? nf.format(v) : col!.type === "dec" && isNum(v) ? v.toFixed(1) : String(v)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      <Details desc={r[`${k}_desc`]} facts={r[`${k}_facts`]} />
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
          <div className="max-h-[36rem] overflow-auto">
            <table className="w-full min-w-[40rem] text-[13px]">
              <thead className="sticky top-0 z-10 bg-surface-sunken">
                <tr className="border-b border-hairline text-left text-xs text-muted">
                  {columns.map((c) => {
                    const right = ["int", "dec", "usd", "change", "spam", "delta"].includes(c.type ?? "");
                    const active = sort?.key === c.key;
                    return (
                      <th key={c.key} className={cn("whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", right && "text-right")} title={c.hint}
                        aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
                        <button onClick={() => setSort(active && sort!.dir === "desc" ? { key: c.key, dir: "asc" } : { key: c.key, dir: "desc" })}
                          className={cn("inline-flex items-center gap-1 hover:text-foreground", right && "flex-row-reverse", active && "text-foreground")}>
                          {c.label}{active && (sort!.dir === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {view.slice(0, shown).map((r, i) => (
                  <tr key={i} className="border-t border-hairline align-top first:border-t-0 hover:bg-surface-sunken">
                    {columns.map((c) => (
                      <td key={c.key} className={cn("px-3 py-2 first:min-w-44 first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", ["int", "dec", "usd", "change", "spam", "delta"].includes(c.type ?? "") && "text-right tabular-nums")}><Cell col={c} row={r} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {view.length > shown && (
            <div className="border-t border-hairline px-4 py-2.5 sm:px-5">
              <button onClick={() => setShown((n) => n + 100)} className="text-[13px] font-medium text-secondary hover:text-foreground">
                Show {Math.min(100, view.length - shown)} more <span className="font-normal text-muted">({nf.format(view.length - shown)} hidden)</span>
              </button>
            </div>
          )}
        </>
      )}
      {note && <p className="border-t border-hairline px-4 py-2.5 text-xs text-muted sm:px-5">{note}</p>}
      <SourceNote src={source} kind={sourceKind} className="mt-0 border-t border-hairline px-4 py-2 sm:px-5" />
    </section>
  );
}
