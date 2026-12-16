import { CircleAlert } from "lucide-react";
import { fmtInt } from "@/lib/analytics/format";
import { sourceText, type SourceKind } from "@/lib/source-name";
import { cn } from "@/lib/utils";

/**
 * A Business Profile number, as on the location page: the left border shows the change against the previous period
 * (green up, red down), the exclamation mark names where the number comes from, and the change sits beside it.
 */
export function LocStatCard({ label, icon: Icon, value, previous, source, kind = "api", hint, mom, yoy }: {
  label: string; icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; value: number | null; previous?: number | null;
  /** a source code ("gbp", "lbm", "gbp+lbm") */
  source: string; kind?: SourceKind; hint?: string; mom?: number | null; yoy?: number | null;
}) {
  const change = value != null && previous != null && previous > 0 ? (value - previous) / previous : null;
  const src = sourceText(source, kind);
  const small = [mom != null && value != null && mom > 0 ? `MoM ${(((value - mom) / mom) * 100).toFixed(1)}%` : null, yoy != null && value != null && yoy > 0 ? `YoY ${(((value - yoy) / yoy) * 100).toFixed(1)}%` : null].filter(Boolean);
  return (
    <div className={cn("rounded-[10px] border border-border border-l-4 bg-surface p-4", change == null ? "border-l-border-strong" : change >= 0 ? "border-l-positive" : "border-l-negative")}>
      <p className="flex items-center justify-between gap-2 text-xs font-medium text-secondary">
        <span className="truncate">{label}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {Icon && <Icon className="size-3.5 text-muted" aria-hidden />}
          <span className="group/src relative inline-flex" tabIndex={0} role="img" aria-label={`${src.text}${hint ? `. ${hint}` : ""}`}>
            <CircleAlert className="size-3.5 text-muted hover:text-foreground" aria-hidden />
            <span role="tooltip" className="pointer-events-none invisible absolute right-0 top-full z-30 mt-1.5 w-56 rounded-lg border border-border bg-surface p-2.5 text-left text-[11px] font-normal leading-snug text-secondary opacity-0 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.3)] transition-opacity duration-100 group-hover/src:visible group-hover/src:opacity-100 group-focus/src:visible group-focus/src:opacity-100">
              {hint && <span className="mb-1 block">{hint}</span>}
              <span className="block text-faint">{src.text}</span>
            </span>
          </span>
        </span>
      </p>
      <p className="mt-1 flex items-baseline gap-2">
        <span className="text-[26px] font-semibold tabular-nums tracking-[-0.02em]">{value == null ? "—" : fmtInt(value)}</span>
        {change != null && <span className={cn("text-xs font-medium tabular-nums", change >= 0 ? "text-positive" : "text-negative")}>{change >= 0 ? "+" : ""}{Math.round(change * 100)}%</span>}
      </p>
      {previous != null && <p className="text-[11px] text-muted">previous {fmtInt(previous)}</p>}
      {small.length > 0 && <p className="text-[11px] text-faint">{small.join(" · ")}</p>}
    </div>
  );
}
