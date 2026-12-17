"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { saveTrackerAction, searchPlacesAction, type TrackerInput } from "@/app/(dashboard)/organic-rank-tracker/actions";
import { useToast } from "@/components/aiv/dialog";
import { usd } from "@/lib/aiv/engines";
import { estimateRun, runsPerMonth, type Priority, type Rates } from "@/lib/ort/prices";
import { nextRunAt, safeTz, validTimeZone, type ScheduleFields } from "@/lib/ort/schedule";

export interface FormInitial {
  prefill?: string; id: string | null; name: string; domain: string; matchMode: "domain" | "subdomains"; selfEnabled: boolean; gscEnabled: boolean; bingEnabled: boolean;
  gscResourceId: string | null; bingResourceId: string | null; gscTop: number; bingTop: number; engines: { engine: "google" | "bing"; device: "desktop" | "mobile" }[];
  locationCode: number | null; locationName: string | null; locationKind: string | null; languageCode: string; depth: 10 | 20 | 50 | 100; priority: Priority;
  resolvePoisoned: boolean; recheckPoisoned: boolean; everyDays: 0 | 1 | 3 | 7 | 14 | 30; weekday: number | null; monthDay: number | null; windowStart: string | null; windowEnd: string | null;
  timezone: string | null; competitors: boolean; ga: boolean; trending: boolean; emailWeekly: boolean; emailTop10: boolean; emailRecipients: string[]; locked: boolean; keywordCount: number;
}
export interface Resource { id: string; name: string }
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SCHEDULES: [number, string][] = [[1, "Day"], [3, "3 days"], [7, "Week"], [14, "2 weeks"], [30, "Month"], [0, "Only when I run it"]];
const KIND: Record<string, string> = { country: "Country", state: "State or province", city: "City", postal: "Postal code" };
const COPY = "Make a copy of this tracker to change this.";
const fmtDate = (d: Date | null, tz: string) => d ? new Intl.DateTimeFormat("en-US", { timeZone: safeTz(tz), month: "short", day: "numeric", year: "numeric" }).format(d) : null;

/** Create and edit form (brief 8.3) with the live "What it will cost" card beside it. */
export function TrackerForm({ initial, rates, gsc, bing, languages, budgetLeft }: { initial: FormInitial; rates: Rates; gsc: Resource[]; bing: Resource[]; languages: { code: string; name: string }[]; budgetLeft: number | null }) {
  const router = useRouter();
  const toast = useToast();
  const [saving, start] = useTransition();
  const [f, setF] = useState(initial);
  const set = <K extends keyof FormInitial>(k: K, v: FormInitial[K]) => setF((s) => ({ ...s, [k]: v }));
  const [kwText, setKwText] = useState(initial.prefill ?? "");
  const [tz, setTz] = useState(initial.timezone ?? "UTC");
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!initial.timezone) { try { setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); } catch { /* keep UTC */ } } }, [initial.timezone]);
  const [runNow, setRunNow] = useState(!initial.id);
  const [more, setMore] = useState(false);
  const [recipients, setRecipients] = useState(initial.emailRecipients.join(", "));
  const [error, setError] = useState<string | null>(null);

  // place picker (type-ahead over every place DataForSEO supports)
  const [q, setQ] = useState(initial.locationName ?? "");
  const [hits, setHits] = useState<{ code: number; name: string; kind: string; kindKey: string }[]>([]);
  const [picked, setPicked] = useState<{ code: number; name: string; kind: string } | null>(initial.locationCode ? { code: initial.locationCode, name: initial.locationName ?? "", kind: initial.locationKind ?? "city" } : null);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [openHits, setOpenHits] = useState(false);
  const [hitsFor, setHitsFor] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (picked && q === picked.name) return;
    clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (q.trim().length < 2) { setHits([]); return; }
    timer.current = setTimeout(async () => {
      const r = await searchPlacesAction(q, !f.selfEnabled);
      if (r.ok) { setHits(r.places); setHitsFor(q); setLoadingPlaces(!!r.loading); setOpenHits(true); }
    }, 250);
    return () => clearTimeout(timer.current);
  }, [q, picked, f.selfEnabled]);

  const kwCount = useMemo(() => new Set(kwText.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean)).size + (initial.id ? initial.keywordCount : 0), [kwText, initial]);
  const selfKeywords = f.selfEnabled ? kwCount : 0;
  const est = estimateRun(rates, { depth: f.depth, priority: f.priority, resolvePoisoned: f.resolvePoisoned, recheck: f.recheckPoisoned, lines: f.engines.map((e) => ({ ...e, keywords: selfKeywords })) });
  const perMonth = est.total * runsPerMonth(f.everyDays);
  const sched: ScheduleFields = { id: initial.id ?? "new", schedule_every_days: f.everyDays, schedule_weekday: f.weekday, schedule_month_day: f.monthDay, window_start: f.windowStart, window_end: f.windowEnd, timezone: tz, weekdays: null, last_scheduled_at: null };
  const nextDate = f.selfEnabled && f.everyDays ? fmtDate(nextRunAt(sched, new Date()), tz) : null;
  const has = (e: string, d: string) => f.engines.some((x) => x.engine === e && x.device === d);
  // after the first run a pair that has history cannot be unticked (the server refuses it too)
  const lockedPair = (engine: string, device: string) => f.locked && initial.selfEnabled && initial.engines.some((x) => x.engine === engine && x.device === device);
  const toggleEngine = (engine: "google" | "bing", device: "desktop" | "mobile") => set("engines", has(engine, device) ? f.engines.filter((x) => !(x.engine === engine && x.device === device)) : [...f.engines, { engine, device }]);

  const save = () => {
    setError(null);
    const input: TrackerInput = {
      id: f.id, name: f.name, domain: f.domain, matchMode: f.matchMode, keywords: kwText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
      selfEnabled: f.selfEnabled, gscEnabled: f.gscEnabled, bingEnabled: f.bingEnabled, gscResourceId: f.gscResourceId, bingResourceId: f.bingResourceId, gscTop: f.gscTop, bingTop: f.bingTop,
      engines: f.selfEnabled ? f.engines : [], locationCode: picked?.code ?? null, languageCode: f.languageCode, depth: f.depth, priority: f.priority,
      resolvePoisoned: f.resolvePoisoned, recheckPoisoned: f.recheckPoisoned, everyDays: f.everyDays, weekday: f.weekday, monthDay: f.monthDay, windowStart: f.windowStart, windowEnd: f.windowEnd,
      timezone: tz, competitors: f.competitors, ga: f.ga, trending: f.trending, emailWeekly: f.emailWeekly, emailTop10: f.emailTop10,
      emailRecipients: recipients.split(/[,\s;]+/).filter(Boolean), runNow: runNow && f.selfEnabled,
    };
    start(async () => {
      const r = await saveTrackerAction(input);
      if (!r.ok) { setError(r.error); toast(r.error); return; }
      toast(r.message);
      router.push(`/organic-rank-tracker/${r.id}`); router.refresh();
    });
  };

  const sw = (label: string, on: boolean, onChange: (v: boolean) => void, note?: string, tag?: string) => (
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "8px 0" }}>
      <input type="checkbox" className="aiv-cb" checked={on} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
      <span><b style={{ fontWeight: 600 }}>{label}</b>{tag && <span className="aiv-tg ok" style={{ marginLeft: 6 }}>{tag}</span>}{note && <><br /><small className="mute">{note}</small></>}</span>
    </label>
  );

  return (
    <>
      <div className="aiv-rh"><div><h1>{initial.id ? "Edit tracker" : "New tracker"}</h1><div className="aiv-meta">Pick the website, where the keywords come from and how often to check. The cost updates as you choose.</div></div></div>
      <div className="aiv-fg" style={{ marginTop: 12 }}>
        <div className="aiv-card">
          <div className="aiv-fl">Name</div>
          <input className="aiv-in" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="For example: Main site" aria-label="Tracker name" maxLength={120} />
          <div className="aiv-fl">Website</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="aiv-in" style={{ flex: 1, minWidth: 220 }} value={f.domain} onChange={(e) => set("domain", e.target.value)} placeholder="example.com" aria-label="Website to track" />
            <select className="aiv-in" aria-label="Which hosts count" value={f.matchMode} onChange={(e) => set("matchMode", e.target.value as "domain" | "subdomains")}>
              <option value="domain">The domain, with or without www</option><option value="subdomains">Only this host and below</option>
            </select>
          </div>

          <div className="aiv-fl">Where the keywords come from</div>
          {sw("Keywords I type in, checked by us", f.selfEnabled, (v) => set("selfEnabled", v), "Each one is searched on Google or Bing and the exact place is stored.")}
          {sw("Searches from Google Search Console", f.gscEnabled, (v) => set("gscEnabled", v), "Free. The searches Google already reports for the site.")}
          {f.gscEnabled && (gsc.length ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginLeft: 26 }}>
              <select className="aiv-in" aria-label="Search Console property" value={f.gscResourceId ?? ""} onChange={(e) => set("gscResourceId", e.target.value || null)}><option value="">Choose the property</option>{gsc.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
              <select className="aiv-in" aria-label="How many searches to bring in" value={f.gscTop} onChange={(e) => set("gscTop", Number(e.target.value))}>{[25, 50, 100, 250, 1000].map((n) => <option key={n} value={n}>{n === 1000 ? "All (up to 1,000)" : `Top ${n}`}</option>)}</select>
            </div>) : <p className="aiv-hp" style={{ marginLeft: 26 }}>No Search Console property is connected for this client. <Link className="aiv-lk" href="/integrations">Connect it in Integrations</Link>.</p>)}
          {sw("Searches from Bing Webmaster", f.bingEnabled, (v) => set("bingEnabled", v), "Free. The searches Bing already reports for the site.")}
          {f.bingEnabled && (bing.length ? (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginLeft: 26 }}>
              <select className="aiv-in" aria-label="Bing site" value={f.bingResourceId ?? ""} onChange={(e) => set("bingResourceId", e.target.value || null)}><option value="">Choose the site</option>{bing.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
              <select className="aiv-in" aria-label="How many Bing searches to bring in" value={f.bingTop} onChange={(e) => set("bingTop", Number(e.target.value))}>{[25, 50, 100, 250, 1000].map((n) => <option key={n} value={n}>{n === 1000 ? "All (up to 1,000)" : `Top ${n}`}</option>)}</select>
            </div>) : <p className="aiv-hp" style={{ marginLeft: 26 }}>No Bing Webmaster site is connected for this client. <Link className="aiv-lk" href="/integrations">Connect it in Integrations</Link>.</p>)}
          {sw("Show visits and leads from Google Analytics", f.ga, (v) => set("ga", v), "Analytics shows visits and leads for the page, from all searches together.")}

          {f.selfEnabled && <>
            <div className="aiv-fl">Keywords to check <small className="mute">one per line</small></div>
            <textarea className="aiv-in" style={{ minHeight: 120, width: "100%", padding: 8 }} value={kwText} onChange={(e) => setKwText(e.target.value)} aria-label="Keywords, one per line" placeholder={initial.id ? `${initial.keywordCount} keywords are already in this tracker. Add more here, one per line.` : "dental implants\nteeth whitening cost"} />
            <p className="aiv-hp">{kwCount.toLocaleString("en-US")} keyword{kwCount === 1 ? "" : "s"}. You can add, pause and remove keywords later, from the keyword list.</p>

            <div className="aiv-fl">Search engines and devices</div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {([["google", "desktop", "Google on a computer"], ["google", "mobile", "Google on a phone"], ["bing", "desktop", "Bing on a computer"], ["bing", "mobile", "Bing on a phone"]] as const).map(([e, d, l]) => (
                <label key={`${e}${d}`} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" className="aiv-cb" checked={has(e, d)} disabled={lockedPair(e, d)} onChange={() => toggleEngine(e, d)} />{l}</label>
              ))}
            </div>
            {f.locked && initial.engines.length > 0 && <p className="aiv-hp">Search engines can be added, not removed, after the first run. {COPY}</p>}

            <div className="aiv-fl">Search from</div>
            <div style={{ position: "relative" }}>
              <input className="aiv-in" style={{ width: "100%" }} value={q} disabled={f.locked} placeholder="Type a city, state, ZIP code or country" aria-label="Search from" autoComplete="off"
                onChange={(e) => { setQ(e.target.value); setPicked(null); }} onFocus={() => setOpenHits(true)} />
              {openHits && !picked && q.trim().length >= 2 && (
                <div className="aiv-card" style={{ position: "absolute", zIndex: 30, left: 0, right: 0, top: 36, maxHeight: 280, overflow: "auto", padding: 4 }} role="listbox">
                  {loadingPlaces ? <div className="mute" style={{ padding: 8 }}>Loading the list of places. Try again in a minute.</div>
                    : hits.length ? hits.map((h) => (
                      <button key={h.code} type="button" role="option" aria-selected={false} className="aiv-btn sm" style={{ display: "flex", width: "100%", justifyContent: "space-between", border: 0, textAlign: "left" }}
                        onClick={() => { setPicked({ code: h.code, name: h.name, kind: h.kindKey }); setQ(h.name); setOpenHits(false); }}><span>{h.name}</span><small className="mute">{KIND[h.kindKey] ?? h.kind}</small></button>))
                      : <div className="mute" style={{ padding: 8 }}>{hitsFor === q ? "No place matches. Try a nearby city or the state." : "Searching"}</div>}
                </div>)}
            </div>
            <p className="aiv-hp">{picked ? <>Found: {picked.name} <small>({KIND[picked.kind] ?? picked.kind})</small>.</> : "Pick a place from the list. Free text that is not on the list cannot be saved."} {f.locked ? `The place is locked after the first run. ${COPY}` : "Search Console and Bing imports are not tied to a place: they report the site's searches from everywhere."}</p>
            <div className="aiv-fl">Language</div>
            <select className="aiv-in" aria-label="Language" value={f.languageCode} disabled={f.locked} onChange={(e) => set("languageCode", e.target.value)}>
              {(languages.length ? languages : [{ code: "en", name: "English" }]).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
            {f.locked && <p className="aiv-hp">The language is locked after the first run. {COPY}</p>}

            <div className="aiv-fl">How often</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select className="aiv-in" aria-label="Schedule" value={f.everyDays} onChange={(e) => set("everyDays", Number(e.target.value) as FormInitial["everyDays"])}>{SCHEDULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              {(f.everyDays === 7 || f.everyDays === 14) && <select className="aiv-in" aria-label="Weekday" value={f.weekday ?? ""} onChange={(e) => set("weekday", e.target.value === "" ? null : Number(e.target.value))}><option value="">Choose the weekday</option>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>}
              {f.everyDays === 30 && <select className="aiv-in" aria-label="Day of the month" value={f.monthDay ?? ""} onChange={(e) => set("monthDay", e.target.value === "" ? null : Number(e.target.value))}><option value="">Choose the day</option>{Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>The {i + 1}{["th", "st", "nd", "rd"][((i + 1) % 100 > 10 && (i + 1) % 100 < 14) ? 0 : (i + 1) % 10 < 4 ? (i + 1) % 10 : 0]}</option>)}<option value={31}>The last day</option></select>}
            </div>
            <p className="aiv-hp">{f.everyDays === 0 ? "This tracker runs only when you press Run." : nextDate ? <>Next run: <b>{nextDate}</b>, at a quiet hour in {safeTz(tz)}.</> : "Choose the day above."}</p>
            {sw("Run it once now", runNow, setRunNow, "A one-off run. It never moves the schedule.")}
          </>}

          <div className="aiv-fl">Compare with competitors</div>
          {sw("Compare with competitors", f.competitors, (v) => set("competitors", v), "What you pay extra: nothing. Their places are read from the results pages your keywords already paid for. Reading deeper results is a separate setting and would cost more.")}
          {sw("Find trending searches", f.trending, (v) => set("trending", v), "Searches that are starting to rise for your site and your market.", "On by default")}
          {sw("Email a weekly summary", f.emailWeekly, (v) => set("emailWeekly", v), "A short summary every Monday.")}
          {sw("Email the top 10 when a keyword enters it", f.emailTop10, (v) => set("emailTop10", v))}
          {(f.emailWeekly || f.emailTop10) && <input className="aiv-in" style={{ width: "100%" }} value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="Email addresses, separated by commas" aria-label="Email recipients" />}

          <button type="button" className="aiv-btn sm" style={{ marginTop: 12 }} aria-expanded={more} onClick={() => setMore((m) => !m)}>{more ? "Fewer options" : "More options"}</button>
          {more && f.selfEnabled && <div style={{ marginTop: 8 }}>
            <div className="aiv-fl">How deep to read</div>
            <select className="aiv-in" aria-label="Depth" value={f.depth} disabled={f.locked} onChange={(e) => set("depth", Number(e.target.value) as FormInitial["depth"])}>{[10, 20, 50, 100].map((d) => <option key={d} value={d}>Top {d}{d === 20 ? " (recommended)" : ""}</option>)}</select>
            {f.locked && <p className="aiv-hp">How deep to read is locked after the first run. {COPY}</p>}
            <div className="aiv-fl">Speed</div>
            <select className="aiv-in" aria-label="Speed" value={f.priority} onChange={(e) => set("priority", e.target.value as Priority)}><option value="standard">Standard</option><option value="priority">Priority (faster, costs more)</option><option value="live">Live (one at a time, costs the most)</option></select>
            {sw("Let DataForSEO fix poisoned results", f.resolvePoisoned, (v) => set("resolvePoisoned", v), f.resolvePoisoned ? "When Google serves a wrong page, DataForSEO restores the real results." : "Off. Not recommended. A wrong results page from Google can reach your report as a false drop.", "On by default")}
            {sw("Check suspicious results a second time", f.recheckPoisoned, (v) => set("recheckPoisoned", v), "A suspicious page is ordered once more before anything is stored.", "On by default")}
            <div className="aiv-fl">Time zone</div>
            <input className="aiv-in" value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Time zone" aria-invalid={!validTimeZone(tz)} />
            {!validTimeZone(tz) && <p className="aiv-hp" style={{ color: "var(--a-bad, #b00020)" }}>Not a time zone. Use a name such as America/New_York.</p>}
            <div className="aiv-fl">Quiet hours window <small className="mute">default 02:00 to 05:00</small></div>
            <div style={{ display: "flex", gap: 8 }}><input className="aiv-in" type="time" aria-label="Window start" value={f.windowStart ?? ""} onChange={(e) => set("windowStart", e.target.value || null)} /><input className="aiv-in" type="time" aria-label="Window end" value={f.windowEnd ?? ""} onChange={(e) => set("windowEnd", e.target.value || null)} /></div>
          </div>}
          {error && <p role="alert" style={{ color: "var(--a-bad, #b00020)" }}>{error}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button type="button" className="aiv-btn pri" disabled={saving} onClick={save}>{saving ? "Saving" : initial.id ? "Save tracker" : "Create tracker"}</button>
            <Link className="aiv-btn" href="/organic-rank-tracker">Cancel</Link>
          </div>
        </div>

        <aside className="aiv-card aiv-est" aria-label="What it will cost">
          <div className="aiv-ct">What it will cost</div>
          {f.selfEnabled ? <>
            {est.lines.length ? est.lines.map((l) => <div key={`${l.engine}${l.device}`} style={{ display: "flex", justifyContent: "space-between" }}><span>{l.engine === "bing" ? "Bing" : "Google"} {l.device === "mobile" ? "on a phone" : "on a computer"}</span><span className="tnum">{usd(l.total)}</span></div>) : <p className="mute">Tick a search engine.</p>}
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Poisoned results fix</span><span className="tnum">{f.resolvePoisoned ? "Included" : "Off"}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Competitors</span><span>{f.competitors ? "On, $0.00" : "Off"}</span></div>
            {est.secondLook > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Second look (estimated)</span><span className="tnum">{usd(est.secondLook)}</span></div>}
            <hr />
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>A run</span><b className="tnum">{usd(est.total)}</b></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>Runs a month</span><span className="tnum">{runsPerMonth(f.everyDays)}</span></div>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>A month</span><b className="tnum">{usd(perMonth)}</b></div>
            {budgetLeft != null && est.total > budgetLeft && <p className="aiv-hp" style={{ color: "var(--a-bad, #b00020)" }}>One run costs more than the {usd(budgetLeft)} left this month.</p>}
          </> : <p className="mute">Imports from Search Console and Bing are free.</p>}
          <p className="aiv-hp">Search volume costs a few cents when keywords first arrive. Imports, competitors and sharing are free.</p>
        </aside>
      </div>
    </>
  );
}
