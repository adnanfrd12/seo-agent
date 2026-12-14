# Plan

How the brief maps onto this codebase (SEO Insights: Next.js 16.4.6 App Router, React 19.3, Tailwind 4, Recharts 3, Supabase, Vercel Pro in fra1). See DECISIONS.md for the reasons.

## Where things live
- Routes, all inside the existing AI Visibility tab:
  - `/ai-visibility` Report (one page, ten sections, sticky jump row, sidebar sub-items)
  - `/ai-visibility/competitive-research` (six sections, sidebar sub-items while open)
  - `/ai-visibility/trackers`, `/ai-visibility/trackers/new`, `/ai-visibility/trackers/[id]`
  - `/ai-visibility/prompt-research`
  - `/ai-visibility/runs` (Runs and connections)
  - `/ai-visibility/classic` the current AI Visibility page, kept as it is
  - `/dev/aiv-gallery` dev-only gallery of the shared components (404 in production)
- Shared design components: `src/components/aiv/` (`ui.tsx`, `data-table.tsx`, `stat-card.tsx`, `ops-bar.tsx`, `jump-row.tsx`, `engine-chips.tsx`, `info.tsx`, `charts.tsx`, `dialog.tsx`, `toast.tsx`, `states.tsx`). Tokens added to `src/app/globals.css` under `--aiv-*` where the dashboard has no matching token.
- Server code: `src/lib/aiv/`
  - `engines.ts` engine config (11 engines, colour, capture mode, badge, key, price per answer, weight)
  - `dictionary.ts` metric dictionary (the reference's 66 terms plus the brief's extra ones)
  - `providers.ts` provider factory, built on the calls in `src/lib/fanout/live.ts` (OpenAI, Anthropic, Gemini, xAI, Perplexity) plus DeepSeek, Mistral and DataForSEO (AI Overview, AI Mode)
  - `extract.ts` own-brand detection, canonical URLs, registrable domains, brand extraction, sentiment judge
  - `pricing.ts` rate card, usage rows, budget checks
  - `jobs.ts` enqueue, claim (RPC), worker loop, snapshot close, stuck requeue
  - `pipeline.ts` tracker due check, snapshot open, per-answer job
  - `connections.ts` connection status per brand (org credentials + client integrations)
  - `query.ts` the one query layer (RPC calls to SQL functions for every metric)
- API: `src/app/api/aiv/worker/route.ts` (secret header, constant-time compare), `src/app/api/cron/aiv/route.ts` (the tick, every minute in `vercel.json`).
- Server actions: `src/app/(dashboard)/ai-visibility/actions.ts` (and per screen).
- Keys: existing org credentials registry `src/lib/org/registry.ts` (Anthropic, OpenAI, Gemini, xAI, Perplexity, DataForSEO already there; add DeepSeek, Mistral, Cloudflare).

## Data model (migrations, owner applies them)
`aiv_` prefix (decision 2). Each table: `client_id` (the brief's project id) with `is_client_member` read policy; server-written tables get no user write policy.
- `20261215000050_aiv_core.sql`: aiv_brands, aiv_topics, aiv_tags, aiv_prompt_tags, aiv_trackers, aiv_prompt_lists, aiv_prompt_list_items, aiv_prompts, aiv_snapshots, aiv_runs, aiv_run_brands, aiv_run_citations, aiv_run_fanouts, aiv_competitors, aiv_usage, aiv_rates, aiv_jobs, aiv_settings (budget, engine switches, weights), claim function.
- `..051_aiv_metrics.sql`: SQL metric functions for the report (one per section).
- Later stages: aiv_citation_pages, aiv_sentiment_*, aiv_bot_visits_daily, aiv_traffic_daily, aiv_recommendations, aiv_research_runs/prompts, aiv_page_scans, aiv_market_mentions, aiv_page_plans, aiv_plan_actions, aiv_run_forms/shopping/places.

## Reuse
- Fan-out: `fanout_*` tables and `src/lib/fanout` feed the Fanouts section; tracker runs also store their own fanouts.
- GA4 / Search Console / Bing / Clarity: existing synced tables feed AI traffic and prompt research; no new OAuth.
- DataForSEO client `src/lib/dataforseo`: AI Overview, AI Mode, LLM mentions, keyword volume, on-page.
- Existing tools linked from Recommendations: site audit, technical SEO, toolkit (robots, schema, llms.txt), blog.

## Stage order
Stages A0 to N of the brief (section 16), Part 1 first. Part 2 (every other page on the new interface) afterwards as its own change.
