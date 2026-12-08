"use client";

import { useEffect } from "react";

/**
 * Opening `/page#section` scrolls to that section, but sections above it are still streaming in and push it down.
 * This keeps the section in view while the page settles (up to 6 s), and stops as soon as the reader scrolls.
 */
export function HashScroll() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const main = document.querySelector("main");
    let done = false;
    const stop = () => { done = true; ro.disconnect(); clearTimeout(t); ["wheel", "touchstart", "keydown", "mousedown"].forEach((e) => window.removeEventListener(e, stop)); };
    const go = () => { if (!done) document.getElementById(id)?.scrollIntoView({ block: "start" }); };
    const ro = new ResizeObserver(go);
    if (main?.firstElementChild) ro.observe(main.firstElementChild);
    ["wheel", "touchstart", "keydown", "mousedown"].forEach((e) => window.addEventListener(e, stop, { passive: true }));
    const t = setTimeout(stop, 6000);
    go();
    return stop;
  }, []);
  return null;
}
