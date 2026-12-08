import { redirect } from "next/navigation";
import { withParams, type SearchParams } from "./url";

/**
 * A former sub-page that is now a section of one long page: its old URL (bookmarks, shared links, Nova) opens the
 * long page at that section, keeping the query (date range, filters).
 */
export function sectionRedirect(base: string, id: string) {
  return async function SectionRedirect({ searchParams }: { searchParams: Promise<SearchParams> }) {
    redirect(withParams(`${base}#${id}`, await searchParams, {}));
  };
}
