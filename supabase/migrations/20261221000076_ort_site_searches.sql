-- Organic Rank Tracker, trending for your site: every Search Console and Bing search of the last 28 days (at least 5
-- impressions), each marked rising or not, instead of only the top 20 rising ones; and a per-tracker list of searches the
-- person hid from the list. Safe to run twice.

alter table public.ort_trending add column if not exists rising boolean not null default true;

create table if not exists public.ort_trending_hidden (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword text not null,
  hidden_by uuid references auth.users(id) on delete set null,
  hidden_at timestamptz not null default now(),
  unique (tracker_id, keyword)
);
alter table public.ort_trending_hidden enable row level security;
drop policy if exists ort_trending_hidden_select on public.ort_trending_hidden;
create policy ort_trending_hidden_select on public.ort_trending_hidden for select to authenticated using (client_id in (select public.my_client_ids()));
revoke insert, update, delete on public.ort_trending_hidden from authenticated, anon;

-- the searches of the last 28 days with their clicks, impressions, position and growth against the 28 days before;
-- rising = at least 20 impressions and at least 30% more than before (or new), the rule the page has always used
create or replace function public.ort_site_searches(p_tracker uuid, p_source text, p_min_impressions int default 5, p_limit int default 1000)
returns table(keyword text, impressions integer, prev_impressions integer, clicks integer, avg_pos numeric, growth numeric, rising boolean)
language plpgsql
stable
set search_path to 'public'
as $function$
declare t public.ort_trackers%rowtype; ld date;
begin
  select * into t from public.ort_trackers where id = p_tracker;
  if p_source = 'gsc' then
    if t.gsc_resource_id is null then return; end if;
    select max(metric_date) into ld from public.gsc_query_metrics where resource_id = t.gsc_resource_id;
    return query
      select kw, i, p, c, case when i > 0 then round((px / i)::numeric, 1) end,
             case when p = 0 then null else round(((i - p)::numeric / p) * 100, 0) end,
             (i >= 20 and (p = 0 or i >= p * 1.3))
      from (select lower(regexp_replace(btrim(g.query), '\s+', ' ', 'g')) as kw,
              coalesce(sum(g.impressions) filter (where g.metric_date > ld - 28), 0)::int as i,
              coalesce(sum(g.impressions) filter (where g.metric_date <= ld - 28), 0)::int as p,
              coalesce(sum(g.clicks) filter (where g.metric_date > ld - 28), 0)::int as c,
              coalesce(sum(g.position_x_impressions) filter (where g.metric_date > ld - 28), 0) as px
            from public.gsc_query_metrics g where g.resource_id = t.gsc_resource_id and g.metric_date > ld - 56 and g.metric_date <= ld group by 1) s
      where i >= greatest(p_min_impressions, 1)
      order by (i >= 20 and (p = 0 or i >= p * 1.3)) desc, (case when p = 0 then 1e9 else (i - p)::numeric / p end) desc, i desc
      limit greatest(p_limit, 1);
  else
    if t.bing_resource_id is null then return; end if;
    select max(week) into ld from public.bing_query_metrics where resource_id = t.bing_resource_id;
    return query
      select kw, i, p, c, pos,
             case when p = 0 then null else round(((i - p)::numeric / p) * 100, 0) end,
             (i >= 20 and (p = 0 or i >= p * 1.3))
      from (select lower(regexp_replace(btrim(b.query), '\s+', ' ', 'g')) as kw,
              coalesce(sum(b.impressions) filter (where b.week > ld - 28), 0)::int as i,
              coalesce(sum(b.impressions) filter (where b.week <= ld - 28), 0)::int as p,
              coalesce(sum(b.clicks) filter (where b.week > ld - 28), 0)::int as c,
              round(avg(b.avg_impression_position) filter (where b.week > ld - 28)::numeric, 1) as pos
            from public.bing_query_metrics b where b.resource_id = t.bing_resource_id and b.week > ld - 56 and b.week <= ld group by 1) s
      where i >= greatest(p_min_impressions, 1)
      order by (i >= 20 and (p = 0 or i >= p * 1.3)) desc, (case when p = 0 then 1e9 else (i - p)::numeric / p end) desc, i desc
      limit greatest(p_limit, 1);
  end if;
end $function$;
