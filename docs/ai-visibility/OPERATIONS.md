# AI Visibility: operations

## How background work runs here
- **Hosting:** Vercel, Hobby plan, fluid compute, region fra1. Vercel Cron on Hobby runs **at most once a day** and refuses the whole deployment if any cron in `vercel.json` runs more often. So no frequent cron goes in `vercel.json`.
- **The clock:** Supabase Cron (pg_cron) with pg_net, set up by migration `20261215000051_aiv_clock.sql`:
  - `aiv-tick`, every minute: `POST {app_url}/api/cron/aiv` (queue due trackers, requeue stuck jobs, drain the queue).
  - `rank-tracker-sweep`, every 5 minutes: `POST {app_url}/api/cron/rank-tracker?sweep=1`.
  - pg_net does not wait for the answer; each call starts a Vercel function that runs on its own.
- **Function limit:** the tick and worker routes set `maxDuration = 300` seconds. The worker stops claiming at about 70% of that and finishes what is in flight. Each engine call has a 120-second timeout.
- **Manual actions** ("Run tracker", reruns) queue their jobs and start the worker straight away in the same request's background (`after()`), so nothing waits for the clock.

## One-time setup (Supabase SQL editor)
1. Apply the migrations in `supabase/migrations/` in order.
2. Store the site address and the cron secret in Vault (the same value as `CRON_SECRET` in Vercel):
   ```sql
   select vault.create_secret('https://seoinsights.waheedzen.com', 'app_url');
   select vault.create_secret('<the CRON_SECRET value from Vercel>', 'cron_secret');
   ```
   Until both exist, the scheduled calls do nothing.
3. Check the schedule: `select jobname, schedule, active from cron.job;`
4. Check recent calls: `select * from cron.job_run_details order by start_time desc limit 20;` and `select * from net._http_response order by created desc limit 20;`

## Environment variables
- `CRON_SECRET` (Vercel): the bearer secret for `/api/cron/*`. Must match the Vault secret `cron_secret`.
- `SUPABASE_SERVICE_ROLE_KEY` (Vercel, server only): the worker writes runs with it.
- Engine keys are per organization, in **Integrations**: Anthropic, OpenAI, Gemini, Perplexity, xAI, DeepSeek, Mistral, DataForSEO, Cloudflare. Optional `AIV_DEFAULT_LOCATION_CODE` (an org setting) for countries without a DataForSEO location (default 2840, United States).

## Watching and steering the queue
- Queue by status: `select kind, engine, status, count(*) from aiv_jobs group by 1,2,3 order by 1,2,3;`
- Dead jobs and why: `select id, kind, engine, last_error, finished_at from aiv_jobs where status = 'dead' order by finished_at desc limit 50;` (also on **Runs and connections**, with a Retry button).
- **Pause everything:** `insert into aiv_switches (key, enabled) values ('claiming', false) on conflict (key) do update set enabled = false;` (resume with `true`).
- **Pause one kind:** key `kind:<kind>`, for example `kind:tracker_answer`. **Turn an engine off for everyone:** key `engine:<engine>`, for example `engine:grok`.
- **Pause one client:** `update aiv_settings set paused = true where client_id = '…';`
- **Force one tracker now:** set `next_run_at = now()` on it, or press Run tracker on the Trackers screen.
- **Retry dead jobs of a run:** `update aiv_jobs set status='queued', attempts=0, run_after=now(), last_error=null, finished_at=null where snapshot_id='…' and status in ('dead','failed');`

## When a run does not start
1. Is the clock on? `cron.job` lists `aiv-tick` as active, and `cron.job_run_details` shows calls every minute.
2. Did the calls reach the site? `net._http_response` shows status 200. A 401 means the Vault `cron_secret` differs from Vercel's `CRON_SECRET`.
3. Is claiming paused? `select * from aiv_switches;`
4. Are the engines connected? **Runs and connections** lists each with its status; a tracker skips engines that are not connected.
5. Is the budget used up? Jobs fail with "budget reached"; raise the monthly budget on Runs and connections.
6. Vercel function logs show one line per job: `[aiv-job] {"id":…,"kind":…,"engine":…,"ms":…,"outcome":…,"cost":…}`. Answers and secrets are never logged.
