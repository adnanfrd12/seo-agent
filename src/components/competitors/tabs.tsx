"use client";

import { useStored } from "@/components/ga4x/stored";
import { cn } from "@/lib/utils";

/**
 * Big, always-visible tabs with counts (the sample's "tabs, not dropdowns"). Every panel is rendered on the
 * server; switching only shows another one, so it is instant and keeps the scroll position. The choice is
 * remembered per tab set in this browser.
 */
export function TabSet({ id, tabs, initial, panels }: { id: string; tabs: { key: string; label: string; count?: number | string; color?: string }[]; initial?: string; panels: Record<string, React.ReactNode> }) {
  const [stored, store] = useStored(`cm-tab:${id}`);
  const cur = stored && tabs.some((t) => t.key === stored) ? stored : initial ?? tabs[0]?.key;
  return (
    <div>
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b-2 border-border">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={cur === t.key} onClick={() => store(t.key)}
            className={cn("-mb-[2px] inline-flex items-center gap-1.5 rounded-t-md border-b-[3px] px-3 py-2 text-[13.5px] font-semibold",
              cur === t.key ? "border-accent bg-accent-soft text-foreground" : "border-transparent text-muted hover:bg-surface-muted hover:text-foreground")}>
            {t.color && <b className="size-2.5 rounded-full" style={{ background: t.color }} />}
            {t.label}
            {t.count != null && <b className="rounded-full border border-border bg-surface px-1.5 font-mono text-[11px] font-semibold">{t.count}</b>}
          </button>
        ))}
      </div>
      {panels[cur ?? ""]}
    </div>
  );
}
