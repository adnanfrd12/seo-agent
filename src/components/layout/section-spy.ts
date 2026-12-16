"use client";

import { useSyncExternalStore } from "react";

/**
 * Which section of a long page is on screen (the `id` of the last `[data-spy]` element whose top has passed the top
 * of the view), for the sidebar's jump links. null = above the first section.
 */
let current: string | null = null;
const listeners = new Set<() => void>();
let frame = 0;

function measure() {
  frame = 0;
  const main = document.querySelector<HTMLElement>("[data-dashboard-scroll]");
  const els = main?.querySelectorAll<HTMLElement>("[data-spy][id]");
  const top = (main?.getBoundingClientRect().top ?? 0) + 96;
  let id: string | null = null;
  for (const el of els ?? []) { if (el.getBoundingClientRect().top <= top) id = el.id; else break; }
  // The last report may be shorter than the viewport and never reach the activation line.
  if (main && els?.length && main.scrollTop > 0 && main.scrollHeight - main.clientHeight - main.scrollTop <= 2 && !main.querySelector("[aria-busy]")) {
    id = els[els.length - 1].id;
  }
  if (id !== current) { current = id; listeners.forEach((f) => f()); }
}
const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
// the page changes under the sidebar (navigation, sections streaming in): measure again
let mo: MutationObserver | null = null;

function subscribe(f: () => void) {
  if (!listeners.size) {
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    mo = new MutationObserver(schedule);
    const main = document.querySelector("[data-dashboard-scroll]");
    if (main) mo.observe(main, { childList: true, subtree: true });
  }
  listeners.add(f);
  schedule();
  return () => {
    listeners.delete(f);
    if (!listeners.size) {
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
      mo?.disconnect(); mo = null;
    }
  };
}

export function useActiveSection(): string | null {
  return useSyncExternalStore(subscribe, () => current, () => null);
}
