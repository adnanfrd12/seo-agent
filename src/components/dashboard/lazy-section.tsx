"use client";

import { Suspense, startTransition, useEffect, useRef, useState } from "react";
import { loadSectionsAction } from "@/app/(dashboard)/long-page-actions";
import type { SearchParams } from "@/lib/analytics/url";
import { PageSection, PageSectionSkeleton } from "./page-section";
import { SECTION_JUMP, sectionHash } from "./hash-scroll";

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
      loadSectionsAction(base, [...new Set(batch.map((w) => w.id))], sp)
        .then((got) => batch.forEach((w) => w.resolve(got[w.id] ?? null)))
        .catch((e) => batch.forEach((w) => w.reject(e)));
    }, 16);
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
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const checkHash = () => { if (sectionHash() === id) setNear(true); };
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { root: el.closest("[data-dashboard-scroll]"), rootMargin: "300px 0px" });
    if (io) io.observe(el);
    else setNear(true);
    const events = [SECTION_JUMP, "hashchange", "popstate"];
    for (const event of events) window.addEventListener(event, checkHash);
    checkHash();
    return () => {
      io?.disconnect();
      for (const event of events) window.removeEventListener(event, checkHash);
    };
  }, [near, id]);

  const spKey = JSON.stringify(sp);
  useEffect(() => {
    if (!near || got?.version === version) return;
    let alive = true;
    // a transition, and a boundary of its own below: a section whose code is still loading must never push the whole page back to its loading screen
    load(base, JSON.parse(spKey) as SearchParams, id).then((node) => { if (alive) startTransition(() => { setGot({ version, node }); setFailed(null); }); })
      .catch(() => { if (alive) setFailed(version); });
    return () => { alive = false; };
  }, [near, version, got?.version, base, id, spKey, attempt]);

  const error = failed === version;
  const busy = near && !error && got?.version !== version;
  return (
    <div ref={ref} className="flow-root" aria-busy={busy || undefined}>
      {got ? <Suspense fallback={<PageSectionSkeleton id={id} title={title} />}>{got.node ?? <PageSection id={id} title={title}><p className="text-sm text-muted">No data is available for this report.</p></PageSection>}</Suspense>
        : error ? null : <PageSectionSkeleton id={id} title={title} />}
      {error && (
        <PageSection id={got ? undefined : id} title={got ? "Report update failed" : title}>
          <p role="alert" className="text-sm text-negative">
            {got ? "Showing the previous results. " : "This report couldn’t load. "}
            <button type="button" className="font-medium underline" onClick={() => { setFailed(null); setAttempt((n) => n + 1); }}>Try again</button>
          </p>
        </PageSection>
      )}
    </div>
  );
}
