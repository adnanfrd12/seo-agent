"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TERM } from "@/lib/aiv/dictionary";

/**
 * The 13px "i" next to a metric name: opens the plain-language definition from the metric dictionary on click and
 * on keyboard focus; closes on Escape, blur or a click elsewhere.
 */
export function Info({ term }: { term: string }) {
  const t = TERM[term];
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const id = useId();
  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setPos(null); };
    const hide = () => setPos(null);
    document.addEventListener("keydown", close); document.addEventListener("mousedown", close);
    document.addEventListener("scroll", hide, { capture: true, passive: true });
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("mousedown", close); document.removeEventListener("scroll", hide, { capture: true }); };
  }, [pos]);
  if (!t) return null;
  const open = () => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(r.left - 8, window.innerWidth - 296)), y: r.bottom + 6 });
  };
  return (
    <>
      <button ref={ref} type="button" className="aiv-i" aria-label={`What ${t.name} means`} aria-describedby={pos ? id : undefined}
        onClick={(e) => { e.stopPropagation(); if (pos) setPos(null); else open(); }} onFocus={open} onBlur={() => setPos(null)}>i</button>
      {pos && createPortal(
        <div id={id} role="tooltip" className="aiv-pop" style={{ left: pos.x, top: pos.y }}>
          <b>{t.name}</b>{t.def}{t.ex && <span>Example: {t.ex}</span>}
        </div>, document.body)}
    </>
  );
}
