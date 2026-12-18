"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { setCompetitorsAction } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { StatCards } from "@/components/aiv/stat-cards";
import { useToast } from "@/components/aiv/dialog";
import { GreenNote, Section } from "@/components/aiv/ui";
import { JumpRow } from "@/components/aiv/jump-row";
import { usd } from "@/lib/aiv/engines";
import type { KwRow } from "@/lib/ort/data";
import { changeOf } from "@/lib/ort/format";
import type { Rates } from "@/lib/ort/prices";
import { KwTable, type TableTracker } from "./kw-table";
import { RunBox, type RunTracker } from "./run-box";
import { ShareButton } from "./share";

type Src = "all" | "self" | "gsc" | "bing";
type Card = "all" | "up" | "down" | "top3" | "top10" | "none";
const Lbl = { all: "All sources", self: "Self-tracked", gsc: "Search Console", bing: "Bing Webmaster" } as const;

/** The tracker page (brief 8.1): header, compare and source chips, the six stat cards, the keyword list and the sections under it. */
export function TrackerView({ name, domain, meta, rows, t, run, rates, estimate, extras, share, canEdit, competitorsOn, recCount, rec }: {
  name: string; domain: string; meta: string; rows: KwRow[]; t: TableTracker; run: RunTracker | null; rates: Rates; estimate: { perKeyword: number; volumeCall: number; runTotal: number };
  extras: { recommendations?: ReactNode; trending?: ReactNode; competitors?: ReactNode; serp?: ReactNode }; share: { active: boolean; url: string | null } | null; canEdit: boolean; competitorsOn: boolean; recCount: number; rec?: Record<string, string>;
}) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams(), toast = useToast();
  const [busy, start] = useTransition();
  const [picked, setPicked] = useState<Exclude<Src, "all">[]>([]);
  const src: Src = picked.length === 1 ? picked[0] : "all"; // one source decides which position a row shows; a mix shows the default
  const [card, setCard] = useState<Card>("all");
  const [runOpen, setRunOpen] = useState(false);

  const inSrc = (r: KwRow) => !picked.length || (picked.includes("self") && r.selfTracked) || (picked.includes("gsc") && r.gsc) || (picked.includes("bing") && r.bing);
  const posOf = (r: KwRow) => (src === "gsc" ? r.gscPos : src === "bing" ? r.bingPos : r.series[0]?.pos ?? r.gscPos ?? r.bingPos ?? null);
  const oldOf = (r: KwRow) => (src === "gsc" ? r.gscOld : src === "bing" ? r.bingOld : r.series[0]?.old ?? (r.series[0]?.pos == null ? r.gscOld ?? r.bingOld : null) ?? null);
  const imported = (r: KwRow) => src === "gsc" || src === "bing" || (!r.series[0]?.pos && r.gscPos != null);
  const chg = (r: KwRow) => changeOf(posOf(r), oldOf(r), imported(r));
  const scoped = useMemo(() => rows.filter(inSrc), [rows, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = scoped.filter((r) => chg(r).kind === "up"), down = scoped.filter((r) => chg(r).kind === "down");
  const top3 = scoped.filter((r) => { const p = posOf(r); return p != null && p <= 3; });
  const top10 = scoped.filter((r) => { const p = posOf(r); return p != null && p <= 10; });
  const none = scoped.filter((r) => posOf(r) == null);
  const clicks = scoped.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const prevClicks = scoped.reduce((s, r) => s + (r.prevClicks ?? 0), 0);
  const latestGsc = useMemo(() => {
    const d = rows.reduce<string | null>((m, r) => (r.gscLatest && (!m || r.gscLatest > m) ? r.gscLatest : m), null);
    const m = d ? /^(\d{4})-(\d{2})-(\d{2})/.exec(d) : null;
    return m ? `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
  }, [rows]);
  const filtered = card === "up" ? up : card === "down" ? down : card === "top3" ? top3 : card === "top10" ? top10 : card === "none" ? none : scoped;
  const sixth = t.gscOn && src !== "self" && src !== "bing"
    ? { key: "clicks", label: "Clicks from search", info: "clicks28", value: clicks.toLocaleString("en-US"), helper: prevClicks ? `${clicks >= prevClicks ? "Up" : "Down"} ${Math.abs(Math.round(((clicks - prevClicks) / prevClicks) * 100))}% on the 28 days before` : "Last 28 days, Search Console", source: "Google Search Console", color: "var(--a-c6, #ec4899)" }
    : { key: "none", label: "Not ranking", info: "notrank", value: none.length.toLocaleString("en-US"), helper: "Not found in the results that were read", source: "Organic Rank Tracker", color: "var(--a-c6, #ec4899)" };
  const toggle = (k: Card) => setCard((c) => (c === k ? "all" : k));

  const setCompare = (d: number) => { const q = new URLSearchParams(sp.toString()); q.set("compare", String(d)); router.replace(`${path}?${q}`, { scroll: false }); };
  const switchComp = (on: boolean) => start(async () => { const r = await setCompetitorsAction(t.id, on); toast(r.ok ? r.message : r.error); if (r.ok) router.refresh(); });
  const sections = [{ id: "keywords", label: "Keywords", count: rows.length }, { id: "recommendations", label: "Recommendations", count: recCount }, { id: "serp", label: "Google results page" }, { id: "trending", label: "Trending searches" }, ...(competitorsOn ? [{ id: "competitors", label: "Competitors" }] : [])];

  return (
    <>
      <div className="aiv-rh">
        <div><h1>{name}</h1><div className="aiv-meta">{domain} · {meta}</div></div>
        <div className="aiv-flt" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5 }}>Compare with
            <select className="aiv-in" value={t.compare} onChange={(e) => setCompare(Number(e.target.value))} aria-label="Compare with">
              <option value={1}>Yesterday</option><option value={7}>Last week</option><option value={30}>Last month</option>
            </select></label>
          {canEdit && <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5 }}><input type="checkbox" className="aiv-cb" checked={competitorsOn} disabled={busy} onChange={(e) => switchComp(e.target.checked)} />Competitors</label>}
          {canEdit && t.selfOn && run && <button type="button" className="aiv-btn pri" onClick={() => setRunOpen(true)} disabled={!run.keywords}>Run tracker <small>{usd(estimate.runTotal)}</small></button>}
          {canEdit && <Link className="aiv-btn" href={`/organic-rank-tracker/${t.id}/edit`}>Edit</Link>}
          {canEdit && share && <ShareButton trackerId={t.id} active={share.active} url={share.url} />}
        </div>
      </div>
      <div className="ort-chips" style={{ margin: "10px 0" }} role="group" aria-label="Source">
        {(() => {
          const all = ["self", ...(t.gscOn ? ["gsc"] : []), ...(t.bingOn ? ["bing"] : [])] as Exclude<Src, "all">[];
          const dot = { self: "#4f46e5", gsc: "#0ea5e9", bing: "#0d9488" } as const;
          const count = (k: Exclude<Src, "all">) => rows.filter((r) => (k === "self" ? r.selfTracked : k === "gsc" ? r.gsc : r.bing)).length;
          const toggleSrc = (k: Exclude<Src, "all">) => { const next = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]; setPicked(next.length === all.length ? [] : next); setCard("all"); };
          return <>
            <button type="button" className="aiv-chip" aria-pressed={!picked.length} onClick={() => { setPicked([]); setCard("all"); }}>{Lbl.all} <small>{rows.length.toLocaleString("en-US")}</small></button>
            {all.map((k) => <button key={k} type="button" className="aiv-chip" aria-pressed={picked.includes(k)} onClick={() => toggleSrc(k)}><i aria-hidden style={{ display: "inline-block", width: 8, height: 8, borderRadius: 8, background: dot[k], marginRight: 6 }} />{Lbl[k]} <small>{count(k).toLocaleString("en-US")}</small></button>)}
          </>;
        })()}
      </div>
      <StatCards perRow={6} selected={card === "all" ? undefined : card} onSelect={(k) => toggle(k as Card)} items={[
        { key: "all", label: "Keywords", info: "kwcount", value: scoped.filter((r) => !r.paused).length.toLocaleString("en-US"), helper: card === "all" ? "Click a card to filter the list" : "Click again to show all", source: "Organic Rank Tracker", color: "var(--a-c1, #4f46e5)" },
        { key: "up", label: "Going up", info: "mup", value: up.length.toLocaleString("en-US"), helper: `Compared with ${t.compare === 1 ? "yesterday" : `${t.compare} days ago`}`, source: "Organic Rank Tracker", color: "#0a8f4e" },
        { key: "down", label: "Going down", info: "mdown", value: down.length.toLocaleString("en-US"), helper: `Compared with ${t.compare === 1 ? "yesterday" : `${t.compare} days ago`}`, source: "Organic Rank Tracker", color: "#c62828" },
        { key: "top3", label: "In top 3", info: "top3", value: top3.length.toLocaleString("en-US"), helper: "Ranking 1, 2 or 3", source: "Organic Rank Tracker", color: "var(--a-c4, #f59e0b)" },
        { key: "top10", label: "In top 10", info: "top10", value: top10.length.toLocaleString("en-US"), helper: "On the first page", source: "Organic Rank Tracker", color: "var(--a-c5, #0ea5e9)" },
        sixth,
      ]} />
      <JumpRow sections={sections} />
      <Section id="keywords" title="Keywords" desc="These are your keywords and these are their rankings.">
        {(!picked.length || picked.includes("gsc") || picked.includes("bing")) && (t.gscOn || t.bingOn) && (
          <GreenNote headline="Two kinds of position in one list">
            <span>A self-tracked position is one exact search from one place on a known day. A Search Console or Bing position is an average over everyone who searched in 7 days, so it has a decimal. The Source column says which one each row shows, and the two are never blended.{latestGsc ? ` Latest Search Console day: ${latestGsc}.` : ""}</span>
          </GreenNote>
        )}
        {card !== "all" && <p className="aiv-hp" style={{ margin: "0 0 8px" }}>Showing {filtered.length} keyword{filtered.length === 1 ? "" : "s"}. <button type="button" className="aiv-lk" onClick={() => setCard("all")}>Show all</button></p>}
        <KwTable rows={filtered} t={t} estimate={estimate} rec={rec} />
      </Section>
      <Section id="recommendations" title="Recommendations" desc="What to change to rank higher, ordered by what is worth most.">{extras.recommendations}</Section>
      <Section id="serp" title="Google results page" desc="Who ranks in the top 10 for your keywords, and what else Google shows on those searches. Free: read from pages already paid for.">{extras.serp}</Section>
      <Section id="trending" title="Trending searches" desc="Searches that are starting to rise for your site and your market.">{extras.trending}</Section>
      {competitorsOn && <Section id="competitors" title="Competitors" desc="Who ranks next to you for the same keywords. Free: read from pages already paid for.">{extras.competitors}</Section>}
      {run && <RunBox key={String(runOpen)} tracker={run} rates={rates} open={runOpen} onClose={() => setRunOpen(false)} />}
    </>
  );
}
