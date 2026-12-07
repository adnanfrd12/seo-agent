"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, MapPin, Plus, Search, Sparkles, Star } from "lucide-react";
import { analyseKeywords, findCompetitors, saveChosen } from "@/app/(dashboard)/competitors/setup/actions";
import { runCompetitorsNow } from "@/app/(dashboard)/research-actions";
import type { Candidate, SetupState } from "@/lib/competitors/setup";
import { cn } from "@/lib/utils";

const btn = "inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-60";
const btn2 = "inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-surface-muted disabled:opacity-60";
const field = "min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent";
const card = "rounded-[10px] border border-border bg-surface p-4";
const fmt = (n: number | null | undefined) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
const usd = (n: number) => `$${n.toFixed(2)}`;
const bare = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");

export interface SetupEstimates { claude: number; perKeyword: number; discoveryBase: number; loadBase: number; loadPer: number; maxKeywords: number; maxPicks: number }

function Step({ n, title, done, children, sub }: { n: number; title: string; done?: boolean; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className={card} aria-label={title}>
      <div className="mb-3 flex items-start gap-3">
        <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold", done ? "bg-positive text-white" : "bg-accent-soft text-accent")}>{done ? <Check className="size-4" /> : n}</span>
        <div className="min-w-0"><h2 className="text-sm font-semibold">{title}</h2>{sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}</div>
      </div>
      {children}
    </section>
  );
}

export function SetupWizard({ canEdit, initial, current, domain, est }: { canEdit: boolean; initial: SetupState | null; current: string[]; domain: string; est: SetupEstimates }) {
  const router = useRouter();
  const [state, setState] = useState<SetupState | null>(initial);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [kwSel, setKwSel] = useState<Set<string>>(() => new Set((initial?.keywords ?? []).filter((k) => k.picked).map((k) => k.keyword)));
  const [showAllKw, setShowAllKw] = useState(false);
  const [kwDraft, setKwDraft] = useState("");
  const [extra, setExtra] = useState<Candidate[]>([]);
  const [pick, setPick] = useState<Set<string>>(() => new Set(current.length ? current : (initial?.candidates ?? []).filter((c) => c.star).map((c) => c.domain)));
  const [domDraft, setDomDraft] = useState("");
  const [saved, setSaved] = useState(false);

  const go = (label: string, fn: () => Promise<{ ok: true; message: string; state?: SetupState } | { ok: false; error: string }>, after?: (s: SetupState) => void, onOk?: () => void) => {
    setBusy(label); setMsg(null);
    start(async () => {
      const r = await fn();
      setBusy(null);
      setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
      if (r.ok && r.state) { setState(r.state); after?.(r.state); }
      if (r.ok) { onOk?.(); router.refresh(); }
    });
  };

  const keywords = state?.keywords ?? [];
  const shownKw = showAllKw ? keywords : keywords.filter((k) => k.picked || kwSel.has(k.keyword)).concat(keywords.filter((k) => !k.picked && !kwSel.has(k.keyword)).slice(0, 10));
  const toggleKw = (k: string) => { const s = new Set(kwSel); if (s.has(k)) s.delete(k); else if (s.size < est.maxKeywords) s.add(k); setKwSel(s); };
  const addKw = () => {
    const k = kwDraft.trim().toLowerCase().replace(/\s+/g, " ");
    if (k.length < 2 || kwSel.size >= est.maxKeywords) return;
    if (state && !state.keywords.some((x) => x.keyword === k)) setState({ ...state, keywords: [{ keyword: k, sources: ["Added by you"], impressions: null, clicks: null, position: null, picked: true, reason: null }, ...state.keywords] });
    setKwSel(new Set([...kwSel, k])); setKwDraft("");
  };

  const candidates = useMemo(() => [...(state?.candidates ?? []), ...extra.filter((e) => !(state?.candidates ?? []).some((c) => c.domain === e.domain))], [state, extra]);
  const togglePick = (d: string) => { const s = new Set(pick); if (s.has(d)) s.delete(d); else if (s.size < est.maxPicks) s.add(d); setPick(s); };
  const addDomain = () => {
    const d = bare(domDraft);
    if (d.length < 4 || !d.includes(".") || d === domain) { setMsg({ ok: false, text: "Type a website, like competitor.com." }); return; }
    if (!candidates.some((c) => c.domain === d)) setExtra([...extra, { domain: d, name: null, keywords: 0, top3: 0, top10: 0, avgPosition: null, best: null, pack: 0, rating: null, reviews: null, traffic: null, rankingKeywords: null, sample: [], kind: "added by you", competitor: true, rank: null, star: false, reason: "Added by you. Its data loads after you save.", manual: true }]);
    if (pick.size < est.maxPicks) setPick(new Set([...pick, d]));
    setDomDraft(""); setMsg(null);
  };

  const discoveryCost = est.discoveryBase + kwSel.size * est.perKeyword;
  const loadCost = est.loadBase + pick.size * est.loadPer;
  const picked = [...pick];
  const stars = candidates.filter((c) => c.star);

  return (
    <div className="space-y-5">
      {current.length > 0 && (
        <div className="rounded-[10px] border border-border bg-surface-muted px-4 py-3 text-sm">
          <span className="font-medium">Tracking now:</span> {current.join(", ")}. Run the steps again to review them, or change them in the last step.
        </div>
      )}
      {!canEdit && <p className="rounded-[10px] border border-border bg-surface px-4 py-3 text-sm text-muted">Only organization owners and admins can set up competitors.</p>}

      <Step n={1} title="Your business keywords" done={Boolean(state?.keywordsAt)} sub={<>We collect the searches you already have data for (Search Console, Business Profile, Rank Tracking, GMB Rank Tracker and geogrids). The AI keeps the ones a customer would type to find what you sell, and leaves out your brand name and unrelated searches.</>}>
        {state?.business.summary && <p className="mb-3 rounded-lg bg-accent-soft px-3 py-2 text-sm"><Sparkles className="mr-1.5 inline size-4 text-accent" />{state.business.summary}</p>}
        {keywords.length > 0 && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm">
                <thead><tr className="text-left text-xs text-muted">{["", "Keyword", "Found in", "Impressions (90 days)", "Your position", "Why"].map((h, i) => <th key={i} className={cn("px-2 py-2 font-medium", (i === 3 || i === 4) && "text-right")}>{h}</th>)}</tr></thead>
                <tbody>
                  {shownKw.map((k) => (
                    <tr key={k.keyword} className={cn("border-t border-border", !kwSel.has(k.keyword) && "text-muted")}>
                      <td className="px-2 py-1.5"><input type="checkbox" className="accent-[var(--accent)]" checked={kwSel.has(k.keyword)} disabled={!canEdit} onChange={() => toggleKw(k.keyword)} aria-label={`Use ${k.keyword}`} /></td>
                      <td className="px-2 py-1.5 font-medium">{k.keyword}</td>
                      <td className="px-2 py-1.5"><span className="flex flex-wrap gap-1">{k.sources.map((s) => <span key={s} className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] text-secondary">{s}</span>)}</span></td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{fmt(k.impressions)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{k.position ?? "–"}</td>
                      <td className="px-2 py-1.5 text-xs text-secondary">{k.reason ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span>{kwSel.size} of {est.maxKeywords} chosen</span>
              {keywords.length > shownKw.length && <button type="button" className="underline hover:text-foreground" onClick={() => setShowAllKw(true)}>Show all {keywords.length}</button>}
              {showAllKw && <button type="button" className="underline hover:text-foreground" onClick={() => setShowAllKw(false)}>Show fewer</button>}
            </div>
            {canEdit && (
              <div className="mt-3 flex max-w-md gap-2">
                <input className={field} value={kwDraft} onChange={(e) => setKwDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addKw(); } }} placeholder="Add a keyword" aria-label="Add a keyword" />
                <button type="button" className={btn2} onClick={addKw} disabled={kwDraft.trim().length < 2 || kwSel.size >= est.maxKeywords}><Plus className="size-4" />Add</button>
              </div>
            )}
          </>
        )}
        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className={state?.keywordsAt ? btn2 : btn} disabled={pending} onClick={() => go("keywords", analyseKeywords, (s) => setKwSel(new Set(s.keywords.filter((k) => k.picked).map((k) => k.keyword))))}>
              {busy === "keywords" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {state?.keywordsAt ? "Analyse again" : "Analyse my keywords"} <span className="opacity-80">(up to {usd(est.claude)})</span>
            </button>
            {busy === "keywords" && <span className="text-xs text-muted">Reading your keywords. This takes about a minute.</span>}
          </div>
        )}
      </Step>

      <Step n={2} title="Who ranks for these keywords" done={Boolean(state?.candidatesAt)} sub={<>We search Google for each chosen keyword{state?.location ? <> in <b>{state.location}</b></> : " where your business is"} and note every website in the top 20 and every business in the map pack.</>}>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={state?.candidatesAt ? btn2 : btn} disabled={pending || !state?.keywordsAt || kwSel.size === 0} onClick={() => go("discover", () => findCompetitors([...kwSel]), (s) => { if (!current.length) setPick(new Set(s.candidates.filter((c) => c.star).map((c) => c.domain))); })}>
              {busy === "discover" ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              {state?.candidatesAt ? "Search again" : "Find who ranks"} for {kwSel.size} keyword{kwSel.size === 1 ? "" : "s"} <span className="opacity-80">(≈{usd(discoveryCost)})</span>
            </button>
            {busy === "discover" && <span className="text-xs text-muted">Searching Google and asking the AI. This takes 1–2 minutes.</span>}
            {!state?.keywordsAt && <span className="text-xs text-muted">Do step 1 first.</span>}
          </div>
        )}
        {state?.candidatesAt && <p className="mt-2 text-xs text-muted">Searched {new Date(state.candidatesAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} for {state.keywords.filter((k) => k.picked).length} keywords.</p>}
      </Step>

      {candidates.length > 0 && (
        <Step n={3} title={`Possible competitors (${candidates.length})`} done sub="Every website that showed up, with the numbers behind it. Directories and social sites are left out.">
          {state?.summary && <p className="mb-2 text-sm"><span className="font-medium">How we decided: </span>{state.summary}</p>}
          {stars.length > 0 && (
            <div className="mb-3 rounded-lg border border-warn/40 bg-warn/5 px-3 py-2 text-sm">
              <p className="font-medium"><Star className="mr-1 inline size-4 fill-warn text-warn" />The AI&apos;s top {stars.length}: {stars.map((c, i) => `${i + 1}. ${c.name ?? c.domain}`).join("  ·  ")}</p>
              {state?.topReason && <p className="mt-1 text-secondary">{state.topReason}</p>}
              {state?.othersNote && <p className="mt-1 text-xs text-muted">{state.othersNote}</p>}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[64rem] text-sm">
              <thead><tr className="text-left text-xs text-muted">
                {["Track", "#", "Business", "Type", "Keywords found", "Top 3", "Top 10", "Avg position", "Map pack", "Google rating", "Est. traffic / mo", "Why"].map((h, i) => <th key={i} className={cn("px-2 py-2 font-medium", i >= 4 && i <= 10 && "text-right")}>{h}</th>)}
              </tr></thead>
              <tbody>
                {candidates.map((c, i) => (
                  <tr key={c.domain} className={cn("border-t border-border align-top", c.star && "bg-warn/5", !c.competitor && !c.manual && "text-muted")}>
                    <td className="px-2 py-2"><input type="checkbox" className="accent-[var(--accent)]" checked={pick.has(c.domain)} disabled={!canEdit || (!pick.has(c.domain) && pick.size >= est.maxPicks)} onChange={() => togglePick(c.domain)} aria-label={`Track ${c.domain}`} /></td>
                    <td className="px-2 py-2 tabular-nums">{c.star ? <Star className="size-4 fill-warn text-warn" aria-label="AI pick" /> : i + 1}</td>
                    <td className="px-2 py-2"><span className="block font-medium text-foreground">{c.name ?? c.domain}</span><a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">{c.domain}</a></td>
                    <td className="px-2 py-2"><span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[11px]", c.competitor || c.manual ? "bg-positive/10 text-positive" : "bg-surface-muted text-secondary")}>{c.kind}</span></td>
                    <td className="px-2 py-2 text-right tabular-nums" title={c.sample.map((s) => `${s.keyword}: ${s.pack ? "map pack" : `#${s.position}`}`).join("\n")}>{c.manual ? "–" : `${c.keywords} of ${state?.keywords.filter((k) => k.picked).length ?? "?"}`}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.manual ? "–" : c.top3}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.manual ? "–" : c.top10}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.avgPosition ?? "–"}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.pack ? <span className="inline-flex items-center gap-0.5"><MapPin className="size-3 text-accent" />{c.pack}</span> : "–"}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{c.rating != null ? `${c.rating.toFixed(1)} (${fmt(c.reviews)})` : "–"}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{fmt(c.traffic)}</td>
                    <td className="px-2 py-2 text-xs text-secondary">{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Hover &quot;Keywords found&quot; to see which keywords and where. Traffic is DataForSEO&apos;s estimate, not measured visits.</p>
        </Step>
      )}

      <Step n={candidates.length ? 4 : 3} title="Choose your competitors" done={saved || (current.length > 0 && !state?.candidatesAt)} sub={<>Tick up to {est.maxPicks} in the table above (the AI&apos;s picks are ticked for you), or add your own. Competitor data is loaded only for the ones you save.</>}>
        {canEdit && (
          <div className="mb-3 flex max-w-md gap-2">
            <input className={field} value={domDraft} onChange={(e) => setDomDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDomain(); } }} placeholder="competitor.com" aria-label="Add a competitor website" />
            <button type="button" className={btn2} onClick={addDomain} disabled={domDraft.trim().length < 4}><Plus className="size-4" />Add competitor</button>
          </div>
        )}
        <p className="text-sm"><span className="font-medium">Chosen ({picked.length} of {est.maxPicks}):</span> {picked.length ? picked.join(", ") : <span className="text-muted">none yet</span>}</p>
        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className={btn} disabled={pending || picked.length === 0} onClick={() => go("save", () => saveChosen(picked), undefined, () => setSaved(true))}>
              {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Save {picked.length || ""} competitor{picked.length === 1 ? "" : "s"}
            </button>
            {saved && (
              <button type="button" className={btn2} disabled={pending} onClick={() => go("load", () => runCompetitorsNow(false))}>
                {busy === "load" && <Loader2 className="size-4 animate-spin" />}Load their data now <span className="opacity-80">(≈{usd(loadCost)})</span>
              </button>
            )}
            <Link href="/competitors" className="text-sm text-accent hover:underline">Open Competitors</Link>
          </div>
        )}
        <p className="mt-2 text-xs text-muted">Saved competitors are also refreshed by the daily update. Each costs about {usd(est.loadPer)} a day.</p>
      </Step>

      {msg && <p role={msg.ok ? "status" : "alert"} className={cn("text-sm", msg.ok ? "text-positive" : "text-negative")}>{msg.text}</p>}
      {state && (state.cost.dataforseo > 0 || state.cost.claude > 0) && <p className="text-xs text-muted">Setup spent so far: DataForSEO {usd(state.cost.dataforseo)} · Claude {usd(state.cost.claude)}.</p>}
    </div>
  );
}

