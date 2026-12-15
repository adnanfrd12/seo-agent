# Organic Rank Tracker: plan (stage A)

Source of truth: BRIEF.md (extracted from the artifact's "Build prompt" tab) and reference.html (the artifact preview).
Branch: `organic-rank-tracker`. Nothing here is merged to main until the owner approves.

## What the codebase already gives us (reuse, do not rebuild)
| Need | Existing piece | How this module uses it |
|---|---|---|
| "Project" | `clients` table, `client_id`, `my_client_ids()` RLS helper | Every ort_ table carries `client_id`; same select policy as the aiv_ tables |
| Job engine | `aiv_jobs`, `aiv_claim_jobs`, `aiv_requeue_stuck`, `src/lib/aiv/jobs.ts` (`runWorker`, tick, backoff, stuck jobs), pg_cron `aiv-tick` | Add `ort_*` job kinds (migration widens the kind check), register handlers in the same worker. No second queue |
| Cost ledger and budget | `aiv_usage`, `aiv_settings.monthly_budget`, `src/lib/aiv/pricing.ts` | New `purpose` values `ort_*`; same monthly dollar budget |
| Design system | `src/components/aiv/*` (ops bar, jump row, stat cards, data table, dialog, info icon, charts) and `aiv.css` tokens | Extend with the new bits only (source and engine colours, source tag, keyword cell, big scroll arrows, sticky heading row) |
| Search Console data | `gsc_query_metrics` (day, query, device, country, clicks, impressions, position_x_impressions), `gsc_query_page_metrics`, `gsc_page_metrics` | Imports are SQL views over these. No second sync |
| Bing data | `bing_query_metrics` (weekly: clicks, impressions, avg positions) | Same; rows are weekly, treated as covering their week |
| Analytics | `ga4_page_metrics` | Page visits and leads join |
| DataForSEO | `organization_credentials` via `configForClient`, `src/lib/aiv/market.ts` post helper | One client module `src/lib/ort/dfs.ts` built on the same auth |
| AI (Analyse with AI) | Anthropic key in Integrations (`configForClient`) | Stage I |
| Sidebar and nav | `src/lib/analytics/nav.ts` | New group "Organic Rank Tracker" |

## What is NOT touched
The existing GMB geogrid scanner: route `/rank-tracker`, tables `rt_*` (rt_scans, rt_keywords, rt_runs, rt_results, rt_tasks, rt_groups, rt_report_configs), `src/lib/rank-tracker`, `src/components/rank-tracker`. The brief says leave Rank Grid Pro alone.

## Naming (conflicts with the brief, see DECISIONS.md)
- Tables use the prefix `ort_` (the brief's `rt_` is taken). Route `/organic-rank-tracker`. Code in `src/lib/ort`, `src/components/ort`.

## Stages and files
| Stage | Deliverable | Main files |
|---|---|---|
| A | This plan, status, decisions, brief and reference in the repo | docs/rank-tracker/* |
| B | Design foundation additions + gallery | `src/components/ort/*`, `ort.css` |
| C | Migrations, RLS, metric dictionary | `supabase/migrations/2026121700005x_ort_*.sql`, `src/lib/ort/dictionary.ts` |
| D | DataForSEO client, results page reader, tests | `src/lib/ort/dfs.ts`, `reader.ts`, `*.test.ts` |
| E | Jobs, run pipeline, tick, pingback | `src/lib/ort/jobs.ts`, `runs.ts`, `src/app/api/cron/ort/*`, `src/app/api/ort/pingback/route.ts` |
| F | Imports as views, merge into one list | migration views, `src/lib/ort/imports.ts` |
| G | Tracker list, form, run box, estimate | `src/app/(dashboard)/organic-rank-tracker/*` |
| H | Query layer and tracker page, keyword list | `src/lib/ort/query.ts`, components |
| I | Recommendations, who ranks, compare, Analyse with AI | |
| J | Trending | |
| K | Competitors | |
| L | Keyword research and lists | |
| M | Emails, sharing, shared report | |
| N | Runs and connections, budget, prices | |
| O | Health, self-test, acceptance tests | |

## Risks
- The brief is about 200 KB of spec. It is built stage by stage; BUILD-STATUS.md is the only record between sessions.
- Real DataForSEO runs and the Analyse-with-AI call spend money and need keys: nothing paid runs without the owner's cost approval.
