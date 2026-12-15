"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { refreshTrendingAction } from "@/app/(dashboard)/organic-rank-tracker/rec-actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { OInfo } from "./oinfo";
import { TrackerPicker } from "./tracker-picker";
import "./ort.css";

export interface TrendRow { kind: "site" | "market"; keyword: string; source: string; growth: number | null; impressions: number | null; clicks: number | null; position: number | null; volume: number | null; topic: string | null }
const growth = (g: number | null, market: boolean) => (g == null ? <b className="ort-up">New</b> : market && g > 5000 ? <b className="ort-up">Breakout</b> : <b className="ort-up">+{Math.round(g).toLocaleString("en-US")}%</b>);
const SRC: Record<string, string> = { gsc: "Search Console", bing: "Bing Webmaster", google_trends: "Google Trends" };

export function TrendingView({ trackerId, rows, mine, canEdit, needs }: { trackerId: string; rows: TrendRow[]; mine: string[]; canEdit: boolean; needs: string | null }) {
  const router = useRouter(), toast = useToast();
  const [busy, start] = useTransition();
  const [picked, setPicked] = useState<string[] | null>(null);
  const have = useMemo(() => new Set(mine), [mine]);
  const site = rows.filter((r) => r.kind === "site"), market = rows.filter((r) => r.kind === "market");
  const refresh = () => start(async () => { const r = await refreshTrendingAction(trackerId); toast(r.ok ? r.message : r.error); if (r.ok) setTimeout(() => router.refresh(), 20000); });
  const table = (list: TrendRow[], isMarket: boolean) => (
    <div className="ort-scroll"><table>
      <thead><tr><th>Search</th>{isMarket ? <><th className="n">Growth<OInfo metric="trend" /></th><th className="n">Searches a month<OInfo metric="vol" /></th><th>Rising under</th></> : <><th>Source</th><th className="n">Growth<OInfo metric="growth" /></th><th className="n">Impressions (28 days)</th><th className="n">Clicks</th><th className="n">Position</th></>}<th>&nbsp;</th></tr></thead>
      <tbody>{list.map((r) => (
        <tr key={`${r.source}:${r.keyword}`}>
          <td>{r.keyword}</td>
          {isMarket ? <><td className="n">{growth(r.growth, true)}</td><td className="n">{r.volume != null ? <span title="Source: DataForSEO">{r.volume.toLocaleString("en-US")}</span> : <span className="mute">-</span>}</td><td>{r.topic}</td></>
            : <><td>{SRC[r.source]}</td><td className="n">{growth(r.growth, false)}</td><td className="n">{r.impressions?.toLocaleString("en-US") ?? "-"}</td><td className="n">{r.clicks?.toLocaleString("en-US") ?? "-"}</td><td className="n">{r.position != null ? r.position.toFixed(1) : "-"}</td></>}
          <td>{have.has(r.keyword) ? <span className="mute">In your list</span> : canEdit ? <button type="button" className="aiv-btn sm" onClick={() => setPicked([r.keyword])}>Add to tracker</button> : null}</td>
        </tr>))}
      </tbody></table></div>);
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Rising for your site <span className="aiv-tg ok">Free</span></div>
        <div className="aiv-cs" style={{ padding: "0 16px" }}>Searches with at least 20 impressions in the last 28 days and at least 30% more than the 28 days before. From your connected Search Console and Bing Webmaster.</div>
        {needs ? <div className="aiv-state"><b>Not connected</b><span>{needs}</span></div> : !site.length ? <div className="aiv-state"><b>Nothing rising yet</b><span>It is worked out after each daily import.</span></div> : table(site, false)}
      </div>
      <div className="aiv-card flush">
        <div className="aiv-ct" style={{ padding: "12px 16px 0" }}>Rising in your market <span className="aiv-tg">Paid</span>
          <span className="sp">{canEdit && <button type="button" className="aiv-btn sm" disabled={busy} onClick={refresh}>Refresh now <small>about {usd(0.19)}</small></button>}</span></div>
        <div className="aiv-cs" style={{ padding: "0 16px" }}>From Google Trends through DataForSEO, weekly. Growth is relative, not a count: the Searches a month column tells you whether a rising search is big enough to matter.</div>
        {!market.length ? <div className="aiv-state"><b>Nothing here yet</b><span>It is fetched once a week, or click Refresh now.</span></div> : table(market, true)}
      </div>
      {picked && <TrackerPicker open onClose={() => setPicked(null)} words={picked} origin="trending" onDone={() => router.refresh()} />}
    </div>
  );
}
