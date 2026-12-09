"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export const SECTION_JUMP = "seo-section-jump";

export function sectionHash() {
  try { return decodeURIComponent(location.hash.slice(1)); } catch { return ""; }
}

/** Keep an intentional jump aligned as sections stream in above it, until the reader takes over. */
export function HashScroll() {
  const path = usePathname();
  useEffect(() => {
    const main = document.querySelector<HTMLElement>("[data-dashboard-scroll]");
    if (!main) return;
    let id = "";
    let frame = 0;
    let expires: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { id = ""; clearTimeout(expires); cancelAnimationFrame(frame); frame = 0; };
    const align = () => {
      frame = 0;
      if (!id) return;
      const next = document.getElementById(id);
      if (!next || !main.contains(next)) return;
      const offset = parseFloat(getComputedStyle(next).scrollMarginTop) || 0;
      const y = main.scrollTop + next.getBoundingClientRect().top - main.getBoundingClientRect().top - offset;
      const position = Math.max(0, Math.min(y, main.scrollHeight - main.clientHeight));
      if (Math.abs(main.scrollTop - position) > 1) main.scrollTop = position;
    };
    const schedule = () => { if (id && !frame) frame = requestAnimationFrame(align); };
    const start = () => { stop(); id = sectionHash(); if (id) { schedule(); expires = setTimeout(stop, 60_000); } };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.download || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return;
      // Hash-only links inside reports inherit the active date, resource and search filters.
      if (url.search && url.searchParams.toString() !== new URLSearchParams(location.search).toString()) return;
      let destination: HTMLElement | null;
      try { destination = document.getElementById(decodeURIComponent(url.hash.slice(1))); } catch { return; }
      if (!destination || !main.contains(destination)) return;
      event.preventDefault();
      if (location.hash !== url.hash) history.pushState(null, "", `${location.pathname}${location.search}${url.hash}`);
      window.dispatchEvent(new Event(SECTION_JUMP));
      destination.focus({ preventScroll: true });
    };
    const onKey = (e: KeyboardEvent) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) stop(); };
    const ro = new ResizeObserver(schedule);
    if (main.firstElementChild) ro.observe(main.firstElementChild);
    const mo = new MutationObserver(schedule);
    mo.observe(main, { childList: true, subtree: true });
    main.addEventListener("scroll", schedule, { passive: true });
    for (const event of ["wheel", "touchstart", "pointerdown"]) main.addEventListener(event, stop, { passive: true });
    for (const event of ["hashchange", "popstate", SECTION_JUMP]) window.addEventListener(event, start);
    window.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick, true);
    start();
    return () => {
      stop();
      ro.disconnect();
      mo.disconnect();
      main.removeEventListener("scroll", schedule);
      for (const event of ["wheel", "touchstart", "pointerdown"]) main.removeEventListener(event, stop);
      for (const event of ["hashchange", "popstate", SECTION_JUMP]) window.removeEventListener(event, start);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick, true);
    };
  }, [path]);
  return null;
}
