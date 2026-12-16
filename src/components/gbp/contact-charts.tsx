import { ShareDonut } from "@/components/charts/analytics-charts";
import { fmtInt } from "@/lib/analytics/format";
import { cn } from "@/lib/utils";

/** Current against previous, side by side, for each customer action (grouped bars). */
function ContactBars({ items, compare }: { items: { label: string; cur: number; prev: number; tone: string }[]; compare: boolean }) {
  const max = Math.max(1, ...items.flatMap((i) => (compare ? [i.cur, i.prev] : [i.cur])));
  return (
    <div>
      <div className="flex h-56 items-end justify-around gap-6 border-b border-border px-2">
        {items.map((i) => (
          <div key={i.label} className="flex h-full flex-1 items-end justify-center gap-2">
            {[{ v: i.cur, soft: false, k: "This period" }, ...(compare ? [{ v: i.prev, soft: true, k: "Previous period" }] : [])].map((b) => (
              <div key={b.k} className="flex h-full w-10 flex-col justify-end" title={`${i.label}, ${b.k.toLowerCase()}: ${fmtInt(b.v)}`}>
                <span className="mb-1 text-center text-[11px] tabular-nums text-secondary">{fmtInt(b.v)}</span>
                <span className={cn("block rounded-t-md", i.tone, b.soft && "opacity-35")} style={{ height: `${(b.v / max) * 100}%`, minHeight: b.v ? 3 : 0 }} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-around gap-6 text-center text-xs text-secondary">{items.map((i) => <span key={i.label} className="flex-1">{i.label}</span>)}</div>
    </div>
  );
}

export type SurfaceTotals = { desktopMaps: number; mobileMaps: number; desktopSearch: number; mobileSearch: number };
const surf = (t: SurfaceTotals) => [
  { label: "Desktop Maps", value: t.desktopMaps }, { label: "Mobile Maps", value: t.mobileMaps },
  { label: "Desktop Search", value: t.desktopSearch }, { label: "Mobile Search", value: t.mobileSearch },
];

/**
 * "Business contacts" (direction requests, calls and website clicks, this period against the previous) and "How customers
 * find your listing" (views by device and surface), side by side. Shown on the Business Profile overview.
 */
export function ContactCharts({ contacts, current, previous, compare, caption }: {
  contacts: { direction: { cur: number; prev: number }; calls: { cur: number; prev: number }; website: { cur: number; prev: number } };
  current: SurfaceTotals; previous: SurfaceTotals; compare: boolean; caption: string;
}) {
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <section className="rounded-[10px] border border-border bg-surface p-4" aria-labelledby="contacts-h">
        <h3 id="contacts-h" className="text-sm font-semibold">Business contacts</h3>
        <p className="mb-4 text-xs text-muted">How customers interact with your listing{compare ? " · solid = this period, light = previous" : ""}</p>
        <ContactBars compare={compare} items={[
          { label: "Direction requests", ...contacts.direction, tone: "bg-accent" },
          { label: "Call clicks", ...contacts.calls, tone: "bg-positive" },
          { label: "Website clicks", ...contacts.website, tone: "bg-series" },
        ]} />
        <p className="mt-3 text-center text-[11px] text-muted">{caption}</p>
      </section>
      <section className="rounded-[10px] border border-border bg-surface p-4" aria-labelledby="find-h">
        <h3 id="find-h" className="text-sm font-semibold">How customers find your listing</h3>
        <p className="mb-2 text-xs text-muted">Breakdown by device and surface{compare ? ": previous period, then this period" : ""}</p>
        <div className={cn("grid gap-3", compare && "2xl:grid-cols-2")}>
          {compare && <ShareDonut title="Previous period" centerLabel="views" keepOrder items={surf(previous)} />}
          <ShareDonut title="This period" centerLabel="views" keepOrder items={surf(current)} />
        </div>
      </section>
    </div>
  );
}
