-- Runs never stuck (docs/runs/RUNS-NEVER-STUCK-FIX.md): one set of fields on the run tables of all three trackers,
-- a lease so only one tick sweeps at a time, an admin switch for background work, and a backup clock.
-- Safe to run more than once.

-- 1. the run tables: AI Visibility (aiv_snapshots), Organic Rank Tracker (ort_runs), GMB Rank Tracker (rt_runs)
do $$
declare t text;
begin
  foreach t in array array['aiv_snapshots', 'ort_runs', 'rt_runs']
  loop
    execute format('alter table public.%I add column if not exists deadline_at timestamptz', t);
    execute format('alter table public.%I add column if not exists ending_cause text', t);
    execute format('alter table public.%I add column if not exists ending_at timestamptz', t);
    execute format('alter table public.%I add column if not exists ending_by uuid', t);
    execute format('alter table public.%I add column if not exists ended_how text', t);
    execute format('alter table public.%I add column if not exists last_progress_at timestamptz', t);
    execute format('alter table public.%I add column if not exists last_swept_at timestamptz', t);
    execute format('alter table public.%I add column if not exists sweep_fail_count int not null default 0', t);
    execute format('alter table public.%I add column if not exists retried_at timestamptz', t);
    execute format('alter table public.%I add column if not exists sweep_log jsonb not null default ''[]''::jsonb', t);
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_ending_cause_check');
    execute format('alter table public.%I add constraint %I check (ending_cause is null or ending_cause in (''person'', ''time_limit''))', t, t || '_ending_cause_check');
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_ended_how_check');
    execute format('alter table public.%I add constraint %I check (ended_how is null or ended_how in (''finished'', ''person'', ''time_limit'', ''error''))', t, t || '_ended_how_check');
  end loop;
end $$;

-- a run that is open today gets its deadline from its start, so the sweep ends the old ones at once
update public.aiv_snapshots set deadline_at = started_at + interval '6 hours' where deadline_at is null and finished_at is null;
update public.ort_runs set deadline_at = started_at + interval '6 hours' where deadline_at is null and status in ('queued', 'running');
update public.rt_runs set deadline_at = coalesce(started_at, created_at) + interval '6 hours' where deadline_at is null and status in ('queued', 'running');

-- the sweep looks at open runs only, oldest-swept first
create index if not exists aiv_snapshots_open_idx on public.aiv_snapshots (last_swept_at nulls first) where finished_at is null;
create index if not exists ort_runs_open_idx on public.ort_runs (last_swept_at nulls first) where status in ('queued', 'running');
create index if not exists rt_runs_open_idx on public.rt_runs (last_swept_at nulls first) where status in ('queued', 'running');
create index if not exists aiv_jobs_snapshot_status_idx on public.aiv_jobs (snapshot_id, status);
create index if not exists ort_checks_run_status_idx on public.ort_checks (run_id, status);

-- 2. the shared heartbeat: a lease (one tick at a time), the admin switch, and what the watchdog last saw
alter table public.ort_heartbeat add column if not exists lease_until timestamptz;
alter table public.ort_heartbeat add column if not exists background_paused boolean not null default false;
alter table public.ort_heartbeat add column if not exists last_watchdog_at timestamptz;
alter table public.ort_heartbeat add column if not exists last_alert_at timestamptz;

create or replace function public.runs_take_lease(p_seconds int default 120) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.ort_heartbeat set lease_until = now() + make_interval(secs => p_seconds)
   where id = 1 and (lease_until is null or lease_until < now());
  get diagnostics n = row_count;
  return n > 0;
end $$;

create or replace function public.runs_release_lease() returns void
language sql security definer set search_path = public as $$
  update public.ort_heartbeat set lease_until = null where id = 1;
$$;

revoke all on function public.runs_take_lease(int) from public, anon, authenticated;
revoke all on function public.runs_release_lease() from public, anon, authenticated;
grant execute on function public.runs_take_lease(int) to service_role;
grant execute on function public.runs_release_lease() to service_role;

-- 3. the backup clock (Supabase Cron, a second job at another minute) and the watchdog, both every 5 minutes.
-- Vercel Hobby allows daily crons only, so the backup runs here too. It does not protect against Supabase Cron itself being down:
-- that case is covered by the page-view tick and the red line on every screen (OPERATIONS.md).
select cron.schedule('aiv-tick-backup', '2-59/5 * * * *', $$select public.call_app_cron('/api/cron/aiv')$$);
select cron.schedule('runs-watchdog', '4-59/5 * * * *', $$select public.call_app_cron('/api/cron/runs-watchdog')$$);
