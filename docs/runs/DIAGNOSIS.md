# Runs never stuck: diagnosis and what was built

## The stuck run (RTA Cabinets Ohio, AI Visibility, tracker "Ai Prompts")
- Snapshot `1d5be6aa-7e24-4ac5-9ca5-bdc36e7ad842`. It read "Running 691 of 742" for 2 days.
- Cause: the 51 answers that were left were ChatGPT jobs. A rate limit sent each one back to the queue with a new wait, without counting a try, so they were put back for ever. Nothing ended a run at a time limit, and the Running button was disabled, so nobody could stop it.
- The bar counted finished jobs, the report counted stored answers (28 at the time), so the two numbers disagreed.
- It was closed by the 6 hour sweep after that sweep was added: 580 answered, 162 failed, cost $28.08.

## What was built (this branch)
- One shared run state (`src/lib/runs/state.ts`), tested: Starting, Running, Finishing, Waiting for a provider, Not moving, Stopping, Background work has stopped.
- One shared sweep (`src/lib/runs/sweep.ts`) called on every tick for all three trackers. At the time limit a run is marked as ending and its unpaid rows are ended; when no paid call is out (or after END_WAIT_MINUTES) it closes; three failed sweeps on one run close it bare. Each change writes a line to the run's `sweep_log`.
- Stop run for all three trackers goes through `stopRun`: one conditional update marks the run as ending, rows with no paid call out are ended with "Stopped by [name]", rows already paid for are kept.
- Continue run (AI Visibility): puts cut-off answers back to work and starts a worker, once a minute.
- The tick takes a lease (`runs_take_lease`), so only one tick runs at a time. An admin switch `ort_heartbeat.background_paused` stops workers while the sweep and Stop run keep working.
- Backup clock (a second Supabase Cron job every 5 minutes) and a watchdog route `/api/cron/runs-watchdog` that shares no code with the tick and tells the operations webhook when the clock stops or a run is not moving.
- Page views start the tick when the last one is older than 3 intervals, and every AI Visibility screen shows a red line when it is older than 5.

## Limits (environment variables, defaults)
RUN_MAX_MINUTES 360, ROW_IDLE_MINUTES 3, RUN_QUIET_MINUTES 15, RUN_ALERT_MINUTES 30, END_WAIT_MINUTES 10.

## Needs a person / not built yet
- The running bar and "Stop run" button on the Organic and GMB tracker lists, and the top-bar chip with the "Running now" panel.
- Idle-row repair for Organic (its own poll collects posted checks) and the GMB "second looks" marker.
- A button for the admin switch in System health.
- Backup clock: the second Supabase Cron job does not protect against Supabase Cron itself being down. That case is covered by the page-view tick and the red line.
