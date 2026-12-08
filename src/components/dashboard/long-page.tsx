import { HashScroll } from "./hash-scroll";
import { LazySection } from "./lazy-section";
import { getSession } from "@/lib/analytics/client-context";
import { NAV } from "@/lib/analytics/nav";
import { pageAllowed } from "@/lib/org/pages";
import type { SearchParams } from "@/lib/analytics/url";

/** A fresh id for each server render of the page. */
const renderId = () => crypto.randomUUID();

export type SectionPage = (props: { searchParams: Promise<SearchParams> }) => React.ReactNode | Promise<React.ReactNode>;

/**
 * The reports of one sidebar section (e.g. Google Analytics 4) as sections of one long page, in sidebar order.
 * The page sends only their headings; each report loads when the reader scrolls or jumps near it (several at once in
 * one request), so the page opens as fast as its overview. Reports the organization has switched off are left out.
 */
export async function LongPageSections({ base, sp, sections }: {
  base: string; sp: SearchParams;
  /** the page imports its sections, so the client components they use ship with the page */
  sections: Record<string, SectionPage>;
}) {
  const { organization } = await getSession();
  const kids = NAV.flatMap((g) => g.items).find((i) => i.href === base)?.children ?? [];
  const plain: SearchParams = {};
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") plain[k] = v;
  // new on every render of the page (filters changed, Sync now refreshed it): loaded sections reload in place
  const version = renderId();
  return (
    <>
      <HashScroll />
      {kids.filter((c) => c.jump?.startsWith(`${base}#`) && c.jump.split("#")[1] in sections && pageAllowed(organization?.enabledPages, c.href)).map((c) => {
        const id = c.jump!.split("#")[1];
        return <LazySection key={id} base={base} id={id} title={c.label} sp={plain} version={version} />;
      })}
    </>
  );
}
