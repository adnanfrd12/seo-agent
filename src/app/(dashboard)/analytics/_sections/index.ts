import S_acquisition from "./acquisition";
import S_audience from "./audience";
import S_ecommerce from "./ecommerce";
import S_engagement from "./engagement";
import S_explorer from "./explorer";
import S_funnels from "./funnels";
import S_home from "./home";
import S_leadLog from "./lead-log";
import S_leadSetup from "./lead-setup";
import S_leads from "./leads";
import S_quality from "./quality";
import S_quickWins from "./quick-wins";
import S_realtime from "./realtime";
import S_seo from "./seo";
import S_tech from "./tech";
import type { SectionPage } from "@/components/dashboard/long-page";

/** The reports shown as sections of /analytics (in sidebar order there). */
export const SECTIONS: Record<string, SectionPage> = {
  "acquisition": S_acquisition,
  "audience": S_audience,
  "ecommerce": S_ecommerce,
  "engagement": S_engagement,
  "explorer": S_explorer,
  "funnels": S_funnels,
  "home": S_home,
  "lead-log": S_leadLog,
  "lead-setup": S_leadSetup,
  "leads": S_leads,
  "quality": S_quality,
  "quick-wins": S_quickWins,
  "realtime": S_realtime,
  "seo": S_seo,
  "tech": S_tech,
};
