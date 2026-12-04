"use client";

import { useEffect, useRef, useState } from "react";
import { dotColor, dotText } from "@/lib/rank-tracker/shared";

/** A line chart over runs, drawn at its real width. `invert`: lower values are drawn higher (ranks). */
export function LineChart({ series, labels, invert = false, height = 200, unit = "", max: fixedMax }: {
  series: { name: string; color: string; values: (number | null)[] }[]; labels: string[]; invert?: boolean; height?: number; unit?: string; max?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const all = series.flatMap((s) => s.values).filter((v): v is number => v != null);
  if (!all.length || labels.length < 1) return <div ref={ref} className="grid h-40 place-items-center text-sm text-muted">Not enough runs yet</div>;
  const pad = { l: 34, r: 12, t: 12, b: 24 };
  let lo = Math.min(...all), hi = fixedMax ?? Math.max(...all);
  if (invert) { lo = Math.max(1, Math.floor(lo - 1)); hi = Math.ceil(hi + 1); } else { lo = Math.min(0, lo); hi = hi || 1; }
  const n = labels.length;
  const x = (i: number) => pad.l + (n === 1 ? (w - pad.l - pad.r) / 2 : (i / (n - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => { const f = (v - lo) / (hi - lo || 1); return invert ? pad.t + f * (height - pad.t - pad.b) : height - pad.b - f * (height - pad.t - pad.b); };
  const ticks = Array.from({ length: 4 }, (_, i) => lo + ((hi - lo) * i) / 3);
  const every = Math.max(1, Math.ceil(n / Math.floor((w - 60) / 64)));
  return (
    <div ref={ref} className="relative w-full">
      <svg width={w} height={height} className="block" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (n - 1)); setHover(Math.max(0, Math.min(n - 1, i))); }}>
        {ticks.map((t) => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="var(--hairline)" /><text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--muted)">{t.toFixed(t % 1 ? 1 : 0)}{unit}</text></g>)}
        {labels.map((l, i) => (i % every === 0 || i === n - 1) && <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize={10} fill="var(--muted)">{l}</text>)}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
          return <g key={s.name}><polyline points={pts} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />{s.values.map((v, i) => v != null && <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4 : 2.5} fill={s.color} />)}</g>;
        })}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={height - pad.b} stroke="var(--border-strong)" strokeDasharray="3 3" />}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute top-1 z-10 rounded-md border border-border bg-surface px-2 py-1 text-[11px] shadow" style={{ left: Math.min(w - 150, Math.max(0, x(hover) + 8)) }}>
          <p className="font-medium">{labels[hover]}</p>
          {series.map((s) => <p key={s.name} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}: <b className="tabular-nums">{s.values[hover] == null ? "—" : `${s.values[hover]!.toFixed(1)}${unit}`}</b></p>)}
        </div>
      )}
    </div>
  );
}

/** A geo-grid as a PNG (white card, title, the dots on the street map when its tiles can be read). */
export async function gridPng(title: string, sub: string, points: { lat: number; lng: number }[], ranks: (number | null)[], file: string) {
  const S = 900, head = 70, c = document.createElement("canvas");
  c.width = S; c.height = S + head;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, S, S + head);
  g.fillStyle = "#111"; g.font = "600 22px system-ui, sans-serif"; g.fillText(title.slice(0, 70), 20, 32);
  g.fillStyle = "#666"; g.font = "14px system-ui, sans-serif"; g.fillText(sub.slice(0, 110), 20, 56);
  const TILE = 256;
  const world = (lat: number, lng: number, z: number) => { const s = Math.sin((lat * Math.PI) / 180), n = TILE * 2 ** z; return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }; };
  let z = 17, view = 0;
  for (; z >= 3; z--) {
    const a = points.map((p) => world(p.lat, p.lng, z));
    view = Math.max(Math.max(...a.map((p) => p.x)) - Math.min(...a.map((p) => p.x)), Math.max(...a.map((p) => p.y)) - Math.min(...a.map((p) => p.y)), 1) * 1.16 + 24;
    if (view <= 900) break;
  }
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  const cw = world((Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lngs) + Math.max(...lngs)) / 2, z);
  const left = cw.x - view / 2, top = cw.y - view / 2, k = S / view;
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + view) / TILE); tx++) for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + view) / TILE); ty++) {
    jobs.push(new Promise((res) => {
      const im = new Image(); im.crossOrigin = "anonymous";
      im.onload = () => { g.globalAlpha = 0.85; g.drawImage(im, (tx * TILE - left) * k, head + (ty * TILE - top) * k, TILE * k, TILE * k); g.globalAlpha = 1; res(); };
      im.onerror = () => res();
      im.src = `https://tile.openstreetmap.org/${z}/${((tx % 2 ** z) + 2 ** z) % 2 ** z}/${ty}.png`;
    }));
  }
  await Promise.all(jobs);
  const r = Math.max(9, Math.min(26, 380 / Math.sqrt(points.length)));
  points.forEach((p, i) => {
    const w = world(p.lat, p.lng, z), x = (w.x - left) * k, y = head + (w.y - top) * k, col = dotColor(ranks[i]);
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = col.bg; g.fill(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke();
    g.fillStyle = col.text; g.font = `600 ${Math.round(r * 0.85)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(dotText(ranks[i]), x, y + 1);
  });
  g.textAlign = "right"; g.textBaseline = "alphabetic"; g.fillStyle = "#777"; g.font = "11px system-ui, sans-serif"; g.fillText("Rankings: DataForSEO API · map © OpenStreetMap", S - 10, S + head - 8);
  let url: string;
  try { url = c.toDataURL("image/png"); } catch { return false; }
  const a = document.createElement("a"); a.href = url; a.download = `${file.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.png`; a.click();
  return true;
}
