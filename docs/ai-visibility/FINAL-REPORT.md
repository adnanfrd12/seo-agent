# AI Visibility: final report

Branch `ai-visibility-tracker`. Checked on a local copy with tsc, eslint, 103 passing tests and a clean `npm run build`.

## What exists
Sidebar group "AI Visibility" with five pages:
- **Report** (`/ai-visibility`): ten sections with jump links (Overview, Prompts, Competitors, Citations, Sentiment, Fanouts, In-app, AI traffic, AI bot visits, Recommendations), header filters, engine chips.
- **Competitive research** (`/ai-visibility/competitive`): head to head, prompts they win, their cited pages, who mentions them, why they win, game plan. Built from the client's own runs.
- **Trackers**: list, create/edit with live dollar cost, run now with progress.
- **Prompt research**: Ask AI (cost shown, confirm first), Search Console queries (free), paste or CSV, save to lists, saved lists.
- **Runs and connections**: every engine and data source, run history with per engine log, spend by engine and feature, monthly budget, pause, admin switches.

Money is shown in dollars before and after. A paid action is blocked with a plain message when it would pass the monthly budget.

## Not verified with real data
No tracker has run yet (0 runs in the database), so every report screen was checked against synthetic previews (`/dev/aiv-report`, `/dev/aiv-competitive`, 404 in production) and the empty states on the real routes. A first small paid run is needed to see real numbers.

## Not built
- Deep reputation run, page plans, in-app capture, Cloudflare AI bot data.
- Competitive research: cited page reading and page scan, closest page match, the wider prompt database (DataForSEO LLM Mentions), plan status (Planned, In progress, Done) with before and after baselines. Every action shows as Suggested.
- Prompt research: DataForSEO AI volume lookups, Bing and GA4 prompt sources, the shared "Add to tracker" dialog.
- End to end browser tests; unit tests for the competitive status rules.
- Part 2 of the brief (restyling the rest of the app).

## Needs a person
- Apply migration 51 (Supabase Cron) and set the Vault secrets from OPERATIONS.md so trackers run on their own. Until then nothing runs unless started by hand.
- Add engine keys in Integrations and set a monthly budget per client.
