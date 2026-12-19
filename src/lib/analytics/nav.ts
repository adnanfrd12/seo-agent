import {
  BarChart3, CalendarCheck, Globe, Link2, ListOrdered, SearchCheck, Swords, CalendarRange, FileUp, History, LayoutDashboard, Lightbulb, MapPin, MousePointerClick, Plug,
  Bot, GraduationCap, MapPinned, Map as MapIcon, ShieldAlert, MessagesSquare, Network, Newspaper, Radar, ScanSearch, Search, Settings, Share2, ShieldCheck, Sparkles, Star, TrendingUp, Wrench, Zap, type LucideIcon,
} from "lucide-react";

/** `children` are sub-tabs shown under the item; the sidebar lets them be opened and closed. */
/** A child with `group` starts a small heading above it (e.g. "Leads", "Reports"). */
/** `jump`: where the link goes when the sub-tab is a section of its parent's long page (`/analytics#acquisition`);
 *  `href` stays the page's key for organization page access. */
export interface NavItem { href: string; label: string; icon: LucideIcon; children?: { href: string; label: string; group?: string; jump?: string }[] }
export interface NavGroup { title: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  {
    title: "Analytics",
    items: [
      { href: "/overview", label: "Overview", icon: LayoutDashboard },
      {
        href: "/analytics", label: "Google Analytics 4", icon: BarChart3,
        children: [
          { href: "/analytics", label: "GA4 overview" },
          { href: "/analytics/quick-wins", jump: "/analytics#quick-wins", label: "Quick wins", group: "Action plan" },
          { href: "/analytics/home", jump: "/analytics#home", label: "Home", group: "Overview" },
          { href: "/analytics/leads", jump: "/analytics#leads", label: "Leads overview", group: "Leads" },
          { href: "/analytics/explorer", jump: "/analytics#explorer", label: "Lead explorer" },
          { href: "/analytics/lead-log", jump: "/analytics#lead-log", label: "Lead log" },
          { href: "/analytics/lead-setup", jump: "/analytics#lead-setup", label: "Lead setup" },
          { href: "/analytics/acquisition", jump: "/analytics#acquisition", label: "Acquisition", group: "Reports" },
          { href: "/analytics/engagement", jump: "/analytics#engagement", label: "Engagement" },
          { href: "/analytics/audience", jump: "/analytics#audience", label: "Audience and places" },
          { href: "/analytics/tech", jump: "/analytics#tech", label: "Devices and tech" },
          { href: "/analytics/ecommerce", jump: "/analytics#ecommerce", label: "E-commerce" },
          { href: "/analytics/funnels", jump: "/analytics#funnels", label: "Funnels, paths, cohorts", group: "Explore" },
          { href: "/analytics/realtime", jump: "/analytics#realtime", label: "Realtime" },
          { href: "/analytics/quality", jump: "/analytics#quality", label: "Insights and data quality", group: "Monitor" },
          { href: "/analytics/seo", jump: "/analytics#seo", label: "SEO: Search Console + GA4" },
        ],
      },
      {
        href: "/search-console", label: "Google Search Console", icon: Search,
        children: [
          { href: "/search-console", label: "GSC overview" },
          { href: "/search-console/quick-wins", jump: "/search-console#quick-wins", label: "Quick wins", group: "Action plan" },
          { href: "/search-console/overview", jump: "/search-console#overview", label: "Overview", group: "Performance" },
          { href: "/search-console/performance", jump: "/search-console#performance", label: "Performance report" },
          { href: "/search-console/queries", jump: "/search-console#queries", label: "Queries and regex" },
          { href: "/search-console/pages", jump: "/search-console#pages", label: "Pages" },
          { href: "/search-console/watchlists", jump: "/search-console#watchlists", label: "Page watchlists" },
          { href: "/search-console/segments", jump: "/search-console#segments", label: "Devices, countries, appearance" },
          { href: "/search-console/ai", jump: "/search-console#ai", label: "Questions and AI search", group: "Insights" },
          { href: "/search-console/brand", jump: "/search-console#brand", label: "Brand" },
          { href: "/search-console/opportunities", jump: "/search-console#opportunities", label: "Opportunities" },
          { href: "/search-console/cannibalization", jump: "/search-console#cannibalization", label: "Cannibalization" },
          { href: "/search-console/local", jump: "/search-console#local", label: "Local demand" },
          { href: "/search-console/indexing", jump: "/search-console#indexing", label: "Indexing", group: "Index" },
          { href: "/search-console/sitemaps", jump: "/search-console#sitemaps", label: "Sitemaps and rich results" },
          { href: "/search-console/alerts", jump: "/search-console#alerts", label: "Alerts and insights", group: "Monitor" },
          { href: "/search-console/before-after", label: "Before / after" },
        ],
      },
      {
        href: "/business-profile", label: "Google Business Profile", icon: MapPin,
        children: [
          { href: "/business-profile", label: "GBP overview" },
          { href: "/business-profile/locations", label: "Locations" },
        ],
      },
      { href: "/bing", label: "Bing Webmaster", icon: Globe },
      {
        href: "/clarity", label: "Microsoft Clarity", icon: MousePointerClick,
        // one page: the sub-tabs jump to its sections
        children: [
          { href: "/clarity", label: "Clarity overview" },
          { href: "/clarity", jump: "/clarity#issues", label: "Issues and recordings" },
          { href: "/clarity", jump: "/clarity#summary", label: "Summary" },
          { href: "/clarity", jump: "/clarity#by-day", label: "By day" },
          { href: "/clarity", jump: "/clarity#pages", label: "Pages" },
          { href: "/clarity", jump: "/clarity#devices", label: "Devices" },
          { href: "/clarity", jump: "/clarity#notes", label: "Recording notes" },
        ],
      },
      { href: "/social", label: "Social Media", icon: Share2 },
    ],
  },
  {
    title: "SEO Research",
    items: [
      {
        href: "/competitors", label: "Competitors", icon: Swords,
        children: [
          { href: "/competitors/setup", label: "Set up competitors", group: "Setup" },
          { href: "/competitors", label: "Competitor overview" },
          { href: "/competitors/quick-wins", jump: "/competitors#quick-wins", label: "Quick wins", group: "Action plan" },
          { href: "/competitors/overview", jump: "/competitors#overview", label: "Overview", group: "Competitors" },
          { href: "/competitors/rankings", jump: "/competitors#rankings", label: "Rankings" },
          { href: "/competitors/keyword-gap", jump: "/competitors#keyword-gap", label: "Keyword gap" },
          { href: "/competitors/top-pages", jump: "/competitors#top-pages", label: "Top pages" },
          { href: "/competitors/website-build", jump: "/competitors#website-build", label: "Website build" },
          { href: "/competitors/citations", jump: "/competitors#citations", label: "Citations and reviews", group: "Local presence" },
          { href: "/competitors/business-profile", jump: "/competitors#business-profile", label: "Google Business Profile" },
          { href: "/competitors/social", jump: "/competitors#social", label: "Social media" },
          { href: "/competitors/backlinks", jump: "/competitors#backlinks", label: "Backlinks", group: "Links" },
          { href: "/competitors/link-gap", jump: "/competitors#link-gap", label: "Link gap" },
          { href: "/competitors/paid-search", jump: "/competitors#paid-search", label: "Paid search", group: "More" },
          { href: "/competitors/ai-answers", jump: "/competitors#ai-answers", label: "AI answers" },
        ],
      },
      // after Competitors: the backlink comparison and link gap use the chosen competitors
      { href: "/backlinks", label: "Backlinks", icon: Link2 },
      { href: "/organic-keywords", label: "Organic Keywords", icon: ListOrdered },
      { href: "/keyword-research", label: "Keyword Research", icon: SearchCheck },
      { href: "/rank-tracking", label: "Rank Tracking", icon: TrendingUp },
      {
        href: "/organic-rank-tracker", label: "Organic Rank Tracker", icon: TrendingUp,
        children: [
          { href: "/organic-rank-tracker", label: "Trackers" },
          { href: "/organic-rank-tracker/research", label: "Keyword research" },
          { href: "/organic-rank-tracker/runs", label: "Runs and connections" },
        ],
      },
      { href: "/local-seo", label: "Local SEO & Reviews", icon: Star },
      { href: "/rank-tracker", label: "GMB Rank Tracker", icon: MapPinned },
      { href: "/reviews", label: "Reviews (all platforms)", icon: MessagesSquare },
      {
        href: "/ai-visibility", label: "AI Visibility", icon: Bot,
        children: [
          { href: "/ai-visibility/trackers", label: "Reports" },
          { href: "/ai-visibility", jump: "/ai-visibility#overview", label: "Overview", group: "In the report" },
          { href: "/ai-visibility", jump: "/ai-visibility#prompts", label: "Prompts" },
          { href: "/ai-visibility", jump: "/ai-visibility#competitors", label: "Competitors" },
          { href: "/ai-visibility", jump: "/ai-visibility#citations", label: "Citations" },
          { href: "/ai-visibility", jump: "/ai-visibility#sentiment", label: "Sentiment" },
          { href: "/ai-visibility", jump: "/ai-visibility#fanouts", label: "Fanouts" },
          { href: "/ai-visibility", jump: "/ai-visibility#in-app", label: "In-app results" },
          { href: "/ai-visibility", jump: "/ai-visibility#traffic", label: "AI traffic" },
          { href: "/ai-visibility", jump: "/ai-visibility#bot-visits", label: "AI bot visits" },
          { href: "/ai-visibility", jump: "/ai-visibility#recommendations", label: "Recommendations" },
          { href: "/ai-visibility/competitive", label: "Competitive research", group: "Pages" },
          { href: "/ai-visibility/prompts", label: "Prompt research" },
          { href: "/ai-visibility/runs", label: "Runs and connections" },
        ],
      },
      { href: "/site-audit", label: "Site Audit", icon: ScanSearch },
      { href: "/fan-out-queries", label: "Fan-Out Queries", icon: Network },
      { href: "/security-audit", label: "Security Audit", icon: ShieldAlert },
      { href: "/technical-seo", label: "Technical SEO", icon: ShieldCheck },
      { href: "/blog", label: "Blog Content", icon: Newspaper },
    ],
  },
  {
    title: "SEOSignalX",
    items: [
      {
        href: "/seosignalx", label: "SEOSignalX", icon: Radar,
        children: [
          { href: "/seosignalx", label: "Dashboard" },
          { href: "/seosignalx/eeat", label: "E-E-A-T Audit" },
          { href: "/seosignalx/semantic", label: "Semantic Audit" },
          { href: "/seosignalx/speed", label: "Speed Optimization" },
          { href: "/seosignalx/robots", label: "Robots.txt Analyzer" },
          { href: "/seosignalx/crawl-optimization", label: "Crawl Optimization" },
          { href: "/seosignalx/patches", label: "Patches" },
          { href: "/seosignalx/audits", label: "All audits" },
        ],
      },
    ],
  },
  {
    title: "AI Intelligence",
    items: [
      {
        href: "/ai-quick-wins", label: "AI Quick Wins", icon: Zap,
        children: [
          { href: "/ai-quick-wins", label: "Quick wins" },
          { href: "/ai-quick-wins/keywords", label: "Keywords (GSC + DataForSEO)", group: "Data" },
          { href: "/ai-quick-wins/sources", label: "Data sources" },
          { href: "/ai-quick-wins/candidates", label: "Candidates (debug)" },
          { href: "/ai-quick-wins/runs", label: "Runs and spend", group: "Admin" },
          { href: "/ai-quick-wins/settings", label: "AI and data settings" },
          { href: "/ai-quick-wins/how-it-works", label: "How it works" },
        ],
      },
      { href: "/coach", label: "SEO Coach", icon: GraduationCap },
      { href: "/insights", label: "AI SEO Insights", icon: Sparkles },
      { href: "/opportunities", label: "SEO Opportunities", icon: Lightbulb },
      { href: "/roadmap", label: "SEO Roadmap", icon: MapIcon },
      { href: "/strategy", label: "30-Day Strategy", icon: CalendarCheck },
      { href: "/toolkit", label: "SEO Toolkit", icon: Wrench },
    ],
  },
  {
    title: "Reporting",
    items: [
      { href: "/reports", label: "Monthly Reports", icon: CalendarRange },
      { href: "/history", label: "Historical Reports", icon: History },
      { href: "/imports", label: "Import PDF Reports", icon: FileUp },
    ],
  },
  {
    title: "Administration",
    items: [
      { href: "/integrations", label: "Integrations", icon: Plug },
      {
        href: "/settings", label: "Settings", icon: Settings,
        children: [
          { href: "/settings", label: "My account" },
          { href: "/settings/organization", label: "Organization" },
        ],
      },
    ],
  },
];
