-- Organic Rank Tracker: the query layer (brief section 5). Cards, lists, movers and exports all call these functions,
-- so no screen adds up check rows in the browser or in a serverless function.

-- One official check per keyword, search engine and device per day in the tracker's time zone: the latest good one
-- (status ok or carried). Earlier checks of the same day stay in ort_checks as evidence (brief section 6, step 12).
create or replace view public.ort_official_checks with (security_invoker = true) as
select distinct on (c.keyword_id, c.engine, c.device, (c.checked_at at time zone t.timezone)::date)
       c.id, c.client_id, c.tracker_id, c.keyword_id, c.engine, c.device, c.checked_at,
       (c.checked_at at time zone t.timezone)::date as day,
       c.status, c.position, c.url, c.possibly_poisoned, c.carried_from_check_id
from public.ort_checks c
join public.ort_trackers t on t.id = c.tracker_id
where c.status in ('ok', 'carried')
order by c.keyword_id, c.engine, c.device, (c.checked_at at time zone t.timezone)::date, c.checked_at desc;

-- The self-tracked figures of every keyword on one search engine and device: latest check, the check to compare with
-- (compare date, else the nearest earlier check within 3 days, else the check before the latest) and the 30 day trend.
create or replace function public.ort_rank_rows(p_tracker uuid, p_engine text, p_device text, p_compare int)
returns table (keyword_id uuid, new_pos int, new_at timestamptz, new_status text, new_url text, old_pos int, old_at timestamptz, trend jsonb)
language sql stable security invoker set search_path = public as $$
  with oc as (
    select * from public.ort_official_checks where tracker_id = p_tracker and engine = p_engine and device = p_device
  ),
  latest as (select distinct on (keyword_id) * from oc order by keyword_id, day desc),
  cmp as (
    select l.keyword_id, (
      select o.id from oc o where o.keyword_id = l.keyword_id and o.day < l.day
        and o.day between (l.day - p_compare - 3) and (l.day - p_compare) order by o.day desc limit 1
    ) as near_id, (
      select o.id from oc o where o.keyword_id = l.keyword_id and o.day < l.day order by o.day desc limit 1
    ) as prev_id
    from latest l
  )
  select l.keyword_id, l.position::int, l.checked_at, l.status, l.url,
         o.position::int, o.checked_at,
         (select coalesce(jsonb_agg(jsonb_build_array(t.day, t.position) order by t.day), '[]'::jsonb)
            from oc t where t.keyword_id = l.keyword_id and t.day >= l.day - 29)
  from latest l
  join cmp c on c.keyword_id = l.keyword_id
  left join oc o on o.id = coalesce(c.near_id, c.prev_id);
$$;

-- The imported figures of every keyword for one source: the 7 day position average weighted by impressions (new and
-- old), clicks and impressions of the last 28 days and the 28 days before, and the latest day with data.
create or replace function public.ort_import_rows(p_tracker uuid, p_source text, p_compare int)
returns table (keyword_id uuid, new_pos numeric, old_pos numeric, clicks28 int, imps28 int, prev_clicks28 int, prev_imps28 int, latest_day date, first_day date)
language sql stable security invoker set search_path = public as $$
  with d as (select * from public.ort_import_daily where tracker_id = p_tracker and source = p_source),
  top as (select max(day) as ld from d)
  select d.keyword_id,
    case when sum(d.impressions) filter (where d.day > top.ld - 7 and d.day <= top.ld) > 0
      then round((sum(d.position * d.impressions) filter (where d.day > top.ld - 7 and d.day <= top.ld)
           / sum(d.impressions) filter (where d.day > top.ld - 7 and d.day <= top.ld))::numeric, 1) end,
    case when sum(d.impressions) filter (where d.day > top.ld - p_compare - 7 and d.day <= top.ld - p_compare) > 0
      then round((sum(d.position * d.impressions) filter (where d.day > top.ld - p_compare - 7 and d.day <= top.ld - p_compare)
           / sum(d.impressions) filter (where d.day > top.ld - p_compare - 7 and d.day <= top.ld - p_compare))::numeric, 1) end,
    coalesce(sum(d.clicks) filter (where d.day > top.ld - 28 and d.day <= top.ld), 0)::int,
    coalesce(sum(d.impressions) filter (where d.day > top.ld - 28 and d.day <= top.ld), 0)::int,
    coalesce(sum(d.clicks) filter (where d.day > top.ld - 56 and d.day <= top.ld - 28), 0)::int,
    coalesce(sum(d.impressions) filter (where d.day > top.ld - 56 and d.day <= top.ld - 28), 0)::int,
    max(top.ld), min(d.day)
  from d cross join top group by d.keyword_id;
$$;

-- "Other sites in your results" (brief 8.2): every domain in the latest stored results page of each keyword on one
-- search engine, with how many keywords it was found for and its average position. Reads the database only.
create or replace function public.ort_other_sites(p_tracker uuid, p_engine text, p_device text)
returns table (domain text, keywords int, avg_position numeric)
language sql stable security invoker set search_path = public as $$
  with latest as (
    select distinct on (c.keyword_id) c.id from public.ort_official_checks c
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device order by c.keyword_id, c.day desc
  ), items as (
    select (i->>'domain') as domain, (i->>'rank_group')::int as pos
    from latest l join public.ort_serps s on s.check_id = l.id, jsonb_array_elements(s.items) i
  )
  select domain, count(*)::int, round(avg(pos)::numeric, 1) from items where domain is not null and domain <> '' group by domain order by 2 desc, 3;
$$;

-- Budget reservation of runs still open (brief 6 step 2): the unspent part of their estimate.
create or replace function public.ort_open_reservations(p_client uuid)
returns numeric language sql stable security invoker set search_path = public as $$
  select coalesce(sum(greatest(0, r.estimated_cost - r.cost)), 0)
  from public.ort_runs r where r.client_id = p_client and r.status in ('queued', 'running');
$$;

-- Progress counters of one run, from its checks.
create or replace function public.ort_run_progress(p_run uuid)
returns table (total int, pending int, final int, failed int, suspicious int)
language sql stable security invoker set search_path = public as $$
  select count(*)::int,
         count(*) filter (where status in ('pending', 'posting', 'posted', 'suspicious'))::int,
         count(*) filter (where status in ('ok', 'failed', 'carried'))::int,
         count(*) filter (where status = 'failed')::int,
         count(*) filter (where possibly_poisoned or second_look)::int
  from (select distinct on (keyword_id, engine, device) * from public.ort_checks where run_id = p_run order by keyword_id, engine, device, attempt desc) x;
$$;

-- The searches an import brings in (brief 4A): the top N by clicks over the 28 days that end on the latest day with data,
-- ties broken by impressions. Brand searches can be left out and hidden searches stay out.
create or replace function public.ort_top_imports(p_tracker uuid, p_source text, p_top int)
returns table (keyword text, clicks int, impressions int)
language plpgsql stable security invoker set search_path = public as $$
declare t public.ort_trackers%rowtype; ld date;
begin
  select * into t from public.ort_trackers where id = p_tracker;
  if p_source = 'gsc' then
    if t.gsc_resource_id is null then return; end if;
    select max(metric_date) into ld from public.gsc_query_metrics where resource_id = t.gsc_resource_id;
    return query
      select lower(regexp_replace(btrim(g.query), '\s+', ' ', 'g')) as kw, sum(g.clicks)::int, sum(g.impressions)::int
      from public.gsc_query_metrics g
      where g.resource_id = t.gsc_resource_id and g.metric_date > ld - 28 and g.metric_date <= ld
        and not (t.import_exclude_brand and exists (select 1 from unnest(t.brand_terms) b where b <> '' and lower(g.query) like '%' || lower(b) || '%'))
      group by 1 having sum(g.impressions) > 0 order by 2 desc, 3 desc limit greatest(p_top, 1);
  else
    if t.bing_resource_id is null then return; end if;
    select max(week) into ld from public.bing_query_metrics where resource_id = t.bing_resource_id;
    return query
      select lower(regexp_replace(btrim(b.query), '\s+', ' ', 'g')) as kw, sum(b.clicks)::int, sum(b.impressions)::int
      from public.bing_query_metrics b
      where b.resource_id = t.bing_resource_id and b.week > ld - 28 and b.week <= ld
        and not (t.import_exclude_brand and exists (select 1 from unnest(t.brand_terms) x where x <> '' and lower(b.query) like '%' || lower(x) || '%'))
      group by 1 having sum(b.impressions) > 0 order by 2 desc, 3 desc limit greatest(p_top, 1);
  end if;
end $$;

-- Rising for your site (brief 4C): at least 20 impressions in the last 28 days and at least 30% more than the 28 days before.
create or replace function public.ort_rising_imports(p_tracker uuid, p_source text)
returns table (keyword text, impressions int, prev_impressions int, clicks int, position numeric, growth numeric)
language plpgsql stable security invoker set search_path = public as $$
declare t public.ort_trackers%rowtype; ld date;
begin
  select * into t from public.ort_trackers where id = p_tracker;
  if p_source = 'gsc' then
    if t.gsc_resource_id is null then return; end if;
    select max(metric_date) into ld from public.gsc_query_metrics where resource_id = t.gsc_resource_id;
    return query
      select kw, i, p, c, case when i > 0 then round((px / i)::numeric, 1) end, case when p = 0 then null else round(((i - p)::numeric / p) * 100, 0) end
      from (select lower(regexp_replace(btrim(g.query), '\s+', ' ', 'g')) as kw,
              coalesce(sum(g.impressions) filter (where g.metric_date > ld - 28), 0)::int as i,
              coalesce(sum(g.impressions) filter (where g.metric_date <= ld - 28), 0)::int as p,
              coalesce(sum(g.clicks) filter (where g.metric_date > ld - 28), 0)::int as c,
              coalesce(sum(g.position_x_impressions) filter (where g.metric_date > ld - 28), 0) as px
            from public.gsc_query_metrics g where g.resource_id = t.gsc_resource_id and g.metric_date > ld - 56 and g.metric_date <= ld group by 1) s
      where i >= 20 and (p = 0 or i >= p * 1.3) order by (case when p = 0 then 1e9 else (i - p)::numeric / p end) desc limit 20;
  else
    if t.bing_resource_id is null then return; end if;
    select max(week) into ld from public.bing_query_metrics where resource_id = t.bing_resource_id;
    return query
      select kw, i, p, c, pos, case when p = 0 then null else round(((i - p)::numeric / p) * 100, 0) end
      from (select lower(regexp_replace(btrim(b.query), '\s+', ' ', 'g')) as kw,
              coalesce(sum(b.impressions) filter (where b.week > ld - 28), 0)::int as i,
              coalesce(sum(b.impressions) filter (where b.week <= ld - 28), 0)::int as p,
              coalesce(sum(b.clicks) filter (where b.week > ld - 28), 0)::int as c,
              round(avg(b.avg_impression_position) filter (where b.week > ld - 28)::numeric, 1) as pos
            from public.bing_query_metrics b where b.resource_id = t.bing_resource_id and b.week > ld - 56 and b.week <= ld group by 1) s
      where i >= 20 and (p = 0 or i >= p * 1.3) order by (case when p = 0 then 1e9 else (i - p)::numeric / p end) desc limit 20;
  end if;
end $$;
