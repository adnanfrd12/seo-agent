"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { saveTrackerAction } from "@/app/(dashboard)/ai-visibility/trackers/actions";
import { runsPerMonth, scheduleText, WEEKDAYS, type Schedule, type ScheduleKind } from "@/lib/aiv/schedule";
import { usd } from "@/lib/aiv/engines";
import { useToast } from "../dialog";
import { Info } from "../info";

export interface FormEngine { key: string; name: string; blurb: string; badge: string; color: string; price: number; connected: boolean; off: boolean; app: boolean }
export interface FormList { id: string; name: string; items: { id: string; text: string; ai: number | null; google: number | null }[] }
export interface FormInitial { id: string | null; name: string; names: string[]; prompts: string[]; country: string; location: string; language: string; engines: string[]; days: number | null; schedule?: Schedule }

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
const zones = (): string[] => { try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; } };

const COUNTRIES: [string, string][] = [
  ["US", "United States"], ["GB", "United Kingdom"], ["CA", "Canada"], ["AU", "Australia"], ["NZ", "New Zealand"], ["IE", "Ireland"], ["IN", "India"], ["PK", "Pakistan"],
  ["PH", "Philippines"], ["SG", "Singapore"], ["AE", "United Arab Emirates"], ["ZA", "South Africa"], ["DE", "Germany"], ["FR", "France"], ["ES", "Spain"], ["MX", "Mexico"],
];
const LANGUAGES: [string, string][] = [["en", "English (en)"], ["es", "Spanish (es)"], ["fr", "French (fr)"], ["de", "German (de)"], ["ur", "Urdu (ur)"], ["ar", "Arabic (ar)"], ["hi", "Hindi (hi)"]];
const BADGE_TONE: Record<string, string> = { "Answers every time": "ok", "Google decides": "warn", "Model knowledge only": "", "Needs app capture": "bad" };
const kf = (n: number | null) => (n == null ? "-" : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
const lines = (v: string) => { const seen = new Set<string>(); const out: string[] = []; for (const l of v.split(/\r?\n/)) { const t = l.trim(); const k = t.toLowerCase(); if (t && !seen.has(k)) { seen.add(k); out.push(t); } } return out; };

/**
 * Create and edit form (brief section 8.2) with the sticky cost estimate beside it. The two prompt boxes always
 * agree: ticking on the left adds the line on the right, deleting a line on the right unticks it on the left; the
 * text box is the single source of truth for what the tracker asks.
 */
export function TrackerForm({ initial, lists, engines, budgetLeft, limit, checkPer = 0.0006 }: { initial: FormInitial; lists: FormList[]; engines: FormEngine[]; budgetLeft: number | null; limit: number; checkPer?: number }) {
  const router = useRouter();
  const toast = useToast();
  const [saving, start] = useTransition();
  const [name, setName] = useState(initial.name);
  const [names, setNames] = useState(initial.names);
  const [newName, setNewName] = useState("");
  const [sel, setSel] = useState<string[]>(initial.prompts);
  const [text, setText] = useState(initial.prompts.join("\n"));
  const [open, setOpen] = useState<string | null>(initial.id ? null : lists[0]?.id ?? null);
  const [country, setCountry] = useState(initial.country);
  const [location, setLocation] = useState(initial.location);
  const [language, setLanguage] = useState(initial.language);
  const usable = (e: FormEngine) => e.connected && !e.off;
  const [eng, setEng] = useState<Set<string>>(new Set(initial.engines.filter((k) => engines.find((e) => e.key === k && usable(e)))));
  const s0: Schedule = initial.schedule ?? { kind: initial.days ? "days" : "once", everyDays: initial.days, weekday: 1, dayOfMonth: 1, hour: 9, tz: "UTC" };
  const [kind, setKind] = useState<ScheduleKind>(s0.kind);
  const [days, setDays] = useState<number | null>(s0.everyDays ?? (s0.kind === "days" ? 7 : null));
  const [weekday, setWeekday] = useState<number>(s0.weekday ?? 1);
  const [dom, setDom] = useState<number>(s0.dayOfMonth ?? 1);
  const [hour, setHour] = useState<number>(s0.hour ?? 9);
  const [tz, setTz] = useState<string>(s0.tz);
  const [now, setNow] = useState(!initial.id || s0.kind === "monthly");
  const [error, setError] = useState<string | null>(null);

  const has = useMemo(() => { const s = new Set(sel.map((t) => t.toLowerCase())); return (t: string) => s.has(t.toLowerCase()); }, [sel]);
  const setPrompts = (next: string[]) => { const d = lines(next.join("\n")); setSel(d); setText(d.join("\n")); };
  const tick = (t: string, on: boolean) => setPrompts(on ? [...sel, t] : sel.filter((x) => x.toLowerCase() !== t.toLowerCase()));
  const tickList = (l: FormList, on: boolean) => {
    const keys = new Set(l.items.map((i) => i.text.toLowerCase()));
    setPrompts(on ? [...sel, ...l.items.map((i) => i.text)] : sel.filter((x) => !keys.has(x.toLowerCase())));
  };
  const allLists = (on: boolean) => {
    const keys = new Set(lists.flatMap((l) => l.items.map((i) => i.text.toLowerCase())));
    setPrompts(on ? [...sel, ...lists.flatMap((l) => l.items.map((i) => i.text))] : sel.filter((x) => !keys.has(x.toLowerCase())));
  };
  const fromLists = useMemo(() => { const s = new Set<string>(); for (const l of lists) for (const i of l.items) if (has(i.text)) s.add(i.text.toLowerCase()); return s.size; }, [lists, has]);

  const addName = () => { const v = newName.trim(); if (!v || names.some((n) => n.toLowerCase() === v.toLowerCase())) { setNewName(""); return; } setNames([...names, v]); setNewName(""); };
  // "Run once now" is ticked for Once and Monthly (a monthly tracker would otherwise wait up to a month for its first numbers)
  const pickKind = (k: ScheduleKind) => { setKind(k); if (k === "days" && !days) setDays(7); if (k === "once" || k === "monthly") setNow(true); };
  const schedule: Schedule = { kind, everyDays: kind === "days" ? days : null, weekday: kind === "weekly" ? weekday : null, dayOfMonth: kind === "monthly" ? dom : null, hour: kind === "once" ? null : hour, tz };
  const perMonth = runsPerMonth(schedule);
  const tzList = useMemo(() => { const z = zones(); return z.includes(tz) ? z : [tz, ...z]; }, [tz]);

  const ticked = engines.filter((e) => eng.has(e.key) && usable(e));
  const n = sel.length;
  const perRun = ticked.reduce((s, e) => s + n * e.price, 0);

  const save = () => {
    setError(null);
    start(async () => {
      const r = await saveTrackerAction({ id: initial.id, name, names, prompts: sel, country, location, language, engines: [...eng], days: kind === "days" ? days : kind === "weekly" ? 7 : null, schedule, runNow: now });
      if (!r.ok) { setError(r.error); toast(r.error); return; }
      toast(r.message);
      router.push("/ai-visibility/trackers");
      router.refresh();
    });
  };

  return (
    <>
      <div className="aiv-rh">
        <div><h1>{initial.id ? "Edit tracker" : "New tracker"}</h1><div className="aiv-meta">Pick prompts, engines and how often to rerun. The cost updates as you choose.</div></div>
      </div>
      <div className="aiv-fg" style={{ marginTop: 12 }}>
        <div className="aiv-card">
          <div className="aiv-fl">Name</div>
          <input className="aiv-in" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: All prompts" aria-label="Tracker name" maxLength={120} />

          <div className="aiv-fl">Brand names</div>
          <div className="aiv-kw">
            {names.map((nm, i) => (
              <span key={nm} className={`aiv-tg${i ? "" : " you"}`} style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
                {i ? <button type="button" className="aiv-lk" title="Make this the main name" style={{ color: "inherit" }} onClick={() => setNames([nm, ...names.filter((_, j) => j !== i)])}>☆</button> : "★"} {nm}
                {names.length > 1 && <button type="button" className="aiv-lk" aria-label={`Remove ${nm}`} style={{ color: "inherit" }} onClick={() => setNames(names.filter((_, j) => j !== i))}>×</button>}
              </span>
            ))}
            <input className="aiv-in" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addName(); } }} placeholder="Add a name or domain" aria-label="Add a brand name" style={{ width: 180, height: 26 }} />
            <button type="button" className="aiv-btn sm" onClick={addName}>Add</button>
          </div>
          <p className="aiv-hp">Every name counts as your brand. The starred one is the main name.</p>

          <div className="aiv-fl">Prompts <Info term="plist" /></div>
          <div className="aiv-g2f">
            <div className="aiv-so" style={{ display: "block" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <b style={{ fontWeight: 600 }}>Pick from saved lists</b>
                <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                  <button className="aiv-btn sm" type="button" onClick={() => allLists(true)} disabled={!lists.length}>Select all lists</button>
                  <button className="aiv-btn sm" type="button" onClick={() => allLists(false)} disabled={!lists.length}>Clear</button>
                </span>
              </div>
              {lists.length ? lists.map((l) => {
                const k = l.items.filter((i) => has(i.text)).length;
                const vol = l.items.reduce((s, i) => s + (i.ai ?? 0), 0);
                return (
                  <details key={l.id} className="ls" open={open === l.id} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o) setOpen(l.id); else if (open === l.id) setOpen(null); }}>
                    <summary>
                      <input type="checkbox" className="aiv-cb" aria-label={`Select all prompts in ${l.name}`} checked={k === l.items.length && k > 0}
                        ref={(el) => { if (el) el.indeterminate = k > 0 && k < l.items.length; }}
                        onClick={(e) => e.stopPropagation()} onChange={(e) => tickList(l, e.target.checked)} />
                      <b>{l.name}</b><span className="mute">{k} of {l.items.length} selected · {kf(vol)} AI vol</span>
                    </summary>
                    <div className="ps">
                      <div style={{ display: "flex", gap: 6 }}>
                        <button className="aiv-btn sm" type="button" onClick={() => tickList(l, true)}>Select all {l.items.length}</button>
                        <button className="aiv-btn sm" type="button" onClick={() => tickList(l, false)}>Clear</button>
                      </div>
                      {l.items.map((i) => (
                        <label key={i.id}>
                          <input type="checkbox" className="aiv-cb" checked={has(i.text)} onChange={(e) => tick(i.text, e.target.checked)} />
                          <span>{i.text}</span><span className="mute">AI {kf(i.ai)} · Google {kf(i.google)}</span>
                        </label>
                      ))}
                    </div>
                  </details>
                );
              }) : <p className="aiv-hp">No saved lists yet. Lists you build in Prompt research show here.</p>}
              <p className="aiv-hp">Open a list to tick single prompts, or tick the box beside its name to take all of them. Need more? <Link className="aiv-lk" href="/ai-visibility/prompts">Find prompts in prompt research</Link></p>
            </div>
            <div className="aiv-so" style={{ display: "block" }}>
              <b style={{ fontWeight: 600 }}>Prompts in this tracker</b>
              <p className="aiv-hp" style={{ marginTop: 2 }}>Every ticked prompt shows here. Type or paste your own, one per line. Delete a line to remove it.</p>
              <textarea className="aiv-in" rows={13} value={text} placeholder="One prompt per line" aria-label="Prompts in this tracker, one per line"
                onChange={(e) => { setText(e.target.value); setSel(lines(e.target.value)); }} onBlur={() => setText(sel.join("\n"))}
                style={{ marginTop: 6, height: "auto", padding: "8px 10px", fontSize: 12.5, lineHeight: 1.55, whiteSpace: "pre", overflow: "auto" }} />
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                <span className="aiv-hp" style={{ margin: 0 }}><b>{n}</b> prompts · {fromLists} from lists, {n - fromLists} typed · plan limit {limit}</span>
                <button className="aiv-btn sm" type="button" style={{ marginLeft: "auto" }} onClick={() => setPrompts([])} disabled={!n}>Remove all</button>
              </div>
            </div>
          </div>

          <div className="aiv-fl">Location and language</div>
          <div className="aiv-flt">
            <select className="aiv-dd" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country">
              {COUNTRIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
            </select>
            <input className="aiv-in" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Region, city or postal code (optional)" aria-label="Region, city or postal code" style={{ width: 260 }} maxLength={120} />
            <select className="aiv-dd" value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
              {LANGUAGES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
            </select>
          </div>
          <p className="aiv-hp">Every engine uses the country. Google AI Overview and AI Mode also use the city or postal code.</p>

          <div className="aiv-fl">AI engines <span className="aiv-hp" style={{ margin: 0 }}>{ticked.length} of {engines.length} ticked</span>
            <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
              <button className="aiv-btn sm" type="button" onClick={() => setEng(new Set(engines.filter(usable).map((e) => e.key)))}>Select all</button>
              <button className="aiv-btn sm" type="button" onClick={() => setEng(new Set())}>Clear</button>
            </span>
          </div>
          <div className="aiv-card flush">
            {engines.map((e) => (
              <label key={e.key} className="aiv-er">
                <input type="checkbox" className="aiv-cb" disabled={!usable(e)} checked={eng.has(e.key) && usable(e)}
                  onChange={(ev) => { const s = new Set(eng); if (ev.target.checked) s.add(e.key); else s.delete(e.key); setEng(s); }} />
                <span><span className="pt"><span className="ed" style={{ background: e.color }} />{e.name}</span><span className="sub">{e.blurb}</span></span>
                <span className={`aiv-tg ${BADGE_TONE[e.badge] ?? ""}`}>{e.badge}</span>
                {e.off ? <span className="aiv-tg warn">Switched off</span>
                  : e.connected ? <span className="aiv-tg ok">Connected</span>
                  : <Link className="aiv-tg bad" href={e.app ? "/ai-visibility/runs" : "/integrations"}>{e.app ? "Needs app capture" : "Not connected"}</Link>}
                <span className="n tnum">{usd(e.price)}</span>
              </label>
            ))}
          </div>
          <p className="aiv-hp">Prices are per answer. Engines that are not connected can be ticked after they are connected in Integrations.</p>

          <div className="aiv-fl">How often to run <Info term="snap" /></div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }} role="group" aria-label="How often to run">
            {([["once", "Once"], ["days", "Every N days"], ["weekly", "Weekly"], ["monthly", "Monthly"]] as [ScheduleKind, string][]).map(([k, label]) => (
              <button key={k} className="aiv-btn sm aiv-rrb" type="button" aria-pressed={kind === k} onClick={() => pickKind(k)}>{label}</button>
            ))}
          </div>
          {kind !== "once" && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 10 }}>
              {kind === "days" && <span>Every <input className="aiv-in" type="number" min={1} max={90} value={days ?? ""} aria-label="Run every, days" style={{ width: 64 }}
                onChange={(e) => { const v = Math.round(Number(e.target.value)); setDays(e.target.value === "" ? null : Math.min(90, Math.max(1, v || 1))); }} /> days</span>}
              {kind === "weekly" && <label>On <select className="aiv-in" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} aria-label="Day of the week">
                {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></label>}
              {kind === "monthly" && <label>On the <select className="aiv-in" value={dom} onChange={(e) => setDom(Number(e.target.value))} aria-label="Day of the month">
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}</select></label>}
              <label>at <select className="aiv-in" value={hour} onChange={(e) => setHour(Number(e.target.value))} aria-label="Time of day">
                {HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
              <label>time zone <select className="aiv-in" value={tz} onChange={(e) => setTz(e.target.value)} aria-label="Time zone" style={{ maxWidth: 220 }}>
                {tzList.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</select></label>
            </div>
          )}
          <p className="aiv-hp">{kind === "once" ? "Runs only when you press Run now, so it costs nothing in between." : `${scheduleText(schedule)}, until you pause it.`}</p>
          <label style={{ display: "inline-flex", gap: 8, alignItems: "center", marginTop: 10 }}>
            <input type="checkbox" className="aiv-cb" checked={now} onChange={(e) => setNow(e.target.checked)} /> Run once now
          </label>

          {error && <p className="aiv-note mt" role="alert">{error}</p>}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16 }}>
            <Link className="aiv-btn" href="/ai-visibility/trackers">Cancel</Link>
            <button className="aiv-btn pri" type="button" onClick={save} disabled={saving}>{saving ? "Saving…" : initial.id ? "Save changes" : "Create tracker"}</button>
          </div>
        </div>

        <div className="aiv-card aiv-est">
          <div className="aiv-ct">Cost estimate <Info term="credit" /></div>
          <div className="aiv-cs">Updates as you choose</div>
          <div>
            {ticked.length ? ticked.map((e) => (
              <div key={e.key} className="ln"><span><span className="ed" style={{ background: e.color }} />{e.name} <span className="mute">{n} × {usd(e.price)}</span></span><span>{usd(n * e.price)}</span></div>
            )) : <p className="aiv-hp">Tick at least one engine.</p>}
            <div className="ln"><span>Answers per run</span><span>{(n * ticked.length).toLocaleString("en-US")}</span></div>
            <div className="ln" title="One Claude Haiku check per answer finds the brands, their order and the tone. It is always on and already in the engine prices above."><span>Sentiment check: on <span className="mute">{(n * ticked.length).toLocaleString("en-US")} × {usd(checkPer)}, included</span></span><span>{usd(n * ticked.length * checkPer)}</span></div>
            <div className="ln tot"><span>Per run</span><span>{usd(perRun)}</span></div>
            <div className="ln"><span>{perMonth != null ? `Per month, about ${perMonth.toLocaleString("en-US", { maximumFractionDigits: 1 })} run${perMonth === 1 ? "" : "s"}` : "Reruns"}</span><span>{perMonth != null ? usd(perRun * perMonth) : "Manual only"}</span></div>
            <div className="ln"><span>Budget left this month</span><span>{budgetLeft == null ? "No budget set" : usd(budgetLeft)}</span></div>
            {now && budgetLeft != null && <div className="ln"><span>Left after the first run</span><span>{usd(budgetLeft - perRun)}</span></div>}
            {budgetLeft != null && <div className="ln"><span>Runs covered</span><span>{perRun ? Math.floor(budgetLeft / perRun) : "-"}</span></div>}
            {budgetLeft != null && perRun > budgetLeft && <p className="aiv-note mt">One run costs more than the budget left this month. Remove prompts or engines, or raise the budget.</p>}
            {n > limit && <p className="aiv-note mt">Over the plan limit of {limit} prompts.</p>}
          </div>
        </div>
      </div>
    </>
  );
}
