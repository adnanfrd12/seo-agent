-- Search Console overview: the "Performance" section (tiles, chart and the Queries / Pages / Countries / Devices /
-- Search appearance / Dates table), filterable by a query, a page, a country and a device the way Search Console's
-- own Performance report is. One call returns the totals, the daily series and every row of the chosen breakdown
-- for the period (and the comparison period when one is given), so the table can be searched, filtered and sorted
-- over all rows in the browser.
--
-- Which stored table answers depends on the filters (they are all web search; see lib/sync/gsc.ts):
--   no query / page filter  -> gsc_daily_metrics (date x device x country)
--   a query                 -> gsc_query_metrics (date x query x device x country)
--   a page                  -> gsc_page_metrics (date x page x device x country)
--   a query and a page      -> gsc_query_page_metrics (date x query x page; no device / country)
-- A combination none of them holds comes back as null with "unavailable", never as made-up numbers.
-- Runs as the caller (row-level security and the picked site apply as in the other Search Console reads). Read-only.

-- the WHERE clause for one of the tables above ($1 client, $2 first day, $3 last day, $4 query, $5 page, $6 country, $7 device)
create or replace function public._gsc_perf_where(p_table text, p_query boolean, p_page boolean, p_country boolean, p_device boolean)
returns text language sql immutable set search_path = public as $$
  select 'client_id = $1 and metric_date between $2 and $3 and resource_id in (select public._selected_resources($1, ''gsc''))'
    || case when p_table in ('gsc_daily_metrics', 'gsc_query_metrics', 'gsc_page_metrics') then ' and search_type = ''web''' else '' end
    || case when p_query then ' and query = $4' else '' end
    || case when p_page then ' and page = $5' else '' end
    || case when p_country then ' and country = $6' else '' end
    || case when p_device then ' and device = $7' else '' end;
$$;

create or replace function public.get_gsc_performance(
  p_client_id uuid, p_start date, p_end date,
  p_prev_start date default null, p_prev_end date default null,
  p_dim text default 'query',
  p_query text default null, p_page text default null, p_country text default null, p_device text default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_q boolean := nullif(btrim(p_query), '') is not null;
  v_p boolean := nullif(btrim(p_page), '') is not null;
  v_c boolean := nullif(btrim(p_country), '') is not null;
  v_d boolean := nullif(btrim(p_device), '') is not null;
  v_geo boolean := v_c or v_d;
  v_lo date := least(p_start, coalesce(p_prev_start, p_start));
  v_tot_t text; v_rows_t text; v_key text;
  v_tot jsonb; v_rows jsonb;
begin
  perform public._assert_member(p_client_id);
  if p_dim not in ('query', 'page', 'country', 'device', 'date', 'appearance') then
    raise exception 'invalid dimension' using errcode = '22023';
  end if;
  if p_end < p_start or p_end - p_start > 3660 or (p_prev_start is not null and (p_prev_end is null or p_prev_end < p_prev_start)) then
    raise exception 'invalid period' using errcode = '22023';
  end if;

  -- totals and the chart
  v_tot_t := case when v_q and v_p then (case when v_geo then null else 'gsc_query_page_metrics' end)
                  when v_q then 'gsc_query_metrics' when v_p then 'gsc_page_metrics' else 'gsc_daily_metrics' end;
  -- the table's rows
  if p_dim = 'query' then
    v_key := 'query';
    v_rows_t := case when v_p then (case when v_geo then null else 'gsc_query_page_metrics' end) else 'gsc_query_metrics' end;
  elsif p_dim = 'page' then
    v_key := 'page';
    v_rows_t := case when v_q then (case when v_geo then null else 'gsc_query_page_metrics' end) else 'gsc_page_metrics' end;
  elsif p_dim in ('country', 'device') then
    v_key := p_dim;
    v_rows_t := case when v_q and v_p then null when v_q then 'gsc_query_metrics' when v_p then 'gsc_page_metrics' else 'gsc_daily_metrics' end;
  elsif p_dim = 'date' then
    -- a comparison day is put on the day of the period it lines up with
    v_key := 'case when metric_date < $8 then (metric_date + ($8 - $9))::text else metric_date::text end';
    v_rows_t := v_tot_t;
  else
    v_key := 'appearance';
    v_rows_t := case when v_q or v_p or v_geo then null else 'gsc_search_appearance_metrics' end;
  end if;

  if v_tot_t is not null then
    execute format($f$
      with b as (select metric_date d, clicks c, impressions i, position_x_impressions x from public.%I where %s),
      cur as (select d, sum(c) c, sum(i) i, sum(x) x from b where d between $8 and $3 group by d),
      prev as (select d, sum(c) c, sum(i) i, sum(x) x from b where $9 is not null and d between $9 and $10 group by d)
      select jsonb_build_object(
        'cur', (select jsonb_build_array(coalesce(sum(c), 0), coalesce(sum(i), 0), coalesce(sum(x), 0)) from cur),
        'prev', case when $9 is null then null else (select jsonb_build_array(coalesce(sum(c), 0), coalesce(sum(i), 0), coalesce(sum(x), 0)) from prev) end,
        'daily', coalesce((select jsonb_agg(jsonb_build_array(d, c, i, x) order by d) from cur), '[]'::jsonb),
        'daily_prev', coalesce((select jsonb_agg(jsonb_build_array(d, c, i, x) order by d) from prev), '[]'::jsonb))
    $f$, v_tot_t, public._gsc_perf_where(v_tot_t, v_q, v_p, v_c, v_d))
    into v_tot
    using p_client_id, v_lo, p_end, p_query, p_page, p_country, p_device, p_start, p_prev_start, p_prev_end;
  end if;

  if v_rows_t is not null then
    execute format($f$
      with b as (select %s k, metric_date d, clicks c, impressions i, position_x_impressions x from public.%I where %s),
      cur as (select k, sum(c) c, sum(i) i, sum(x) x from b where d between $8 and $3 group by k),
      prev as (select k, sum(c) c, sum(i) i, sum(x) x from b where $9 is not null and d between $9 and $10 group by k),
      j as (
        select k, coalesce(cur.c, 0) c, coalesce(cur.i, 0) i, coalesce(cur.x, 0) x, prev.c pc, prev.i pi, prev.x px
        from cur full join prev using (k)
        order by coalesce(cur.c, 0) desc, coalesce(cur.i, 0) desc, coalesce(prev.c, 0) desc, k
        limit 25000)
      select coalesce(jsonb_agg(jsonb_build_array(k, c, i, x, pc, pi, px)), '[]'::jsonb) from j
    $f$, v_key, v_rows_t, public._gsc_perf_where(v_rows_t, v_q, v_p, v_c, v_d))
    into v_rows
    using p_client_id, v_lo, p_end, p_query, p_page, p_country, p_device, p_start, p_prev_start, p_prev_end;
  end if;

  return jsonb_build_object('totals', v_tot, 'rows', v_rows,
    'totals_unavailable', v_tot_t is null, 'rows_unavailable', v_rows_t is null);
end $$;

revoke all on function public._gsc_perf_where(text, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public._gsc_perf_where(text, boolean, boolean, boolean, boolean) to authenticated, service_role;
revoke all on function public.get_gsc_performance(uuid, date, date, date, date, text, text, text, text, text) from public, anon;
grant execute on function public.get_gsc_performance(uuid, date, date, date, date, text, text, text, text, text) to authenticated, service_role;
