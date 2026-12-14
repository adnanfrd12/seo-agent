"use client";

import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { Info } from "./info";

/**
 * The one table of the module (brief section 7): search across every row, sort on any column header, column picker,
 * CSV of the rows as filtered, "Show all", first column frozen with a visible scrollbar and scroll buttons, a row
 * detail opened by the arrow, and optional checkboxes with a selection bar. Rows stay compact (about 36px).
 */
export interface Column<T> {
  key: string;
  label: string;
  info?: string;
  /** numbers align right */
  num?: boolean;
  /** value used for sorting, searching and CSV */
  value: (r: T) => string | number | null | undefined;
  /** rendered cell (defaults to the value) */
  cell?: (r: T) => ReactNode;
  /** hidden until picked in Columns */
  hidden?: boolean;
  /** never hideable (the first column) */
  fixed?: boolean;
  /** ascending first instead of descending (positions, names) */
  asc?: boolean;
}

export function DataTable<T>({
  rows, columns, rowKey, title, info, helper, actions, pageSize = 15, defaultSort, detail, selectable, selectionBar,
  searchPlaceholder = "Search", csvName = "table", frozen = true, empty = "Nothing here yet.", searchable = true,
}: {
  rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string;
  title?: ReactNode; info?: string; helper?: ReactNode; actions?: ReactNode;
  pageSize?: number; defaultSort?: { key: string; dir: "asc" | "desc" };
  detail?: (r: T) => ReactNode;
  selectable?: boolean; selectionBar?: (picked: T[], clear: () => void) => ReactNode;
  searchPlaceholder?: string; csvName?: string; frozen?: boolean; empty?: ReactNode; searchable?: boolean;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(defaultSort ?? null);
  const [shown, setShown] = useState(pageSize);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [visible, setVisible] = useState<Set<string>>(() => new Set(columns.filter((c) => !c.hidden).map((c) => c.key)));
  const [picker, setPicker] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const cols = columns.filter((c) => visible.has(c.key) || c.fixed);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = needle ? rows.filter((r) => columns.some((c) => String(c.value(r) ?? "").toLowerCase().includes(needle))) : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        const m = sort.dir === "asc" ? 1 : -1;
        out = [...out].sort((a, b) => {
          const x = col.value(a), y = col.value(b);
          if (x == null || x === "") return 1;
          if (y == null || y === "") return -1;
          return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * m;
        });
      }
    }
    return out;
  }, [rows, columns, q, sort]);
  const page = filtered.slice(0, shown);
  const pickedRows = rows.filter((r) => picked.has(rowKey(r)));

  const toggleSort = (c: Column<T>) => setSort((s) => s?.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: c.asc ? "asc" : "desc" });
  const csv = () => {
    const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = [cols.map((c) => esc(c.label)).join(","), ...filtered.map((r) => cols.map((c) => esc(c.value(r))).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = `${csvName}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  const nudge = (dx: number) => scroller.current?.scrollBy({ left: dx, behavior: "smooth" });
  const span = cols.length + (selectable ? 1 : 0);

  return (
    <div className="aiv-card flush">
      {title && <div className="aiv-ct">{title}{info && <Info term={info} />}{actions && <span className="sp">{actions}</span>}</div>}
      {helper && <div className="aiv-cs">{helper}</div>}
      <div className="aiv-tb">
        {searchable && (
          <label style={{ position: "relative", display: "inline-flex" }}>
            <Search className="size-3.5" style={{ position: "absolute", left: 9, top: 10, color: "var(--a-faint)" }} aria-hidden />
            <input className="aiv-in" style={{ paddingLeft: 28 }} type="search" placeholder={searchPlaceholder} aria-label={searchPlaceholder}
              value={q} onChange={(e) => { setQ(e.target.value); setShown(pageSize); }} />
          </label>
        )}
        {!title && actions}
        <span className="sp">
          <span className="tnum">{filtered.length.toLocaleString("en-US")} {filtered.length === 1 ? "row" : "rows"}</span>
          <span style={{ position: "relative" }}>
            <button type="button" className="aiv-btn sm" aria-expanded={picker} onClick={() => setPicker((p) => !p)}>Columns</button>
            {picker && (
              <div className="aiv-card" style={{ position: "absolute", right: 0, top: 34, zIndex: 20, padding: 12, minWidth: 200, display: "grid", gap: 6, boxShadow: "0 6px 20px #0002" }}>
                {columns.filter((c) => !c.fixed).map((c) => (
                  <label key={c.key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5, color: "var(--a-ink)" }}>
                    <input type="checkbox" className="aiv-cb" checked={visible.has(c.key)}
                      onChange={() => setVisible((v) => { const n = new Set(v); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })} />
                    {c.label}
                  </label>
                ))}
              </div>
            )}
          </span>
          <button type="button" className="aiv-btn sm" onClick={csv}><Download className="size-3.5" aria-hidden />CSV</button>
          <button type="button" className="aiv-btn sm" aria-label="Scroll left" onClick={() => nudge(-320)}><ChevronLeft className="size-3.5" /></button>
          <button type="button" className="aiv-btn sm" aria-label="Scroll right" onClick={() => nudge(320)}><ChevronRight className="size-3.5" /></button>
        </span>
      </div>
      {selectable && pickedRows.length > 0 && selectionBar && (
        <div className="aiv-tb" style={{ background: "var(--series-soft)" }}>{selectionBar(pickedRows, () => setPicked(new Set()))}</div>
      )}
      <div className="aiv-sc" ref={scroller}>
        <table className={[frozen && "aiv-fz", frozen && selectable && "sel"].filter(Boolean).join(" ") || undefined}>
          <thead>
            <tr>
              {selectable && (
                <th style={{ width: 32 }}>
                  <input type="checkbox" className="aiv-cb" aria-label="Select all rows on this page"
                    checked={page.length > 0 && page.every((r) => picked.has(rowKey(r)))}
                    onChange={(e) => setPicked((p) => { const n = new Set(p); page.forEach((r) => e.target.checked ? n.add(rowKey(r)) : n.delete(rowKey(r))); return n; })} />
                </th>
              )}
              {cols.map((c) => (
                <th key={c.key} className={c.num ? "n" : undefined} aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                  onClick={() => toggleSort(c)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleSort(c); } }}>
                  {c.label}{c.info && <Info term={c.info} />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.length === 0 && <tr><td colSpan={span} className="mute" style={{ padding: 20 }}>{q ? "No rows match the search." : empty}</td></tr>}
            {page.map((r) => {
              const k = rowKey(r);
              const isOpen = open.has(k);
              const flip = () => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
              return (
                <Fragment key={k}>
                  <tr className={picked.has(k) ? "pick" : undefined} data-open={detail ? String(isOpen) : undefined}
                    onClick={detail ? (e) => { if (!(e.target as Element).closest("a,button,input,select,label")) flip(); } : undefined}>
                    {selectable && (
                      <td><input type="checkbox" className="aiv-cb" aria-label="Select row" checked={picked.has(k)}
                        onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; })} /></td>
                    )}
                    {cols.map((c, i) => (
                      <td key={c.key} className={c.num ? "n" : undefined}>
                        {i === 0 && detail
                          ? <span className="pt" role="button" tabIndex={0} aria-expanded={isOpen}
                              onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); flip(); } }}>{c.cell ? c.cell(r) : (c.value(r) ?? "—")}</span>
                          : c.cell ? c.cell(r) : (c.value(r) ?? <span className="na">—</span>)}
                      </td>
                    ))}
                  </tr>
                  {detail && isOpen && <tr className="dt"><td colSpan={span}><div className="aiv-dtw">{detail(r)}</div></td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {filtered.length > pageSize && (
        <div className="aiv-more" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span>Showing {page.length.toLocaleString("en-US")} of {filtered.length.toLocaleString("en-US")}</span>
          {shown < filtered.length && <button type="button" className="aiv-btn sm" onClick={() => setShown((s) => s + 100)}>Show 100 more</button>}
          {shown < filtered.length && <button type="button" className="aiv-btn sm" onClick={() => setShown(filtered.length)}>Show all</button>}
          {shown > pageSize && <button type="button" className="aiv-btn sm" onClick={() => setShown(pageSize)}>Show fewer</button>}
        </div>
      )}
    </div>
  );
}
