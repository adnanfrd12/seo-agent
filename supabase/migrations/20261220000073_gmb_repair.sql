-- GMB Rank Tracker repair (trackers-repair prompts 1B, 2A/C/E and 4).
-- Additive and safe to run more than once. Safe for the code that runs before this release: every old status value
-- stays valid, every new column has a default or is nullable, and nothing is dropped.
--
--   rt_scans   lists default '{finder}'; scans that read only Google Maps move to Local Finder (the main ranking)
--              zoom may be 3-21 (Maps 3z-21z, Local Finder 4z-18z; the zoom is worked out from the grid)
--              + last_start_error, last_start_error_at: why a scheduled run did not start, shown on the scan
--   rt_keywords + deleted_at: a deleted keyword is hidden, its past runs keep their points
--   rt_tasks   status may be 'posting' (claimed by one worker, being sent to DataForSEO)
--              + posts (paid posts of this point), posted_at, boost (repost on the priority queue),
--                near_miss (same name or website, another Google ID), results_count (listings read when not found)
--   rt_runs    + settled_at: the pingback recounts a run at most once every 10 seconds
--   rt_claim_tasks(run, limit): claims due pending searches in one statement (FOR UPDATE SKIP LOCKED), so two workers
--              never post, and pay for, the same search

-- 1. Local Finder is the main ranking
update public.rt_scans set lists = '{finder}' where source = 'dfs' and lists = '{maps}';
alter table public.rt_scans alter column lists set default '{finder}';

-- 2. the zoom covers the whole grid: Maps takes 3z-21z
alter table public.rt_scans drop constraint if exists rt_scans_zoom_check;
alter table public.rt_scans add constraint rt_scans_zoom_check check (zoom between 3 and 21);

-- 3. schedules say why a run did not start
alter table public.rt_scans add column if not exists last_start_error text;
alter table public.rt_scans add column if not exists last_start_error_at timestamptz;

-- 4. soft-deleted keywords
alter table public.rt_keywords add column if not exists deleted_at timestamptz;
create index if not exists rt_keywords_live_idx on public.rt_keywords (scan_id) where deleted_at is null;

-- 5. searches: the 'posting' claim, paid posts per point, near misses
alter table public.rt_tasks drop constraint if exists rt_tasks_status_check;
alter table public.rt_tasks add constraint rt_tasks_status_check check (status in ('pending', 'posting', 'posted', 'done', 'failed'));
alter table public.rt_tasks add column if not exists posts smallint not null default 0;
alter table public.rt_tasks add column if not exists posted_at timestamptz;
alter table public.rt_tasks add column if not exists boost boolean not null default false;
alter table public.rt_tasks add column if not exists near_miss jsonb;
alter table public.rt_tasks add column if not exists results_count smallint;
create index if not exists rt_tasks_posting_idx on public.rt_tasks (run_id, updated_at) where status = 'posting';

-- 6. pingback debounce
alter table public.rt_runs add column if not exists settled_at timestamptz;

-- 7. the atomic claim
create or replace function public.rt_claim_tasks(p_run uuid, p_limit int default 100)
returns setof public.rt_tasks
language sql
set search_path = public
as $$
  update public.rt_tasks set status = 'posting', updated_at = now()
   where id in (
     select id from public.rt_tasks
      where run_id = p_run and status = 'pending' and (next_at is null or next_at <= now())
      order by id
      limit greatest(1, least(p_limit, 1000))
      for update skip locked
   )
  returning *;
$$;

revoke all on function public.rt_claim_tasks(uuid, int) from public, anon, authenticated;
grant execute on function public.rt_claim_tasks(uuid, int) to service_role;
