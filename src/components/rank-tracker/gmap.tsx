"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- the Google Maps JavaScript API is loaded at runtime, without type packages */

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The interactive map (Google Maps JavaScript API). Draws one round dot per grid point (LBM style: colour by rank,
 * the rank inside), the business pin, an optional drawn area and a selection box. Everything else (what the dots
 * mean, what a click does) is decided by the parent.
 */
let loading: Promise<any> | null = null;
function loadMaps(key: string): Promise<any> {
  const w = window as any;
  if (w.google?.maps?.Map) return Promise.resolve(w.google);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const cb = `__rtMaps${Date.now()}`;
    w[cb] = () => { resolve(w.google); delete w[cb]; };
    w.gm_authFailure = () => reject(new Error("Google rejected the Maps API key (check that Maps JavaScript API is enabled and the key allows this site)."));
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => { loading = null; reject(new Error("Couldn't load Google Maps.")); };
    document.head.appendChild(s);
  });
  return loading;
}

export interface MapDot { lat: number; lng: number; bg: string; text: string; label: string; faded?: boolean; title?: string }

export function GMap({
  apiKey, center, dots, selected, onDot, onMapClick, polygon, drawing, onCenterMove, selectBox, onSelectBox, fitKey, className, business, hidePin, fitPad, children,
}: {
  apiKey: string | null; center: { lat: number; lng: number } | null; dots: MapDot[]; selected?: number | null;
  onDot?: (i: number, shift: boolean) => void; onMapClick?: (lat: number, lng: number) => void;
  polygon?: [number, number][] | null; drawing?: boolean; onCenterMove?: (lat: number, lng: number) => void;
  /** drag on the map draws a box (turning points off), instead of panning */
  selectBox?: boolean; onSelectBox?: (b: { north: number; south: number; east: number; west: number }) => void;
  /** the map refits to the dots whenever this changes */
  fitKey?: string; className?: string; business?: string | null; hidePin?: boolean;
  /** room (px) to leave around the dots when fitting, e.g. for overlays */
  fitPad?: { top: number; bottom: number; left: number; right: number }; children?: React.ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const g = useRef<any>(null);
  const markers = useRef<any[]>([]);
  const pin = useRef<any>(null);
  const poly = useRef<any>(null);
  const handlers = useRef({ onDot, onMapClick, onCenterMove, onSelectBox, drawing, selectBox });
  useEffect(() => { handlers.current = { onDot, onMapClick, onCenterMove, onSelectBox, drawing, selectBox }; });
  const [error, setError] = useState<string | null>(apiKey ? null : "Add the Google Maps API key (Settings → Integrations → Google Maps Platform) to show the interactive map.");
  const [ready, setReady] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(0);

  useEffect(() => {
    if (!apiKey || !el.current) return;
    let alive = true;
    loadMaps(apiKey).then((google) => {
      if (!alive || !el.current || map.current) return;
      g.current = google;
      map.current = new google.maps.Map(el.current, {
        center: center ?? { lat: 39.5, lng: -98.35 }, zoom: center ? 12 : 4, mapTypeControl: false, streetViewControl: false, fullscreenControl: true,
        clickableIcons: false, gestureHandling: "greedy", styles: [{ featureType: "poi", elementType: "labels.icon", stylers: [{ visibility: "off" }] }],
      });
      map.current.addListener("zoom_changed", () => setZoomLevel(map.current.getZoom() ?? 0));
      map.current.addListener("click", (e: any) => handlers.current.onMapClick?.(e.latLng.lat(), e.latLng.lng()));
      // drag-select: a rectangle while the mouse is held (selectBox mode)
      let start: any = null, rect: any = null;
      map.current.addListener("mousedown", (e: any) => { if (!handlers.current.selectBox) return; start = e.latLng; rect = new google.maps.Rectangle({ map: map.current, bounds: new google.maps.LatLngBounds(start, start), strokeColor: "#2563eb", strokeWeight: 1, fillColor: "#2563eb", fillOpacity: 0.08, clickable: false }); });
      map.current.addListener("mousemove", (e: any) => { if (start && rect) rect.setBounds(new google.maps.LatLngBounds({ lat: Math.min(start.lat(), e.latLng.lat()), lng: Math.min(start.lng(), e.latLng.lng()) }, { lat: Math.max(start.lat(), e.latLng.lat()), lng: Math.max(start.lng(), e.latLng.lng()) })); });
      const end = () => { if (!rect) return; const b = rect.getBounds(); rect.setMap(null); rect = null; start = null; handlers.current.onSelectBox?.({ north: b.getNorthEast().lat(), east: b.getNorthEast().lng(), south: b.getSouthWest().lat(), west: b.getSouthWest().lng() }); };
      map.current.addListener("mouseup", end);
      document.addEventListener("mouseup", end);
      setReady(true);
    }).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  useEffect(() => { if (ready) map.current.setOptions({ draggable: !selectBox, draggableCursor: drawing ? "crosshair" : selectBox ? "crosshair" : null }); }, [ready, selectBox, drawing]);

  // dots
  useEffect(() => {
    if (!ready) return;
    const google = g.current;
    markers.current.forEach((m) => m.setMap(null));
    // dot size follows the on-screen gap between neighbouring points, so a dense grid never overlaps
    const n = dots.length;
    let scale = n > 300 ? 8 : n > 170 ? 9.5 : n > 100 ? 11 : 13;
    if (n > 1 && zoomLevel) {
      const k = 256 * 2 ** zoomLevel / 256;
      const px = (d: MapDot) => { const s = Math.sin((d.lat * Math.PI) / 180); return { x: ((d.lng + 180) / 360) * 256 * k, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * k }; };
      const a = px(dots[0]);
      const gap = Math.min(...dots.slice(1).map((d) => { const b = px(d); return Math.hypot(b.x - a.x, b.y - a.y); }));
      if (gap > 0) scale = Math.max(3.5, Math.min(14, gap * 0.45));
    }
    markers.current = dots.map((d, i) => {
      const m = new google.maps.Marker({
        map: map.current, position: { lat: d.lat, lng: d.lng }, title: d.title, zIndex: selected === i ? 1000 : 10 + i, optimized: true,
        icon: { path: google.maps.SymbolPath.CIRCLE, scale: selected === i ? scale + 3 : scale, fillColor: d.bg, fillOpacity: d.faded ? 0.35 : 1, strokeColor: selected === i ? "#2563eb" : "#ffffff", strokeWeight: selected === i ? 3 : 1.5 },
        label: d.label && scale >= 7 ? { text: d.label, color: d.faded ? "#64748b" : d.text, fontSize: `${Math.max(9, Math.round(scale * 0.85))}px`, fontWeight: "600" } : null,
      });
      m.addListener("click", (e: any) => handlers.current.onDot?.(i, !!e?.domEvent?.shiftKey));
      return m;
    });
  }, [ready, dots, selected, zoomLevel]);

  // business pin (draggable when the parent moves the grid)
  useEffect(() => {
    if (!ready || !center) return;
    const google = g.current;
    if (!pin.current) {
      pin.current = new google.maps.Marker({ map: map.current, zIndex: 2000, title: business ?? "Business", icon: { path: "M0-16c-5 0-9 4-9 9 0 7 9 16 9 16s9-9 9-16c0-5-4-9-9-9z", fillColor: "#1d4ed8", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2, scale: 1.1, anchor: new google.maps.Point(0, 9) } });
      pin.current.addListener("dragend", (e: any) => handlers.current.onCenterMove?.(e.latLng.lat(), e.latLng.lng()));
    }
    pin.current.setPosition(center);
    pin.current.setMap(hidePin ? null : map.current);
    pin.current.setDraggable(!!onCenterMove);
    pin.current.setTitle(business ?? "Business");
  }, [ready, center, onCenterMove, business, hidePin]);

  // drawn area
  useEffect(() => {
    if (!ready) return;
    const google = g.current;
    if (poly.current) { poly.current.setMap(null); poly.current = null; }
    if (polygon && polygon.length >= 2) poly.current = new google.maps.Polygon({ map: map.current, paths: polygon.map(([lat, lng]) => ({ lat, lng })), strokeColor: "#2563eb", strokeWeight: 2, fillColor: "#2563eb", fillOpacity: 0.06, clickable: false });
  }, [ready, polygon]);

  // fit to the dots
  useEffect(() => {
    if (!ready) return;
    const google = g.current;
    const pts = dots.length ? dots : center ? [center] : [];
    if (!pts.length) return;
    if (pts.length === 1) { map.current.setCenter(pts[0]); map.current.setZoom(13); return; }
    const b = new google.maps.LatLngBounds();
    pts.forEach((p) => b.extend(p));
    const fit = () => map.current.fitBounds(b, fitPad ?? 28);
    fit();
    // fit again when the map's box changes size (the page settling, the window or a panel resizing)
    let last = "", t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(([e]) => {
      const k = `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`;
      if (k === last) return;
      last = k;
      clearTimeout(t); t = setTimeout(fit, 150);
    });
    if (el.current) ro.observe(el.current);
    return () => { ro.disconnect(); clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitKey]);

  return (
    <div className={cn("relative overflow-hidden bg-[#eef0ea]", className)}>
      <div ref={el} className="absolute inset-0" />
      {error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-secondary">{error}</div>}
      {!error && !ready && <div className="absolute inset-0 grid place-items-center text-sm text-muted">Loading Google Maps…</div>}
      {children}
    </div>
  );
}
