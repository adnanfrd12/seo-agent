-- GA4 Overview: sessions and key events per channel per day (the stacked "Sessions / Key events by channel" chart)
-- and the Channels table (this period and the equal-length period before it). Reads the channel x device x country
-- cube for the client's tracked (or header-picked) properties, with the page's device / country filters.
create or replace function public.get_ga4_channels(
  p_client_id uuid, p_start date, p_end date, p_device text default null, p_country text default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_len int := p_end - p_start + 1;
  v_ps date := p_start - (p_end - p_start + 1);
  v_pe date := p_start - 1;
begin
  perform public._assert_member(p_client_id);
  return jsonb_build_object(
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_array(d, c, se, ke) order by d, c), '[]'::jsonb)
      from (
        select t.metric_date d, t.channel_group c, sum(t.sessions) se, sum(t.key_events) ke
        from public.ga4_cube_metrics t
        where t.client_id = p_client_id and t.metric_date between p_start and p_end
          and (p_device is null or t.device = p_device)
          and (p_country is null or t.country = p_country)
          and t.resource_id in (select public._selected_resources(p_client_id, 'ga4'))
        group by 1, 2) x),
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'channel', c, 'sessions', se, 'engaged_sessions', es, 'key_events', ke, 'prev_sessions', pse, 'prev_key_events', pke)
          order by se desc nulls last, c), '[]'::jsonb)
      from (
        select t.channel_group c,
               sum(t.sessions) filter (where t.metric_date >= p_start) se,
               sum(t.engaged_sessions) filter (where t.metric_date >= p_start) es,
               sum(t.key_events) filter (where t.metric_date >= p_start) ke,
               sum(t.sessions) filter (where t.metric_date <= v_pe) pse,
               sum(t.key_events) filter (where t.metric_date <= v_pe) pke
        from public.ga4_cube_metrics t
        where t.client_id = p_client_id and t.metric_date between v_ps and p_end
          and (p_device is null or t.device = p_device)
          and (p_country is null or t.country = p_country)
          and t.resource_id in (select public._selected_resources(p_client_id, 'ga4'))
        group by 1) x),
    'previous', jsonb_build_object('start', v_ps, 'end', v_pe, 'days', v_len));
end $$;

revoke all on function public.get_ga4_channels(uuid, date, date, text, text) from public, anon;
grant execute on function public.get_ga4_channels(uuid, date, date, text, text) to authenticated, service_role;
