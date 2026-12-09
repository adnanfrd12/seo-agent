-- Clarity page speed: the per-page rows (dimension 'url', ~85% of a client's 90 days of Clarity data) are only ever
-- shown added up across days. This returns them added up in the database, so the page reads a few hundred totals
-- instead of ~14,000 rows. Runs as the caller (row-level security applies) and checks membership like the other
-- dashboard functions. Read-only.

create or replace function public.get_clarity_url_totals(p_client_id uuid, p_since date)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform public._assert_member(p_client_id);
  return jsonb_build_object(
    -- the days that have page rows (the page counts stored days)
    'dates', coalesce((
      select jsonb_agg(d order by d desc) from (
        select distinct metric_date as d from public.clarity_behavior_metrics
        where client_id = p_client_id and metric_date >= p_since and dimension = 'url'
      ) x), '[]'::jsonb),
    -- one row per page and metric: the counts and the sessions (raw.totalSessionCount) added up over the days
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('value', value, 'metric', metric, 'count', cnt, 'sessions', ses)) from (
        select value, metric, sum(count) as cnt,
          sum(case when jsonb_typeof(raw->'totalSessionCount') = 'number' then (raw->>'totalSessionCount')::numeric
                   when raw->>'totalSessionCount' ~ '^-?[0-9]+(\.[0-9]+)?$' then (raw->>'totalSessionCount')::numeric end) as ses
        from public.clarity_behavior_metrics
        where client_id = p_client_id and metric_date >= p_since and dimension = 'url'
        group by value, metric
      ) g), '[]'::jsonb)
  );
end $$;

revoke all on function public.get_clarity_url_totals(uuid, date) from public, anon;
grant execute on function public.get_clarity_url_totals(uuid, date) to authenticated, service_role;
