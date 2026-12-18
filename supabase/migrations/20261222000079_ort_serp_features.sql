-- Organic Rank Tracker: keep what else Google shows on each results page (People also ask, AI overview, local pack, images,
-- videos and the rest), read from the same paid answer as the rankings. Only the organic results were kept before.
alter table public.ort_serps add column if not exists features jsonb;
alter table public.ort_serps add column if not exists feature_types text[];

-- the free re-read of answers DataForSEO still holds (30 days) fills pages saved before this
alter table public.aiv_jobs drop constraint if exists aiv_jobs_kind_check;
alter table public.aiv_jobs add constraint aiv_jobs_kind_check check (kind = any (array['tracker_answer','extract','serp_post','serp_collect','page_fetch','page_scan','page_plan','research_source','reputation_step','traffic_import','bot_import','recommendations','market_mentions','ort_noop','ort_serp_post','ort_serp_collect','ort_serp_poll','ort_import_merge','ort_keyword_metrics','ort_research','ort_competitor_backfill','ort_recommendations','ort_trending_site','ort_trending_market','ort_page_compare','ort_ai_analysis','ort_report_email','ort_import_auto_add','ort_maintenance','ort_features_backfill','ort_feature_analysis']));

-- the AI's read of which Google features a tracker is missing and what to do about them
create table if not exists public.ort_feature_analyses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  engine text not null, device text not null,
  facts jsonb not null default '{}',
  result jsonb,
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost numeric(14,8) not null default 0,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'refused')),
  error text,
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists ort_feature_one_active on public.ort_feature_analyses (tracker_id) where status in ('queued', 'running');
create index if not exists ort_feature_analyses_tracker_idx on public.ort_feature_analyses (tracker_id, created_at desc);
alter table public.ort_feature_analyses enable row level security;
drop policy if exists ort_feature_analyses_select on public.ort_feature_analyses;
create policy ort_feature_analyses_select on public.ort_feature_analyses for select to authenticated using (client_id in (select public.my_client_ids()));
revoke insert, update, delete on public.ort_feature_analyses from authenticated, anon;

-- the latest stored page of each keyword: who ranks in the top 10, and which features Google showed (you in them or not)
create or replace function public.ort_serp_overview(p_tracker uuid, p_engine text, p_device text)
returns jsonb language sql stable set search_path to 'public' as $$
  with latest as (
    select distinct on (c.keyword_id) c.keyword_id, sp.items, sp.features
    from public.ort_checks c
    join public.ort_serps sp on sp.check_id = c.id
    join public.ort_keywords k on k.id = c.keyword_id and k.removed_at is null and k.hidden_at is null
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device and c.status in ('ok', 'carried')
    order by c.keyword_id, c.checked_at desc
  )
  select jsonb_build_object(
    'searches', (select count(*) from latest),
    'read', (select count(*) from latest where features is not null),
    'domains', (select coalesce(jsonb_agg(d order by d.keywords desc, d.avg), '[]'::jsonb) from (
        select e->>'domain' as domain, count(distinct l.keyword_id) as keywords, round(avg((e->>'rank_group')::numeric), 1) as avg
        from latest l, jsonb_array_elements(l.items) e
        where (e->>'rank_group')::int <= 10 and coalesce(e->>'domain', '') <> ''
        group by 1 order by 2 desc, 3 limit 20) d),
    'features', (select coalesce(jsonb_agg(f order by f.searches desc), '[]'::jsonb) from (
        select x->>'type' as type, count(distinct l.keyword_id) as searches, count(distinct l.keyword_id) filter (where (x->>'mine')::boolean) as mine
        from latest l, jsonb_array_elements(coalesce(l.features, '[]'::jsonb)) x
        group by 1) f)
  );
$$;

-- one feature's items on every keyword where Google showed it, with your ranking next to it
create or replace function public.ort_feature_items(p_tracker uuid, p_engine text, p_device text, p_type text)
returns table(keyword_id uuid, keyword text, pos int, mine boolean, items jsonb)
language sql stable set search_path to 'public' as $$
  with latest as (
    select distinct on (c.keyword_id) c.keyword_id, c.position, sp.features
    from public.ort_checks c
    join public.ort_serps sp on sp.check_id = c.id
    join public.ort_keywords k on k.id = c.keyword_id and k.removed_at is null and k.hidden_at is null
    where c.tracker_id = p_tracker and c.engine = p_engine and c.device = p_device and c.status in ('ok', 'carried')
    order by c.keyword_id, c.checked_at desc
  )
  select l.keyword_id, k.keyword, l.position::int, coalesce((x->>'mine')::boolean, false), x->'items'
  from latest l
  join public.ort_keywords k on k.id = l.keyword_id
  cross join lateral jsonb_array_elements(coalesce(l.features, '[]'::jsonb)) x
  where x->>'type' = p_type;
$$;
revoke all on function public.ort_serp_overview(uuid, text, text) from public, anon, authenticated;
revoke all on function public.ort_feature_items(uuid, text, text, text) from public, anon, authenticated;
