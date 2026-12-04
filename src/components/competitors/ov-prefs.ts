"use client";

import { useStored } from "@/components/ga4x/stored";

/** Display preferences of the Competitor overview, kept in this browser per client (Overview settings panel). */
export type OvPrefs = {
  range: "3" | "6" | "12";          // default chart range
  kind: "line" | "bar";            // default type of the trend charts that can switch
  endLabels: boolean;              // values at the end of each line
  hover: boolean;                  // hover readout on the trend charts
  compare: "1" | "3" | "11";       // compare the cards with 1 / 3 / 11 months earlier
  deltas: boolean;                 // show the change on the site cards
  remember: boolean;               // chart toggles update these defaults
  hide: string[];                  // hidden sections
};
export const OV_DEFAULTS: OvPrefs = { range: "12", kind: "line", endLabels: true, hover: true, compare: "1", deltas: true, remember: true, hide: [] };
export const OV_SECTIONS: [string, string][] = [
  ["tiles", "Site cards"], ["visibility", "Search visibility"], ["rankings", "Rankings & opportunities"], ["landscape", "Competitive landscape & authority"],
  ["comparison", "Competitor comparison"], ["wins", "Prioritized quick wins"], ["others", "Other competitors found"],
];

export function useOvPrefs(scope: string): [OvPrefs, (p: OvPrefs) => void] {
  const [raw, set] = useStored(`cm-ov-prefs:${scope}`);
  let p = OV_DEFAULTS;
  if (raw) { try { p = { ...OV_DEFAULTS, ...(JSON.parse(raw) as Partial<OvPrefs>) }; } catch { /* keep defaults */ } }
  return [p, (v) => set(JSON.stringify(v))];
}
