/**
 * The metric dictionary (brief section 5). One list read by the info icons, the table headings, the exports and the emails,
 * so a label or a definition is never written twice. The wording is the owner-approved text from the reference file.
 * Formulas live in the SQL query layer; the short names there (Old, New, Start, Best, Change) never appear on screen.
 */
export interface Metric { key: string; label: string; definition: string; example?: string }
export interface MetricGroup { group: string; items: Metric[] }

export const METRIC_GROUPS: MetricGroup[] = [
  {
    "group": "The list",
    "items": [
      {
        "key": "pos",
        "label": "Current ranking",
        "definition": "Where your page sits in the search results for a keyword right now, counting from 1 at the top. Ads, map packs and AI answers are not counted. A whole number comes from a self-tracked check. A number with one decimal is an average from Search Console or Bing.",
        "example": "Current ranking 4 means three other sites are listed above you."
      },
      {
        "key": "oldpos",
        "label": "Previous ranking",
        "definition": "Where the keyword ranked on the date you compare with: yesterday, 7 days ago or 30 days ago. The column heading says which. For imported searches it is the average of the 7 days that ended on that date."
      },
      {
        "key": "chg",
        "label": "Change in ranking",
        "definition": "How many places a keyword moved between the previous ranking and the current ranking. A green up arrow means it climbed toward the top. A red down arrow means it fell. \"new\" means it was not found before and is found now. \"lost\" means the opposite.",
        "example": "From 9 to 6 shows as up 3."
      },
      {
        "key": "best",
        "label": "Best ranking",
        "definition": "The highest place this keyword has reached since we started tracking it."
      },
      {
        "key": "startpos",
        "label": "When tracking started",
        "definition": "Where the keyword ranked at its first check after it was added to the tracker. Compare it with the current ranking to see how far the keyword has come.",
        "example": "Started at 18 and now at 6 means it climbed 12 places since tracking began."
      },
      {
        "key": "rtrend",
        "label": "Ranking trend",
        "definition": "A small line that shows how the ranking moved over the last 30 days. A green line that climbs means the keyword went up. A red line that falls means it went down. A grey flat line means it stayed where it was. A break in the line is a day the keyword was not found.",
        "example": "A green line that ends higher than it starts: the keyword is climbing."
      },
      {
        "key": "livecheck",
        "label": "Check it live",
        "definition": "The magnifier beside a keyword opens that search on Google or Bing in a new tab, set to the place this tracker searches from, so you can see the results yourself. It is free and changes nothing here. What you see can differ by a place or two from the recorded ranking, because results change by the minute, by device and with your own search history. A private window gives the closest match."
      },
      {
        "key": "health",
        "label": "System health",
        "definition": "Shows whether the work that runs in the background is alive: the worker that does the checks, the schedule that starts them, the job queue, the link to DataForSEO, the daily imports and the database. If a line is red, scheduled checks are not happening and the line says what to do. The self-test checks all of them at once and is free."
      },
      {
        "key": "aiplan",
        "label": "Analyse with AI",
        "definition": "AI reads your page and the three pages ranking first for the keyword, together with your ranking and click numbers, and writes why they rank above you and what to change, in order. You see the price before you click. The answer is kept for 30 days, so opening it again is free. It works only from those pages. It can still be wrong, so read it before you act. It never changes your site.",
        "example": "About $0.15 for one keyword: four pages read, then one AI answer."
      },
      {
        "key": "whoranks",
        "label": "Who ranks for this keyword",
        "definition": "The results page that was read at the last check: every site in order, with yours and your competitors marked. It is stored with the check, so looking at it is free. For a keyword that only comes from an import there is no stored page, so one paid check fetches it."
      },
      {
        "key": "otherdev",
        "label": "Desktop and mobile rankings",
        "definition": "When a tracker checks more than one search engine or device, such as Google on a computer and Google on a phone, each one gets its own current ranking column, side by side. The small arrow beside the number is its change since the compare date. Previous ranking, change, start and best follow the one chosen under \"Self-tracked on\".",
        "example": "Google desktop 3 and Google mobile 5: on a phone your page sits two places lower."
      },
      {
        "key": "schedday",
        "label": "Day it runs on",
        "definition": "For a monthly schedule you pick the day of the month, from the 1st to the 28th or the last day. For a weekly or two-weekly schedule you pick the weekday. The day you set the tracker up does not matter. To also get a check today, tick \"Run it once now\".",
        "example": "Set up on December 15 with \"the 3rd\": the next run is January 3, then the 3rd of every month."
      },
      {
        "key": "tags",
        "label": "Tags",
        "definition": "Labels on a keyword, in their own column at the right end of the list. Some you add yourself, such as Local or Pricing. Some are added for you and show where the keyword came from: a competitor, keyword research, Search Console or trending searches. Click a tag to show only the keywords that carry it. Click it again to show all."
      },
      {
        "key": "paused",
        "label": "Paused",
        "definition": "A keyword you switched off for now. It stays in the list with its history, shown faded at the bottom. It is skipped on runs, costs nothing and is left out of the counts, the movers and the recommendations until you resume it."
      },
      {
        "key": "mup",
        "label": "Going up",
        "definition": "Keywords whose position improved since the compare date, plus keywords that were not found then and are found now. For imported averages, a move smaller than half a position counts as no change."
      },
      {
        "key": "mdown",
        "label": "Going down",
        "definition": "Keywords whose position got worse since the compare date, plus keywords that were found then and are not found now."
      },
      {
        "key": "top3",
        "label": "In top 3",
        "definition": "How many keywords have you in position 1, 2 or 3. These positions get most of the clicks."
      },
      {
        "key": "top10",
        "label": "In top 10",
        "definition": "How many keywords have you on the first page of results."
      },
      {
        "key": "kwcount",
        "label": "Keywords",
        "definition": "How many keywords are in the list with the sources you picked. A keyword found in two sources is counted once."
      },
      {
        "key": "notrank",
        "label": "Not ranking",
        "definition": "Self-tracked keywords where your site was not found within the depth the tracker reads."
      },
      {
        "key": "rurl",
        "label": "Page that ranks",
        "definition": "The page of your site that the search engine chose to show for this keyword."
      },
      {
        "key": "nextstep",
        "label": "Next step",
        "definition": "The one thing most likely to move this keyword up, picked by a rule from its position, its page and how it moved. Click it for the steps."
      }
    ]
  },
  {
    "group": "Where the numbers come from",
    "items": [
      {
        "key": "source",
        "label": "Source",
        "definition": "Where a keyword and its position come from. Self-tracked: you chose the keyword and it is searched for you from a set place. Search Console and Bing Webmaster: imported from your own accounts, from real searches. A keyword can have more than one source. The position shown uses the first one it has, in this order: self-tracked, Search Console, Bing.",
        "example": "Pick Search Console alone to see only the searches Google reports for your site."
      },
      {
        "key": "selfsrc",
        "label": "Self-tracked",
        "definition": "One clean search per keyword, run through DataForSEO from the place you set, signed out, with no search history. It gives an exact position on a known day and also shows who ranks around you. It costs a little per check."
      },
      {
        "key": "gscpos",
        "label": "Search Console ranking",
        "definition": "Google's own average ranking for this search, across every real search where your site showed. The list uses the last 7 days. It is an average over many people and places, so it has a decimal and can differ from a self-tracked check."
      },
      {
        "key": "bingpos",
        "label": "Bing Webmaster ranking",
        "definition": "Bing's average ranking for this search over the last 7 days, from Bing Webmaster Tools."
      },
      {
        "key": "clicks28",
        "label": "Clicks to your site",
        "definition": "Real clicks from the results page to your site in the last 28 days, added up from Search Console and Bing Webmaster. Only shown for keywords those accounts report."
      },
      {
        "key": "imp28",
        "label": "Times shown in search",
        "definition": "How many times your site was shown in the results for this search in the last 28 days. Search Console and Bing call these impressions."
      },
      {
        "key": "gavis",
        "label": "Page visits",
        "definition": "Visits from search engines to the page that ranks, in the last 28 days, from Google Analytics. Analytics reports pages, not keywords, so one page shows the same number on every keyword it ranks for."
      },
      {
        "key": "galead",
        "label": "Page leads",
        "definition": "Key events such as forms, calls and bookings that Google Analytics counted on visits from search that landed on the ranking page, last 28 days."
      },
      {
        "key": "imptop",
        "label": "How many searches to bring in",
        "definition": "An import takes the searches with the most clicks first. Top 50 is a good start. Brand searches can be left out."
      }
    ]
  },
  {
    "group": "Recommendations",
    "items": [
      {
        "key": "recs",
        "label": "Recommendations",
        "definition": "One plain next step per keyword, chosen by rules. Keywords already in the top 3 get none."
      },
      {
        "key": "rectype",
        "label": "What we see",
        "definition": "The situation the rule found. Almost on page 1: position 11 to 20. Push into the top 3: position 4 to 10. Wrong page ranks: Google shows a different page than the one you chose. Two pages compete: Google keeps switching between two of your pages. Dropped: fell 5 or more positions, or left the results. Shown a lot, clicked little: on page 1 but clicked less than half as often as that position usually is. Not ranking yet: not found. Needs a stronger page: found below position 20."
      },
      {
        "key": "recgain",
        "label": "Possible gain",
        "definition": "An estimate of the extra clicks a month if the step works: monthly searches times the difference between the usual click share of the target position and of the current one. It puts the tips in order. It is not a forecast.",
        "example": "A keyword with 12,000 searches moving from position 9 to 3 gains about 12,000 × (6.0% minus 0.9%), close to 610 clicks a month."
      },
      {
        "key": "recpri",
        "label": "Priority",
        "definition": "High: a possible gain of 120 clicks a month or more. Medium: 30 or more. Low: under 30."
      },
      {
        "key": "deepchk",
        "label": "Compare with the top 3",
        "definition": "Reads your page and the three pages ranking first, then lists what they have and yours does not. It costs less than a cent and the result is kept for 14 days."
      }
    ]
  },
  {
    "group": "Trending searches",
    "items": [
      {
        "key": "trendsite",
        "label": "Rising for your site",
        "definition": "Searches from your own Search Console and Bing accounts that got at least 30% more impressions in the last 28 days than in the 28 days before. Free."
      },
      {
        "key": "trendmkt",
        "label": "Rising in your market",
        "definition": "Searches growing fastest on Google for the topics of this tracker, read from Google Trends through DataForSEO once a week. They can be searches your site does not show up for yet."
      },
      {
        "key": "growth",
        "label": "Growth",
        "definition": "For your site: the change in impressions, last 28 days against the 28 before. For your market: the rise in search interest that Google Trends reports for the last 90 days.",
        "example": "+120% means a bit more than double."
      },
      {
        "key": "trend",
        "label": "Monthly searches trend",
        "definition": "How the number of monthly searches changed over the last three months, compared with the three before."
      }
    ]
  },
  {
    "group": "Keyword numbers",
    "items": [
      {
        "key": "vol",
        "label": "Monthly searches",
        "definition": "How many times a month people search this keyword, averaged over 12 months. Also called search volume. It comes from DataForSEO, which passes on Google's own keyword numbers. Country numbers by default. Google groups very similar keywords and rounds the numbers. It is refreshed once a month for a small fee shown in the tracker form. Hide or show the column under Columns."
      },
      {
        "key": "cpc",
        "label": "Ad cost per click",
        "definition": "What advertisers pay Google for one click on this keyword, on average. Also called CPC. A high price usually means the keyword brings paying customers."
      },
      {
        "key": "adcomp",
        "label": "Ads competition",
        "definition": "How many advertisers bid on the keyword: low, medium or high. It is about ads, not about how hard it is to rank."
      },
      {
        "key": "kd",
        "label": "How hard to rank",
        "definition": "A score from 0 to 100 for how hard it is to reach the first page, based on how strong the links of the current top 10 are. Also called keyword difficulty. 0 to 14 very easy, 15 to 29 easy, 30 to 49 possible, 50 to 69 difficult, 70 to 84 hard, 85 and up very hard. It is a tool's estimate, not a Google number."
      },
      {
        "key": "intent",
        "label": "Intent",
        "definition": "What the searcher wants. Informational: to learn. Commercial: to compare before buying. Transactional: to buy or book now. Navigational: to reach one known site."
      },
      {
        "key": "sf",
        "label": "SERP features",
        "definition": "Blocks seen on the results page for this keyword that are not normal results: AI answer (AI), featured snippet (FS), People also ask (PA), map pack (LP), ads (AD), images (IM), videos (VI). Shown in Keyword research only, to tell you how crowded the page is."
      },
      {
        "key": "labpos",
        "label": "Your position (research)",
        "definition": "Where your site ranked for this keyword in DataForSEO's own database, which is country-wide and some days old. Track the keyword to get an exact, local, daily position."
      },
      {
        "key": "tracked",
        "label": "Tracked",
        "definition": "Whether the keyword is already in one of your trackers, and which one."
      },
      {
        "key": "rows",
        "label": "Rows",
        "definition": "The most keywords a search may return. You pay a small amount per row that comes back, so this caps the price."
      }
    ]
  },
  {
    "group": "Competitors",
    "items": [
      {
        "key": "comp",
        "label": "Competitor",
        "definition": "A site you choose to compare with. Off unless you switch it on for a tracker, in the tracker form, in the box that opens when you run the tracker, or with the Competitors switch on the tracker page. A competitor's positions are read from the same results pages your own keywords already pay for. No extra search is made for a competitor, so it adds $0.00 to a run. A tracker holds up to 5. Switching it off hides the Competitors view and deletes nothing."
      },
      {
        "key": "cfound",
        "label": "Keywords found",
        "definition": "How many of your self-tracked keywords this site shows up for, inside the depth the tracker reads.",
        "example": "12 of 62 means it was found for 12 of your 62 keywords."
      },
      {
        "key": "cabove",
        "label": "Ranks above you on",
        "definition": "The number of your keywords where this site sits higher than you, or where it is found and you are not."
      },
      {
        "key": "cbelow",
        "label": "You rank above it on",
        "definition": "The number of your keywords where you sit higher than this site, or where you are found and it is not."
      },
      {
        "key": "avgpos",
        "label": "Average position",
        "definition": "The plain average of the positions, across the keywords where the site was found. Keywords where it was not found are left out. Lower is better.",
        "example": "Positions 2, 6 and 10 give an average of 6.0."
      },
      {
        "key": "ctr",
        "label": "Click curve",
        "definition": "The share of searchers who click each position. Position 1 gets the most and it falls fast. The curve used here is a published average, so your real clicks can differ. It is one table in settings and can be replaced."
      },
      {
        "key": "disc",
        "label": "Sites found in the results",
        "definition": "All domains that appeared in the top 20 for at least one of your keywords and are not competitors yet. Read from the results pages already stored, so the list is free."
      },
      {
        "key": "dkind",
        "label": "Kind of site",
        "definition": "A rough label: directory (Yelp, Zocdoc), community (Reddit, YouTube), publisher (health and news sites) or brand. Directories and publishers are rarely competitors you can outrank on everything, but they show where you could get listed."
      }
    ]
  },
  {
    "group": "Trackers, runs and cost",
    "items": [
      {
        "key": "domain",
        "label": "Domain",
        "definition": "The site to look for in the results, without https or www. A position counts when a page of this domain is found."
      },
      {
        "key": "se",
        "label": "Search engine and device",
        "definition": "Each engine and device is checked separately, because results differ. Google on a phone is not the same list as Google on a desktop."
      },
      {
        "key": "loc",
        "label": "Search from",
        "definition": "The place the search pretends to come from. Type a city, a state, a ZIP code or a country and choose it from the list. Results for local services change from city to city, so pick the place your customers search from. It applies to self-tracked checks and monthly searches. Search Console and Bing Webmaster report all places together, so the place does not change them. To track the same keywords in two cities, make one tracker per city.",
        "example": "Cleveland, Ohio, United States shows what someone in Cleveland sees. Ohio, United States shows the state-wide result."
      },
      {
        "key": "depth",
        "label": "Depth",
        "definition": "How many results a check reads. Google gives 10 results a page and each page is paid for, so the top 100 costs ten times the top 10."
      },
      {
        "key": "prio",
        "label": "Speed",
        "definition": "Standard queue is the cheapest and takes about five minutes. Priority costs double and takes about a minute. Live costs more again and answers in seconds."
      },
      {
        "key": "sched",
        "label": "Schedule",
        "definition": "How often the tracker runs by itself. Once means it runs one time and then only when you click Run tracker."
      },
      {
        "key": "chk",
        "label": "Checks",
        "definition": "One check is one self-tracked keyword on one search engine. 62 keywords on 2 engines is 124 checks a run. Imported searches need no checks."
      },
      {
        "key": "runcost",
        "label": "Cost of a run",
        "definition": "Worked out from DataForSEO's price list before the run, and read back from what each task really cost after it. Always in US dollars."
      },
      {
        "key": "mocost",
        "label": "Cost a month",
        "definition": "The cost of one self-tracked run times the number of runs the schedule gives in a month, plus trending searches if they are on. Imports are free."
      },
      {
        "key": "budget",
        "label": "Budget",
        "definition": "A monthly limit in US dollars. A run that would go over it does not start."
      },
      {
        "key": "spent",
        "label": "Spent this month",
        "definition": "The sum of what every finished task reported as its cost."
      },
      {
        "key": "proj",
        "label": "On track for",
        "definition": "This month's spend so far, stretched to the end of the month at the same pace."
      },
      {
        "key": "poison",
        "label": "Poisoned results",
        "definition": "Since autumn 2026 Google sometimes gives automated checks a results page with the wrong sites on it. Three guards keep that out of your report. First, DataForSEO compares every page with Google's plain Web results and puts the real sites back. This is on by default and adds one page price to every keyword. Second, a page that still looks wrong (fewer than half of its usual sites) is fetched once more. Third, a keyword that still looks wrong keeps its last good ranking and is labelled \"Possibly poisoned\", so a false drop never reaches the list, the recommendations or an email."
      }
    ]
  }
];

export const METRICS: Record<string, Metric> = Object.fromEntries(METRIC_GROUPS.flatMap((g) => g.items).map((m) => [m.key, m]));

/** The on-screen label of a metric; throws in development if a screen asks for one that is not defined. */
export function metricLabel(key: string): string {
  const m = METRICS[key];
  if (!m) throw new Error(`Unknown metric "${key}"`);
  return m.label;
}
