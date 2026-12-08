import S_ai from "./ai";
import S_alerts from "./alerts";
import S_brand from "./brand";
import S_cannibalization from "./cannibalization";
import S_indexing from "./indexing";
import S_local from "./local";
import S_opportunities from "./opportunities";
import S_overview from "./overview";
import S_pages from "./pages";
import S_performance from "./performance";
import S_queries from "./queries";
import S_quickWins from "./quick-wins";
import S_segments from "./segments";
import S_sitemaps from "./sitemaps";
import S_watchlists from "./watchlists";
import type { SectionPage } from "@/components/dashboard/long-page";

/** The reports shown as sections of /search-console (in sidebar order there). */
export const SECTIONS: Record<string, SectionPage> = {
  "ai": S_ai,
  "alerts": S_alerts,
  "brand": S_brand,
  "cannibalization": S_cannibalization,
  "indexing": S_indexing,
  "local": S_local,
  "opportunities": S_opportunities,
  "overview": S_overview,
  "pages": S_pages,
  "performance": S_performance,
  "queries": S_queries,
  "quick-wins": S_quickWins,
  "segments": S_segments,
  "sitemaps": S_sitemaps,
  "watchlists": S_watchlists,
};
