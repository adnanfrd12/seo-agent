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

export interface GridFrame { title: string; sub: string; points: { lat: number; lng: number }[]; ranks: (number | null)[] }

/** Draws a geo-grid on a canvas: white card, title, the dots on the street map (OpenStreetMap tiles) when `tiles`. */
async function drawGrid(f: GridFrame, S = 900, tiles = true) {
  const head = Math.round(S * 0.078), c = document.createElement("canvas");
  c.width = S; c.height = S + head;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const k0 = S / 900;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, S, S + head);
  g.fillStyle = "#111"; g.font = `600 ${Math.round(22 * k0)}px system-ui, sans-serif`; g.fillText(f.title.slice(0, 70), 20 * k0, 32 * k0);
  g.fillStyle = "#666"; g.font = `${Math.round(14 * k0)}px system-ui, sans-serif`; g.fillText(f.sub.slice(0, 110), 20 * k0, 56 * k0);
  const TILE = 256, points = f.points;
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
  if (tiles) {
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
  } else { g.fillStyle = "#eef0ea"; g.fillRect(0, head, S, S); }
  const r = Math.max(9, Math.min(26, 380 / Math.sqrt(points.length))) * k0;
  points.forEach((p, i) => {
    const w = world(p.lat, p.lng, z), x = (w.x - left) * k, y = head + (w.y - top) * k, col = dotColor(f.ranks[i]);
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = col.bg; g.fill(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke();
    g.fillStyle = col.text; g.font = `600 ${Math.round(r * 0.85)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(dotText(f.ranks[i]), x, y + 1);
  });
  g.textAlign = "right"; g.textBaseline = "alphabetic"; g.fillStyle = "#777"; g.font = `${Math.round(11 * k0)}px system-ui, sans-serif`; g.fillText(`Rankings: DataForSEO API${tiles ? " · map © OpenStreetMap" : ""}`, S - 10, S + head - 8);
  return c;
}

function save(url: string, file: string, ext: string) {
  const a = document.createElement("a"); a.href = url; a.download = `${file.replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.${ext}`; a.click();
}

/** A geo-grid as a PNG. */
export async function gridPng(title: string, sub: string, points: { lat: number; lng: number }[], ranks: (number | null)[], file: string) {
  const c = await drawGrid({ title, sub, points, ranks });
  let url: string;
  try { url = c.toDataURL("image/png"); } catch { return false; }
  save(url, file, "png");
  return true;
}

/** Several runs of one keyword as an animated GIF, oldest first (one frame per run). */
export async function gridGif(frames: GridFrame[], file: string, delayMs = 1200) {
  if (!frames.length) return false;
  const S = 600;
  let tiles = true;
  const pix: ImageData[] = [];
  for (const f of frames) {
    let c = await drawGrid(f, S, tiles);
    try { pix.push(c.getContext("2d")!.getImageData(0, 0, c.width, c.height)); }
    catch { tiles = false; pix.length = 0; c = await drawGrid(f, S, false); pix.push(c.getContext("2d")!.getImageData(0, 0, c.width, c.height)); }
  }
  if (!tiles && pix.length < frames.length) { pix.length = 0; for (const f of frames) { const c = await drawGrid(f, S, false); pix.push(c.getContext("2d")!.getImageData(0, 0, c.width, c.height)); } }
  const bytes = encodeGif(pix[0].width, pix[0].height, pix.map((p) => p.data), Math.round(delayMs / 10));
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/gif" }));
  save(url, file, "gif");
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

/** A fixed 256-colour palette: a 6×6×6 colour cube and 40 greys. */
function paletteIndex(r: number, g: number, b: number) {
  if (Math.abs(r - g) < 12 && Math.abs(g - b) < 12) return 216 + Math.round(((r + g + b) / 3 / 255) * 39);
  return Math.round(r / 51) * 36 + Math.round(g / 51) * 6 + Math.round(b / 51);
}
function encodeGif(w: number, h: number, frames: Uint8ClampedArray[], delayCs: number) {
  const out: number[] = [];
  const u16 = (v: number) => out.push(v & 255, (v >> 8) & 255);
  out.push(...[..."GIF89a"].map((c) => c.charCodeAt(0)));
  u16(w); u16(h); out.push(0xf7, 0, 0);
  for (let i = 0; i < 216; i++) out.push(Math.floor(i / 36) * 51, (Math.floor(i / 6) % 6) * 51, (i % 6) * 51);
  for (let i = 0; i < 40; i++) { const v = Math.round((i / 39) * 255); out.push(v, v, v); }
  out.push(0x21, 0xff, 0x0b, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  for (const px of frames) {
    const idx = new Uint8Array(w * h);
    for (let i = 0; i < idx.length; i++) idx[i] = paletteIndex(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    out.push(0x21, 0xf9, 4, 0); u16(delayCs); out.push(0, 0);
    out.push(0x2c); u16(0); u16(0); u16(w); u16(h); out.push(0);
    out.push(8);
    const data = lzw(idx, 8);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.push(n); for (let j = 0; j < n; j++) out.push(data[i + j]); }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}
function lzw(idx: Uint8Array, min: number) {
  const clear = 1 << min, eoi = clear + 1;
  let size = min + 1, next = eoi + 1, table = new Map<number, number>();
  const out: number[] = [];
  let cur = 0, bits = 0;
  const emit = (code: number) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>>= 8; bits -= 8; } };
  emit(clear);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], key = (prefix << 8) | k, hit = table.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); next = eoi + 1; size = min + 1; table = new Map(); }
    else { if (next >= 1 << size) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) out.push(cur & 255);
  return out;
}
