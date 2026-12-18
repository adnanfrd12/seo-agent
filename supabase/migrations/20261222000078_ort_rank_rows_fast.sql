-- Organic Rank Tracker: the keyword list's rankings read (ort_rank_rows) took 7-8 s on a 2,000-keyword tracker and hit the
-- 8 s statement limit ("canceling statement due to statement timeout"). Inside the function the planner guessed ~9 keywords
-- and joined every keyword's checks to every other's (about 4 million comparisons). Rewritten: the latest day of each keyword
-- comes from a window over its own rows, so the compare pick and the 30-day trend need no join, and the three parts meet in
-- hash joins. Same columns, same results. About 20 ms for 2,000 keywords.
create or replace function public.ort_rank_rows(p_tracker uuid, p_engine text, p_device text, p_compare integer)
returns table(keyword_id uuid, new_pos integer, new_at timestamp with time zone, new_status text, new_url text, old_pos integer, old_at timestamp with time zone, trend jsonb, new_depth integer)
language sql
stable
set search_path to 'public'
set enable_nestloop to 'off'
as $function$
  with tz as (select coalesce(t.timezone, 'UTC') as zone from public.ort_trackers t where t.id = p_tracker),
  oc as (
    select distinct on (c.keyword_id, (c.checked_at at time zone tz.zone)::date)
           c.keyword_id, c.checked_at, (c.checked_at at time zone tz.zone)::date as day, c.status, c.position, c.url, c.depth_read
    from public.ort_checks c cross join tz
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device and c.status in ('ok', 'carried')
    order by c.keyword_id, (c.checked_at at time zone tz.zone)::date, c.checked_at desc
  ),
  ranked as (
    select oc.*, row_number() over (partition by oc.keyword_id order by oc.day desc) as rn, max(oc.day) over (partition by oc.keyword_id) as lday
    from oc
  ),
  latest as (select * from ranked where rn = 1),
  -- the check to compare with: the newest one within 3 days before the compare date, else the one before the latest
  pick as (
    select distinct on (r.keyword_id) r.keyword_id, r.position, r.checked_at
    from ranked r
    where r.rn > 1
    order by r.keyword_id, (r.day between r.lday - p_compare - 3 and r.lday - p_compare) desc, r.day desc
  ),
  tr as (
    select r.keyword_id, jsonb_agg(jsonb_build_array(r.day, r.position) order by r.day) as trend
    from ranked r
    where r.day >= r.lday - 29
    group by r.keyword_id
  )
  select l.keyword_id, l.position::int, l.checked_at, l.status, l.url,
         p.position::int, p.checked_at, coalesce(tr.trend, '[]'::jsonb), l.depth_read::int
  from latest l
  left join pick p on p.keyword_id = l.keyword_id
  left join tr on tr.keyword_id = l.keyword_id;
$function$;
