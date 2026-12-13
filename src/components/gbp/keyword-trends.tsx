"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Loader2, Search } from "lucide-react";
import { fetchKeywordVolumes } from "@/app/(dashboard)/business-profile/actions";
import { toCsv } from "@/lib/analytics/csv";
import { cn } from "@/lib/utils";

export type KeywordTrendRow = {
  keyword: string;
  /** per stored month, oldest first: exact count, or the "< N" threshold when Google withholds it; null = not reported */
  months: ({ v: number | null; thr: number | null } | null)[];
  inPrevious: boolean;
  volume: number | null;
  volumeTrend: number[];
  hasVolume: boolean;
};

type M = { v: number | null; thr: number | null } | null | undefined;
const nf = new Intl.NumberFormat("en-US");
const has = (m: M) => !!m && (m.v != null || m.thr != null);
const cell = (m: M) => (!m ? "—" : m.v != null ? nf.format(m.v) : m.thr != null ? `< ${nf.format(m.thr)}` : "—");
const val = (m: M) => (m ? m.v ?? m.thr ?? 0 : 0);
const monthLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const STEP = 100; // rows shown at first; "Load 100 more" / "Load 300 more" / "Load all" add the rest

type SortKey = "keyword" | "change" | "past" | "current" | "volume";
function sortValue(r: KeywordTrendRow, key: SortKey, cur: number, prev: number): number | string | null {
  const c = r.months[cur], p = r.months[prev];
  if (key === "keyword") return r.keyword;
  if (key === "past") return has(p) ? val(p) : null;
  if (key === "current") return has(c) ? val(c) : null;
  if (key === "volume") return r.volume;
  return c?.v != null && p?.v != null ? c.v - p.v : null;
}

/** Tiny line of one keyword's monthly values (thresholds drawn at their bound). */
function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <span className="text-xs text-faint">—</span>;
  const w = 72, h = 20, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="overflow-visible">
      <polyline points={pts} fill="none" stroke="var(--series)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** A month's value with the month it belongs to, as "212 /Nov 2026". */
function Insight({ m, month, strong }: { m: M; month: string | undefined; strong?: boolean }) {
  if (!has(m) || !month) return <span className="text-faint">—</span>;
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className={cn(strong ? "font-semibold text-foreground" : "text-secondary")}>{cell(m)}</span>
      <span className="ml-1 text-xs text-muted">/{monthLabel(month)}</span>
    </span>
  );
}

/**
 * Search impressions: the search keywords people used on Google Search and Maps when the profile showed up, month by
 * month (Google publishes a month's keywords early in the next). Pick any stored month to see it against the month
 * before, with every stored month as a trend line and Google search volume from DataForSEO beside it.
 */
export function KeywordTrends({ months, rows, canEdit, missing, estimate, volumeAvailable }: {
  months: string[]; rows: KeywordTrendRow[]; canEdit: boolean;
  /** keywords without a (fresh) search volume, and the estimated cost of fetching them */
  missing: string[]; estimate: number; volumeAvailable: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [monthIdx, setMonthIdx] = useState(months.length - 1);
  const [limit, setLimit] = useState(STEP);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "current", dir: -1 });
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cur = Math.min(Math.max(monthIdx, 0), months.length - 1), prev = cur - 1;

  // keywords Google reported for the chosen month, most impressions first (then last month's)
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => has(r.months[cur]) && (!needle || r.keyword.includes(needle)))
      .sort((a, b) => {
        const by = sortValue(a, sort.key, cur, prev), bx = sortValue(b, sort.key, cur, prev);
        const d = typeof by === "string" || typeof bx === "string" ? String(by).localeCompare(String(bx)) : (by ?? -Infinity) - (bx ?? -Infinity);
        return d * sort.dir || val(b.months[cur]) - val(a.months[cur]) || a.keyword.localeCompare(b.keyword);
      });
  }, [rows, q, cur, prev, sort]);
  const shown = list.slice(0, limit);
  const reset = () => setLimit(STEP);
  const sortBy = (key: SortKey) => { setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "keyword" ? 1 : -1 })); reset(); };
  const th = ({ k, children, className, title }: { k: SortKey; children: React.ReactNode; className?: string; title?: string }) => (
    <th className={cn("py-2.5 font-medium", className)} title={title} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-foreground">
        {children}{sort.key === k ? (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <ArrowUpDown className="size-3 opacity-50" />}
      </button>
    </th>
  );

  const fetchNow = () => start(async () => {
    const r = await fetchKeywordVolumes(missing);
    setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  });
  const exportCsv = () => {
    const m = months[cur], p = months[prev];
    const csv = toCsv(
      ["Month", "Search keyword", "Impressions", `Previous month (${p ? monthLabel(p) : "—"})`, "Change", "Search volume"],
      list.map((r) => {
        const c = r.months[cur], o = r.months[prev];
        return [monthLabel(m), r.keyword, cell(c), has(o) ? cell(o) : "", c?.v != null && o?.v != null ? c.v - o.v : "", r.volume ?? ""];
      }),
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `search-impressions-${m}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const moreBtn = "inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm font-medium text-secondary hover:bg-surface-muted";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => { setQ(e.target.value); reset(); }} placeholder="Search keywords…" aria-label="Search keywords"
            className="h-9 w-full rounded-lg border border-border bg-surface pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" />
        </label>
        <select value={cur} onChange={(e) => { setMonthIdx(Number(e.target.value)); reset(); }} aria-label="Month"
          className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {months.map((m, i) => ({ m, i })).reverse().map(({ m, i }) => <option key={m} value={i}>{monthLabel(m)}</option>)}
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {canEdit && volumeAvailable && missing.length > 0 && (
            <button type="button" onClick={fetchNow} disabled={pending}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-60">
              {pending && <Loader2 className="size-4 animate-spin" />} Get search volume for {missing.length} keyword{missing.length === 1 ? "" : "s"} (about ${estimate.toFixed(3)})
            </button>
          )}
          <button type="button" onClick={exportCsv} disabled={!list.length}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium text-accent hover:bg-accent-soft disabled:opacity-50">
            <Download className="size-4" />Export
          </button>
        </div>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={cn("mb-2 text-sm", msg.ok ? "text-positive" : "text-negative")}>{msg.text}</p>}

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[48rem] text-sm">
          <thead className="bg-surface-muted/60">
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-4 py-2.5 font-medium">Month</th>
              {th({ k: "keyword", className: "px-3", children: "Search keyword" })}
              {th({ k: "change", className: "px-3", title: `Every stored month up to ${months[cur] ? monthLabel(months[cur]) : ""}; sorts by the change from the month before`, children: "Trend" })}
              {th({ k: "past", className: "px-3", children: "Past insight" })}
              {th({ k: "current", className: "px-3", children: "Current insight" })}
              {th({ k: "volume", className: "px-4 text-right", title: "Average monthly Google searches (DataForSEO)", children: "Search volume" })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const c = r.months[cur], p = r.months[prev];
              const diff = c?.v != null && p?.v != null ? c.v - p.v : null;
              const upTo = r.months.slice(0, cur + 1);
              return (
                <tr key={r.keyword} className="border-t border-hairline hover:bg-surface-muted/40">
                  <td className="whitespace-nowrap px-4 py-2.5 text-secondary">{monthLabel(months[cur])}</td>
                  <td className="px-3 py-2.5">
                    <span className="break-words font-medium">{r.keyword}</span>
                    {prev >= 0 && !has(p) && <span className="ml-1.5 rounded bg-positive-soft px-1 py-0.5 text-[10px] font-medium text-positive">new</span>}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex items-center gap-2">
                      <Spark values={upTo.map(val)} label={`${r.keyword}: ${upTo.map((m, i) => `${monthLabel(months[i])} ${cell(m)}`).join(", ")}`} />
                      {diff != null && diff !== 0 && (
                        <span className={cn("inline-flex items-center text-xs font-medium tabular-nums", diff > 0 ? "text-positive" : "text-negative")}>
                          {diff > 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}{nf.format(Math.abs(diff))}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2.5"><Insight m={p} month={months[prev]} /></td>
                  <td className="px-3 py-2.5"><Insight m={c} month={months[cur]} strong /></td>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center justify-end gap-2 tabular-nums">
                      {r.volumeTrend.length > 1 && <Spark values={r.volumeTrend} label={`${r.keyword} search volume, last 12 months`} />}
                      {r.volume != null ? nf.format(r.volume) : r.hasVolume ? <span className="text-muted">no data</span> : <span className="text-faint">—</span>}
                    </span>
                  </td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">{q ? "No keyword matches this search." : "Google reported no keywords for this month."}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-secondary">
          {list.length ? <>Showing {nf.format(shown.length)} of {nf.format(list.length)} keywords</> : "No keywords"}
        </p>
        {shown.length < list.length && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setLimit((n) => n + 100)} className={moreBtn}>Load 100 more</button>
            {list.length - shown.length > 100 && <button type="button" onClick={() => setLimit((n) => n + 300)} className={moreBtn}>Load 300 more</button>}
            <button type="button" onClick={() => setLimit(list.length)} className={moreBtn}>Load all ({nf.format(list.length)})</button>
          </div>
        )}
      </div>

      <p className="mt-3 text-xs text-muted">
        Impressions per keyword come from Google Business Profile: the number of unique people who searched the keyword and saw the profile that month
        (“&lt; N” = a low count Google gives only as a threshold). Google publishes each month&apos;s keywords early in the next month.
        Search volume is Google&apos;s average monthly searches from DataForSEO{volumeAvailable ? ", refreshed at most every 30 days" : " (not configured)"}.
      </p>
    </div>
  );
}
