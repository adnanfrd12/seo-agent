"use client";

import { useEffect } from "react";

/**
 * Opening `/page#section` scrolls to that section, but sections above it keep loading (some slowly) and push it
 * down. This keeps the section in view for up to 20 s while the page settles, and stops as soon as the reader
 * scrolls, taps, clicks or types.
 */
export function HashScroll() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const main = document.querySelector("main");
    let done = false;
    const inputs = ["wheel", "touchstart", "keydown", "mousedown"];
    const stop = () => { done = true; ro.disconnect(); clearTimeout(cap); inputs.forEach((e) => window.removeEventListener(e, stop)); };
    const go = () => { if (!done) document.getElementById(id)?.scrollIntoView({ block: "start" }); };
    const ro = new ResizeObserver(go);
    if (main?.firstElementChild) ro.observe(main.firstElementChild);
    inputs.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    const cap = setTimeout(stop, 20_000);
    go();
    return stop;
  }, []);
  return null;
}
