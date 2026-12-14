/* Metric dictionary: the approved plain-language wording from docs/ai-visibility/reference.html ("What numbers mean"),
 * plus terms the brief defines. Formulas in src/lib/aiv/metrics.ts and the SQL functions follow these definitions. */
export interface Term { key: string; name: string; def: string; ex: string }
export const DICTIONARY: { group: string; terms: Term[] }[] = [
 {
  "group": "Core tracking",
  "terms": [
   {
    "key": "run",
    "name": "Run",
    "def": "One prompt sent to one AI engine, once. Every number in the tracker is counted from runs.",
    "ex": "48 prompts on 6 engines for 30 days = 8,640 runs."
   },
   {
    "key": "vis",
    "name": "Visibility score",
    "def": "A 0 to 100% score for how prominently AI answers show your brand. An answer gives full points when you are named first, fewer the later you are named, and zero when you are missing. The score is the average over all answers.",
    "ex": "Named first in half the answers and missing from the rest = about 50%."
   },
   {
    "key": "det",
    "name": "Detection rate",
    "def": "The share of answers that name your brand at all.",
    "ex": "100 answers, 71 name you = 71%."
   },
   {
    "key": "men",
    "name": "Mentions",
    "def": "How many times AI answers named your brand. One answer can name you more than once.",
    "ex": "71 answers naming you, some twice = 96 mentions."
   },
   {
    "key": "pos",
    "name": "Position",
    "def": "Your average place among the brands an answer names. #1 means named first. Counted only in answers that name you.",
    "ex": "Named 2nd, 3rd and 2nd = #2.3."
   },
   {
    "key": "lpos",
    "name": "Latest position",
    "def": "Your average place in the most recent run only, so you see where you stand today.",
    "ex": "Average over 90 days #2.6, latest run #2.4."
   },
   {
    "key": "top3",
    "name": "Top 3 visibility",
    "def": "The share of answers where you are one of the first three brands named.",
    "ex": "100 answers, in the first three in 49 = 49%."
   },
   {
    "key": "sov",
    "name": "Share of voice",
    "def": "Your mentions as a share of all brand mentions in the same answers.",
    "ex": "You 96 mentions, all brands 400 = 24%."
   },
   {
    "key": "smooth",
    "name": "7-day average",
    "def": "Each point on a chart is the average of the last 7 days, so one odd day does not swing the line.",
    "ex": ""
   },
   {
    "key": "tracker",
    "name": "Tracker",
    "def": "A saved setup for one brand: its names, prompts, country, engines and how often it reruns.",
    "ex": ""
   },
   {
    "key": "snap",
    "name": "Snapshot",
    "def": "All answers collected in one run of a tracker. Each run adds one snapshot.",
    "ex": "A tracker that reruns every 7 days adds about 4 snapshots a month."
   }
  ]
 },
 {
  "group": "Citations and sources",
  "terms": [
   {
    "key": "cit",
    "name": "Citations",
    "def": "The clickable source links an AI engine attaches to its answer. This counts links in answers that mention your brand.",
    "ex": "An answer about you lists 5 links = 5 citations."
   },
   {
    "key": "own",
    "name": "Owned sources",
    "def": "Citations that point to your own website.",
    "ex": "2 of those 5 links go to your site = 2 owned sources."
   },
   {
    "key": "crate",
    "name": "Citation rate",
    "def": "The share of answers that link to your own website at least once.",
    "ex": "100 answers, 14 link to you = 14%."
   },
   {
    "key": "ucit",
    "name": "Unique URLs and domains",
    "def": "How many different pages, and different websites, AI engines cited in the period.",
    "ex": ""
   },
   {
    "key": "cov",
    "name": "Source coverage",
    "def": "The share of answers that cite a given website.",
    "ex": "yelp.com cited in 220 of 1,000 answers = 22%."
   },
   {
    "key": "stype",
    "name": "Source type",
    "def": "What kind of site a source is: your own, a competitor, editorial (news, blogs), community (forums, reviews), a directory or a reference site.",
    "ex": ""
   },
   {
    "key": "brands",
    "name": "Brands found",
    "def": "How many different brands were named in the answers that carry citations.",
    "ex": ""
   },
   {
    "key": "cmap",
    "name": "Competition map",
    "def": "Places each brand by how often it is named (left to right) and how early it is named (higher is better). Bubble size is its mentions.",
    "ex": ""
   }
  ]
 },
 {
  "group": "Sentiment",
  "terms": [
   {
    "key": "sent",
    "name": "Sentiment score",
    "def": "The share of your mentions with a positive tone. Each mention is judged positive, neutral or negative.",
    "ex": "90 mentions: 70 positive, 15 neutral, 5 negative = 78%."
   },
   {
    "key": "skw",
    "name": "Sentiment keywords",
    "def": "The words AI uses about you that drive the tone, each traceable to the sources cited next to that statement.",
    "ex": "\"friendly staff\" (positive), \"long wait times\" (negative)."
   },
   {
    "key": "deep",
    "name": "Deep reputation score",
    "def": "A weekly check of what the web says about you on 8 pillars (value, quality, trust, employees, care, innovation, reputation, principles), scored from -10 to +10.",
    "ex": "+3.4 overall; Care +6.2, Principles -1.4."
   },
   {
    "key": "aware",
    "name": "Awareness",
    "def": "In the weekly deep check, the share of topic and engine pairs where the engine found anything about you.",
    "ex": "168 pairs, 121 with data = 72%."
   }
  ]
 },
 {
  "group": "Query fanouts",
  "terms": [
   {
    "key": "fan",
    "name": "Fanout searches",
    "def": "The web searches an AI engine runs behind the scenes to answer one prompt.",
    "ex": "Asked \"best roofer near me\", ChatGPT searches \"roofing company reviews 2026\"."
   },
   {
    "key": "qpr",
    "name": "Queries per run",
    "def": "The average number of searches an engine runs for one answer.",
    "ex": ""
   },
   {
    "key": "uq",
    "name": "Unique queries",
    "def": "How many different fanout searches were seen.",
    "ex": ""
   },
   {
    "key": "rcov",
    "name": "Run coverage",
    "def": "The share of answers where the engine searched the web at all.",
    "ex": "3,287 of 9,539 runs searched = 34%."
   },
   {
    "key": "probe",
    "name": "Probed domain",
    "def": "A website an engine searched inside on purpose, for example with site:yourdomain.com.",
    "ex": ""
   },
   {
    "key": "wl",
    "name": "Wins and losses",
    "def": "Wins are fanout searches where you are found often. Losses are searches where you are never found: your clearest content gaps.",
    "ex": ""
   }
  ]
 },
 {
  "group": "Follow-up forms, shopping, local",
  "terms": [
   {
    "key": "frate",
    "name": "Form rate",
    "def": "How often ChatGPT asks clarifying questions before it answers your prompt.",
    "ex": "398 runs checked, 273 showed a form = 69%."
   },
   {
    "key": "presel",
    "name": "Pre-selected answer",
    "def": "The option ChatGPT ticks by default in a follow-up form. It shows which audience it assumes.",
    "ex": "\"Team size: 2 to 5 people\"."
   },
   {
    "key": "shop",
    "name": "Shopping results",
    "def": "Product cards and merchants an AI app shows when someone asks what to buy.",
    "ex": ""
   },
   {
    "key": "adsov",
    "name": "Ad share of voice",
    "def": "Your sponsored placements as a share of all ads seen in AI answers for your prompts.",
    "ex": "1 of 1,049 ad appearances = 0.1%."
   },
   {
    "key": "lshare",
    "name": "Local share",
    "def": "Your position-weighted share of the local map pack inside AI answers. A #1 listing counts more than a #6.",
    "ex": ""
   },
   {
    "key": "gap",
    "name": "Listing gap",
    "def": "Something your business listing lacks compared with the places AI lists next to you: phone, hours, rating, review count.",
    "ex": ""
   }
  ]
 },
 {
  "group": "Site visits",
  "terms": [
   {
    "key": "bvis",
    "name": "AI visits",
    "def": "Requests AI bots and assistants made to your website. Read from Cloudflare, because Google Analytics cannot see bots.",
    "ex": "29,859 requests in 30 days."
   },
   {
    "key": "live",
    "name": "Live fetch",
    "def": "An AI assistant opening your page right now because a person asked it something. The strongest sign of real demand.",
    "ex": "ChatGPT-User, Claude-User, Perplexity-User."
   },
   {
    "key": "scrawl",
    "name": "Search crawl",
    "def": "Bots indexing your pages so AI search can cite them.",
    "ex": "OAI-SearchBot, PerplexityBot."
   },
   {
    "key": "tcrawl",
    "name": "Training crawl",
    "def": "Bots collecting pages to train AI models. Sends no traffic, but shapes what models know about you.",
    "ex": "GPTBot, ClaudeBot."
   },
   {
    "key": "d404",
    "name": "Demand signal",
    "def": "A page AI bots asked for that does not exist (404). Worth a redirect or a new page.",
    "ex": ""
   },
   {
    "key": "ais",
    "name": "AI sessions",
    "def": "Real people who clicked from an AI assistant to your site. Read from Google Analytics.",
    "ex": "1,284 sessions in 30 days."
   },
   {
    "key": "aishare",
    "name": "AI share of sessions",
    "def": "AI sessions as a share of all sessions on the site.",
    "ex": "1,284 of 41,000 = 3.1%."
   },
   {
    "key": "cclk",
    "name": "Clicks on cited pages",
    "def": "Google search clicks to the pages AI engines cite. Read from Search Console.",
    "ex": ""
   }
  ]
 },
 {
  "group": "Research and cost",
  "terms": [
   {
    "key": "vol",
    "name": "Volume estimate",
    "def": "A 1 to 10 guide to how often a question is likely asked, built from AI keyword volume and search data. Nobody publishes real prompt counts.",
    "ex": ""
   },
   {
    "key": "core",
    "name": "Core and edge prompts",
    "def": "Core prompts are the main questions in a cluster. Edge prompts are longer, more specific versions.",
    "ex": ""
   },
   {
    "key": "trend",
    "name": "Trend",
    "def": "Whether interest in a prompt is rising, stable or falling.",
    "ex": ""
   },
   {
    "key": "credit",
    "name": "Cost",
    "def": "What a run or an action costs in US dollars, worked out from what each AI and data provider charges. Shown as an estimate before and as the real figure after.",
    "ex": "48 prompts × 6 engines = 288 answers, about $4.30."
   },
   {
    "key": "conn",
    "name": "Connected",
    "def": "Whether a data source is linked in the Integrations tab and answering. A source that is not connected is left out and marked.",
    "ex": ""
   },
   {
    "key": "mode",
    "name": "Capture mode",
    "def": "How an answer was collected: API (the engine's developer access with web search), SERP (a search data service for Google AI answers) or App (what the consumer app shows).",
    "ex": ""
   },
   {
    "key": "aivol",
    "name": "AI volume",
    "def": "An estimate of how often people ask AI assistants about this each month. From DataForSEO AI keyword data.",
    "ex": "Marked \"est.\" because no AI company publishes real counts."
   },
   {
    "key": "gvol",
    "name": "Google volume",
    "def": "How many times a month people search the matching keyword on Google.",
    "ex": ""
   },
   {
    "key": "plist",
    "name": "Prompt list",
    "def": "A saved set of prompts you can reuse. Build it in Prompt research, then add it to any tracker.",
    "ex": ""
   },
   {
    "key": "gclk",
    "name": "Your clicks",
    "def": "Clicks your site already gets from Google for this query. From Search Console.",
    "ex": ""
   },
   {
    "key": "aiusers",
    "name": "Users from AI",
    "def": "How many different people came to your site from an AI assistant. From Google Analytics.",
    "ex": ""
   },
   {
    "key": "aieng",
    "name": "Engaged sessions",
    "def": "Visits where the person stayed 10 seconds or more, viewed two or more pages, or did a key event. From Google Analytics.",
    "ex": ""
   },
   {
    "key": "aikev",
    "name": "Key events",
    "def": "The actions you marked as important in Google Analytics, such as a call click, a form sent or a booking, done by visitors who came from AI.",
    "ex": "31 key events from 642 ChatGPT sessions is a 4.8% conversion rate."
   }
  ]
 },
 {
  "group": "Competitive research",
  "terms": [
   {
    "key": "pplan",
    "name": "Page plan",
    "def": "The full plan for one page: for a new page every section in order, for an existing page every change and where it goes, with draft text, the image, video or table each part needs, and a writing prompt. Built after the software reads your page and the competitor's cited page.",
    "ex": "Rewrite the opening, add a cost table after it, move the timeline up."
   },
   {
    "key": "nfact",
    "name": "Fact needed from you",
    "def": "A fact the page needs that only you know, such as a price range or opening hours. The plan marks it and never makes one up.",
    "ex": "your Saturday hours"
   },
   {
    "key": "cgap",
    "name": "Prompt gap",
    "def": "How a prompt stands against one competitor. Missing: they are named and you are named in a quarter of the engines or fewer. They lead: they beat you in more engines than you beat them. You win: you beat them in at least as many.",
    "ex": "Missing on 9 of 48 prompts."
   },
   {
    "key": "sgap",
    "name": "Source gap",
    "def": "Sites that AI cites and that name a competitor but not you. Getting named there is the best-supported way to be named by AI.",
    "ex": ""
   },
   {
    "key": "gscore",
    "name": "Gap score",
    "def": "0 to 100. Higher when a site is cited often, on many of your prompts, and names the competitor but not you.",
    "ex": ""
   },
   {
    "key": "ptype",
    "name": "Page type",
    "def": "What kind of page AI cited: pricing guide, comparison, service page, FAQ, reviews page, location page or guide.",
    "ex": ""
   },
   {
    "key": "pgap",
    "name": "Page gap",
    "def": "How your closest page compares with their cited page: no page, thinner, older, answer buried, or a match.",
    "ex": ""
   },
   {
    "key": "evid",
    "name": "Evidence level",
    "def": "How well published studies of AI citations support a lever. Strong: several large studies agree. Mixed: studies disagree or only show a link. Required: nothing works without it. No proven lift: tested and no effect found.",
    "ex": ""
   },
   {
    "key": "pscore",
    "name": "Priority score",
    "def": "0 to 99. Impact times evidence, divided by effort. Impact comes from how many prompts and how much AI demand an action touches. Access fixes always go first.",
    "ex": ""
   },
   {
    "key": "wider",
    "name": "Wider prompt database",
    "def": "Real AI answers collected by DataForSEO beyond your own tracker. It covers ChatGPT and Google AI Overview, and shows prompts where a competitor is cited that you do not track yet.",
    "ex": ""
   }
  ]
 }
];
export const TERM: Record<string, Term> = Object.fromEntries(DICTIONARY.flatMap((g) => g.terms.map((t) => [t.key, t])));
