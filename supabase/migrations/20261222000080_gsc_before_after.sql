-- Before / after: what changed on Google for a client's searches around one date (their own change, or a Google update),
-- read from the Search Console data already synced each day. No paid calls.

create table if not exists public.gsc_change_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  day date not null,
  title text not null check (char_length(title) between 1 and 200),
  page text check (page is null or char_length(page) <= 2000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists gsc_change_notes_client_idx on public.gsc_change_notes (client_id, day desc);
alter table public.gsc_change_notes enable row level security;
drop policy if exists gsc_change_notes_select on public.gsc_change_notes;
create policy gsc_change_notes_select on public.gsc_change_notes for select to authenticated using (client_id in (select public.my_client_ids()));
revoke insert, update, delete on public.gsc_change_notes from authenticated, anon;

-- every search's clicks, impressions and average position in two periods (web search, all devices and countries).
-- With p_page, only the searches that page was shown for.
create or replace function public.gsc_before_after(p_client uuid, p_resources uuid[], p_b1 date, p_b2 date, p_a1 date, p_a2 date, p_page text default null)
returns table(query text, imp_b bigint, clicks_b bigint, pos_b numeric, imp_a bigint, clicks_a bigint, pos_a numeric)
language sql stable set search_path to 'public' as $$
  with raw as (
    select q.query, q.metric_date d, q.clicks, q.impressions, q.position_x_impressions px
    from public.gsc_query_metrics q
    where p_page is null and q.client_id = p_client and q.search_type = 'web'
      and (p_resources is null or q.resource_id = any(p_resources))
      and (q.metric_date between p_b1 and p_b2 or q.metric_date between p_a1 and p_a2)
    union all
    select q.query, q.metric_date, q.clicks, q.impressions, q.position_x_impressions
    from public.gsc_query_page_metrics q
    where p_page is not null and q.client_id = p_client and q.page = p_page
      and (p_resources is null or q.resource_id = any(p_resources))
      and (q.metric_date between p_b1 and p_b2 or q.metric_date between p_a1 and p_a2)
  )
  select query,
    sum(impressions) filter (where d <= p_b2)::bigint, sum(clicks) filter (where d <= p_b2)::bigint,
    round(sum(px) filter (where d <= p_b2) / nullif(sum(impressions) filter (where d <= p_b2), 0), 1),
    sum(impressions) filter (where d >= p_a1)::bigint, sum(clicks) filter (where d >= p_a1)::bigint,
    round(sum(px) filter (where d >= p_a1) / nullif(sum(impressions) filter (where d >= p_a1), 0), 1)
  from raw group by query
  order by coalesce(sum(impressions), 0) desc
  limit 5000;
$$;
revoke all on function public.gsc_before_after(uuid, uuid[], date, date, date, date, text) from public, anon, authenticated;

-- the pages a client's site was shown for, most seen first (for the page picker)
create or replace function public.gsc_top_pages(p_client uuid, p_resources uuid[], p_since date)
returns table(page text, impressions bigint)
language sql stable set search_path to 'public' as $$
  select page, sum(impressions)::bigint from public.gsc_page_metrics
  where client_id = p_client and metric_date >= p_since and (p_resources is null or resource_id = any(p_resources))
  group by page order by 2 desc limit 300;
$$;
revoke all on function public.gsc_top_pages(uuid, uuid[], date) from public, anon, authenticated;
