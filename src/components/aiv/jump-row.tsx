"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useActiveSection } from "@/components/layout/section-spy";
import { ENGINES } from "@/lib/aiv/engines";

/**
 * The sticky row under the page header: the section names as jump links (anchors with scroll-spy and stable URL
 * hashes, shared with the sidebar sub-items) and, on the report, the engine selector. Never tabs: nothing is hidden.
 */
export function JumpRow({ sections, engines }: { sections: { id: string; label: string; count?: number }[]; engines?: { connected: Record<string, boolean>; ran?: Record<string, boolean>; failing?: Record<string, string>; matching?: string } }) {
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
      {engines && <EngineChips connected={engines.connected} ran={engines.ran} failing={engines.failing} matching={engines.matching} />}
    </div>
  );
}

/**
 * "All engines" first, then every engine with its colour dot. An engine with no answers to show (not connected, or never part
 * of a scan of this tracker) is dashed and muted and cannot be picked; its hover says why.
 */
export function EngineChips({ connected, ran, failing, matching }: { connected: Record<string, boolean>; ran?: Record<string, boolean>; failing?: Record<string, string>; matching?: string }) {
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
      {ENGINES.map((e) => {
        const on = !!connected[e.key];
        const has = ran ? ran[e.key] !== false : true;
        const usable = on && has;
        const why = !on ? `${e.name} is not connected. Add its key in Integrations to include it in scans.`
          : !has ? `You have not run a scan with ${e.name} yet. Add it to the tracker's engines and run it to see results here.`
          : failing?.[e.key] ? `${e.name} is failing: ${failing[e.key]}` : e.blurb;
        return (
          <button key={e.key} type="button" className={`aiv-chip${usable ? (failing?.[e.key] ? " fail" : "") : " off"}`} aria-pressed={cur === e.key}
            aria-disabled={usable || cur === e.key ? undefined : true} title={why} onClick={() => { if (usable || cur === e.key) pick(e.key); }}>
            <i style={{ background: e.color }} />{e.name}{usable && failing?.[e.key] ? <b aria-label="failing" style={{ marginLeft: 4, color: "#dc2626" }}>!</b> : null}
          </button>
        );
      })}
      {matching && <span className="rm">{matching}</span>}
    </div>
  );
}
