-- AI Visibility repair (docs/fixes 1A, 2A-D, 3A-E): answer outcomes, the brand check kept apart from answer errors,
-- failure classes on jobs, tracker schedules (weekly and monthly in the client's time zone), the run cost as one SQL sum,
-- and the published Claude prices on the rate card.
-- Additive and safe to run more than once. Safe for the code that is live before this release: every new column has a
-- default or may be empty, and no function the old code calls changes its signature.

-- 1. answers: outcome (answered / not_shown / failed), the brand check's own error and how often it was tried
alter table public.aiv_runs add column if not exists outcome text not null default 'answered';
alter table public.aiv_runs drop constraint if exists aiv_runs_outcome_check;
alter table public.aiv_runs add constraint aiv_runs_outcome_check check (outcome in ('answered', 'not_shown', 'failed'));
alter table public.aiv_runs add column if not exists extract_error text;
alter table public.aiv_runs add column if not exists extract_tries int not null default 0;

-- Google showed no AI Overview or AI Mode answer: these rows were counted as "brand not named"; they are "not shown"
update public.aiv_runs set outcome = 'not_shown'
 where engine in ('aio', 'aim') and outcome = 'answered' and coalesce(btrim(answer), '') = '';

-- the re-judge step in the tick reads at most 20 of these per tick, newest first
create index if not exists aiv_runs_rejudge_idx on public.aiv_runs (run_at desc)
  where outcome = 'answered' and extract_tries < 3 and (extract_error is not null or error like 'brand extraction:%');
create index if not exists aiv_runs_snapshot_outcome_idx on public.aiv_runs (snapshot_id, outcome);

-- 2. jobs: the class of a failure, so the screens can group them ("ChatGPT: no credit left on the OpenAI account")
alter table public.aiv_jobs add column if not exists fail_kind text;
alter table public.aiv_jobs drop constraint if exists aiv_jobs_fail_kind_check;
alter table public.aiv_jobs add constraint aiv_jobs_fail_kind_check
  check (fail_kind is null or fail_kind in ('NO_CREDIT', 'BAD_KEY', 'RATE_LIMITED', 'NOT_AVAILABLE', 'OTHER'));

-- 3. tracker schedules: Once, every N days (rerun_every_days, kept), weekly on a weekday, monthly on a day of the month
-- (a month without that day runs on its last day), at an hour in a time zone. A null schedule_kind reads as before:
-- every rerun_every_days days, or Once when that is empty.
alter table public.aiv_trackers add column if not exists schedule_kind text;
alter table public.aiv_trackers add column if not exists schedule_weekday int;
alter table public.aiv_trackers add column if not exists schedule_day_of_month int;
alter table public.aiv_trackers add column if not exists run_hour int;
alter table public.aiv_trackers add column if not exists schedule_tz text;
alter table public.aiv_trackers add column if not exists last_scheduled_at timestamptz;
alter table public.aiv_trackers drop constraint if exists aiv_trackers_schedule_kind_check;
alter table public.aiv_trackers add constraint aiv_trackers_schedule_kind_check check (schedule_kind is null or schedule_kind in ('once', 'days', 'weekly', 'monthly'));
alter table public.aiv_trackers drop constraint if exists aiv_trackers_schedule_weekday_check;
alter table public.aiv_trackers add constraint aiv_trackers_schedule_weekday_check check (schedule_weekday is null or schedule_weekday between 0 and 6);
alter table public.aiv_trackers drop constraint if exists aiv_trackers_schedule_dom_check;
alter table public.aiv_trackers add constraint aiv_trackers_schedule_dom_check check (schedule_day_of_month is null or schedule_day_of_month between 1 and 31);
alter table public.aiv_trackers drop constraint if exists aiv_trackers_run_hour_check;
alter table public.aiv_trackers add constraint aiv_trackers_run_hour_check check (run_hour is null or run_hour between 0 and 23);

-- 4. the cost of a run as one sum (a plain read stops at 1,000 rows)
create or replace function public.aiv_snapshot_cost(p_snapshot uuid)
returns numeric language sql stable security invoker set search_path = public as $$
  select coalesce(sum(cost), 0) from public.aiv_jobs where snapshot_id = p_snapshot;
$$;
revoke all on function public.aiv_snapshot_cost(uuid) from public, anon;
grant execute on function public.aiv_snapshot_cost(uuid) to authenticated, service_role;

-- 5. the rate card: Anthropic's published prices (US dollars per 1,000 tokens; request_fee per web search, $10 per 1,000 searches).
-- Rows written by anything other than this seed are never overwritten. Other providers keep their flat fallback until a
-- price is confirmed: xAI and Perplexity report their own cost per call, DataForSEO returns the cost of each task.
insert into public.aiv_rates (model, provider, input_per_1k, output_per_1k, cached_per_1k, request_fee, source, synced_at) values
  ('claude-sonnet-5-5', 'anthropic', 0.002,  0.010,  0.0001,  0.01, 'seed', now()),
  ('claude-opus-5-5',   'anthropic', 0.004,  0.020,  0.0002,  0.01, 'seed', now()),
  ('claude-haiku-5-5',  'anthropic', 0.0001, 0.0005, 0.00001, 0.01, 'seed', now())
on conflict (model) do update set
  provider = excluded.provider, input_per_1k = excluded.input_per_1k, output_per_1k = excluded.output_per_1k,
  cached_per_1k = excluded.cached_per_1k, request_fee = excluded.request_fee, synced_at = now()
where public.aiv_rates.source in ('seed', 'config');
