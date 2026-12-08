"use client";

import { useEffect, useRef, useState } from "react";
import { loadSectionsAction } from "@/app/(dashboard)/long-page-actions";
import type { SearchParams } from "@/lib/analytics/url";
import { PageSectionSkeleton } from "./page-section";

/* Sections that come into view together are asked for in one request. */
type Wait = { id: string; resolve: (n: React.ReactNode) => void; reject: (e: unknown) => void };
const queues = new Map<string, Wait[]>();
function load(base: string, sp: SearchParams, id: string): Promise<React.ReactNode> {
  const key = `${base}|${JSON.stringify(sp)}`;
  return new Promise((resolve, reject) => {
    const q = queues.get(key);
    if (q) { q.push({ id, resolve, reject }); return; }
    const batch: Wait[] = [{ id, resolve, reject }];
    queues.set(key, batch);
    setTimeout(() => {
      queues.delete(key);
      loadSectionsAction(base, batch.map((w) => w.id), sp)
        .then((got) => batch.forEach((w) => w.resolve(got[w.id] ?? null)))
        .catch((e) => batch.forEach((w) => w.reject(e)));
    }, 40);
  });
}

/**
 * One section of a long page that loads when it comes near the screen (or is jumped to). Until then it shows its
 * heading and placeholders, so jump links and the sidebar highlight work at once. `version` changes on every server
 * render of the page (new filters, a refresh), and a loaded section then reloads in place.
 */
export function LazySection({ base, id, title, sp, version }: { base: string; id: string; title: string; sp: SearchParams; version: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [got, setGot] = useState<{ version: string; node: React.ReactNode } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setNear(true); io.disconnect(); } }, { root: document.querySelector("main"), rootMargin: "300px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const spKey = JSON.stringify(sp);
  useEffect(() => {
    if (!near || got?.version === version) return;
    let alive = true;
    load(base, JSON.parse(spKey) as SearchParams, id).then((node) => { if (alive) { setGot({ version, node }); setFailed(null); } })
      .catch(() => { if (alive) setFailed(version); });
    return () => { alive = false; };
  }, [near, version, got?.version, base, id, spKey]);

  if (got) return <>{got.node}</>;
  return (
    <div ref={ref}>
      {failed ? (
        <section id={id} data-spy className="mt-12 scroll-mt-4 border-t border-border pt-8">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          <p className="mt-2 text-sm text-negative">This report couldn&apos;t load. <button type="button" className="font-medium underline" onClick={() => { setFailed(null); setGot(null); setNear(false); }}>Try again</button></p>
        </section>
      ) : <PageSectionSkeleton id={id} title={title} />}
    </div>
  );
}
