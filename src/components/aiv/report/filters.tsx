"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { FilterOptions } from "@/lib/aiv/report";

/** The report's header filters (topic, tag, prompt list, region, date range). Each one lives in the address, so a view can be shared. */
export function FilterBar({ days, rangeLabel, topic, tag, list, region, options }: {
  days: number; rangeLabel: string; topic: string | null; tag: string | null; list: string | null; region: string | null; options: FilterOptions;
}) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const set = (key: string, value: string) => {
    const q = new URLSearchParams(sp.toString());
    if (value) q.set(key, value); else q.delete(key);
    router.replace(`${path}${q.size ? `?${q}` : ""}`, { scroll: false });
  };
  const clear = () => {
    const q = new URLSearchParams(sp.toString());
    for (const k of ["topic", "tag", "list"]) q.delete(k);
    router.replace(`${path}${q.size ? `?${q}` : ""}`, { scroll: false });
  };
  const dd = (label: string, key: string, value: string | null, first: string, opts: { value: string; label: string }[]) => (
    <select className="aiv-dd" aria-label={label} value={value ?? ""} onChange={(e) => set(key, e.target.value)}>
      <option value="">{first}</option>
      {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  return (
    <>
      {options.topics.length > 0 && dd("Topics", "topic", topic, "All topics", options.topics.map((t) => ({ value: t.id, label: t.name })))}
      {options.tags.length > 0 && dd("Tags", "tag", tag, "All tags", options.tags.map((t) => ({ value: t.id, label: t.name })))}
      {options.lists.length > 0 && dd("Prompt lists", "list", list, "All lists", options.lists.map((t) => ({ value: t.id, label: t.name })))}
      {options.regions.length > 1 && dd("Region", "region", region, "All regions", options.regions.map((r) => ({ value: r, label: r })))}
      <select className="aiv-dd" aria-label="Date range" value={days} onChange={(e) => set("days", e.target.value)}>
        <option value={90}>{rangeLabel}</option>
        <option value={7}>Last 7 days</option>
        <option value={30}>Last 30 days</option>
        <option value={180}>Last 180 days</option>
      </select>
      {(topic || tag || list) && <button className="aiv-btn sm" type="button" onClick={clear}>Clear filters</button>}
    </>
  );
}
