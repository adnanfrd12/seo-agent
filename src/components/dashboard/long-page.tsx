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
 * Most report data loads on demand. Priority reports stream their data with the page. Reports the organization
 * has switched off are left out.
 */
export async function LongPageSections({ base, sp, sections, eager = [] }: {
  base: string; sp: SearchParams;
  // Including these imports in the route registers their client components for the lazy action response.
  sections: Record<string, SectionPage>;
  eager?: readonly string[];
}) {
  const { organization } = await getSession();
  const kids = NAV.flatMap((g) => g.items).find((i) => i.href === base)?.children ?? [];
  const plain: SearchParams = {};
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") plain[k] = v;
  // new on every render of the page (filters changed, Sync now refreshed it): loaded sections reload in place
  const version = renderId();
  return (
    <>
      {kids.filter((c) => c.jump?.startsWith(`${base}#`) && Object.hasOwn(sections, c.jump.split("#")[1]) && pageAllowed(organization?.enabledPages, c.href)).map((c) => {
        const id = c.jump!.split("#")[1];
        const Section = sections[id];
        if (eager.includes(id)) return <Section key={id} searchParams={Promise.resolve(sp)} />;
        return <LazySection key={id} base={base} id={id} title={c.label} sp={plain} version={version} />;
      })}
    </>
  );
}
