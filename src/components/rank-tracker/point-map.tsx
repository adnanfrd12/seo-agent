"use client";

import { dotColor, dotText } from "@/lib/rank-tracker/shared";
import { cn } from "@/lib/utils";

const TILE = 256;
const world = (lat: number, lng: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180), n = TILE * 2 ** z;
  return { x: ((lng + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
};
const fx = (n: number) => n.toFixed(3);

/**
 * A static geo-grid (thumbnails, comparisons, the progressive report, print): a light street map (OpenStreetMap
 * tiles) fitted to the points, with a ranked dot per point. Works for any shape (square, circle, drawn area).
 * `ranks[i]` belongs to `points[i]`: a number, null (not in the top 20) or -1 (not searched).
 */
export function PointMap({ points, ranks, labels = true, center, selected, onPoint, className, dot = "auto", delta, plain = false }: {
  points: { lat: number; lng: number }[]; ranks: (number | null)[]; labels?: boolean; center?: { lat: number; lng: number } | null;
  selected?: number | null; onPoint?: (i: number) => void; className?: string; dot?: "auto" | number;
  /** per point: rank change (positive = moved up), shown instead of the rank */
  delta?: (number | null)[] | null;
  /** just the dots on a light background, no map tiles */
  plain?: boolean;
}) {
  if (!points.length) return <div className={cn("grid aspect-square place-items-center rounded-lg bg-surface-muted text-xs text-muted", className)}>No points</div>;
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  const c = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  // the box: the larger of the two spans, with a margin, as a square in world pixels
  let z = 17, view = 0, left = 0, top = 0;
  for (; z >= 3; z--) {
    const a = points.map((p) => world(p.lat, p.lng, z));
    const w = Math.max(...a.map((p) => p.x)) - Math.min(...a.map((p) => p.x)), h = Math.max(...a.map((p) => p.y)) - Math.min(...a.map((p) => p.y));
    view = Math.max(w, h, 1) * 1.16 + 24;
    if (view <= 900) break;
  }
  const cw = world(c.lat, c.lng, z);
  left = cw.x - view / 2; top = cw.y - view / 2;
  const pos = points.map((p) => { const w = world(p.lat, p.lng, z); return { x: ((w.x - left) / view) * 100, y: ((w.y - top) / view) * 100 }; });
  const tiles: { key: string; src: string; l: number; t: number; w: number }[] = [];
  const max = 2 ** z;
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + view) / TILE); tx++) for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + view) / TILE); ty++) {
    if (ty < 0 || ty >= max) continue;
    tiles.push({ key: `${tx}-${ty}`, src: `https://tile.openstreetmap.org/${z}/${((tx % max) + max) % max}/${ty}.png`, l: ((tx * TILE - left) / view) * 100, t: ((ty * TILE - top) / view) * 100, w: (TILE / view) * 100 });
  }
  const n = Math.sqrt(points.length);
  const size = dot === "auto" ? Math.max(4.2, Math.min(9, 62 / Math.max(3, n))) : dot;
  const home = center ? (() => { const w = world(center.lat, center.lng, z); return { x: ((w.x - left) / view) * 100, y: ((w.y - top) / view) * 100 }; })() : null;
  return (
    <div className={cn("relative aspect-square overflow-hidden rounded-lg [container-type:inline-size]", plain ? "bg-[#eaf5ea]" : "bg-[#eef0ea]", className)}>
      {!plain && tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.key} src={t.src} alt="" draggable={false} loading="lazy" className="pointer-events-none absolute max-w-none select-none opacity-90 saturate-[.55]" style={{ left: `${fx(t.l)}%`, top: `${fx(t.t)}%`, width: `${fx(t.w)}%`, height: `${fx(t.w)}%` }} />
      ))}
      {home && <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-white bg-[#1d4ed8]" style={{ left: `${fx(home.x)}%`, top: `${fx(home.y)}%` }} aria-hidden />}
      {pos.map((p, i) => {
        const r = ranks[i];
        const d = delta?.[i];
        const col = delta ? (d == null ? { bg: "#cbd5e1", text: "#334155" } : d > 0 ? { bg: "#16a34a", text: "#fff" } : d < 0 ? { bg: "#dc2626", text: "#fff" } : { bg: "#94a3b8", text: "#fff" }) : dotColor(r);
        const text = delta ? (d == null ? "–" : d > 0 ? `+${d}` : String(d)) : dotText(r);
        const Tag = onPoint ? "button" : "span";
        return (
          <Tag key={i} {...(onPoint ? { type: "button" as const, onClick: () => onPoint(i), "aria-label": `Point ${i + 1}: ${text}` } : {})}
            className={cn("absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full font-semibold leading-none tabular-nums shadow-[0_1px_2px_rgba(0,0,0,.35)] ring-1 ring-white/80", onPoint && "transition-transform hover:z-10 hover:scale-125", selected === i && "z-10 ring-[3px] ring-[#2563eb]")}
            style={{ left: `${fx(p.x)}%`, top: `${fx(p.y)}%`, width: `${size}cqw`, height: `${size}cqw`, background: col.bg, color: col.text, fontSize: labels ? `${size * 0.42}cqw` : 0, ...("ring" in col && col.ring ? { boxShadow: `inset 0 0 0 1.5px ${col.ring}` } : {}) }}>
            {labels ? text : null}
          </Tag>
        );
      })}
      {!plain && <span className="pointer-events-none absolute bottom-0.5 right-1 text-[8px] text-black/45">© OpenStreetMap</span>}
    </div>
  );
}

/** The colour legend under a map. */
export function DotLegend({ className }: { className?: string }) {
  const items: [string, number | null | -1][] = [["1", 1], ["2", 2], ["3", 3], ["4", 4], ["5", 5], ["6", 6], ["7", 7], ["8", 8], ["9–20", 9], ["20+ not found", null], ["E error, retry available", -1]];
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary", className)}>
      {items.map(([l, r]) => <span key={l} className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full" style={{ background: dotColor(r as number | null).bg, boxShadow: dotColor(r as number | null).ring ? `inset 0 0 0 1.5px ${dotColor(r as number | null).ring}` : undefined }} />{l}</span>)}
    </div>
  );
}
