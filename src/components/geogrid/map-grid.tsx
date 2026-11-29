"use client";

import { gridPoints, RANK_LEGEND, rankColor, type Ranks } from "@/lib/geogrid/shared";
import { cn } from "@/lib/utils";

const TILE = 256;
/** fixed decimals so the server and the browser print the same style (no hydration mismatch) */
const fx = (n: number) => n.toFixed(3);
const world = (lat: number, lng: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180), n = TILE * 2 ** z;
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};

/**
 * The scan view: a light street map (OpenStreetMap tiles) under a dot per grid point with its rank, coloured
 * 1 / 2-3 / 4-7 / 8-10 / 11-15 / 16-20 / not found. The viewport is the grid plus a margin, so the dots fill the
 * box at any radius; without a known centre the dots sit on a plain dotted background.
 * With `onPoint` every dot is a button (hover grows it, the selected one gets a pulsing blue ring).
 */
export function MapGrid({ ranks, center, radiusMiles, labels = true, selected, onPoint, className, overlay, zoomHint = false, focusDots = true }: {
  ranks: Ranks; center: { lat: number; lng: number } | null; radiusMiles: number | null;
  /** numbers on the dots (off for tiny thumbnails) */
  labels?: boolean;
  /** highlighted point [row, col] */
  selected?: [number, number] | null;
  onPoint?: (row: number, col: number) => void;
  className?: string;
  /** custom text and colours per dot instead of the rank (the delta matrix) */
  overlay?: (row: number, col: number) => { text: string; cls?: string; style?: React.CSSProperties } | null;
  /** a magnifier in the corner on hover (gallery thumbnails) */
  zoomHint?: boolean;
  /** false: dots are clickable but not tab stops (the card itself is) */
  focusDots?: boolean;
}) {
  const size = ranks.length;
  if (!size) return <div className={cn("grid aspect-square place-items-center rounded-lg bg-surface-muted text-xs text-muted", className)}>No points</div>;
  const margin = 0.065; // each side, as a share of the box

  // positions of the dots (percent of the box) and the map tiles behind them
  let pos: { x: number; y: number }[];
  const tiles: { key: string; src: string; left: number; top: number; w: number }[] = [];
  if (center && radiusMiles && radiusMiles > 0) {
    const pts = gridPoints(center.lat, center.lng, size, radiusMiles);
    const spanM = (2 * radiusMiles * 1609.34) / (1 - 2 * margin);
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
    const step = (1 - 2 * margin) / Math.max(1, size - 1);
    pos = Array.from({ length: size * size }, (_, i) => ({ x: (margin + (i % size) * step) * 100, y: (margin + Math.floor(i / size) * step) * 100 }));
  }
  // dot diameter as a share of the box: a bit smaller than the spacing (like 32 px dots on a 9 x 9 board)
  const dot = Math.min(9, ((1 - 2 * margin) / Math.max(1, size - 1)) * 100 * (size >= 9 ? 0.66 : 0.6));
  const found = ranks.flat().filter((r) => r != null && r <= 20).length;

  return (
    <div className={cn("group/grid relative aspect-square overflow-hidden rounded-lg bg-slate-100 [container-type:inline-size] dark:bg-surface-muted", className)}
      role={onPoint ? "group" : "img"} aria-label={`${size} by ${size} grid: in the top 20 at ${found} of ${size * size} points`}>
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element -- map tiles
        <img key={t.key} src={t.src} alt="" aria-hidden loading="lazy" draggable={false}
          className="pointer-events-none absolute max-w-none select-none opacity-60 grayscale-[60%] dark:opacity-40 dark:invert dark:hue-rotate-180"
          style={{ left: `${fx(t.left)}%`, top: `${fx(t.top)}%`, width: `${fx(t.w)}%`, height: `${fx(t.w)}%` }} />
      ))}
      {!tiles.length && <div aria-hidden className="absolute inset-0 opacity-80 [background-image:radial-gradient(#94a3b8_1px,transparent_1px)] [background-size:16px_16px]" />}
      {/* dashed guide lines through the points, like a survey grid */}
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {Array.from({ length: size }, (_, i) => {
          const a = pos[i], b = pos[(size - 1) * size + i], c2 = pos[i * size], d = pos[i * size + size - 1];
          return a && b && c2 && d ? (
            <g key={i} stroke="#000" strokeOpacity="0.08" strokeWidth="0.3" strokeDasharray="0.6 0.6">
              <line x1={fx(a.x)} y1={fx(a.y)} x2={fx(b.x)} y2={fx(b.y)} />
              <line x1={fx(c2.x)} y1={fx(c2.y)} x2={fx(d.x)} y2={fx(d.y)} />
            </g>
          ) : null;
        })}
      </svg>
      {ranks.flatMap((row, i) => row.map((rank, j) => {
        const p = pos[i * size + j];
        if (!p) return null;
        const o = overlay?.(i, j);
        const isSel = selected?.[0] === i && selected?.[1] === j;
        const text = o ? o.text : rank == null || rank > 20 ? "20+" : String(rank);
        const col = rankColor(rank);
        const cls = cn("absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[1.5px] font-extrabold leading-none tabular-nums shadow-[0_1.5px_0_rgb(0_0_0/0.25)]",
          o?.cls, onPoint && "cursor-pointer outline-none transition-transform duration-150 hover:z-20 hover:scale-125 focus-visible:ring-2 focus-visible:ring-accent", isSel && "z-10");
        const style: React.CSSProperties = {
          left: `${fx(p.x)}%`, top: `${fx(p.y)}%`, width: `${fx(dot)}%`, height: `${fx(dot)}%`,
          fontSize: labels ? `${fx(dot * (text.length > 3 ? 0.27 : text.length > 2 ? 0.32 : 0.42))}cqw` : 0,
          ...(o?.cls || o?.style ? o.style : { backgroundColor: col.bg, color: col.text, borderColor: col.border }),
        };
        const name = `Row ${i + 1}, column ${j + 1}: ${rank == null ? "not in the top 20" : `rank ${rank}`}`;
        const ring = isSel && <span aria-hidden className="pointer-events-none absolute -inset-[30%] animate-pulse rounded-full border-[3px] border-blue-600" />;
        return onPoint
          ? <button key={`${i}-${j}`} type="button" tabIndex={focusDots ? undefined : -1} onClick={(e) => { e.stopPropagation(); onPoint(i, j); }} aria-label={name} aria-pressed={isSel} className={cls} style={style}>{ring}{labels ? text : ""}</button>
          : <span key={`${i}-${j}`} aria-hidden className={cls} style={style}>{ring}{labels ? text : ""}</span>;
      }))}
      {zoomHint && (
        <span aria-hidden className="pointer-events-none absolute right-2 top-2 rounded-full bg-white/90 p-1.5 text-slate-700 opacity-0 shadow-md backdrop-blur-sm transition-opacity group-hover/grid:opacity-100">
          <svg className="size-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v6m3-3H7" /></svg>
        </span>
      )}
    </div>
  );
}

export function Legend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted", className)}>
      {RANK_LEGEND.map((l) => { const c = rankColor(l.rank); return <span key={l.label} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full border" style={{ backgroundColor: c.bg, borderColor: c.border }} />{l.label}</span>; })}
      <span className="text-faint">Map © OpenStreetMap contributors</span>
    </div>
  );
}
