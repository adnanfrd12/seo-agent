"use client";

import { band, gridPoints, type Ranks } from "@/lib/geogrid/shared";
import { cn } from "@/lib/utils";

/** Rank dot colours: the dashboard's positive / warn / negative tokens. */
export const DOT: Record<ReturnType<typeof band>, string> = {
  top3: "bg-positive text-white",
  top10: "bg-positive/65 text-white",
  top20: "bg-warn text-white",
  none: "bg-negative text-white",
};
export const BAND_LABEL = [["top3", "1–3"], ["top10", "4–10"], ["top20", "11–20"], ["none", "Not in top 20"]] as const;

const TILE = 256;
/** fixed decimals so the server and the browser print the same style (no hydration mismatch) */
const fx = (n: number) => n.toFixed(3);
const world = (lat: number, lng: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180), n = TILE * 2 ** z;
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

/**
 * The scan view: light street map (OpenStreetMap tiles) under a dot per grid point with its rank. The
 * viewport is the grid plus a margin, so the dots fill the box at any radius; without a known centre the dots sit
 * on a plain background.
 */
export function MapGrid({ ranks, center, radiusMiles, labels = true, selected, onPoint, className, overlay }: {
  ranks: Ranks; center: { lat: number; lng: number } | null; radiusMiles: number | null;
  /** numbers on the dots (off for tiny thumbnails) */
  labels?: boolean;
  /** highlighted point [row, col] */
  selected?: [number, number] | null;
  onPoint?: (row: number, col: number) => void;
  className?: string;
  /** custom text per dot instead of the rank (the delta matrix) */
  overlay?: (row: number, col: number) => { text: string; cls: string } | null;
}) {
  const size = ranks.length;
  if (!size) return <div className={cn("grid aspect-square place-items-center rounded-lg bg-surface-muted text-xs text-muted", className)}>No points</div>;
  const margin = 0.12; // each side, as a share of the box

  // positions of the dots (percent of the box) and the map tiles behind them
  let pos: { x: number; y: number }[];
  let tiles: { key: string; src: string; left: number; top: number; w: number }[] = [];
  if (center && radiusMiles && radiusMiles > 0) {
    const pts = gridPoints(center.lat, center.lng, size, radiusMiles);
    const spanM = 2 * radiusMiles * 1609.34 / (1 - 2 * margin);
    const z = Math.max(3, Math.min(17, Math.floor(Math.log2((156543.03 * Math.cos((center.lat * Math.PI) / 180) * 512) / spanM))));
    const mpp = (156543.03 * Math.cos((center.lat * Math.PI) / 180)) / 2 ** z;
    const view = spanM / mpp; // the box in world pixels at zoom z
    const c = world(center.lat, center.lng, z);
    const left = c.x - view / 2, top = c.y - view / 2;
    pos = pts.map((p) => { const w = world(p.lat, p.lng, z); return { x: ((w.x - left) / view) * 100, y: ((w.y - top) / view) * 100 }; });
    const max = 2 ** z;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + view) / TILE); tx++) {
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + view) / TILE); ty++) {
        if (ty < 0 || ty >= max) continue;
        const wx = ((tx % max) + max) % max;
        tiles.push({ key: `${tx}-${ty}`, src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`, left: ((tx * TILE - left) / view) * 100, top: ((ty * TILE - top) / view) * 100, w: (TILE / view) * 100 });
      }
    }
  } else {
    tiles = [];
    const step = (1 - 2 * margin) / Math.max(1, size - 1);
    pos = Array.from({ length: size * size }, (_, i) => ({ x: (margin + (i % size) * step) * 100, y: (margin + Math.floor(i / size) * step) * 100 }));
  }
  const dot = Math.min(8.5, (1 - 2 * margin) / Math.max(1, size - 1) * 100 * 0.78); // dot diameter, % of the box

  return (
    <div className={cn("relative aspect-square overflow-hidden rounded-lg bg-surface-muted [container-type:inline-size]", className)}
      role={onPoint ? "group" : "img"} aria-label={`${size} by ${size} grid: in the top 20 at ${ranks.flat().filter((r) => r != null && r <= 20).length} of ${size * size} points`}>
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element -- map tiles
        <img key={t.key} src={t.src} alt="" aria-hidden loading="lazy" draggable={false}
          className="pointer-events-none absolute max-w-none select-none opacity-70 grayscale-[70%] dark:opacity-50 dark:invert dark:hue-rotate-180"
          style={{ left: `${fx(t.left)}%`, top: `${fx(t.top)}%`, width: `${fx(t.w)}%`, height: `${fx(t.w)}%` }} />
      ))}
      {!tiles.length && <div aria-hidden className="absolute inset-0 bg-[linear-gradient(var(--hairline)_1px,transparent_1px),linear-gradient(90deg,var(--hairline)_1px,transparent_1px)] bg-[size:12.5%_12.5%]" />}
      {ranks.flatMap((row, i) => row.map((rank, j) => {
        const p = pos[i * size + j];
        if (!p) return null;
        const o = overlay?.(i, j);
        const isSel = selected?.[0] === i && selected?.[1] === j;
        const text = o ? o.text : rank == null ? "20+" : String(rank);
        const cls = cn("absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full font-semibold leading-none shadow-sm ring-1 ring-white/80 tabular-nums",
          o ? o.cls : DOT[band(rank)], isSel && "z-10 ring-2 ring-foreground", onPoint && "transition-transform hover:scale-110");
        const style = { left: `${fx(p.x)}%`, top: `${fx(p.y)}%`, width: `${fx(dot)}%`, height: `${fx(dot)}%`, fontSize: labels ? `${fx(dot * (text.length > 2 ? 0.3 : 0.42))}cqw` : 0 };
        const name = `Row ${i + 1}, column ${j + 1}: ${rank == null ? "not in the top 20" : `rank ${rank}`}`;
        // plain dots inside a clickable card (a button can't hold buttons); buttons when a point can be picked
        return onPoint
          ? <button key={`${i}-${j}`} type="button" onClick={() => onPoint(i, j)} aria-label={name} className={cls} style={style}>{labels ? text : ""}</button>
          : <span key={`${i}-${j}`} aria-hidden className={cls} style={style}>{labels ? text : ""}</span>;
      }))}
    </div>
  );
}

export function Legend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted", className)}>
      {BAND_LABEL.map(([k, l]) => <span key={k} className="inline-flex items-center gap-1"><span className={cn("size-2.5 rounded-full", DOT[k])} />{l}</span>)}
      <span className="text-faint">Map © OpenStreetMap contributors</span>
    </div>
  );
}
