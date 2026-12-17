"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { ChevronDown, Circle, Crosshair, Hexagon, Link2, Loader2, MapPin, MousePointer2, Play, Plus, RotateCcw, Search, Square, SquareDashedMousePointer, Undo2, X } from "lucide-react";
import { connectedBusinessAction, placeAction, saveScanAction, suggestAction, type ScanInput } from "@/app/(dashboard)/rank-tracker/actions";
import type { Place, Suggestion } from "@/lib/google/places";
import type { Business, ScanRow } from "@/lib/rank-tracker/engine";
import {
  activePoints, buildGrid, distances, estimateCost, fmtDist, FREQS, fromM, GRID_SIZES, LISTS, MAX_POINTS, polygonCenter, polygonSpacing, pricePerCheck, toM,
  type Freq, type GridPoint, type List, type Mode, type Priority, type Shape, type Unit, mainList, zoomsFor } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";
import { GMap, type MapDot } from "./gmap";
import { Switch } from "./ui";

const RADII: Record<Unit, number[]> = { mi: [0.25, 0.5, 1, 2, 3, 5, 10, 15, 20, 25], km: [0.5, 1, 2, 3, 5, 10, 15, 20, 30, 40], m: [250, 500, 750, 1000, 1500, 2000, 3000, 5000] };
const LANGS: [string, string][] = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"], ["ar", "Arabic"], ["ur", "Urdu"], ["hi", "Hindi"], ["zh-CN", "Chinese (Simplified)"], ["ja", "Japanese"]];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Tool = "toggle" | "select" | "add" | "draw";

const input = "h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-foreground/40 focus-visible:ring-2 focus-visible:ring-accent/30";
const label = "mb-1.5 block text-[13px] font-medium text-secondary";
const seg = (on: boolean) => cn("inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium transition-colors", on ? "border-foreground/70 bg-surface-muted text-foreground" : "border-border bg-surface text-secondary hover:bg-surface-muted");

function placeToBusiness(p: Place): Business {
  return { name: p.name, address: p.address, place_id: p.placeId, cid: p.cid, category: p.category, maps_url: p.mapsUrl, phone: p.phone, website: p.website, rating: p.rating, reviews: p.reviews, lat: p.lat, lng: p.lng };
}

function allZones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; }
}

export function ScanForm({ apiKey, scan, keywords, groups, canEdit }: {
  apiKey: string | null; scan?: ScanRow | null; keywords?: { keyword: string }[]; groups: { id: string; name: string }[]; canEdit: boolean;
}) {
  const router = useRouter();
  const editing = !!scan;
  const [open, setOpen] = useState<number>(editing ? 1 : 1);
  const [hide, setHide] = useState(false);
  const [business, setBusiness] = useState<Business | null>(scan?.business ?? null);
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(scan ? { lat: scan.center_lat, lng: scan.center_lng } : null);
  const [searchWith, setSearchWith] = useState<"name" | "url" | "placeid" | "gbp">("name");
  const [query, setQuery] = useState("");
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [looking, setLooking] = useState(false);
  const [lookErr, setLookErr] = useState<string | null>(null);
  const [name, setName] = useState(scan?.name ?? "");
  const [nameTouched, setNameTouched] = useState(editing);

  const [shape, setShape] = useState<Shape>(scan?.shape ?? "square");
  const [size, setSize] = useState<number>(scan?.grid_size ?? 7);
  const [unit, setUnit] = useState<Unit>(scan?.unit ?? "mi");
  const [mode, setMode] = useState<Mode>(scan?.mode ?? "radius");
  const [value, setValue] = useState<number>(() => scan ? Number(fromM(scan.mode === "radius" ? Number(scan.radius_m) : Number(scan.spacing_m), scan.unit).toFixed(3)) : 1);
  const [polygon, setPolygon] = useState<[number, number][] | null>(scan?.polygon ?? null);
  const [drawPts, setDrawPts] = useState<[number, number][]>([]);
  const [points, setPoints] = useState<GridPoint[]>(scan?.points ?? []);
  const [undo, setUndo] = useState<GridPoint[][]>([]);
  const [tool, setTool] = useState<Tool>("toggle");
  
  const [kwText, setKwText] = useState("");
  const [kwTags, setKwTags] = useState("");
  const [lists, setLists] = useState<List[]>(scan?.lists ?? ["finder"]);
  const [language, setLanguage] = useState(scan?.language_code ?? "en");
  const [device, setDevice] = useState<"desktop" | "mobile">(scan?.device ?? "desktop");
  const [priority, setPriority] = useState<Priority>(scan?.priority ?? "normal");

  const tzDefault = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; } }, []);
  const [freq, setFreq] = useState<Freq>(scan?.schedule?.freq ?? "once");
  const [time, setTime] = useState(scan?.schedule?.time ?? "09:00");
  const [anyDay, setAnyDay] = useState(!(scan?.schedule?.days?.length));
  const [days, setDays] = useState<number[]>(scan?.schedule?.days ?? [1]);
  const [dom, setDom] = useState<number>(scan?.schedule?.dom ?? 3);
  const [every, setEvery] = useState<number>(scan?.schedule?.every ?? 14);
  const [start, setStart] = useState(scan?.schedule?.start ?? "");
  const [timezone, setTimezone] = useState(scan?.schedule?.timezone ?? tzDefault);
  const [enabled, setEnabled] = useState(scan?.schedule?.enabled !== false);
  const [tags, setTags] = useState((scan?.tags ?? []).join(", "));
  const [groupId, setGroupId] = useState<string>(scan?.group_id ?? "");

  const [pending, start_] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ estimate: number; searches: number } | null>(null);
  const [zones] = useState(allZones);

  const valueM = toM(value || 0, unit);
  const dist = useMemo(() => shape === "area" && polygon && polygon.length >= 3 ? (() => { const sp = polygonSpacing(polygon, size); return { spacingM: sp, radiusM: (sp * (size - 1)) / 2, coverageM: sp * (size - 1) }; })() : distances(size, mode, valueM), [shape, polygon, size, mode, valueM]);
  const gridCenter = shape === "area" && polygon && polygon.length >= 3 ? polygonCenter(polygon) : center;

  // regenerate the grid when its settings change (a saved scan keeps its points and toggles until a setting changes)
  const keyNow = gridCenter ? JSON.stringify([gridCenter.lat.toFixed(6), gridCenter.lng.toFixed(6), shape, size, Math.round(dist.spacingM), polygon?.length ?? 0, polygon?.[0]]) : "";
  const [gridKey, setGridKey] = useState(() => (editing && points.length ? keyNow : ""));
  if (gridCenter && gridKey !== keyNow) {
    setGridKey(keyNow);
    setUndo([]);
    setPoints(shape === "area" && (!polygon || polygon.length < 3) ? [] : buildGrid({ lat: gridCenter.lat, lng: gridCenter.lng, shape, size, mode, radiusM: dist.radiusM, spacingM: dist.spacingM, polygon }));
  }

  // a default name: "Business - 7x7 1 mi", until the user types one
  const scanName = nameTouched || !business ? name : `${business.name} - ${size}×${size} ${shape === "area" ? "area" : fmtDist(dist.coverageM, unit)}`;

  const changePoints = useCallback((next: GridPoint[]) => { setUndo((u) => [...u.slice(-30), points]); setPoints(next); }, [points]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && undo.length && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) {
        e.preventDefault(); setPoints(undo[undo.length - 1]); setUndo((u) => u.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  // business search
  const showSugs = searchWith === "name" && query.trim().length >= 3 ? sugs : [];
  useEffect(() => {
    if (searchWith !== "name" || query.trim().length < 3) return;
    const t = setTimeout(async () => { const r = await suggestAction(query, center); if (r.ok) setSugs(r.items); else setLookErr(r.error); }, 300);
    return () => clearTimeout(t);
  }, [query, searchWith, center]);

  async function pick(args: Parameters<typeof placeAction>[0]) {
    setLooking(true); setLookErr(null);
    const r = await placeAction(args);
    setLooking(false);
    if (!r.ok) { setLookErr(r.error); return; }
    if (!Number.isFinite(r.place.lat)) { setLookErr("Google didn't return a location for that business."); return; }
    setBusiness(placeToBusiness(r.place)); setCenter({ lat: r.place.lat, lng: r.place.lng }); setSugs([]); setQuery("");
  }
  async function useConnected() {
    setLooking(true); setLookErr(null);
    const r = await connectedBusinessAction();
    setLooking(false);
    if (!r.ok) return setLookErr(r.error);
    if (!r.place) return setLookErr("No Business Profile location with coordinates is connected for this client.");
    setBusiness(placeToBusiness(r.place)); setCenter({ lat: r.place.lat, lng: r.place.lng });
  }

  const existing = keywords?.length ?? 0;
  const newKw = useMemo(() => {
    const have = new Set((keywords ?? []).map((k) => k.keyword.toLowerCase()));
    return [...new Set(kwText.split(/\r?\n|,/).map((k) => k.trim().replace(/\s+/g, " ")).filter((k) => k.length >= 2).map((k) => k.toLowerCase()))].filter((k) => !have.has(k));
  }, [kwText, keywords]);
  const kwCount = existing + newKw.length;
  const active = activePoints(points);
  const est = estimateCost(active, kwCount, lists, priority);
  // each list's zoom is worked out from the grid: the map window around every point reaches the business
  const bLat = business?.lat ?? null, bLng = business?.lng ?? null, gLat = gridCenter?.lat ?? null, gLng = gridCenter?.lng ?? null;
  const zooms = useMemo(() => {
    const anchor = bLat != null && bLng != null ? { lat: bLat, lng: bLng } : gLat != null && gLng != null ? { lat: gLat, lng: gLng } : null;
    return anchor ? zoomsFor(points, anchor) : null;
  }, [points, bLat, bLng, gLat, gLng]);
  const zoom = zooms ? (mainList(lists) === "maps" ? zooms.maps : zooms.finder) : 0;
  const perMonth = { once: 0, daily: anyDay ? 30 : (days.length || 7) * 4.3, weekly: 4.3, twice_monthly: 2, monthly: 1, custom: 30 / Math.max(1, every) }[freq];

  const dots: MapDot[] = useMemo(() => points.map((p) => ({
    lat: p.lat, lng: p.lng, bg: p.on ? "#18181b" : "#ffffff", text: p.on ? "#ffffff" : "#a1a1aa", label: p.on ? "+" : "×", faded: !p.on, title: p.on ? "Click to turn this point off" : "Turned off: click to turn on",
  })), [points]);

  function onDot(i: number) {
    if (tool === "draw") return;
    changePoints(points.map((p, k) => (k === i ? { ...p, on: !p.on } : p)));
  }
  function onMapClick(lat: number, lng: number) {
    if (tool === "draw") { setDrawPts((d) => [...d, [Number(lat.toFixed(6)), Number(lng.toFixed(6))]]); return; }
    if (tool === "add") { if (points.length >= MAX_POINTS + 50) return; changePoints([...points, { lat: Number(lat.toFixed(7)), lng: Number(lng.toFixed(7)), on: true, row: null, col: null, custom: true }]); }
  }
  function onBox(b: { north: number; south: number; east: number; west: number }) {
    const inside = (p: GridPoint) => p.lat <= b.north && p.lat >= b.south && p.lng <= b.east && p.lng >= b.west;
    if (!points.some(inside)) return;
    const allOff = points.filter(inside).every((p) => !p.on);
    changePoints(points.map((p) => (inside(p) ? { ...p, on: allOff } : p)));
  }

  function build(): ScanInput | null {
    if (!business || !gridCenter) { setMsg({ ok: false, text: "Choose the business first." }); setOpen(1); return null; }
    return {
      id: scan?.id ?? null, name: scanName.trim() || business.name, business, lat: gridCenter.lat, lng: gridCenter.lng, shape, size, unit, mode,
      radiusM: dist.radiusM, spacingM: dist.spacingM, polygon: shape === "area" ? polygon : null, points, lists, language, device, priority, zoom,
      schedule: { freq, time, days: freq === "weekly" ? [days[0] ?? 1] : anyDay ? [] : days, dom, every, start: start || undefined, timezone, enabled },
      keywords: kwText, keywordTags: kwTags.split(",").map((t) => t.trim()).filter(Boolean), tags: tags.split(",").map((t) => t.trim()).filter(Boolean), groupId: groupId || null,
    };
  }
  function save(run: boolean, confirmed = false) {
    const body = build();
    if (!body) return;
    setMsg(null);
    start_(async () => {
      const r = await saveScanAction(body, { run, confirmed });
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      if (r.confirm) { setConfirm(r.confirm); return; }
      router.push(`/rank-tracker/${r.id}${r.runError ? `?notice=${encodeURIComponent(r.runError)}` : ""}`);
    });
  }

  const step = (n: number, title: string, summary: string, body: React.ReactNode) => (
    <section className="border-b border-hairline">
      <button type="button" onClick={() => setOpen(open === n ? 0 : n)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-muted/60" aria-expanded={open === n}>
        <span className={cn("grid size-6 place-items-center rounded-md text-xs font-semibold", open === n ? "bg-foreground text-surface" : "bg-surface-muted text-secondary")}>{n}</span>
        <span className="flex-1 text-sm font-semibold">{title}</span>
        <span className="truncate text-xs text-muted">{summary}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform", open === n && "rotate-180")} aria-hidden />
      </button>
      {open === n && <div className="space-y-4 px-4 pb-5">{body}</div>}
    </section>
  );

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-56px)] flex-col md:-mx-6 md:-my-8 xl:-mx-8 2xl:-mx-10">
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
        <nav className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <Link href="/rank-tracker" className="text-secondary hover:text-foreground">GMB Rank Tracker</Link>
          <span className="text-faint">/</span>
          <span className="truncate font-medium">{editing ? `Edit: ${scan!.name}` : "New scan"}</span>
        </nav>
        <Link href={editing ? `/rank-tracker/${scan!.id}` : "/rank-tracker"} className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted">Cancel</Link>
        <button type="button" disabled={!canEdit || pending} onClick={() => save(false)} className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted disabled:opacity-50">Save</button>
        <button type="button" disabled={!canEdit || pending || !business || !active || !kwCount} onClick={() => save(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-sm font-medium text-surface hover:opacity-90 disabled:opacity-40">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-3.5 fill-current" />} Save and run
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {!hide && (
          <aside className="flex w-full max-w-[400px] shrink-0 flex-col border-r border-border bg-surface max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-20 max-md:shadow-xl">
            <div className="flex items-center justify-between border-b border-hairline px-4 py-2">
              <span className="text-xs text-muted">{canEdit ? "Configure the scan" : "Read only: owners and admins can edit"}</span>
              <button type="button" onClick={() => setHide(true)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-secondary hover:bg-surface-muted">Hide form</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {step(1, "Business and area", business ? `${active} of ${points.length} points on` : "Choose a business", <>
                <div>
                  <label className={label} htmlFor="rt-search">Search with</label>
                  <select id="rt-search" value={searchWith} onChange={(e) => { setSearchWith(e.target.value as typeof searchWith); setLookErr(null); }} className={input}>
                    <option value="name">Business name or address (Google Places)</option>
                    <option value="url">Google Maps URL</option>
                    <option value="placeid">Google Place ID</option>
                    <option value="gbp">Connected Business Profile</option>
                  </select>
                </div>
                {searchWith === "gbp" ? (
                  <button type="button" onClick={useConnected} disabled={looking} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-border text-sm font-medium hover:bg-surface-muted">{looking ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />} Use this client&apos;s Business Profile</button>
                ) : (
                  <div className="relative">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className={label + " mb-0"} htmlFor="rt-q">{searchWith === "url" ? "Google Maps URL" : searchWith === "placeid" ? "Place ID" : "Business"}</label>
                      {searchWith !== "name" && <button type="button" onClick={() => pick(searchWith === "url" ? { url: query } : { placeId: query })} disabled={looking || !query.trim()} className="text-xs font-medium text-accent disabled:opacity-40">Fetch address</button>}
                    </div>
                    <div className="relative">
                      {searchWith === "url" ? <Link2 className="pointer-events-none absolute left-3 top-3 size-4 text-muted" /> : <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />}
                      <input id="rt-q" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); pick(searchWith === "url" ? { url: query } : searchWith === "placeid" ? { placeId: query } : { query }); } }}
                        placeholder={searchWith === "url" ? "https://maps.app.goo.gl/…" : searchWith === "placeid" ? "ChIJ…" : "e.g. KC Roofing Twinsburg"} className={cn(input, "pl-9")} autoComplete="off" />
                      {looking && <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-muted" />}
                    </div>
                    {showSugs.length > 0 && (
                      <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
                        {showSugs.map((s) => <li key={s.placeId}><button type="button" onClick={() => pick({ placeId: s.placeId })} className="block w-full px-3 py-2 text-left hover:bg-surface-muted"><span className="block text-sm font-medium">{s.main}</span><span className="block truncate text-xs text-muted">{s.secondary}</span></button></li>)}
                      </ul>
                    )}
                    <p className="mt-1.5 text-xs text-muted">{searchWith === "url" ? "Paste the link from Share on Google Maps and click Fetch address." : searchWith === "placeid" ? "Paste a Place ID and click Fetch address." : "Type at least 3 letters, then pick the business. Press Enter to search instead."}</p>
                  </div>
                )}
                {lookErr && <p className="rounded-lg bg-negative-soft px-3 py-2 text-xs text-negative">{lookErr}</p>}
                {business && (
                  <div className="rounded-lg border border-border bg-surface-sunken p-3 text-sm">
                    <div className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-[#1d4ed8]" /><div className="min-w-0"><p className="font-semibold">{business.name}</p><p className="text-xs text-secondary">{business.address ?? "No address"}</p>
                      <p className="mt-1 text-[11px] text-muted">{[business.category, business.rating != null ? `★ ${business.rating} (${business.reviews ?? 0})` : null, business.cid ? `CID ${business.cid}` : null].filter(Boolean).join(" · ")}</p></div></div>
                    <p className="mt-2 text-[11px] text-faint">Source: Google Places API · drag the blue pin on the map to move the grid</p>
                  </div>
                )}
                <div><label className={label} htmlFor="rt-name">Scan name</label><input id="rt-name" value={scanName} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} className={input} maxLength={160} /></div>
                <div>
                  <span className={label}>Grid shape</span>
                  <div className="flex gap-2">
                    <button type="button" className={seg(shape === "square")} onClick={() => setShape("square")}><Square className="size-4" /> Square</button>
                    <button type="button" className={seg(shape === "circle")} onClick={() => setShape("circle")}><Circle className="size-4" /> Circle</button>
                    <button type="button" className={seg(shape === "area")} onClick={() => { setShape("area"); setTool("draw"); setDrawPts([]); }}><Hexagon className="size-4" /> Draw an area</button>
                  </div>
                  {shape === "area" && (
                    <div className="mt-2 rounded-lg bg-surface-muted p-2.5 text-xs text-secondary">
                      {tool === "draw" ? <>Click the map to add corners ({drawPts.length}). <button type="button" disabled={drawPts.length < 3} onClick={() => { setPolygon(drawPts); setTool("toggle"); }} className="font-semibold text-accent disabled:opacity-40">Finish area</button></>
                        : <>Area with {polygon?.length ?? 0} corners. <button type="button" onClick={() => { setTool("draw"); setDrawPts([]); setPolygon(null); }} className="font-semibold text-accent">Redraw</button></>}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div><label className={label} htmlFor="rt-size">Size</label><select id="rt-size" value={size} onChange={(e) => setSize(Number(e.target.value))} className={input}>{GRID_SIZES.map((s) => <option key={s} value={s}>{s}×{s}</option>)}</select></div>
                  <div><label className={label} htmlFor="rt-val">{mode === "radius" ? "Radius" : "Spacing"}</label>
                    <input id="rt-val" list="rt-radii" type="number" min={0} step="any" value={value} disabled={shape === "area"} onChange={(e) => setValue(Number(e.target.value))} className={input} />
                    <datalist id="rt-radii">{RADII[unit].map((r) => <option key={r} value={r} />)}</datalist></div>
                  <div><span className={label}>Units</span><div className="flex gap-1">{(["mi", "km", "m"] as Unit[]).map((u) => <button key={u} type="button" className={seg(unit === u)} onClick={() => { setValue(Number(fromM(valueM, u).toFixed(u === "m" ? 0 : 3))); setUnit(u); }}>{u}</button>)}</div></div>
                </div>
                <div className={cn("flex items-start gap-3 rounded-lg border border-border bg-surface-sunken p-3", shape === "area" && "opacity-50")}>
                  <span className="flex-1 text-xs text-secondary"><span className="block text-sm font-medium text-foreground">Use radius</span>
                    On: the grid is centred on the midpoint and the value is the distance to its edge. Off: the value is the spacing between two neighbouring points.</span>
                  <Switch label="Use radius" on={mode === "radius"} disabled={shape === "area"} onChange={(on) => { const m: Mode = on ? "radius" : "spacing"; setValue(Number(fromM(m === "radius" ? dist.radiusM : dist.spacingM, unit).toFixed(unit === "m" ? 0 : 3))); setMode(m); }} />
                </div>
                <dl className="grid grid-cols-3 gap-2 rounded-lg bg-surface-muted p-3 text-center text-xs">
                  <div><dt className="text-muted">Centre to edge</dt><dd className="font-semibold tabular-nums">{fmtDist(dist.radiusM, unit)}</dd></div>
                  <div><dt className="text-muted">Edge to edge</dt><dd className="font-semibold tabular-nums">{fmtDist(dist.coverageM, unit)}</dd></div>
                  <div><dt className="text-muted">Point spacing</dt><dd className="font-semibold tabular-nums">{fmtDist(dist.spacingM, unit)}</dd></div>
                </dl>
              </>)}

              {step(2, "Keywords and result sets", `${kwCount} keyword${kwCount === 1 ? "" : "s"}, ${lists.length} list${lists.length === 1 ? "" : "s"}`, <>
                <div>
                  <label className={label} htmlFor="rt-kw">{editing ? `Add keywords (${existing} tracked)` : "Keywords, one per line"}</label>
                  <textarea id="rt-kw" value={kwText} onChange={(e) => setKwText(e.target.value)} rows={6} placeholder={"roof repair near me\nroofing contractor twinsburg"} className="w-full rounded-lg border border-border bg-surface p-3 text-sm outline-none focus:border-foreground/40" />
                  <p className="mt-1 text-xs text-muted">{newKw.length} new keyword{newKw.length === 1 ? "" : "s"} · duplicates are removed{editing ? " · manage existing ones in the Keywords tab" : ""}</p>
                </div>
                <div><label className={label} htmlFor="rt-kwt">Tags for these keywords (comma separated)</label><input id="rt-kwt" value={kwTags} onChange={(e) => setKwTags(e.target.value)} placeholder="Money KWs, Near me" className={input} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={label} htmlFor="rt-lang">Language</label><select id="rt-lang" value={language} onChange={(e) => setLanguage(e.target.value)} className={input}>{LANGS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select></div>
                  <div><label className={label} htmlFor="rt-dev">Device</label><select id="rt-dev" value={device} onChange={(e) => setDevice(e.target.value as "desktop" | "mobile")} className={input}><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select></div>
                </div>
                <p className="text-xs text-muted">Location: each search runs from its grid point&apos;s coordinates, so no country is needed.</p>
                <div>
                  <span className={label}>Lists to track</span>
                  <div className="space-y-2">
                    {LISTS.map((l) => (
                      <div key={l.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
                        <span className="flex-1 text-xs text-secondary"><span className="block text-sm font-medium text-foreground">{l.label} <span className="text-xs font-normal text-muted">{`$${pricePerCheck(l.id, priority).toFixed(4)} per check`}</span></span>{l.help}</span>
                        <Switch label={l.label} on={lists.includes(l.id)} disabled={lists.length === 1 && lists.includes(l.id)} onChange={(on) => setLists(on ? [...lists, l.id] : lists.filter((x) => x !== l.id))} />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div><span className={label}>Speed</span><div className="flex gap-1"><button type="button" className={seg(priority === "normal")} onClick={() => setPriority("normal")}>Normal</button><button type="button" className={seg(priority === "high")} onClick={() => setPriority("high")}>High, 2× price</button></div></div>
                  <div><span className={label}>Map zoom per search</span><p className="text-sm">{zooms ? [lists.includes("finder") ? `Local Finder ${zooms.finder}z` : null, lists.includes("maps") ? `Google Maps ${zooms.maps}z` : null].filter(Boolean).join(", ") || "Not used by the Local Pack" : "Choose the business first"}</p><p className="mt-1 text-[11px] text-muted">Set from the grid, so the map around every point reaches the business. A wider grid zooms out.</p></div>
                </div>
                <p className="text-xs text-muted">Normal: DataForSEO standard queue, results in about 5 minutes (up to 45). High: priority queue, about a minute.</p>
                <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-secondary">Data source: <b>SERP API: DataForSEO</b> (Google Maps, Google Search local pack, Local Finder)</p>
              </>)}

              {step(3, "Schedule", FREQS.find((f) => f.id === freq)?.label ?? "", <>
                <div><label className={label} htmlFor="rt-freq">How often should this scan run?</label>
                  <select id="rt-freq" value={freq} onChange={(e) => setFreq(e.target.value as Freq)} className={input}>{FREQS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
                {freq !== "once" && <>
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className={label} htmlFor="rt-start">Starting</label><input id="rt-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className={input} /></div>
                    <div><label className={label} htmlFor="rt-time">Run at</label><input id="rt-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={input} /></div>
                  </div>
                  {freq === "weekly" && <div><span className={label}>Day</span><div className="flex flex-wrap gap-1">{DAYS.map((d, i) => <button key={d} type="button" className={cn(seg(days[0] === i), "flex-none px-2.5")} onClick={() => setDays([i])}>{d}</button>)}</div></div>}
                  {freq === "daily" && <>
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"><span><span className="block font-medium">Run on any days</span><span className="text-xs text-secondary">Toggle to run on specific days or any day</span></span><Switch label="Run on any days" on={anyDay} onChange={setAnyDay} /></div>
                    {!anyDay && <div className="flex flex-wrap gap-1">{DAYS.map((d, i) => <button key={d} type="button" className={cn(seg(days.includes(i)), "flex-none px-2.5")} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>)}</div>}
                  </>}
                  {(freq === "monthly" || freq === "twice_monthly") && <div><label className={label} htmlFor="rt-dom">Day of the month{freq === "twice_monthly" ? " (and 14 days later)" : ""}</label><input id="rt-dom" type="number" min={1} max={28} value={dom} onChange={(e) => setDom(Number(e.target.value))} className={input} /></div>}
                  {freq === "custom" && <div><label className={label} htmlFor="rt-every">Every how many days</label><input id="rt-every" type="number" min={1} max={365} value={every} onChange={(e) => setEvery(Number(e.target.value))} className={input} /></div>}
                  <div><label className={label} htmlFor="rt-tz">Timezone</label><input id="rt-tz" list="rt-zones" value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Type to search a timezone" className={input} /><datalist id="rt-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist></div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"><span className="font-medium">Schedule on</span><Switch label="Schedule on" on={enabled} onChange={setEnabled} /></div>
                  <p className="text-xs text-muted">Scheduled runs start with the server&apos;s automatic jobs (twice a day), so a run can begin a few hours after the set time. They use the same grid each time, so runs compare point by point.</p>
                </>}
              </>)}

              {step(4, "Review and save", `${est.searches.toLocaleString()} searches`, <>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={label} htmlFor="rt-tags">Scan tags</label><input id="rt-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Twinsburg, Official" className={input} /></div>
                  <div><label className={label} htmlFor="rt-group">Group</label><select id="rt-group" value={groupId} onChange={(e) => setGroupId(e.target.value)} className={input}><option value="">No group</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
                </div>
                <dl className="divide-y divide-hairline rounded-lg border border-border text-sm">
                  {[["Business", business?.name ?? "—"], ["Grid", `${shape} ${size}×${size}, ${active} active points`], ["Coverage", `${fmtDist(dist.coverageM, unit)} edge to edge · ${fmtDist(dist.spacingM, unit)} apart`], ["Keywords", String(kwCount)], ["Lists", lists.map((l) => LISTS.find((x) => x.id === l)!.label).join(", ")], ["Schedule", FREQS.find((f) => f.id === freq)!.label], ["Comparison", "Each run is compared with the run before"]].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 px-3 py-2"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
                  ))}
                </dl>
              </>)}
              {msg && <p className={cn("m-4 rounded-lg px-3 py-2 text-sm", msg.ok ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative")}>{msg.text}</p>}
              {confirm && (
                <div className="m-4 rounded-lg border border-warn bg-warn-soft p-3 text-sm">
                  <p className="font-medium">This run makes {confirm.searches.toLocaleString()} searches, about ${confirm.estimate.toFixed(2)}.</p>
                  <div className="mt-2 flex gap-2"><button type="button" onClick={() => { setConfirm(null); save(true, true); }} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-surface">Run it</button><button type="button" onClick={() => { setConfirm(null); router.push("/rank-tracker"); }} className="h-8 rounded-lg border border-border px-3 text-xs font-medium">Saved, don&apos;t run</button></div>
                </div>
              )}
            </div>
            <footer className="border-t border-border bg-surface-sunken px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="text-secondary"><span className="mr-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">Every run</span><b className="text-foreground">{active}</b> points × <b className="text-foreground">{kwCount}</b> keywords = <b className="text-foreground">{est.checks.toLocaleString()}</b> checks per list</span>
                <span className="text-right"><b className="text-sm tabular-nums">${est.cost.toFixed(4)}</b> <span className="text-secondary">per run</span></span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-3 text-muted">
                <span>{lists.map((l) => `${LISTS.find((x) => x.id === l)!.label} $${(est.checks * pricePerCheck(l, priority)).toFixed(4)}`).join(" · ")}</span>
                {perMonth > 0 && <span>about ${(est.cost * perMonth).toFixed(2)} a month</span>}
              </div>
            </footer>
          </aside>
        )}

        <div className="relative min-w-0 flex-1">
          <GMap apiKey={apiKey} center={center} business={business?.name} dots={dots} onDot={onDot} onMapClick={onMapClick} selectBox={tool === "select"} onSelectBox={onBox}
            polygon={tool === "draw" ? drawPts : polygon} drawing={tool === "draw"} onCenterMove={shape === "area" ? undefined : (lat, lng) => setCenter({ lat, lng })}
            fitKey={`${gridCenter?.lat}-${gridCenter?.lng}-${size}-${Math.round(dist.radiusM)}-${shape}-${polygon?.length ?? 0}`} className="absolute inset-0">
            {hide && <button type="button" onClick={() => setHide(false)} className="absolute left-3 top-3 z-10 inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium shadow">Show form</button>}
            <div className="absolute right-14 top-3 z-10 flex gap-1 rounded-lg border border-border bg-surface p-1 shadow">
              {([["toggle", MousePointer2, "Click points to turn them on or off"], ["select", SquareDashedMousePointer, "Drag a box to turn points off (again to turn on)"], ["add", Plus, "Click the map to add a point"], ["draw", Crosshair, "Draw an area"]] as const).map(([t, Icon, tip]) => (
                <button key={t} type="button" title={tip} aria-label={tip} onClick={() => { setTool(t); if (t === "draw") { setShape("area"); setDrawPts([]); } }} className={cn("grid size-8 place-items-center rounded-md", tool === t ? "bg-foreground text-surface" : "text-secondary hover:bg-surface-muted")}><Icon className="size-4" /></button>
              ))}
              <span className="mx-0.5 w-px bg-border" />
              <button type="button" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!undo.length} onClick={() => { setPoints(undo[undo.length - 1]); setUndo((u) => u.slice(0, -1)); }} className="grid size-8 place-items-center rounded-md text-secondary hover:bg-surface-muted disabled:opacity-30"><Undo2 className="size-4" /></button>
              <button type="button" title="Reset the grid" aria-label="Reset the grid" onClick={() => { if (gridCenter) changePoints(buildGrid({ lat: gridCenter.lat, lng: gridCenter.lng, shape, size, mode, radiusM: dist.radiusM, spacingM: dist.spacingM, polygon })); }} className="grid size-8 place-items-center rounded-md text-secondary hover:bg-surface-muted"><RotateCcw className="size-4" /></button>
            </div>
            <div className="absolute bottom-6 left-1/2 z-10 hidden -translate-x-1/2 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-surface/95 px-3 py-2 text-[11px] text-secondary shadow sm:flex">
              <span>Click a point to turn it off</span><span>Box tool: drag to select</span><span>+ tool: click the map to add a point</span><span><kbd className="rounded border border-border px-1">Ctrl</kbd>+<kbd className="rounded border border-border px-1">Z</kbd> undo</span><span>Drag the blue pin to move the grid</span>
              {active > MAX_POINTS && <span className="font-semibold text-negative">Too many points: at most {MAX_POINTS} active</span>}
              {points.length > 0 && <button type="button" onClick={() => changePoints(points.map((p) => ({ ...p, on: true })))} className="font-semibold text-accent"><X className="mr-0.5 inline size-3" />Turn all on</button>}
            </div>
          </GMap>
        </div>
      </div>
    </div>
  );
}
