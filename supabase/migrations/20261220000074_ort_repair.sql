-- Organic Rank Tracker repair (docs: trackers-repair prompts 1 D-G, 2 A/D, 5). Additive and safe to run more than once.
-- The code before this repair keeps working against it: new columns have defaults or are null, the functions keep their
-- names, arguments and columns (ort_rank_rows only gains new_depth at the end), and the view keeps its columns.

-- 1. checks: when a task was posted (updated_at moves on every update), when the free task_get last asked, the collect
--    and live-fallback claims (so two workers never read or buy a check twice), passing post refusals, and late answers
--    of stopped runs read as evidence
alter table public.ort_checks add column if not exists posted_at timestamptz;
alter table public.ort_checks add column if not exists polled_at timestamptz;
alter table public.ort_checks add column if not exists collect_claimed_at timestamptz;
alter table public.ort_checks add column if not exists live_at timestamptz;
alter table public.ort_checks add column if not exists late_collected_at timestamptz;
alter table public.ort_checks add column if not exists post_tries smallint not null default 0;
update public.ort_checks set posted_at = updated_at where status = 'posted' and posted_at is null;

-- 2. trackers: the last reason a scheduled run could not start (one bad tracker never stops the others)
alter table public.ort_trackers add column if not exists schedule_error text;

-- 3. indexes: history per tracker and pair (good checks only), and the late-answer sweep
create index if not exists ort_checks_history_idx on public.ort_checks (tracker_id, engine, device, keyword_id, checked_at desc) where status in ('ok', 'carried');
create index if not exists ort_checks_late_idx on public.ort_checks (updated_at) where status = 'failed' and provider_task_id is not null and late_collected_at is null;
create index if not exists ort_checks_open_run_idx on public.ort_checks (run_id, status, posted_at) where status in ('posting', 'posted');

-- 4. the official check view: tracker_id leads the DISTINCT ON, so a filter on the tracker is applied before the sort
--    (a keyword belongs to one tracker, so the rows are the same as before)
create or replace view public.ort_official_checks with (security_invoker = true) as
select distinct on (c.tracker_id, c.keyword_id, c.engine, c.device, (c.checked_at at time zone t.timezone)::date)
       c.id, c.client_id, c.tracker_id, c.keyword_id, c.engine, c.device, c.checked_at,
       (c.checked_at at time zone t.timezone)::date as day,
       c.status, c.position, c.url, c.possibly_poisoned, c.carried_from_check_id
from public.ort_checks c
join public.ort_trackers t on t.id = c.tracker_id
where c.status in ('ok', 'carried')
order by c.tracker_id, c.keyword_id, c.engine, c.device, (c.checked_at at time zone t.timezone)::date, c.checked_at desc;

-- 5. the keyword list: the tracker's own checks only (filtered inside, before any sort), window functions instead of
--    the per-keyword subqueries, and the depth the latest check read (its "not in top N")
drop function if exists public.ort_rank_rows(uuid, text, text, int);
create function public.ort_rank_rows(p_tracker uuid, p_engine text, p_device text, p_compare int)
returns table (keyword_id uuid, new_pos int, new_at timestamptz, new_status text, new_url text, old_pos int, old_at timestamptz, trend jsonb, new_depth int)
language sql stable security invoker set search_path = public as $$
  with tz as (select coalesce(t.timezone, 'UTC') as zone from public.ort_trackers t where t.id = p_tracker),
  oc as (
    select distinct on (c.keyword_id, (c.checked_at at time zone tz.zone)::date)
           c.keyword_id, c.checked_at, (c.checked_at at time zone tz.zone)::date as day, c.status, c.position, c.url, c.depth_read
    from public.ort_checks c cross join tz
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device and c.status in ('ok', 'carried')
    order by c.keyword_id, (c.checked_at at time zone tz.zone)::date, c.checked_at desc
  ),
  ranked as (select oc.*, row_number() over (partition by oc.keyword_id order by oc.day desc) as rn from oc),
  latest as (select * from ranked where rn = 1),
  -- the check to compare with: the newest one within 3 days before the compare date, else the one before the latest
  pick as (
    select distinct on (r.keyword_id) r.keyword_id, r.position, r.checked_at
    from ranked r join latest l on l.keyword_id = r.keyword_id
    where r.rn > 1
    order by r.keyword_id, (r.day between l.day - p_compare - 3 and l.day - p_compare) desc, r.day desc
  ),
  tr as (
    select r.keyword_id, jsonb_agg(jsonb_build_array(r.day, r.position) order by r.day) as trend
    from ranked r join latest l on l.keyword_id = r.keyword_id
    where r.day >= l.day - 29
    group by r.keyword_id
  )
  select l.keyword_id, l.position::int, l.checked_at, l.status, l.url,
         p.position::int, p.checked_at, coalesce(tr.trend, '[]'::jsonb), l.depth_read::int
  from latest l
  left join pick p on p.keyword_id = l.keyword_id
  left join tr on tr.keyword_id = l.keyword_id;
$$;

-- 6. "Other sites in your results": the tracker's own latest checks, filtered inside
create or replace function public.ort_other_sites(p_tracker uuid, p_engine text, p_device text)
returns table (domain text, keywords int, avg_position numeric)
language sql stable security invoker set search_path = public as $$
  with latest as (
    select distinct on (c.keyword_id) c.id from public.ort_checks c
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device and c.status in ('ok', 'carried')
    order by c.keyword_id, c.checked_at desc
  ), items as (
    select (i->>'domain') as domain, (i->>'rank_group')::int as pos
    from latest l join public.ort_serps s on s.check_id = l.id, jsonb_array_elements(s.items) i
  )
  select domain, count(*)::int, round(avg(pos)::numeric, 1) from items where domain is not null and domain <> '' group by domain order by 2 desc, 3;
$$;
