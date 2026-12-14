# Build brief: the AI visibility tracker inside SEOSignalX, and the new SEOSignalX interface

You are working in the SEOSignalX codebase. SEOSignalX is a live product that runs on Vercel with Supabase. This brief asks for two things, in this order:

- Part 1. Build a complete, working AI visibility tracker as one module, end to end: database, background runs, real engine calls, every screen, every button.
- Part 2. Give the whole of the existing SEOSignalX the same interface as the new module: the same shell, navigation, spacing, cards, tables, headings and states on every page that already exists.

Read this whole brief before you write anything. It is long on purpose. Nothing in it is optional unless it says so.

Two files come with this brief:
- docs/ai-visibility/BRIEF.md is this brief. Re-read the sections a stage needs at the start of that stage. Never work from memory of it.
- docs/ai-visibility/reference.html is a single-file working preview of the finished module with sample numbers. Open it in a browser. Its "Preview" tab has the five screens, every section, every table, every row detail, every dialog and every state. Its "What numbers mean" tab has the plain-language definition of every metric. Its style block holds the exact colours, sizes and spacing. It is the visual and behavioural target for Part 1 and the visual target for Part 2. Where this brief and the reference disagree on data, formulas or behaviour, this brief wins. Where they disagree on how something looks, the reference wins.
- The reference is a picture of the target, not code to copy. It is plain HTML with hand-written scripts and invented sample data (a dental brand and its competitors). Do not copy its scripts, do not seed its sample data, and do not ship the file: it stays in docs/ and never in a public folder.
- If either file is missing, say so once, write the fact in docs/ai-visibility/DECISIONS.md, and carry on from the text of this brief. Section 7 is complete enough to build from.

## 0. Ground rules
1. Read the codebase before writing code: the framework and its version, the folder layout, how routes and server code are organised, Supabase usage (client and server helpers, migrations folder, row level security policies, generated types, storage, realtime, edge functions, cron), auth and roles, how a project and its members are modelled, any job or queue system, the UI kit and styling system, the chart library, the Integrations area (Composio connections and stored provider keys), the billing system, and the test setup. Follow what is there. Do not add a second chart library, queue, billing system, state library or settings area.
2. Reuse, do not duplicate. SEOSignalX already has related features. Find them, read them, and extend or migrate them into this module instead of building parallel copies:
   - The existing analytics pages (Search Console, Google Analytics 4, Bing Webmaster, Clarity): reuse their data fetching, date range logic and sync status; their look changes in Part 2
   - Prompt Tracking (/geo/prompt-tracking)
   - Brand Sentiment (/geo/brand-sentiment)
   - AI Citation Flow (/geo/citation-flow)
   - Competitor Research (/geo/competitor-research)
   - Brand Radar, AI Visibility, Cited Pages (/brand-radar/...)
   - AI Chat Console (/geo/ai-chat)
   - Query fan-out (existing)
   - LLMs.txt Generator (/geo/llms-generator), AI Model Compatibility (/geo/ai-compatibility)
   - Robots.txt Analyzer, Schema Generator and Auditor, E-E-A-T Audit, Site Auditor
   - Keyword Research and Suggestions, Content Optimization, Internal Link Opportunities
   - Rank Grid Pro (local), GSC Insights, Bing Webmaster
   - Integrations tab (Composio: Search Console, Analytics, Bing Webmaster, Clarity) and the billing system
   The existing query fan-out feature is the data source for the Query fanouts screen.
3. Keys and sign-ins live only in the existing Integrations tab. Never add another place to enter keys. Read connection status from the integrations layer and add any new provider there (section 11).
4. Every number on screen carries a small source label (where the data came from), and every metric name has an info icon that opens its plain-language definition from the metric dictionary (section 5).
5. The look is defined by section 7 and the reference file. It is SEOSignalX's new design system. Build it once as shared tokens and components, use it for the module, and then move every existing page onto it (Part 2, section 18). Do not copy any other product's name, logo, colours, text or screenshots.
6. Secrets come from the integrations layer or the server environment. Never log them, never hard-code them, never send them to the browser, never put one in a variable the browser bundle can read, and never write one into a file in the repo.
7. Never show invented data. If a source is not connected or cannot deliver something, show a clear "Not connected" or "Not available yet" state with a link to Integrations. No sample brand, sample prompt or sample number from the reference file may appear in the code, the seeds or the screens.
8. Working, not a mockup. A screen is done only when its numbers come from the database through the query layer, its buttons change real data or start real jobs, and its states (loading, empty, error, not connected) are real. Section 19 is the test of "done".
9. Safety on a live product. Work on a branch. Never push to the production branch, never deploy to production, never run a migration or a script against the production Supabase project, never delete or rewrite existing user data, and never change billing or auth behaviour. Use a local Supabase, a Supabase branch or the preview project the repo is set up for. If none exists, set up the local one with the Supabase CLI and say so.
10. Do not break what works. Part 2 changes how existing pages look and are laid out. It does not change their data, queries, routes, URLs, permissions or features.


## 1. How to work
- Work through the stages in section 16 in order, in this session, without stopping to ask. When something is unclear, choose the option closest to this brief and the reference, write the choice in docs/ai-visibility/DECISIONS.md with one line of reasoning, and continue. A wrong small choice is cheap to fix. A stopped build is not.
- Stop and ask only for these: an action that would touch production or delete data; a credential that must be typed by a person; a conflict where following this brief would break an existing paid feature. For anything else that only a person can do, add it to the list "Needs a person" in BUILD-STATUS.md and keep building the parts that do not depend on it.
- A missing API key never stops the build. Build the provider client from its current documentation, cover it with recorded-sample tests, and let the screen show "Not connected" until the key is added in Integrations.
- First write docs/ai-visibility/PLAN.md (files to add or change per stage, and how this maps onto existing tables, routes and features) and docs/ai-visibility/BUILD-STATUS.md (a checklist of every stage and every numbered item in section 19, plus the "Needs a person" list). Update BUILD-STATUS.md after every stage. If the message "continue the AI visibility build" arrives, read BUILD-STATUS.md, PLAN.md and DECISIONS.md, re-read the brief sections for the next open stage, and resume there. Assume your memory of earlier work is gone and that those three files are the only record.
- After each stage: run the type check, the linter, the tests and a production build; fix every failure; open the screens the stage touched in a browser (use the browser or Playwright tooling available to you) at 1440px and at 390px; compare them with the same screen in the reference file; fix what differs; save one screenshot per screen in docs/ai-visibility/screens/; then commit with a clear message. Do not mark a stage done on the strength of code alone.
- Keep commits small enough to review: one per stage at least, more when a stage is large.
- Two pull requests, in this order. PR 1: the design foundation (section 7) and the whole AI Visibility module (stages A to N). PR 2: the rest of SEOSignalX moved onto the new interface (stage O, section 18), branched from PR 1. Keeping them apart lets the owner approve the module without waiting for the redesign, and lets the redesign be rolled back alone.
- Where this brief and the codebase disagree on something small (a naming style, a folder, a helper that already exists), follow the codebase and note it in DECISIONS.md. Where they disagree on something large (the design, a formula, a rule the owner asked for), this brief wins.
- Check current documentation before coding against any outside service: each AI provider's API, DataForSEO, Composio, Cloudflare, Supabase and Vercel. Endpoint names, model ids, limits and prices change. Where this brief gives a number for an outside service, treat it as the value on the day the brief was written and confirm it.
- Copy on screen is plain: short sentences, sentence case headings, straight quotes, no em dashes or en dashes, no jargon the owner's client would not understand. The wording in the reference file is the wording to use.

What only a person can do (list these in BUILD-STATUS.md under "Needs a person" and keep going):
- Add provider keys in the Integrations tab: OpenAI, Anthropic, Google AI, Perplexity, xAI, DeepSeek, Mistral, DataForSEO, and a read-only Cloudflare token with its zone.
- Enable the Postgres extensions the job engine needs on the hosted Supabase project, if the migration cannot.
- Add server environment variables in Vercel for anything the Integrations tab does not hold (for example the secret that protects the worker route).
- Approve and run the migrations on the production database, and approve the production deploy.
- Set the monthly budget per project.

## 1A. The stack: Vercel and Supabase
Confirm every point below from the repo (package.json, the framework config, vercel.json or vercel.ts, the supabase/ folder). Where the repo already does one of these things a certain way, do it that way.

Database
- Every schema change is a SQL migration file in the repo's Supabase migrations folder, created with the Supabase CLI. Never change the schema through the dashboard. Regenerate the database types after each migration and use them.
- Postgres types: uuid primary keys with a default, timestamptz for every time (stored in UTC), jsonb for the json fields in section 3, numeric(14,8) for money, text with a check constraint or an enum for the fixed value lists, deleted_at for soft delete. Add a foreign key and an index for every relation, and an index for every column a screen filters or sorts by (brand, tracker, engine, run time, batch).
- Row level security is on for every new table, with policies in the same migration. A signed-in user can read and write only the rows of the projects they belong to, using the same membership check the existing tables use. Put the owning brand or project id on every table, including child tables, so a policy never needs a deep join. Tables that only the server writes (runs, citations, usage, jobs, rates) get read policies for members and no write policy for users: the server writes them with the service role.
- The service role key is used only in server code (route handlers, server actions, edge functions, the worker). Never in a client component, never in a variable with a public prefix.
- Heavy reads go through SQL: views, SQL functions called over RPC, or rollup tables refreshed by the worker. A report page must not pull thousands of run rows into the browser or into a serverless function to add them up. Metrics are computed in the database by one query layer (section 5) and every screen, export and API route calls that layer.
- Validate every response from an outside API against a schema (zod or what the repo uses) before it is stored.

Server code
- Outside APIs are called only from server code. The browser talks only to SEOSignalX's own routes and to Supabase under row level security.
- Mutations go through the pattern the repo already uses (server actions or route handlers), check the user's membership of the project on the server every time, and validate their input.
- Files (screenshots, exports) go to a private Supabase Storage bucket and are served through signed URLs.

Background work (read this twice; most of the module depends on it)
- There is no always-on server. A Vercel function and a Supabase edge function both have a maximum run time, and a tracker run can be hundreds of answers that each take up to two minutes. So no request, cron call or function may try to do a whole run. Work is cut into jobs, jobs live in the database, and short worker calls drain them. Section 6A specifies the job engine.
- If the repo already has a job system (for example Supabase Queues, Inngest, Trigger.dev, QStash or its own jobs table), use it and map section 6A onto it. If it has none, build section 6A on Postgres, which needs no new vendor.
- The clock: use Supabase Cron (pg_cron, with pg_net to call a URL) or Vercel Cron, whichever the repo uses. Confirm the limits of the plan the project is on before relying on them: Vercel Cron cannot run more often than once a day on the Hobby plan and can run every minute on Pro; a call made by pg_net does not wait for or return the function's result; a Supabase edge function has a wall clock limit (150 seconds on the free plan and 400 seconds on paid plans when this brief was written) and a separate CPU limit; a Vercel function has a maximum duration set per plan (300 seconds by default with fluid compute when this brief was written). Read the current pages and write the real numbers into docs/ai-visibility/OPERATIONS.md.
- The worker route is protected by a secret header that only the cron caller knows, compared in constant time. It is never reachable by a signed-in user.
- Live progress on screen (a run in flight) comes from Supabase Realtime on the snapshot row, or from polling every few seconds if the repo does not use Realtime.

## 2. Concepts
- Brand: the thing being tracked. One per project (name, domain, name variants, industry, country, language, known competitors).
- Tracker: a saved setup for one brand: an optional name, brand name variants (the first is the main name), prompts, location, language, the engines to ask, and how often it reruns (every N days). A brand can have several trackers, for example "pricing prompts" and "local prompts". The report shows one tracker or all trackers of the brand.
- Prompt: a question a buyer would ask an AI engine. Belongs to a tracker and a topic, can have tags, and carries its volume figures and where it came from.
- Prompt list: a saved, reusable set of prompts built in Prompt research. A tracker's prompts are picked from lists, from research results, or typed.
- Run: one prompt sent to one engine once. The stored answer, its sources and everything extracted from it. Every number in the tracker is computed from runs.
- Snapshot: all runs from one execution of a tracker (scheduled or manual).
- Engine: an AI answer surface. Ship ALL of these in the engine config, each with its capture mode, connection requirement and a badge: ChatGPT (model answer), ChatGPT Search (web search forced on), Claude, Gemini, Perplexity, Grok, Microsoft Copilot, DeepSeek, Mistral, Google AI Overview, Google AI Mode. Keep the list as config so Meta AI and others can be added without code changes. For each engine read the provider's current API documentation first: use its web search tool where one exists, mark it "answers from model knowledge" where none exists, and route it through the app capture source where there is no public API (consumer Copilot).

## 3. Data model (Supabase migrations; add to the existing schema; reuse existing users, projects, memberships and billing)
Field types and row level security follow section 1A. "json" below means jsonb, "fk" a foreign key with an index, "soft delete" a deleted_at column. Every table also carries the owning project id for its policy, plus created_at and updated_at.
- ai_brands (or extend the existing brand model): uuid, project fk, domain, brand_name, brand_variants json, description, industry, country, language, known_competitors json, enabled_engines json, active_prompts_limit, is_active, timestamps, soft delete.
- ai_topics: brand_id, name. ai_tags + pivot to prompts.
- ai_trackers: brand_id, name, brand_variants json (first = main name), country, location (region, city or postal code where supported), language, engines json, rerun_every_days (null = manual), next_run_at, last_run_at, status (active | paused), soft delete.
- ai_prompt_lists: project fk, name, notes. ai_prompt_list_items: list_id, text, keyword, intent, cluster, kind (core | edge), sources json, ai_volume, ai_volume_trend json, search_volume, volume_checked_at, gsc_clicks, gsc_impressions, gsc_position.
- ai_prompts: tracker_id, brand_id, topic_id, list_item_id null, text, keyword, ai_volume, search_volume, volume_checked_at, status (active | paused), source (manual | list | research | competitor | followup | gsc | bing | ga4 | fanout), source_competitor_id null, source_detail null (for example the cited page or site it was found on), added_at, added_by, runs_count, last_run_at, soft delete.
- ai_snapshots: tracker_id, batch_id, trigger (schedule | manual), started_at, finished_at, answers, failed, cost (US dollars).
- ai_runs: prompt_id, tracker_id, brand_id, engine, model, capture_mode (api | api_search | serp | app), batch_id (uuid of the scheduled batch; unique with prompt_id + engine = idempotency key), run_at, answer text, detected bool, mention_count int, position int null, in_top3 bool, owned_citation bool, sentiment (positive | neutral | negative | null), sentiment_keywords json, cost decimal(14,8), error, screenshot_path.
- ai_run_brands: run_id, brand_name, domain, position, mention_count, is_own, sentiment. One row per brand named in the answer, in the order named.
- ai_run_citations: run_id, url, canonical_url, domain, title, position, is_owned, near_brand_mention bool.
- ai_run_fanouts: run_id, query, position, probed_domain null (from site: operators). Feed this from the existing fan-out feature where it already captures queries.
- ai_run_forms (app capture only): run_id, question, options json, preselected, followup_prompt.
- ai_run_shopping (app capture only): run_id, kind (item | ad), title, merchant_domain, price, position, rendered bool.
- ai_run_places (local packs): run_id, place_name, position, rating, reviews, phone, hours, lat, lng, is_own.
- ai_competitors: brand_id, domain, name, first_seen, last_seen, appearance_count, is_confirmed, confidence, is_ignored.
- ai_citation_pages: unique (brand_id, url), title, meta_description, mentions_brand, links_brand, http_status, category (owned | competitor | editorial | ugc | directory | review_site | video | reference), page_type, brands_named json, fetched_at.
- ai_usage: one row per billable call. provider, model, purpose, run_id null, tokens in / out / cached, cost decimal(14,8), pricing_mode (vendor | split | blended | flat | unpriced).
- ai_rates: per model input / output / cached price per 1k, request fee, source, synced_at.
- ai_sentiment_runs, ai_sentiment_topics, ai_sentiment_data, ai_sentiment_scores, ai_sentiment_prompt_sets (section 10).
- ai_bot_visits_daily: brand_id, date, bot, platform, category (live_fetch | search_crawl | training_crawl), path, status, requests.
- ai_traffic_daily: brand_id, date, source (ga4 | gsc | bing | clarity), dimension, key, metrics json.
- ai_recommendations: brand_id, rule, priority, title, evidence json, action, tool_route, status (open | done | dismissed), created_at.
- ai_research_runs + ai_research_prompts (section 9).
- ai_page_scans: url, domain, is_owned, fetched_at, http_status, title, headings json, word_count, last_modified, answer_in_first_third, has_figures, has_table_or_list, has_faq, schema_types json, referring_domains, top10_keywords, page_type.
- ai_market_mentions (rows from the wider prompt database, section 12A): brand_id, competitor_domain, platform (chat_gpt | google), question, ai_volume, sources json, search_results json, brand_entities json, fan_out_queries json, cited bool, first_seen, last_seen, fetched_at.
- ai_page_plans: one plan per page action (fields in section 12A, Page plans).
- ai_plan_actions: brand_id, competitor_id, type (fix_access | create_page | improve_page | get_mentioned | reviews | correct_claim), title, evidence json, target_prompt_ids json, target_urls json, impact, effort, evidence_level, priority, status (suggested | planned | in_progress | done | dismissed), owner_id null, done_at, baseline json.
- ai_jobs: the job queue (section 6A).
Every table has a migration in the repo, row level security policies in that migration, generated types, and code that reads and writes it.

## 4. Engines and capture modes
- One provider factory returns a client from an engine key. Every AI call goes through it. No hard-coded models anywhere.
- Common result: text, sources[] (url, title, position), search_queries[] (the web searches the engine ran), usage (input, output, cached, total tokens), vendor_cost if the provider reports it, model.
- api_search mode (default for chat engines): call the engine's API with its web search tool switched on. Capture search queries where the API reports them (OpenAI web_search_call actions, Anthropic web_search server tool inputs, Gemini groundingMetadata.webSearchQueries; others where exposed).
- serp mode: Google AI Overview and Google AI Mode through DataForSEO, because Google has no API for them. Scheduled runs use task mode: post the task, then collect by task id every 5 minutes with 15 requests in flight (collecting is free, results stay 30 days). One-off runs use the live endpoints. Map the prompt's country and language to DataForSEO location and language codes; an unknown country uses the configured default, never a guess.
- app mode (optional, behind a feature flag per engine): an "app capture" source that returns what the consumer app shows, including follow-up forms, shopping cards, ads and local packs. Check whether the DataForSEO AI Optimization ChatGPT scraper, or another connected source, returns these fields. If none does, leave the flag off and the three screens that need it show "Needs app capture".
- A model is used for tracking only if it supports web search. Look models up in a map by id; never through a dotted config path, because model ids contain dots.
- Global engine switch for admins: turns an engine off for everyone, read fresh on every job.
- An engine runs for a prompt only if: it is connected in Integrations, switched on globally, allowed by the plan, and ticked on the tracker.

## 5. Metric dictionary (one file; the backend formulas and the UI info icons both read it)
All metrics are computed over the runs that match the current filters (engines, topics, tags, prompts, region, date range).
- Run: one prompt sent to one engine once.
- Detection rate = runs where the brand is named / all runs.
- Mentions = total count of times the brand is named across answers.
- Position = average place of the brand among the brands an answer names, counted only in runs where it is named. Shown as #2.4.
- Latest position = the same average, over the most recent snapshot in the date range only.
- AI volume = DataForSEO AI keyword search volume for the prompt's keyword, monthly, always labelled as an estimate. Google volume = monthly Google searches for that keyword.
- Top 3 visibility = runs where the brand is among the first three brands named / all runs.
- Visibility score (0 to 100%) = average run score, where a run scores 100 if the brand is named first, 85 second, 70 third, 50 fourth or fifth, 30 sixth to tenth, 15 later, 0 if not named. When several engines are selected, weight each engine's average by the engine weights (default: ChatGPT .30, Perplexity .20, Gemini .15, Google AI Overview .10, Claude .10, Grok .10, Google AI Mode .05; configurable, must sum to 1, renormalise over the engines selected). Keep the point table and weights in config.
- Share of voice = the brand's mentions / mentions of all brands in the same runs.
- Citations = source links attached to answers. Total citations counts links in runs that mention the brand.
- Owned sources = citations whose registrable domain is the brand's domain. Citation rate = runs with at least one owned citation / all runs.
- Sentiment score = positive mentions / (positive + neutral + negative mentions), shown as a percent.
- Trailing average smoothing: chart points are the 7-day average. A toggle switches it off. Deltas compare with the previous period of the same length; show the period average under each latest value.
- Fanout searches = total web searches engines ran. Queries per run = fanout searches / runs that searched. Unique queries = distinct queries. Run coverage = runs with at least one fanout / all runs.
- Form rate = checked ChatGPT app runs that returned a follow-up form / checked ChatGPT app runs. Runs before capture started are excluded, not counted as "no form".
- Local share = position-weighted share of the local pack. Local detection = map results that list the brand / all map results.
- AI bot visits = requests by known AI bots to the site, from Cloudflare. Live fetch = an assistant opening a page for a user right now (ChatGPT-User, Claude-User, Perplexity-User). Search crawl = bots indexing for AI search (OAI-SearchBot, PerplexityBot, Claude-SearchBot, Bingbot, Amazonbot). Training crawl = bots collecting for model training (GPTBot, ClaudeBot, Meta-ExternalAgent, CCBot, Bytespider). Keep the bot table in config.
- AI sessions = GA4 sessions that came from an AI assistant: the session is in GA4's built-in "AI Assistant" channel, or its source matches our own AI referrer list (section 11). Each session is counted once and mapped to one assistant. AI share of sessions = AI sessions / all sessions. Users from AI, engaged sessions, key events and average engagement time are the GA4 metrics for those sessions. Conversion rate = key events / AI sessions.
- AI bot visits are machines and AI sessions are people. Never add them together or show them in one number.
- Cost: what a run or an action cost in US dollars (section 13).
Write each definition in plain words with one worked example. Show it in a popover from the info icon next to the metric name, on every screen. The reference file's "What numbers mean" tab holds the approved wording for 66 terms, each with an example: use that wording, and add any term this brief defines that is not there.

## 6. Run pipeline (scheduled and manual)
- The tick (section 6A) picks trackers that are due (next_run_at reached, tracker and brand active), opens a snapshot and stamps one batch_id for it. Enqueue one job per prompt per engine in the job engine (section 6A), which limits how many run at once per engine. When every job has finished or failed, close the snapshot with its totals and set next_run_at.
- Each job, at execution time: re-check that the prompt, brand and engine are still active and connected; check the monthly budget is not used up; call the engine (max_tokens 4000, temperature 0.7, web search on); then extract and store:
  1. Brands named, in order (entity extraction with a cheap model through the factory, plus exact matching for the brand and known competitors). Own-brand detection: name or any variant, word boundary, case-insensitive, also with suffixes (inc, corp, company, co, ltd, llc, group) and the prefix "the".
  2. Citations: every URL in the sources list and the answer text. Strip tracking parameters to a canonical URL. Owned = registrable domain equals the brand's domain, using a public-suffix list so example.co.uk is not read as co.uk. Strip only www, m, mobile, amp.
  3. Fanout queries reported by the engine.
  4. Sentiment of each brand mention (positive, neutral, negative) and up to 5 keywords that drive it, with the citations sitting next to that statement. One cheap judge call per run, temperature 0, no web search.
  5. Competitor discovery: upsert ai_competitors from brands and cited domains; a classifier job marks the top 30 as direct competitor or not.
  6. Usage and cost row in US dollars.
  7. The run row, skipped if one already exists for prompt + engine + batch_id.
- "Run tracker" in the operations bar runs the tracker immediately as a manual snapshot, after showing the cost estimate. A single prompt can also be re-run from its row.
- A nightly job fetches newly cited pages (normal browser user agent, 1.5 MB cap, 300 per brand per night, re-fetch after 30 days) and stores title, meta description, whether the page names and links the brand, and its category.

## 6A. The job engine (how runs survive on Vercel and Supabase)
Everything slow or paid runs as a job: one engine answer, one extraction, one DataForSEO collect, one page fetch, one page plan, one research source, one deep reputation step, one nightly import. Nothing slow runs inside a page request.

Table ai_jobs: id, project id, brand_id, kind (tracker_answer | extract | serp_post | serp_collect | page_fetch | page_scan | page_plan | research_source | reputation_step | traffic_import | bot_import | recommendations | market_mentions), payload jsonb, tracker_id null, snapshot_id null, engine null, status (queued | running | done | failed | dead), attempts, max_attempts (default 3), run_after timestamptz, locked_at, locked_by, last_error, idempotency_key (unique), cost numeric, created_at, finished_at. Index on (status, run_after) and on snapshot_id.

Rules
- Enqueue is idempotent: the idempotency key is built from what the job is (for an answer: prompt id + engine + batch id). Inserting the same job twice does nothing.
- Claiming is one SQL function that selects the next due jobs with "for update skip locked", marks them running with the worker's id and the time, and returns them. Two workers can never take the same job. It takes a limit and an optional kind or engine filter.
- Per-engine limits: at most N answers in flight per engine (config, default 4), so one provider's rate limit never stalls the others. When a provider answers "too many requests", the job goes back to queued with run_after set from the provider's retry hint, and it does not count as an attempt.
- Retries: a failed job goes back to queued with backoff (15, 30, then 60 seconds) until max_attempts, then becomes dead with its last error. A dead job is visible in the run log (Runs and connections) with a "Retry" button. Never retry a job that already stored its result.
- Stuck jobs: a job that has been running longer than its timeout plus a margin (default 5 minutes) is put back in the queue by the next tick. This is what makes a function that was cut off mid-run harmless.
- The worker call: claim a small batch, run the jobs concurrently up to the limit, store each result in its own transaction, and loop. It stops claiming when about 70% of the function's maximum duration has passed, finishes what is in flight, and returns. Each engine call has its own timeout (120 seconds) well inside the function limit.
- The tick: a cron call every minute does three things: enqueue the jobs of every tracker that is due, requeue stuck jobs, and start the worker. If the plan cannot tick every minute, use the tighter clock the plan allows from Supabase Cron and write the real interval in OPERATIONS.md.
- A manual action ("Run tracker", "Rebuild plan", "Find more") enqueues its jobs and starts the worker at once, without waiting for the next tick, and returns to the user immediately with the snapshot or job id. The user never waits on a request for the work to finish.
- Before each paid job runs: re-check that the tracker, the brand and the engine are still active and connected, and that the monthly budget still has room. A job blocked by the budget ends as failed with the reason "budget reached", not retried.
- A snapshot is closed by the worker when none of its jobs is queued or running: totals, failures, cost, finished_at, and the tracker's next run time (null for a "Once" tracker).
- Progress on screen is a count of the snapshot's jobs by status. The operations bar shows "answers done of total" from it.
- An admin switch stops all job claiming at once. Each kind can also be paused alone.
- Log one line per job with its id, kind, engine, duration, outcome and cost. Never log an answer's full text or any secret.

## 7. Interface rules (the owner cares about this more than anything else; read it twice)
The look (this is SEOSignalX's new design system; build it first, as shared tokens and components)
- The target is the reference file. The owner approved that look screen by screen and wants the module and then the whole product to match it: white cards on a pale grey page, hairline borders, no shadows on cards, one orange-red accent, blue for the user's own brand, a lot of calm white space around compact tables.
- Build it as tokens (CSS variables wired into the styling system the repo uses, for example the Tailwind theme) and a small set of shared components. Every screen in Part 1 and every page in Part 2 is assembled from these components. No screen sets its own colours, font sizes or spacing by hand.

Colour tokens (light value, then dark value; if SEOSignalX has no dark mode, ship light and keep the dark values in the token file)
- Page background #f6f6f7, #0e0f11. Card and sidebar #ffffff, #16181b. Soft fill (hover, selected nav item, tags) #f1f1f3, #1e2125. Hairline border #e5e5e8, #272a2f.
- Text #18181b, #ececee. Muted text #62666d, #a0a4ab. Faint text (helper and source lines) #8d9198, #757a82.
- Accent, used for the selected-page bar, section heading bar, progress and nothing else: #d9480f, #ff7a45.
- The user's own brand in every chart, links, focus ring, selected radio rows: #2563eb, #6ea0ff.
- Up and positive #15803d, #4ade80. Down and negative #d02b2b, #f87171. Warning #a65a05, #fbbf24.
- Chart series after the brand blue, in this order: violet #7c4ddb, green #0e9f6e, amber #d98a08, red #dc4a4a, grey #8b95a1.
- Status tags (pills): good = background #e7f6ec with the up green text; bad = #fdecec with the down red; warning = #fdf3e1 with the warning colour; "you" = #e8effd with the brand blue; neutral = soft fill.
- Green note: background #e7f6ec, border #b5e0c3, text #14532d, left bar and round icon #22a55b.
- Origin tags: violet = background #f1e9fd, text #6d3fc4; blue = background #e8effd, brand blue text; grey = soft fill, muted text.
- Engine colours, fixed everywhere: ChatGPT #10a37f, ChatGPT Search #0a6e58, Claude #d97757, Gemini #4285f4, Perplexity #20808d, Grok #737b87, Microsoft Copilot #8b5cf6, DeepSeek #4d6bfe, Mistral #fa520f, Google AI Overview #ea4335, Google AI Mode #e0a100.
- Check every text and background pair for at least 4.5 to 1 contrast, and 3 to 1 for large text and chart marks.

Type
- Titles, card titles, KPI values and dialog titles: Lexend, weights 500 and 600. Everything else: Noto Sans. Monospace only for code and for the writing prompt box. Load the fonts the way the framework recommends (self-hosted, no layout shift).
- Sizes: page title 22px semibold. Section heading 20px semibold. Card title 16px semibold. Dialog title 18px semibold. Body 14px with 1.5 line height. Table cells 12.5px, table headings 11.5px medium in muted text. Buttons and inputs 12.5px. Sidebar items 13px. KPI label 15px semibold, KPI value 30px semibold, change figure 12px medium, helper line 11px, source line 10.5px. Tags 11px. Numbers use tabular figures.

Shape and depth
- Radius: cards and tables 8px, buttons, inputs and nav items 6px, chips and tags fully round, dialogs 12px, the green note 10px.
- Borders are 1px hairlines. Cards have no shadow. Only floating things have one: popovers, tooltips and toasts (0 6px 20px at 20% black), dialogs (0 20px 60px at 25% black) over a 40% black backdrop.
- Focus: a 2px ring in the brand blue with a 1px offset on every control. Hover on a row or nav item: the soft fill.

The shared components (build these in the design foundation stage, with a dev-only gallery page that shows each one in every state)
- App shell: a 236px sidebar that stays in place at full height (white, hairline on its right, 16px by 12px padding) and the page beside it. Under 860px the sidebar becomes a top drawer and page padding drops to 16px.
- Sidebar: logo row; the project switcher as a bordered box; group labels in 11.5px faint text with 24px above them; items with 8px by 10px padding. Selected item: soft fill, medium weight, a 2px accent bar inside its left edge. Section sub-items sit under the selected page, indented 28px, 12.5px muted text; the one in view is semibold in the main text colour with a 5px accent dot before it.
- Operations bar: one white row with a hairline under it, 12px by 32px padding, 12.5px text, breadcrumb on the left, status and actions on the right.
- Page: 24px top, 32px sides, 72px bottom. Page header: title, a muted meta line under it, filters on the right.
- Sticky jump row: sticks under the operations bar, page-background colour, hairline under it, 12px by 32px padding. Jump link: 6px by 12px, at least 32px high, 13px muted text; the section in view is a white pill with a hairline and medium weight; a small count badge can follow the name.
- Engine chip: 30px high, fully round, hairline, 12.5px, a colour dot before the name. Selected: dark fill with white text. Not connected: dashed border, faint text.
- Section header: a hairline divider, 28px of space, then the heading with a 4px by 20px accent bar before it, the description 8px under it in 13px muted text, and 20px before the content. Sections are 48px apart and land just under the sticky row when jumped to.
- Card: white, hairline, 8px radius, 20px padding. Title row (16px semibold, info icon, actions on the right), helper line in 11.5px faint text 4px under it, 16px before the content. A "flush" card holds a table edge to edge and keeps the 20px padding only around its title.
- Stat card and stat row: as specified under "Clear heading levels" below, with a 3px top edge in the metric's colour. Five across from 1180px, fewer below. A clickable one shows a 2px ring in its colour when selected.
- Data table: specified under "Tables" below. One component with search, sort, column picker, CSV export, "Show all n", a frozen first column, an always-visible sideways scrollbar, scroll buttons, row detail with a turning arrow, tick boxes and a selection bar. Row hover uses the soft fill. A row detail has the soft fill as its background.
- Button: 34px high, 14px side padding, 6px radius, hairline, white, 12.5px medium. Primary: dark fill, white text. Small: 30px, and 26px inside a table row. A price can sit inside a button in smaller, lighter text. Disabled: 55% opacity.
- Input, select and textarea: 34px high (28px inside a table row), hairline, 6px radius. Checkbox and radio 15px in the brand blue.
- Tag, origin tag, source label, info icon (a 13px circle with "i" that opens the definition popover on click and on focus), tooltip, toast (bottom centre, dark, 8px radius), dialog, progress bar in the accent colour.
- Green note, empty state, loading skeleton, error state and "Not connected" state (with a link to Integrations). Every data component has all four states.
- Chart theme: axis text 10.5px faint, hairline grid, the brand in blue with a heavier line, competitors in their fixed colours, engines in theirs, a tooltip card with the date and every series value. Use the chart library already in the repo and theme it; do not add another.
Room to breathe (the owner said things sat too close together; follow these white space rules)
- One spacing scale everywhere: 4, 8, 12, 16, 24, 32 and 48px. No other values.
- Things that belong together sit close and things that do not sit apart. The space inside a group is always smaller than the space between groups: label to value 4 to 8px, items inside a card 12 to 16px, card to card 16px, a title block to its content 16 to 20px, section to section 48px.
- Card padding 20px. Page padding 24 to 32px. Buttons and inputs 34px high with at least 8px between them. Sidebar items 8px padding with a small gap between items.
- Tables are the exception and stay compact (the owner asked for this after seeing looser tables take too much room and scroll): cells about 7px top and bottom and 10px left and right, rows about 36px, buttons inside a row 26px high. The white space goes around the table (its card, its title, the gap to the next card), never inside the rows.
- Body text 14px with 1.5 line height. Text lines no wider than about 75 characters.
- Nothing touches a card edge, another card or the page edge. No oversized buttons or banners. This scale is for the module and for every existing page (section 18).
Navigation, here and across the whole of SEOSignalX (the owner asked for this for the entire software)
- The owner likes how this module shows where you are and wants every other area of SEOSignalX (Analytics overview, Google Analytics 4, Search Console, Bing Webmaster, Microsoft Clarity and every other page) to work the same way. Build it once as a shared layout component, not page by page:
  1. Sidebar: the current page has a soft grey background, medium weight text and a 2px accent bar on its left edge. Other items are plain.
  2. When the current page has sections, their names appear indented under it in the sidebar as jump links. The section in view has a small accent dot before it and darker, semibold text. Sub-items of other pages stay collapsed.
  3. The same section names form a sticky row at the top of the page. The one in view is a white pill with a hairline border.
  4. Both follow the scroll position, share one state, update the URL hash, and land the section heading just under the sticky row.
  5. Each section starts with the level 1 heading below: accent bar, 20px semibold title, description under it, divider above.
  6. Any row that opens a detail shows a small arrow before its name that turns when open.
- Build this in the design foundation stage and use it for the module. Every existing page of SEOSignalX moves onto it in Part 2 (section 18), where only layout and looks change: no data, query or behaviour changes on those pages. Where an existing page uses tabs for a separate workflow, keep the tabs and list the page for the owner to decide.
Clear heading levels (the owner asked for this twice)
- Three levels that never look alike, so anyone can tell at a glance which section and which data they are looking at:
  1. Section heading (Overview, Prompts, Citations and so on): about 20px, semibold, on its own line, with a small accent bar before it and a divider above. Its one-line description sits on the next line in muted 13px. Never put the heading and its description on one line in similar weight.
  2. Card and table title ("Citations over time, top domains", "Source type mix", "Domains", "URLs"): 16px, semibold, with a short faint helper line under it that says what the data is.
  3. Labels and helper text: KPI and stat card label about 15px semibold in the main text colour, helper and source lines 10.5 to 11.5px in the faintest text colour, plain sans. The helper line under a card title follows the same rule: small and faint, never monospace, so the title is what the eye lands on.
- Every card and every table has a title. No untitled data blocks.
- Helper text (what a number counts, its source) is 10.5 to 12px and muted, at most five words, and never the same size as the value. Example: label "Citations", helper "links in those answers".
- KPI card, top to bottom (the owner marked this up: label and number big and clear, the notes small and quiet): label + info icon in 15px semibold, main text colour; 8px below it the value in about 30px semibold with the change vs the previous period beside it in 12px; then 12px of space; then the helper line and the source line together, 10.5 to 11px, regular weight, the faintest text colour, plain sans (never monospace), 2px apart. The label and value are one group, the two notes are another, and the gap between the groups is larger than the gaps inside them. Card padding 16 to 18px, with a 3px top edge in the metric's colour. Nothing else in the card. No sparkline or mini chart inside a card (the owner asked for them to be removed).
- Every row of headline numbers in every section and on every screen (Citations, Sentiment, Fanouts, AI traffic, Runs and connections, Competitive research) uses this same card: a coloured top edge, a colour dot by the label, the helper line, the value and the source. Never a plain strip of numbers in one box.
- A known blind spot that makes a number too low is shown in a light green note at the START of its section, right under the section heading and above the cards, so nobody misses it (the owner asked for it to be bigger and first). It has a round green icon, a headline in about 19px semibold on its own line (for example "The real number of AI visitors is higher than shown here."), then the reason in 14.5px. It is written so it can be shown to a client.
- In a row of stat cards the label, the value and the notes line up across the row even when one label wraps to two lines (share the row heights between the cards, for example with CSS subgrid).
- One accent for the primary action and one colour for the user's brand in every chart. Green and red only for change and status.
- Colour carries meaning, so nothing is an all-grey list. Every engine has ONE fixed colour kept in the engine config and used everywhere: the dot on its chip, its bar, its table column heading, its chart series and its line in the cost estimate. Every KPI has its own colour (top edge of the card, dot by the label). Each competitor keeps one colour across the chart, the map and the table. Source types and bot platforms get fixed colours too.
- Tables: numbers right-aligned with tabular figures, units in the header, a dash for no data (never 0 when there was no run).
- Wide tables: the first column (the prompt) is at least 290px wide and stays frozen while the other columns scroll, in the Prompts table and in the Prompt research results. A table that scrolls sideways shows an always-visible horizontal scrollbar and a pair of left and right scroll buttons in its toolbar. Never rely on a hidden overlay scrollbar.
Operations are separate from the report
- Operations and reporting look different and never mix. The operations bar is ONE slim row at the very top of the tracker pages, in the page header above the report: tracker switcher, last run, next run, connection summary ("14 of 18 connected", opens Runs and connections), money spent this month against the monthly budget ("Spent this month $54.60 of $250"), and a small "Run tracker" button that shows its cost in dollars ("about $3.90"). It is not repeated anywhere inside the report.
- The report below contains only data. Run history, connections and spend live on the Runs and connections screen.
One page, jump links, nothing hidden
- The report is ONE scrolling page that shows every section. The section names form a sticky row of jump links (anchors with scroll-spy, stable URL hashes). They are not tabs and they never hide content.
- The same ten section names also appear as sub-items under "Report" in the sidebar. They are jump links to the same anchors, share the same scroll-spy state, and work from any AI Visibility page (open the report, then land on the section). Keep both: the sticky row and the sidebar sub-menu.
- Inside a section do not hide a second table behind a toggle: show both, side by side or stacked. Long tables show the first 10 rows and expand in place with "Show all n". Every table has search, sort, a column picker and CSV export.
- The Prompts section is one table that carries everything about a prompt, including one column per engine.
Two filter controls, kept apart
- Engine selector: a row of chips, "All engines" first, then every engine, each with a connection dot. It sits in the sticky bar under the jump links and changes every section.
- Report filters: Topics, Tags, Prompt lists, Region and the date range are dropdowns in the report header on the right, away from the engine chips, with a Clear link when any is active.
- Filters persist per user and tracker and are reflected in the URL. One small line states how many runs match.
- A disconnected engine chip is dashed and muted; choosing it shows "Not connected" with a link to Integrations.
Evidence
- Every card and table column fed by an outside source shows a source label: AI runs, DataForSEO, GA4, Search Console, Bing, Clarity, Cloudflare.
- Every number links to its evidence: the list of runs, and a run shows the full answer, its sources, fanout queries and screenshot if one exists.
- Empty states for a new tracker, loading states while runs are in flight, clear not-connected states.
Everything on screen works
- No dead controls. Every dropdown filters, every column heading sorts, every "Show all" expands in place, every Export downloads a CSV of the rows on screen.
- Click-throughs the owner expects: a KPI card puts that metric in the performance chart; a bar in "By engine" filters the whole report to that engine; brand chips under the competition map show or hide bubbles; a source type filters the Domains table; a domain row filters the URLs table; a sentiment keyword opens the answers behind it; a prompt row expands to its latest answers per engine; a fanout gap has "Track as prompt"; a suggested competitor has Confirm; a recommendation has its tool button and Done / Reopen; a 404 page has Mark fixed.
- Charts show a tooltip with the date and every series value on hover.
- Running a tracker shows progress in the operations bar (answers done of total) and, when it finishes, the money spent and what is left of the monthly budget. The cost is always shown before the click.
- No horizontal page scroll at laptop width; usable on a phone. Keyboard reachable, visible focus, info popovers open on click and on focus, colour never the only signal.

## 8. Screens
Navigation: one group "AI Visibility" in the sidebar with five pages: Report, Competitive research, Trackers, Prompt research, Runs and connections.

### 8.1 Report (one page; sections in this order; jump links use these names)
Header: title, a meta line (brand variants, engines, prompts, snapshots, last update), and the report filters on the right.
1. Overview. Under the charts, one row "Visitors from AI answers": AI sessions, AI share of sessions, key events and sessions per assistant, with a link to the AI traffic section. KPI cards: Visibility score, Detection rate, Top 3 visibility, Average position, Latest position, Mentions, Citations, Owned sources, Sentiment score, Share of voice. "Performance over time": a line chart with a metric picker (any KPI), the brand against the top competitors (top 5, 10 or 20), and a value list for the hovered or latest date beside it. "By engine": the chosen metric per engine as a bar list.
2. Prompts. One table with everything: prompt and topic, AI volume (estimate), Google volume, visibility, average position, sentiment, citations, then one column per engine with the brand's position in that engine (dash when not named, "off" when the engine is not connected), rerun interval and cost per run. Range filters for position, visibility, sentiment and citations, and a competitor filter. A row expands in place: per-engine results over time and every run.
3. Competitors. Competition map: a bubble chart, visibility % across, average position up (1 at the top), bubble size = mentions, the brand highlighted, with a checklist to show or hide brands. Competitor table with the brand pinned first: latest position, average position, visibility, top 3 %, mentions, citations, share of voice, sentiment. Gap table: prompts and engines where a competitor is named and the brand is not. Actions: confirm, ignore, add.
4. Citations. Stat cards: total citations, unique URLs, unique domains, brands found, citation rate, owned source share. Charts: citations over time for the top domains; source type mix (owned, competitor, editorial, community, directory, reference). Two tables shown together. Domains: domain, type, brands mentioned, URLs, citations, share, first seen, last seen. URLs: page, prompt, mentioned brands, engine, found on, names your brand, links your brand. Filter: all, with your brand, without your brand. Clicking a domain filters the URL table.
5. Sentiment. Stat cards: sentiment score, positive / neutral / negative split, deep reputation score, awareness. Sentiment over time by brand. Table by brand and engine: sentiment, positive, neutral, negative, mentions; a row opens the keywords. Positive and negative keywords for the brand, each opening the answers and the sources cited next to that statement. Deep reputation block (section 10): overall score, eight pillar bars, a Re-run button that shows its cost.
6. Fanouts. Built on the existing fan-out feature. Stat cards: fanout searches, queries per run, unique queries, run coverage. Fanout searches per week stacked by engine. Wins and losses table (query, fanouts, detection, rank). Probed domains (domain, owned badge, appearances, change, engines). Words and phrases engines added to the tracked prompts. "Track this" sends a query to a prompt list.
7. In-app results (app capture). Three blocks side by side, each with its own connection state. Follow-up forms: form rate, questions per form, the questions ChatGPT asks with the share of forms and the answer it pre-selects, and follow-up prompts with "Track this". Shopping and ads: runs with shopping results, merchants and appearances, ad share of voice, advertisers; placements served but not shown are listed, never counted. Local results: local share, average position, local detection, the places AI lists with rating, and listing gaps.
8. AI traffic (Google Analytics 4). People who came to the site from AI answers, and which AI sent them. Stat cards: AI sessions, AI share of sessions, users from AI, engaged sessions, key events, average engagement time. Chart: sessions per day by AI source, each line in its engine colour. Bar list: which AI sends visitors. Table by AI source: sessions, share of AI, users, engaged, key events, conversion rate, average time, top landing page. Landing page table with a column group per source, each labelled: AI sessions, top AI source and key events (GA4), Search Console clicks, Bing clicks, Clarity scroll depth, times cited by AI. Cited pages with no visits are flagged. The engine selector narrows this section to that assistant; for Google AI Overview and AI Mode say that their clicks sit inside Google organic. Start the section with the light green note on undercounting (section 11), above the cards.
9. AI bot visits (Cloudflare). Machines, not people, so it is its own section. Total visits, live fetches, search crawl, training crawl, requests by AI platform, pages AI bots asked for that returned 404 with a suggested redirect, and which bots fetched robots.txt and the sitemap.
10. Recommendations (section 12), as a compact table: priority, what to do, why (evidence), and a button that opens the right existing tool.

### 8.2 Trackers
- List: tracker, prompts, engines, rerun interval, last run, next run, cost per run, cost per month, status (click to pause or resume); actions open report, run now, edit, duplicate, delete.
- Create and edit form, with a sticky cost estimate beside it:
  - Name (optional). Brand variants as chips; the first is the main name; a star makes another one the main name.
  - Prompts: two boxes side by side that always agree.
    - Left, "Pick from saved lists": every saved list as an expandable row with a checkbox, its name, "n of m selected" and its AI volume. The checkbox takes or drops the whole list (it shows the half-ticked state when only some are selected). Opening the row shows every prompt of the list with its own checkbox and both volumes, plus "Select all n" and "Clear". Above the lists: "Select all lists" and "Clear". A link opens Prompt research to find more.
    - Right, "Prompts in this tracker": one text box, one prompt per line. Every prompt ticked on the left appears here at once; unticking removes its line. The user can also type or paste lines here, and deleting a line unticks that prompt on the left. This box is the single source of truth for what the tracker asks. De-duplicate without regard to case.
    - Under it: the count, how many came from lists and how many were typed, the plan limit, and "Remove all".
  - Location and language. Country for all engines; region, city or postal code where an engine supports it, and the form says which engines use it.
  - AI engines: EVERY engine in the config is listed. Each row: checkbox, name, one-line description, a badge ("Answers every time", "Google decides", "Model knowledge only", "Needs app capture"), its connection status read from Integrations with a Connect link, and its price per answer in dollars. Select all and Clear. An engine that is not connected cannot be ticked.
  - How often to run: one-click choices Once, Daily, Weekly, 14 days and 30 days, plus a custom number of days (1 to 30). The chosen one is highlighted. "Once" (the owner asked for it) runs the tracker one time right after saving and never schedules it again: after that it runs only when someone presses Run tracker, so it costs nothing in between. Store it as rerun_every_days null; the scheduler skips it. A helper line under the choices says in plain words what the choice does. A separate checkbox "Run right after saving" is ticked by default and is ticked automatically when Once is chosen.
  - A manual tracker shows "Once, manual" in the rerun column of the list, "Manual" as its next run in the list and in the operations bar, and no cost per month. The estimate shows "Reruns: Manual only" in place of the monthly figure.
  - Cost estimate, updating live: one line per ticked engine (prompts × price per answer), total per run, total per month at the chosen interval, the budget left this month and how many runs it covers.

### 8.3 Competitive research (section 12A)
One page per competitor: head to head, prompts they win, their cited pages, who mentions them, why they win, game plan.

### 8.4 Prompt research (section 9)

### 8.5 Runs and connections
- Connections: one row per source (every engine, DataForSEO, GA4, Search Console, Bing, Clarity, Cloudflare, app capture): status, what it feeds, unit cost, spend this month, last sync, and a link to Integrations.
- Run history: when, tracker, trigger (schedule or manual), engines, answers, failed, cost in dollars, duration, status; a row opens the per-engine log.
- Spend this month by engine and by feature, budget left, models running without a price, and the admin engine on/off switches.

A page audit for AI readiness reuses the existing site audit, schema, E-E-A-T, robots and AI compatibility tools; link to them from Recommendations instead of building a new auditor.

## 9. Prompt research and prompt lists
Goal: everything starts with good prompts. One screen to find prompts from several sources at once, see the demand for each, save them to reusable lists, and send them to a tracker.
- Input: a seed (market segment, product or keyword), brand, country, language. Show the cost estimate before running and the real cost after.
- Sources. Each is a checkbox with its connection state and cost; any mix can run together:
  1. Ask AI. Send the seed, brand, country and language to the models the user ticks (Claude by default; also ChatGPT, Gemini, Perplexity) through the provider factory, with web search on where supported. Ask for the questions real buyers put to AI assistants about this segment, grouped by intent. Keep which model suggested each prompt.
  2. Keyword data (DataForSEO): keyword ideas and suggestions, People Also Ask and related searches for the seed, plus AI keyword search volume from the AI Optimization API.
  3. Search Console (existing integration): the brand's own queries for the last 3 to 16 months that read like questions, have five or more words, or have impressions but few clicks, with clicks, impressions and position.
  4. Bing Webmaster (existing integration): query stats, and the AI Performance grounding queries (the phrases Copilot used when it cited the site) if the connected API exposes them.
  5. Google Analytics (existing integration): GA4 holds no Google queries. Import on-site search terms (view_search_results) and the landing pages of AI-referred sessions, and turn those page topics into candidate prompts with the AI step.
  6. Fan-out queries already captured by the existing fan-out feature and by tracker runs, and follow-up prompts from ChatGPT forms.
  7. Paste or CSV import.
- Processing: normalise and merge near-duplicates; rewrite bare keywords into natural prompts with an AI step and keep the original keyword linked; group into intents and clusters; mark each prompt Core or Edge.
- Volume, on every prompt and every tracked search term: ai_volume (DataForSEO AI keyword search volume, monthly, with its 12-month trend) and search_volume (Google monthly volume of the linked keyword), each with its source and the date fetched. Show both as columns, label AI volume "est.", refresh monthly. Trend is Rising, Stable or Falling from the history. Never present an estimate as a real prompt count.
- Result: one table. The first column holds the checkbox and the prompt, is at least 290px wide and stays frozen while the rest scrolls, so the keyword is always readable; the table shows a visible scrollbar and left and right scroll buttons. Then: source tags, intent and cluster, core or edge, AI volume, Google volume, trend, your clicks and position from Search Console when known, the lists it is saved in, and the trackers that already track it. "Select all n" above the table, a live count of the selection, and selected rows are tinted. Filter by source, intent and volume; search; sort; group by intent and cluster.
- Actions on the selection, in a bar above the table: Save to list (pick an existing list or name a new one), Add to tracker (pick the tracker; say how the cost per run changes), "New tracker from selection" (opens the tracker form with these prompts already in its prompt box), Export CSV.
- Prompt lists sit on the same screen: list, prompts, total volume, sources, trackers using it, last update. Open a list to edit, move or remove prompts and re-check volume. Lists belong to a project and can be copied to another. A tracker remembers which list a prompt came from; changing a list offers to sync its trackers.
- Keep a history of research runs with their cost.

## 10. Deep reputation run (weekly, per brand)
- Eight pillars: Value, Quality, Trust, Employees, Care, Innovation, Reputation, Principles. Seed a taxonomy of about 10 topics per pillar, each with a one-line explanation. Keep the prompts used here in editable templates with a file fallback.
- One entry point starts every run (brand created, weekly schedule, an admin action, Re-run button). It enforces one live run per brand, a global on/off switch, and 60 minutes between manual re-runs.
- Every step below is one or more jobs in the job engine (section 6A), so a run survives function time limits and resumes where it stopped.
- Steps: (1-2) AI picks exactly 3 topics per pillar = 24, validated against the taxonomy and topped up so there are never fewer than 24. (3) One web-search retrieval prompt per topic. (4) One evaluation prompt per topic; save both as a prompt set. (5) Fan out topics × engines retrieval jobs (24 × 7 = 168) as one batch that allows failures: max_tokens 3000, temperature 0.2, web search on, 120 s timeout with a 15 s margin, 3 tries with 15 / 30 / 60 s backoff, one retry on an empty answer; Google AI Overview and AI Mode get the plain query "<brand> <topic>"; an answer under 400 characters counts as no data; drop engines that are not connected or cannot search, and log each drop. (6) One scoring job per answer actually stored: one judge model per run, temperature 0, no web search, input capped at 8000 characters, returns sentiment, a score from -10 to +10 and a rationale. (7) Finalize in code: engine scores → topic → pillar → overall. The AI writes only a three-bullet summary and a short note per pillar. Store a score explanation built in code. An empty pillar is excluded, not zero. If 12 or more of 24 topics have no data, flag low data. Awareness % = topic × engine cells with data / all cells.
- Prompt sets: fingerprint = sha256 of brand name + domain + sorted lowercase variants. A repeat run with the same fingerprint reuses the 24 topics and prompts and starts at step 5, so weeks are comparable and cheaper.
- Schedule: heartbeat Monday 01:30 UTC; each brand is due 7 days after its own last finished run; waves of 5 brands 20 minutes apart; optional cap of brands per day.
- Watchdog hourly: a run with no activity for 180 minutes is marked failed with its stage.
- Stamp every stored answer and score with the template key and a hash of its body.

## 11. Integrations, traffic and AI visits
- Use the existing Composio-backed integrations for Google Analytics 4, Search Console, Bing Webmaster and Microsoft Clarity. Do not build new OAuth flows for these.
- Add to the Integrations tab if missing: OpenAI, Anthropic, Google AI, Perplexity, xAI, DeepSeek, Mistral, DataForSEO, and Cloudflare (read-only analytics token + zone). A stored key is encrypted at rest the way existing keys are (or with Supabase Vault if the repo has no pattern), is readable only by server code, and is never returned to the browser after it is saved: the tab shows only its last four characters and a Test button. Follow the existing pattern for storing and testing a connection.
- Expose one function, connection status for a brand, returning each source as connected, not connected or error, with the last successful sync. The tracker header, the engine chips and the Connections and cost screen all read it.
- Traffic snapshot nightly (02:15 and 02:45 UTC): GA4 sessions by source and landing page filtered to the AI referrer list; Search Console clicks and impressions for pages AI cites; Bing clicks; Clarity engagement. Re-fetch the last 5 days each night because Search Console lags about 2 days. Clarity's export only returns the last 1 to 3 days, so store it daily. Use the GA4 property's own time zone. Screens read our tables, never the outside APIs per page view.
- AI traffic from GA4: call the Data API runReport with dimensions date, sessionSource, sessionMedium, sessionDefaultChannelGroup and landingPage, and metrics sessions, totalUsers, engagedSessions, userEngagementDuration and keyEvents. Count a session as AI when sessionDefaultChannelGroup is "AI Assistant" (GA4's built-in channel, medium "ai-assistant") or when sessionSource matches our own referrer list, and count it once. Keep our own list because the built-in channel is reported to miss Perplexity and part of ChatGPT traffic; check that on the property. Map sources to assistants in config: chatgpt.com and chat.openai.com to ChatGPT, perplexity.ai to Perplexity, gemini.google.com to Gemini, copilot.microsoft.com to Copilot, claude.ai to Claude, grok.com to Grok, deepseek.com to DeepSeek, anything else on the list to Other AI. Match whole host names, never a bare "gpt" or "google". Review the list every quarter.
- Undercounting, stated on screen in the light green note: clicks from Google AI Overview and AI Mode are counted inside Google organic, and clicks from AI apps and in-app browsers often arrive with no referrer and land in Direct. So the real number is higher than shown.
- Bing Webmaster has an AI Performance report (citations and grounding queries) but no API for it was found when this brief was written. Show Bing clicks only and check again before building. Clarity has its own AI channel groups; use them for engagement if the export exposes them.
- AI bot visits nightly: Cloudflare GraphQL Analytics for the zone, requests grouped by user agent, path and status; classify with the bot table; import about 30 days on first connect; a Refresh button re-imports.
- Store the source on every row so the UI can label it.

## 12. Recommendations
A rules engine that turns tracker data into a prioritised to-do list. Priority follows the evidence levels in section 12A: an access problem is always High, a lever with strong evidence can be High, and anything with no proven lift (llms.txt, extra schema) is never above Low and says so in its evidence line. Each recommendation has: priority (High, Medium, Low), a one-line title, the evidence (numbers and links to runs), the action, and a button that opens the right existing tool in SEOSignalX with the page or keyword prefilled. Rules to start with:
- An AI bot is blocked in robots.txt → robots tool (High). llms.txt is missing → llms.txt tool (Low, optional).
- A page AI cites returns an error, or AI bots hit a 404 often → redirect suggestion.
- Fanout losses: searches engines run where the brand is never found → content brief for that query.
- Prompts where competitors are named and the brand is not, with the sources those answers cite → content and outreach targets.
- Domains cited often in the brand's topics that never mention the brand → outreach list.
- Owned pages that are thin, out of date, or bury the answer far down the page → content optimisation tool. Missing schema is a Low item.
- Negative sentiment keywords with the sources behind them → reputation actions.
- ChatGPT pre-selects an audience the site does not address → content angle.
- Local listing gaps → business profile fixes.
- Cited pages with no clicks, or AI sessions landing on weak pages → on-page fixes.
Recompute weekly and after each large run. Users can mark done or dismiss. Show the open count on the Recommendations jump link.

## 12A. Competitive research and game plan
Purpose: for one competitor at a time, show where they are named instead of the brand, which of their pages and which other sites cause it, how the two sites differ on what AI rewards, and a ranked plan to win those prompts. One page with six sections and jump links, built with the same cards, tables and rules as the report (section 7). The section names also show as sidebar sub-items under "Competitive research" while that page is open.

Header: competitor picker (confirmed competitors from ai_competitors, plus "add a competitor domain" with its cost), engine picker, the tracker picker in the operations bar, "Rescan their pages" with its cost, and the date their pages were last read.

Data sources, in this order
1. Our own runs, every engine: ai_runs, ai_run_brands, ai_run_citations, ai_run_fanouts. This is the main source and the only one that covers every engine.
2. Cited page read: every URL cited in a run that names the competitor is fetched once (reuse the cited page fetch). Store its page type and which brands it names. This is what turns a citation list into a source gap.
3. Page scan: for each competitor cited page and the brand's closest page, read headings, word count, last modified, whether the answer sits in the first third, figures, tables or lists, and schema types (DataForSEO On-Page instant_pages and content_parsing, about $0.00015 a page). Referring domains from Backlinks summary or bulk referring domains. Google top 10 keywords from Labs ranked keywords. Cache for 30 days; "Rescan" refreshes it.
4. Wider prompt database: DataForSEO LLM Mentions. Live only, $0.10 a call plus $0.001 a row. It covers ChatGPT and Google AI Overview only, and its ChatGPT data is US English. Say so on screen.
   - Search mentions with target [{domain: competitor, search_filter: include}, {domain: brand, search_filter: exclude}], ordered by ai_search_volume, returns real questions where the competitor appears and the brand does not. Each row has the question, the answer, sources, search_results, brand_entities, fan_out_queries, ai_search_volume and monthly_searches. Tested on 11 December 2026: it works.
   - Found in that test: a domain target with the default scope also matches pages the engine only retrieved (search_results) and did not cite (sources). Set the domain scope to sources for "cited", or split the two from the returned arrays, and show "found but not cited" as its own state.
   - Top pages and top domains with a keyword target return the most cited pages and domains for a topic, with mentions and ai_search_volume for each. Tested the same day: it works.
   - The multi target endpoint compares up to 10 brands or domains in one call.
   - Endpoint names changed recently (search_mentions, target_metrics, multi_target_metrics, top_mentioned_domains, top_mentioned_pages, plus newer top_mentioned_brands, historical and timeseries endpoints). Read the current docs before coding. The free available_filters and locations_and_languages endpoints say what is supported.
5. Reviews: business listing data for the Google review count and rating of both businesses.

Sections
1. Head to head. First a table "All competitors at a glance": one row per tracked competitor with answers naming them, answers naming you, missing, they lead, you win, AI demand you miss, and an Open button that switches the page to that competitor. Then, for the selected competitor, cards: prompts you are missing, prompts where they lead, prompts you win, AI demand you miss, their cited pages (and how many the brand has no page for), sites naming only them. Table by engine: share of prompts naming each, gap, leader. Table by topic: prompts, missing, they lead, you win; clicking a topic filters the prompt table.
2. Prompts they win. Tabs Missing, They lead, You win, All, each with its count. Columns: prompt (frozen), status, AI volume, Google volume, your position and engines, their position and engines, engines they win (engine colour dots), their cited page, top site naming them, Add to plan. Row detail: positions per engine with the winner, what the answers say about them, the sources cited and whether each names them and the brand, the searches the engine ran, and the reasons they were picked. Under it, a second table "Prompts you do not track where they are cited" from the wider database, with a Track button and the cost to find more.
3. Their cited pages. Filter chips by page type and "No page of yours". Columns: their page (frozen) with its title, page type, citations, prompts, updated, words, your closest page, gap (No page, Thinner, Older, Answer buried, Match), Add to plan. Page types: pricing guide, comparison, listicle, service page, FAQ, reviews page, location page, guide, other. Closest page: the brand page that best matches the same fan-out searches and content; below a threshold say "None". Row detail: the two pages side by side, one row per check, each with its evidence level and source: answer in the first third, headings matching the searches AI runs, last updated, words, figures, table or list, sites linking to the page, Google top 10 keywords; then a table of every prompt the page is cited for (all of them, never a sample or "and n more"): prompt, status, AI volume, Google volume, your position and engines, their position and engines, engines they win.
4. Who mentions them. Tabs Only them, Both, Only you, All. Columns: site (frozen), type (editorial, review site, directory, community, video, reference, competitor-owned), times cited, prompts, names them, names you, gap score, pages, how to get in, Add to plan. Row detail (also opened by a "View pages" button in the row): every page on that site that AI cites, with page type, times cited, prompts, the engines citing it, how it names them, whether it names you and when it was updated; then the same full prompt table for every prompt where the site is cited; and "Draft a pitch", which shows its cost in dollars first. Never send outreach automatically. Under the sites table, a second table "Pages that mention them" lists the exact pages across all those sites, following the same tabs: page title and URL (frozen), site, page type (article, comparison, listicle, thread, listing, profile, video), times cited, prompts, cited by (engine colour dots), how it names them (for example "Ranked #2 of 10", "Recommended in 6 replies", "Quoted as an expert source", read from the cited page itself), names you, updated, Add to plan. A page row opens what the page says, the engines citing it, and every prompt it is cited for.
- Every row that opens a detail shows a small arrow before its name that turns when open. Never rely on a footnote to say a row can be clicked.
5. Why they win. A short answer of three or four sentences built from the numbers, then a scorecard with one column per competitor, not only the selected one: what AI rewards (with its source and, under it in the same frozen first column, the "What to do" text so it is always visible without scrolling sideways), you, every tracked competitor, evidence level. The best figure in each row is marked green. "What to do" is never a three-word hint: it is two or three full sentences that name the actual pages, sites and numbers from this brand's data. A row opens the detail: numbered steps, where every brand stands on that lever, why it matters with the evidence behind it, and the matching game plan actions each with Add to plan. Keep the levers and their evidence level in config with the study behind each, and review them twice a year:
   - Required: AI bots can read the site.
   - Strong: other sites naming the brand; pages that match the searches engines run; the answer early on a focused page; fresh pages; presence in the lists and comparisons AI already cites.
   - Mixed: Google review volume for local businesses, referring domains, Google top 10 rank, statistics and quotations in the text, visible dates, video and forum presence.
   - No proven lift: llms.txt, extra schema markup, page layout alone. Show them with that label, so nobody spends a week on them.
6. Game plan. Cards: actions, prompts targeted, AI demand at stake, planned or in progress, done. Table: action (frozen), type (Fix access, Create page, Improve page, Get mentioned, Reviews, Correct a claim), prompts, AI demand, impact, effort, priority, evidence, status (Suggested, Planned, In progress, Done). Row detail: why with the numbers, a steps checklist, the page plan (see Page plans below) or the outreach targets, every target prompt in the same full prompt table, how it is measured, and a button into the right existing tool. Rules create the actions from sections 2 to 5: one per missing page, one per weak page, one per group of sources, plus access, reviews and wrong claims, grouped so the list stays under about 20. "Add to plan" anywhere sets the matching action to Planned. Marking an action Done stores the date and a baseline (share of answers naming the brand and the competitor on that action's prompts); from then on the detail shows before and after from later runs, and the plan chart marks the done dates. Export CSV and Copy plan. A "Left out on purpose" card lists what the plan ignores and why.

Prompt tables and links inside every detail (the owner asked for both)
- Every address on these screens is a real link that opens in a new tab (rel noopener): each cited page URL, each site domain, the competitor's pages and the brand's own pages. Never plain text. A link inside a clickable row opens the page and does not toggle the row.
- Every prompt table in a detail says which prompts are tracked and which are not. Tracked prompts come from the tracker's own runs and carry status, position and engines. Other prompts come from the wider prompt database (LLM Mentions rows where this page or domain is among the sources) and are marked "Not tracked", with their AI volume, Google volume and where they were seen, and "not measured" for the rest.
- Above the table: one line that states the split ("41 are in your tracker (All prompts) and measured on every run. 5 more are other prompts from the wider prompt database, not tracked yet."), and three buttons: "Copy all N prompts" (plain text, one prompt per line, nothing else), "Copy the N not tracked" (same format) and "Add N to tracker". Each untracked row also has its own "Add to tracker" button.
- Choosing prompts: every untracked row has a tick box, and the header has one tick box for all of them. With nothing ticked the main button reads "Add all N to a tracker"; with some ticked it reads "Add N ticked to a tracker". The same works on the card "Prompts you do not track where competitors are cited", which covers every competitor, has a column naming the competitors cited, and has Tick all, Copy all and "Add ticked to a tracker".
- Choosing the tracker (the owner has many trackers): every "Add to tracker" action, single or bulk, anywhere in SEOSignalX, first opens a small dialog "Add N prompts to which tracker?". It lists every tracker of the brand as a radio row: name, prompt count, schedule, paused or not, how many of the chosen prompts are already in it, and the cost per run before and after in dollars. The tracker open in the operations bar is preselected. With more than 8 trackers the list scrolls and has a search box. The last row is "New tracker from these prompts", which opens the tracker form with them filled in. Buttons: Cancel and Add to tracker. Never add to a tracker silently.
- Adding skips duplicates, marks the new prompts "first run pending" until that tracker's next run, and confirms with the tracker name and the new cost per run in dollars. Nothing runs or costs money at the moment of adding. A prompt already in another tracker shows "In <tracker name>" in place of "Not tracked".
- Origin tag (the owner asked for it): every tracked prompt carries where it came from, saved at the moment it is added (ai_prompts.source, source_competitor_id, source_detail, added_at). In the Prompts table of the report, and anywhere else a tracked prompt is listed, a tiny quiet tag sits after the topic and tags under the prompt text: "From <competitor name>" (violet) when it was added from a competitor's prompts, "From prompt research", "From fan-out", "From Search Console" and so on (blue), or "Added directly" (grey) when it was typed or picked when the tracker was set up. About 10.5px, never louder than the prompt. Hover shows the detail and the date. The Prompts table can be filtered by origin.

Page plans (the owner asked for a proper action plan per page, not a short brief)
- Every Create page and Improve page action carries a page plan written by an LLM that has actually read the pages. Inputs: the brand's own page if one exists (full text with its headings in order), the competitor's cited page, up to three other pages cited for the same prompts, the target prompts with their AI volume, the fan-out searches, the answer passages that cite the competitor, and the brand facts sheet.
- Reading pages: fetch and parse each page to clean text, keeping headings in order and noting tables, images and videos (SEOSignalX's own fetcher, or DataForSEO On-Page content parsing). For pages that need JavaScript or block the fetcher, fall back to a model that can open a URL itself (for example Gemini with its URL context tool, if a Gemini key is connected in Integrations; check the provider's current docs before coding). Store the parsed text and a content hash in ai_page_scans. Use an LLM key that is already connected; a large-context, low-cost model is enough. Keys stay in Integrations.
- Output as strict JSON, stored in ai_page_plans (action_id, mode new | update, url, title, meta_description, h1, target_length, link_from json, searches json, sections json, facts_needed json, writer_prompt text, model, cost, source_hashes json, built_at):
  - mode new (the brand has no page for the topic): the full page, section by section, in page order.
  - mode update (the brand has a page): a change list in page order. Each change is Add, Rewrite, Move up, Keep or Remove, and names exactly where on the existing page it goes (after which existing heading, or which paragraph it replaces).
  - every section or change has: the heading; where it goes; the written draft (real sentences ready to paste, not a description of what to write); the media it needs (a table with its columns and rows, an image with what it shows and its alt text, a video with its length and a note that the transcript goes on the page, or none); and why (which prompts or fan-out searches it covers, or what the competitor's page has in that place).
- Facts: the draft uses only facts found on the brand's own pages or in its facts sheet. A fact it needs and cannot find (a price range, opening hours, a review count, a credential) is written as a marker and listed under "Facts the page needs from you". It never invents a price, an hour, a review, a statistic or a credential. Prices are ranges. Reviews are quoted exactly with where they were posted.
- Detail view, top to bottom: plan title with Copy plan and "Rebuild plan" (its cost in dollars on the button); one line saying which pages were read and when; chips counting adds, rewrites, moves, keeps, removes and facts needed; a page basics table (address, title, meta description, main heading, length, pages to link from, searches to answer); the sections table (#, change, section, where on the page, what to write, image video or table, why); facts needed; then the writing prompt in a box with Copy prompt.
- Writing prompt: a complete, self-contained prompt the user can paste into Claude, ChatGPT or Gemini, or hand to a writer. It carries the brand, the page address, the goal and who is cited today, the target prompts, the fan-out searches, title, meta description, H1, length, every section or change in order with its draft and media, the pages to link from, the rules (answer in the first two sentences, only the given facts, keep the markers, prices as ranges, real tables, alt text, transcripts, exact review quotes) and the output format (the full page in Markdown for a new page; only the changed sections, each labeled with its place, for an update). For an update the current page text is appended.
- Build the plan when the action is created, cache it, and mark it stale when either page's content hash changes. Nothing is published to the site automatically. Export a plan as Markdown or DOCX.

Formulas (add to the metric dictionary)
- Prompt status against one competitor, over the selected engines: Missing = they are named and the brand is named in a quarter of the engines or fewer; They lead = they beat the brand in more engines than the brand beats them; You win = otherwise; Neither = no one is named.
- Gap score (0 to 100) = 70% citation count + 30% prompt coverage, each relative to the top source, for sites that name the competitor and not the brand.
- Priority (0 to 99) = impact x evidence weight / effort. Impact comes from the number of target prompts, their AI volume and the size of the gap. Evidence weights: Required 1.25, Strong 1, Mixed 0.6. Access fixes always go first.

Limits to state on the page: answers change between runs, so every figure is a share across runs and never one answer; the wider database covers only ChatGPT and Google AI Overview; evidence levels come from published studies, and most of those show a link, not a cause.

## 13. Cost in dollars (the owner does not want credits on these screens; he wants to see the money)
- Every cost on every screen is in US dollars: on buttons before the click ("Run tracker about $3.90", "Rebuild plan $0.10", "Ask AI $0.15 per model"), in the estimate, in toasts after the action, in run history and in the spend cards. Never show credits, tokens or points on these screens. Under $0.10 show up to four decimals ("$0.0026").
- Every billable call writes one usage row priced at write time in dollars. Order of trust: the provider's own cost figure (xAI, Perplexity, DataForSEO's cost field) > input/output rate card > one blended rate > flat > unpriced. An unknown model is "unpriced" with cost 0 and appears in an admin list; never treat unknown as free. Price cached input at its own rate. Reject a provider cost of 0 when tokens were used.
- Sync the rate card from a public model price list; keep fallback rates in config.
- Monthly budget in dollars per project (set by an admin). The operations bar shows "Spent this month $X of $Y". An action that would pass the budget is blocked with a plain message that names the cost and what is left. Send a warning at 80%.
- If SEOSignalX bills its own users in credits, keep that conversion inside the existing billing module and debit there. Do not show it on these screens.
- Estimate before every run or paid action (manual run, research, deep run, page read, plan build, pitch): answers × the average real cost per answer per engine over the last 30 days, falling back to the rate card. Show "48 prompts × 6 engines = 288 answers, about $4.30". After the action show the real figure.
- Connections and cost screen: one row per connection (status, last sync, what it feeds, unit price, spend this month), spend by engine and by feature in dollars, budget left, unpriced models, and the engine on/off switches for admins.

## 14. Schedule (UTC; every entry only enqueues jobs for the job engine in section 6A)
- Every minute (or the tightest interval the plan allows): the tick. Enqueue due trackers, requeue stuck jobs, start the worker.
- Every 5 minutes: enqueue the collect job for open DataForSEO tasks. Every 15 minutes: poll provider batch jobs if batch mode is used.
- 01:30 Monday: deep reputation heartbeat. Hourly: its watchdog.
- 02:15 and 02:45: traffic snapshot. 02:30: AI bot visits import.
- 03:00: mark every scheduled tracker that is due, so the tick picks it up. A tracker with a custom time keeps it.
- 04:00: crawler access check (robots.txt, llms.txt, per-bot fetch), monthly per brand.
- 05:00: cited page fetch. 06:00: recommendations.
- Monthly on the 1st: refresh AI volume and Google volume for tracked prompts and saved lists, and sync the rate card.
- Define every schedule in a migration or in the repo's cron config, never by hand in a dashboard, so a new environment gets them. A schedule must never run twice at once: the job's idempotency key carries the date or the batch.
- Timeouts: an engine answer 120 seconds; a sentiment or extraction call 150 seconds with 3 tries. Size the worker so the extraction backlog drains: at about 9 seconds a call, 4 in flight covers 30 brands a day.
- Write docs/ai-visibility/OPERATIONS.md: the environment variables, the extensions to enable, how the tick and the worker are wired on this project and the real limits that apply, how to see the queue, how to pause everything, how to force one brand, how to retry dead jobs, and what to check when a run does not start.

## 15. Tests
- Detector: brand.co.uk, www and m prefixes, "The Brand Inc", brand inside another word is not a match.
- Metrics: every formula in section 5 against fixed fixtures, including the engine filter and weights.
- Idempotency of runs; paused brand runs nothing; disconnected engine runs nothing and shows the state.
- Pricing: cached tokens, total-only usage, vendor zero rejected, unpriced listed.
- Deep run: always 24 topics, one engine failing does not stop the run, repeat run skips steps 1 to 4, watchdog.
- Access: a user sees only their own projects' data, on every screen and endpoint.
- AI traffic: a session in the AI Assistant channel that also matches the referrer list is counted once; google / organic is never counted as AI.
- Competitive research: prompt status on fixtures (missing, they lead, you win), gap score, priority order with access first, a done action stores its baseline.
- Row level security: with two test users in two different projects, every new table refuses to return or change the other one's rows, tested against the real policies.
- Job engine: the same job enqueued twice exists once; two workers claiming at once never get the same job; a job that fails three times is dead with its error; a stuck job is requeued; a rate-limited job waits and is not counted as a failed attempt; a snapshot closes only when its last job ends; a "Once" tracker gets no next run; the budget blocks a job that would pass it.
- Tracker picker: adding prompts skips ones already in the chosen tracker and stores the origin (source, competitor, detail, date).
- End to end in a browser (Playwright or the repo's tool), on seeded test data, never on sample data baked into the code: sign in, create a tracker, see the cost estimate change as engines are ticked, save it, see the run progress, open the report, use the engine chips and one filter, open a prompt row, open Competitive research, tick two untracked prompts, add them to a chosen tracker, see their origin tag in the Prompts table. A second pass at 390px wide checks there is no sideways page scroll.
- Accessibility: run an automated check (axe or the repo's tool) on each of the five screens and fix every serious finding. Every control is reachable by keyboard and has a visible focus ring.
- No live API calls in tests; use recorded samples.

## 16. Stages
Part 1, pull request 1
A0. Read the codebase and the reference file. Write PLAN.md, BUILD-STATUS.md and DECISIONS.md. Take a screenshot of every existing page at 1440px and 390px into docs/redesign/before/ before changing anything (Part 2 needs them).
A1. Design foundation (section 7): tokens, fonts, chart theme and every shared component, with the dev-only gallery page. From here on, nothing is styled by hand.
A. Data model with row level security, generated types, the job engine (section 6A) with its tick and worker, the provider factory with every engine, connection status, usage and pricing.
B. Trackers (list, create and edit form with all engines, the "Once" choice and the live cost estimate), run pipeline and extraction (section 6), scheduled reruns, Run tracker from the operations bar with live progress.
C. Google AI Overview and AI Mode through DataForSEO.
D. Metric dictionary and the SQL query layer for all metrics with filters.
E. Report shell: operations bar, one-page report with sticky jump links and sidebar sub-menu, engine selector, report filters, stat cards, info popover, source label, tables. Overview and Prompts sections, including origin tags.
F. Competitors and Citations sections, and the cited page fetch.
G. Fanouts section on top of the existing fan-out feature.
H. Sentiment section: answer tone and the deep reputation run.
I. Prompt research with every source and both volumes, prompt lists, lists wired into the tracker form, and the tracker picker dialog used by every "Add to tracker".
J. AI traffic (GA4, by assistant) and AI bot visits (Cloudflare), as two sections.
K. In-app results: follow-up forms, shopping and ads, local results (app capture flag and not-available states).
L. Competitive research and game plan (section 12A): cited page read, page scan, wider prompt database, the six sections, clickable links, tracked and untracked prompt tables with copy and add, plan actions with status and baseline.
M. Page plans (section 12A): page reader with the URL-reading fallback, ai_page_plans, the plan detail view, the writing prompt, exports.
N. Recommendations, Runs and connections, the full schedule, OPERATIONS.md, the full test pass, the end-to-end browser pass, a design review of every screen against section 7 and the reference file side by side, and a review of every section of this brief marked done, changed on purpose (with the reason) or missing. Then section 19. Open pull request 1.
Part 2, pull request 2
O. The rest of SEOSignalX on the new interface (section 18). Open pull request 2.
Finish each pull request with a short summary, the list of anything that needs a decision from the owner, and the "Needs a person" list.

## 17. Mistakes to avoid
- No table without code that uses it. No model without a price row. No silent fallbacks: log a dropped engine once.
- Do not compute metrics in the browser; one query layer serves screens, exports and any API.
- Do not blend old and new definitions: if a formula changes, version it.
- Do not call outside APIs while rendering a page.
- Do not present one AI answer as a ranking. Answers change between runs; report shares across runs.
- Do not sell llms.txt or schema markup as a way to get cited. The studies found no lift.
- Do not mix AI bot visits with AI visitors.
- Gemini search grounding on newer models needs billing enabled on the Google AI key.
- Do not do slow work inside a page request or try to finish a whole run in one function call. Enqueue and return.
- Do not create a table without row level security, and do not use the service role key anywhere the browser can reach.
- Do not run a migration, a seed or a script against the production database, and do not deploy to production.
- Do not copy the reference file's scripts or its sample data, and do not put the file where the public can load it.
- Do not style a screen by hand. If a component is missing, add it to the shared set and the gallery first.
- Do not mark a stage done without opening its screens in a browser next to the reference.
- Do not hide a failure. A provider that errors, a job that dies and a number that could not be computed are all shown as what they are.

## 18. Part 2: the rest of SEOSignalX on the new interface
The owner wants the whole existing product to look and behave like the new module: the same shell, navigation, white space, headings, cards, tables, forms, dialogs and states. This is a restyle and a re-layout of what exists. It is not a rewrite.

What changes
- Every signed-in page of SEOSignalX: the analytics pages (overview, Google Analytics 4, Search Console, Bing Webmaster, Microsoft Clarity), every tool listed in ground rule 2, project and account settings, Integrations, billing and plan pages, onboarding, and the sign-in, sign-up and password pages.
- On each page: the app shell and sidebar from section 7; the page header (title, meta line, filters on the right); one operations bar if the page has sync status or a primary action; sections with the level 1 heading when a page has more than one block of content, listed as sub-items under the page in the sidebar and in a sticky jump row when there are three or more; the three heading levels; stat cards for every row of headline numbers; a title and a helper line on every card and table; the data table component with its rules; the form controls, buttons, tags, dialogs, toasts and popovers; the chart theme with the fixed colours; real loading, empty, error and not-connected states; the spacing scale.
- Where a page shows metrics, each metric name gets an info icon with a plain definition, and each outside-sourced number gets its source label, using the same dictionary pattern as section 5. Write the definitions from how the code computes the number, not from guesswork; if a definition is unclear, leave the icon off and list the metric for the owner.
- Web addresses shown in tables become links that open in a new tab. Numbers are right-aligned with tabular figures. A dash stands for no data.

What must not change
- Data, queries, API routes, URLs, permissions, billing logic, emails, exports' contents, and what each feature does. No feature, column, filter or action is removed. If a page shows costs in credits because the billing system works in credits, leave that as it is and list the page for the owner to decide.
- Public marketing pages, legal pages and anything outside the signed-in product: leave them and list them.

How to do it, in this order
1. Inventory: docs/redesign/INVENTORY.md lists every route with what it is for, the components it uses, how it is styled today and a status column. Group the routes: shell, analytics, AI and GEO tools, SEO tools, settings and integrations, billing, auth and onboarding.
2. Tokens and base styles first: point the app's global theme at the new tokens and fonts. Many pages improve at once.
3. Then the shell: replace the old layout, sidebar and top bar with the shared app shell, with the selected-page bar and section sub-items working on every page.
4. Then the shared components: replace the old button, input, select, card, table, tabs, dialog, toast, badge and chart wrappers with the new ones at the component level, keeping each one's props working so pages do not break. Delete an old component only when nothing imports it.
5. Then page by page, group by group: apply the page header, sections, heading levels, stat cards, card titles, table rules, form layout and states. Pages with tabs that hold separate workflows keep their tabs, restyled like the jump row; list them for the owner.
6. After each group: type check, lint, tests, build, open every page of the group at 1440px and 390px, save the "after" screenshot next to its "before" in docs/redesign/, run the automated accessibility check, and commit. Update the inventory status.

Done for Part 2 means
- No page still uses the old colours, fonts, spacing or components. Prove it with a search of the codebase for the old colour values, old font names and old component imports, and put the result (ideally zero, otherwise each remaining use with its reason) in docs/redesign/REPORT.md.
- Every existing test still passes, and the end-to-end pass covers at least one page from each group.
- Every page works at 390px without sideways page scroll, by keyboard alone, and in dark mode if SEOSignalX has one.
- docs/redesign/REPORT.md lists every page changed with its before and after screenshot, every page left alone and why, and every decision waiting for the owner.

## 19. Done means working (check each item, record how you checked it in BUILD-STATUS.md)
1. Fresh database: all migrations apply from zero on a local Supabase, the types generate, and the app builds with no type or lint errors.
2. Access: two users in two projects cannot see or change each other's AI Visibility data on any screen, route or direct table read.
3. A real run, end to end. If at least two engine keys are connected in the development environment, create a tracker with 3 prompts on 2 engines and run it for real: the jobs are enqueued, the worker runs them, answers, brands, citations, fanouts, sentiment and cost rows are stored, the snapshot closes, and the report shows numbers that match a hand count of those rows. Spend no more than about one dollar on this and report the exact figure. If no keys are connected, do the same with recorded provider responses and say clearly that the live call was not exercised.
4. The same run again does not create duplicate rows. A paused tracker does not run. A "Once" tracker runs once and shows "Manual". A disconnected engine cannot be ticked and shows its state.
5. Every figure on the five screens traces to rows: clicking a number opens the runs behind it, and a run shows its full answer and sources.
6. Every control works against the database. Check each one and tick it off: engine chips; report filters; every table's search, sort, column picker, "Show all" and CSV export; KPI card to chart; "By engine" bar to filter; competitor confirm, ignore and add; domain row to URL table; sentiment keyword to answers; prompt row detail; "Track as prompt"; tracker create, edit, duplicate, pause, resume, delete and run now; the two prompt boxes that always agree; the live cost estimate; Prompt research with each source; save to list; the tracker picker dialog from every "Add to tracker"; "New tracker from these prompts"; "Copy all prompts"; tick boxes and bulk add; origin tags and the origin filter; every link opening in a new tab; competitor switch; "Find more"; "Rescan their pages"; "Add to plan"; action status and its baseline; "Rebuild plan", "Copy plan" and "Copy prompt"; recommendation done, reopen and its tool button; "Mark fixed" on a 404; run log and "Retry" on a dead job; admin engine switches.
7. Money: every paid button shows its cost in dollars before the click and the real cost after; the monthly budget blocks an action that would pass it; no screen shows credits or tokens.
8. States: each section has been seen empty (new tracker), loading (run in flight), with an error (a provider failing) and not connected.
9. The words "Brightline", "SmileCo" and every other sample name from the reference file appear nowhere in the code or the seeds (search for them).
10. Each of the five screens has been compared with the reference file side by side at 1440px and at 390px, and the differences are either fixed or listed with a reason.
11. docs/ai-visibility/FINAL-REPORT.md says, for each stage: done, done differently (why), or not done (why); what was verified and how; what could not be verified and why; which keys or settings a person still has to add; and the money spent on live calls during the build.
Report honestly. "Built but not run against the live API because no key was connected" is a good line. "Done" for something that was not checked is not.
