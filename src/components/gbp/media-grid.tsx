"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MediaItem { key: string; url: string | null; thumb: string; format: string | null; at: string | null; title: string; link: string | null }

const fmtDay = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const isVideo = (m: MediaItem) => m.format === "VIDEO";

/** A location's photos and videos: Photos / Videos tick boxes, and a click opens the picture large, like Google's photo page. */
export function MediaGrid({ items }: { items: MediaItem[] }) {
  const [photos, setPhotos] = useState(true);
  const [videos, setVideos] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const shown = items.filter((m) => (isVideo(m) ? videos : photos));
  const nPhotos = items.filter((m) => !isVideo(m)).length, nVideos = items.length - nPhotos;
  const cur = open == null ? null : shown[open] ?? null;

  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i == null ? i : Math.min(shown.length - 1, i + 1)));
      if (e.key === "ArrowLeft") setOpen((i) => (i == null ? i : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, shown.length]);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={photos} onChange={(e) => { setPhotos(e.target.checked); setOpen(null); }} className="accent-[var(--color-accent)]" />Photos <span className="text-muted">({nPhotos})</span></label>
        <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={videos} onChange={(e) => { setVideos(e.target.checked); setOpen(null); }} className="accent-[var(--color-accent)]" />Videos <span className="text-muted">({nVideos})</span></label>
        <span className="text-xs text-muted">Showing {shown.length} of {items.length}</span>
      </div>
      {shown.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">{shown.map((m, i) => (
          <li key={m.key} className="overflow-hidden rounded-lg border border-border">
            <button type="button" onClick={() => setOpen(i)} title={m.title} className="block w-full">
              <img src={m.thumb} alt={m.title} loading="lazy" className="aspect-[4/3] w-full object-cover" />
            </button>
            <div className="p-2 text-[11px]">
              <p className="flex items-center gap-1 text-secondary"><span className={cn("size-1.5 rounded-full", isVideo(m) ? "bg-accent" : "bg-positive")} />{isVideo(m) ? "Video" : "Photo"} · {fmtDay(m.at)}</p>
            </div>
          </li>
        ))}</ul>
      ) : <p className="text-sm text-muted">Nothing to show: tick Photos or Videos.</p>}

      {cur && (
        <div role="dialog" aria-modal="true" aria-label={cur.title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setOpen(null)}>
          <div className="relative flex max-h-full max-w-5xl flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            {isVideo(cur) && cur.url ? <video src={cur.url} poster={cur.thumb} controls className="max-h-[75vh] max-w-full rounded-lg" />
              : <img src={cur.url ?? cur.thumb} alt={cur.title} className="max-h-[75vh] max-w-full rounded-lg object-contain" />}
            <div className="flex w-full flex-wrap items-center justify-between gap-2 text-sm text-white">
              <span className="truncate">{cur.title} · {fmtDay(cur.at)} · {open! + 1} of {shown.length}</span>
              {cur.link && <a href={cur.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">Open the post <ExternalLink className="size-3.5" /></a>}
            </div>
            <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="absolute -top-2 -right-2 rounded-full bg-white p-1 text-black"><X className="size-4" /></button>
          </div>
          {open! > 0 && <button type="button" aria-label="Previous" onClick={(e) => { e.stopPropagation(); setOpen(open! - 1); }} className="absolute left-3 rounded-full bg-white/90 p-2 text-black"><ChevronLeft className="size-5" /></button>}
          {open! < shown.length - 1 && <button type="button" aria-label="Next" onClick={(e) => { e.stopPropagation(); setOpen(open! + 1); }} className="absolute right-3 rounded-full bg-white/90 p-2 text-black"><ChevronRight className="size-5" /></button>}
        </div>
      )}
    </>
  );
}
