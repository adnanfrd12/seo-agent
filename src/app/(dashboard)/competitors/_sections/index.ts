import S_aiAnswers from "./ai-answers";
import S_backlinks from "./backlinks";
import S_businessProfile from "./business-profile";
import S_citations from "./citations";
import S_keywordGap from "./keyword-gap";
import S_linkGap from "./link-gap";
import S_overview from "./overview";
import S_paidSearch from "./paid-search";
import S_quickWins from "./quick-wins";
import S_rankings from "./rankings";
import S_social from "./social";
import S_topPages from "./top-pages";
import S_websiteBuild from "./website-build";
import type { SectionPage } from "@/components/dashboard/long-page";

/** The reports shown as sections of /competitors (in sidebar order there). */
export const SECTIONS: Record<string, SectionPage> = {
  "ai-answers": S_aiAnswers,
  "backlinks": S_backlinks,
  "business-profile": S_businessProfile,
  "citations": S_citations,
  "keyword-gap": S_keywordGap,
  "link-gap": S_linkGap,
  "overview": S_overview,
  "paid-search": S_paidSearch,
  "quick-wins": S_quickWins,
  "rankings": S_rankings,
  "social": S_social,
  "top-pages": S_topPages,
  "website-build": S_websiteBuild,
};
