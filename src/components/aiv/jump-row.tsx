"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useActiveSection } from "@/components/layout/section-spy";
import { ENGINES } from "@/lib/aiv/engines";

/**
 * The sticky row under the page header: the section names as jump links (anchors with scroll-spy and stable URL
 * hashes, shared with the sidebar sub-items) and, on the report, the engine selector. Never tabs: nothing is hidden.
 */
export function JumpRow({ sections, engines }: { sections: { id: string; label: string; count?: number }[]; engines?: { connected: Record<string, boolean>; failing?: Record<string, string>; matching?: string } }) {
  const spy = useActiveSection();
  const active = spy ?? sections[0]?.id;
  return (
    <div className="aiv-jump">
      <nav className="aiv-jl" aria-label="Sections">
        {sections.map((s) => (
          <a key={s.id} href={`#${s.id}`} aria-current={active === s.id ? "location" : undefined}>
            {s.label}{s.count ? <em>{s.count}</em> : null}
          </a>
        ))}
      </nav>
      {engines && <EngineChips connected={engines.connected} failing={engines.failing} matching={engines.matching} />}
    </div>
  );
}

/** "All engines" first, then every engine with its colour dot; a disconnected one is dashed and muted. */
export function EngineChips({ connected, failing, matching }: { connected: Record<string, boolean>; failing?: Record<string, string>; matching?: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const cur = sp.get("engine") ?? "";
  const pick = (k: string) => {
    const q = new URLSearchParams(sp.toString());
    if (k) q.set("engine", k); else q.delete("engine");
    router.replace(`${path}${q.size ? `?${q}` : ""}${location.hash}`, { scroll: false });
  };
  return (
    <div className="aiv-eng" role="group" aria-label="Engine">
      <span className="lb">Engine</span>
      <button type="button" className="aiv-chip" aria-pressed={!cur} onClick={() => pick("")}>All engines</button>
      {ENGINES.map((e) => (
        <button key={e.key} type="button" className={`aiv-chip${connected[e.key] ? (failing?.[e.key] ? " fail" : "") : " off"}`} aria-pressed={cur === e.key}
          title={connected[e.key] ? (failing?.[e.key] ? `${e.name} is failing: ${failing[e.key]}` : e.blurb) : `${e.name} is not connected`} onClick={() => pick(e.key)}>
          <i style={{ background: e.color }} />{e.name}{connected[e.key] && failing?.[e.key] ? <b aria-label="failing" style={{ marginLeft: 4, color: "#dc2626" }}>!</b> : null}
        </button>
      ))}
      {matching && <span className="rm">{matching}</span>}
    </div>
  );
}
