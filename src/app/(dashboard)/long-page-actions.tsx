"use server";

import { getSession } from "@/lib/analytics/client-context";
import { NAV } from "@/lib/analytics/nav";
import { pageAllowed } from "@/lib/org/pages";
import type { SearchParams } from "@/lib/analytics/url";
import type { SectionPage } from "@/components/dashboard/long-page";
import { SECTIONS as GSC } from "./search-console/_sections";
import { SECTIONS as GA4 } from "./analytics/_sections";
import { SECTIONS as COMPETITORS } from "./competitors/_sections";

/** Every long page and its sections (the reports that used to be sub-pages). */
const PAGES = new Map<string, Record<string, SectionPage>>([
  ["/search-console", GSC],
  ["/analytics", GA4],
  ["/competitors", COMPETITORS],
]);

/**
 * Renders the sections of a long page that are on (or near) the screen. The page itself sends only their headings,
 * so it opens at once; the reports load as the reader gets to them.
 */
export async function loadSectionsAction(base: string, ids: string[], sp: SearchParams): Promise<Record<string, React.ReactNode>> {
  const sections = PAGES.get(base);
  if (!sections || !Array.isArray(ids)) return {};
  const { client, organization } = await getSession();
  if (!client) return {};
  const kids = NAV.flatMap((g) => g.items).find((i) => i.href === base)?.children ?? [];
  const clean: SearchParams = {};
  for (const [k, v] of Object.entries(sp ?? {})) if (typeof v === "string" && k.length < 40) clean[k] = v.slice(0, 4096);
  const searchParams = Promise.resolve(clean); // one object: sections loaded together share their data reads
  const out: Record<string, React.ReactNode> = {};
  for (const id of ids.slice(0, 20)) {
    const Section = sections[id];
    const c = kids.find((k) => k.jump === `${base}#${id}`);
    if (!Section || !c || !pageAllowed(organization?.enabledPages, c.href)) continue;
    out[id] = <Section searchParams={searchParams} />;
  }
  return out;
}
