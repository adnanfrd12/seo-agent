-- Organic Rank Tracker: core schema (brief section 3). Prefix ort_ because rt_* belongs to the GMB geogrid scanner.
-- "Project" in the brief is the client here, so every table carries client_id. Writes go through the service role;
-- members can read their own clients' rows (same policy as the aiv_ tables).

create table if not exists public.ort_trackers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  domain text not null,
  match_mode text not null default 'domain' check (match_mode in ('domain', 'subdomains')),
  status text not null default 'active' check (status in ('active', 'paused')),
  created_by uuid references auth.users(id) on delete set null,
  -- sources
  self_enabled boolean not null default true,
  gsc_enabled boolean not null default false,
  gsc_resource_id uuid references public.integration_resources(id) on delete set null,
  gsc_property text,
  gsc_top smallint not null default 100 check (gsc_top in (25, 50, 100, 250, 1000)),
  bing_enabled boolean not null default false,
  bing_resource_id uuid references public.integration_resources(id) on delete set null,
  bing_site text,
  bing_top smallint not null default 100 check (bing_top in (25, 50, 100, 250, 1000)),
  import_auto_add boolean not null default false,
  import_exclude_brand boolean not null default false,
  brand_terms text[] not null default '{}',
  -- self-tracking
  engines jsonb not null default '[{"engine":"google","device":"desktop"}]',
  location_code int,
  location_name text,
  location_type text check (location_type in ('country', 'state', 'city', 'postal') or location_type is null),
  location_country_code text,
  language_code text not null default 'en',
  language_name text not null default 'English',
  depth smallint not null default 20 check (depth in (10, 20, 50, 100)),
  priority text not null default 'standard' check (priority in ('standard', 'priority', 'live')),
  resolve_poisoned boolean not null default true,
  recheck_poisoned boolean not null default true,
  -- schedule
  schedule_every_days smallint not null default 0 check (schedule_every_days in (0, 1, 3, 7, 14, 30)),
  schedule_weekday smallint check (schedule_weekday between 0 and 6),
  schedule_month_day smallint check (schedule_month_day between 1 and 31),
  window_start time,
  window_end time,
  timezone text not null default 'UTC',
  weekdays smallint[],
  settings_locked_at timestamptz,
  first_run_at timestamptz,
  last_run_at timestamptz,
  last_scheduled_at timestamptz,
  next_run_at timestamptz,
  -- competitors and extras
  competitors_enabled boolean not null default false,
  ga_enabled boolean not null default true,
  trending_enabled boolean not null default true,
  email_weekly boolean not null default false,
  email_top10 boolean not null default false,
  email_recipients text[] not null default '{}',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ort_trackers_one_source check (self_enabled or gsc_enabled or bing_enabled),
  constraint ort_trackers_weekday check (schedule_every_days not in (7, 14) or schedule_weekday is not null),
  constraint ort_trackers_monthday check (schedule_every_days <> 30 or schedule_month_day is not null)
);
create index if not exists ort_trackers_client_idx on public.ort_trackers (client_id) where deleted_at is null;
create index if not exists ort_trackers_due_idx on public.ort_trackers (next_run_at) where status = 'active' and deleted_at is null;

create table if not exists public.ort_keywords (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword text not null,
  self_tracked boolean not null default false,
  gsc_imported boolean not null default false,
  bing_imported boolean not null default false,
  target_url text,
  tags text[] not null default '{}',
  origin text not null default 'direct' check (origin in ('direct', 'research', 'search_console', 'bing', 'competitor', 'trending', 'import')),
  origin_detail text,
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  removed_at timestamptz,
  paused_at timestamptz,
  paused_by uuid references auth.users(id) on delete set null,
  hidden_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tracker_id, keyword)
);
create index if not exists ort_keywords_tracker_idx on public.ort_keywords (tracker_id);
create index if not exists ort_keywords_tags_idx on public.ort_keywords using gin (tags);

create table if not exists public.ort_keyword_series (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword_id uuid not null references public.ort_keywords(id) on delete cascade,
  series text not null,                                    -- google:desktop | google:mobile | bing:desktop | gsc | bing
  first_position numeric(6,2), first_at timestamptz,
  best_position numeric(6,2), best_at timestamptz,
  last_position numeric(6,2), last_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (keyword_id, series)
);

create table if not exists public.ort_keyword_metrics (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword text not null,
  location_code int not null,
  language_code text not null,
  search_volume int,
  monthly_searches jsonb,
  volume_trend_3m numeric,
  cpc numeric(10,4),
  ads_competition text check (ads_competition in ('low', 'medium', 'high') or ads_competition is null),
  keyword_difficulty smallint,
  intent text check (intent in ('informational', 'navigational', 'commercial', 'transactional') or intent is null),
  source text not null default 'labs' check (source in ('google_ads', 'labs')),
  fetched_at timestamptz not null default now(),
  unique (client_id, keyword, location_code, language_code)
);

create table if not exists public.ort_competitors (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  domain text not null,
  label text,
  colour_index smallint not null default 0,
  status text not null default 'tracked' check (status in ('tracked', 'ignored')),
  added_at timestamptz not null default now(),
  backfilled_through timestamptz,
  unique (tracker_id, domain)
);
create or replace function public.ort_limit_competitors() returns trigger language plpgsql as $$
begin
  if new.status = 'tracked' and (select count(*) from public.ort_competitors where tracker_id = new.tracker_id and status = 'tracked' and id <> new.id) >= 5 then
    raise exception 'A tracker can follow at most 5 competitors.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists ort_competitors_limit on public.ort_competitors;
create trigger ort_competitors_limit before insert or update on public.ort_competitors for each row execute function public.ort_limit_competitors();

create table if not exists public.ort_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  trigger text not null check (trigger in ('schedule', 'manual', 'recheck')),
  engines jsonb not null default '[]',
  requested_by uuid references auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled', 'blocked_by_budget', 'stopped_by_budget')),
  checks_total int not null default 0,
  checks_done int not null default 0,
  checks_failed int not null default 0,
  checks_suspicious int not null default 0,
  needs_attention boolean not null default false,
  estimated_cost numeric(14,8) not null default 0,
  cost numeric(14,8) not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ort_runs_tracker_idx on public.ort_runs (tracker_id, started_at desc);
create unique index if not exists ort_runs_one_open_full on public.ort_runs (tracker_id) where status in ('queued', 'running') and trigger <> 'recheck';

create table if not exists public.ort_checks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.ort_runs(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword_id uuid not null references public.ort_keywords(id) on delete cascade,
  engine text not null,
  device text not null,
  checked_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'posting', 'posted', 'ok', 'failed', 'suspicious', 'carried')),
  error text,
  position smallint,
  observed_position smallint,
  carried_from_check_id uuid references public.ort_checks(id) on delete set null,
  accepted_after_carried boolean not null default false,
  absolute_position smallint,
  url text,
  title text,
  organic_count smallint,
  depth_read smallint,
  possibly_poisoned boolean not null default false,
  restored boolean not null default false,
  restored_count smallint not null default 0,
  second_look boolean not null default false,
  spell_corrected text,
  check_url text,
  cost numeric(14,8) not null default 0,
  provider_task_id text,
  attempt smallint not null default 1 check (attempt in (1, 2)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, keyword_id, engine, device, attempt)
);
create index if not exists ort_checks_tracker_idx on public.ort_checks (tracker_id, engine, device, checked_at);
create index if not exists ort_checks_keyword_idx on public.ort_checks (keyword_id, engine, device, checked_at desc);
create index if not exists ort_checks_run_idx on public.ort_checks (run_id, status);
create unique index if not exists ort_checks_task_idx on public.ort_checks (provider_task_id) where provider_task_id is not null;

create table if not exists public.ort_serps (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  check_id uuid not null unique references public.ort_checks(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  items jsonb not null default '[]',                       -- [{rank_group, rank_absolute, domain, url, title}]
  storage_path text,
  created_at timestamptz not null default now()
);
create index if not exists ort_serps_tracker_idx on public.ort_serps (tracker_id);

create table if not exists public.ort_competitor_positions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  check_id uuid not null references public.ort_checks(id) on delete cascade,
  competitor_id uuid not null references public.ort_competitors(id) on delete cascade,
  position smallint,
  url text,
  unique (check_id, competitor_id)
);

create table if not exists public.ort_recommendations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword_id uuid not null references public.ort_keywords(id) on delete cascade,
  kind text not null check (kind in ('wrong_page', 'two_pages', 'dropped', 'low_clicks', 'near_page_one', 'push_top3', 'not_ranking', 'weak_page')),
  priority text not null check (priority in ('high', 'medium', 'low')),
  gain_estimate int,
  gain_basis text check (gain_basis in ('impressions', 'volume') or gain_basis is null),
  facts jsonb not null default '{}',
  source text not null check (source in ('self', 'gsc', 'bing')),
  engine text, device text,
  position_at_creation numeric(6,2),
  status text not null default 'open' check (status in ('pending', 'open', 'done', 'resolved')),
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  position_at_done numeric(6,2),
  resolved_at timestamptz
);
create unique index if not exists ort_recs_one_open on public.ort_recommendations (keyword_id) where status in ('open', 'pending');
create index if not exists ort_recs_tracker_idx on public.ort_recommendations (tracker_id, status);

create table if not exists public.ort_ai_analyses (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword_id uuid not null references public.ort_keywords(id) on delete cascade,
  engine text not null, device text not null,
  page_url text,
  top_urls jsonb not null default '[]',
  facts jsonb not null default '{}',
  result jsonb,
  model text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost numeric(14,8) not null default 0,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'refused')),
  error text,
  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create unique index if not exists ort_ai_one_active on public.ort_ai_analyses (keyword_id, engine, device) where status in ('queued', 'running');

create table if not exists public.ort_page_compares (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  keyword_id uuid not null references public.ort_keywords(id) on delete cascade,
  url text not null,
  top_urls jsonb not null default '[]',
  result jsonb,
  pages jsonb,
  cost numeric(14,8) not null default 0,
  compared_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);
create index if not exists ort_compares_keyword_idx on public.ort_page_compares (keyword_id, compared_at desc);

create table if not exists public.ort_user_prefs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  hidden_columns text[] not null default '{}',
  filters jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  unique (user_id, tracker_id)
);

create table if not exists public.ort_locations (
  location_code int primary key,
  location_name text not null,
  location_type text not null,
  country_iso_code text,
  parent_code int,
  accepts text[] not null default '{}',                    -- serp_google | serp_bing | ads_volume | labs | trends
  fetched_at timestamptz not null default now()
);
create index if not exists ort_locations_name_idx on public.ort_locations (lower(location_name) text_pattern_ops);
create table if not exists public.ort_languages (
  language_code text primary key,
  language_name text not null,
  fetched_at timestamptz not null default now()
);

create table if not exists public.ort_import_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  source text not null check (source in ('gsc', 'bing', 'ga')),
  day date not null default current_date,
  searches_read int not null default 0,
  searches_added int not null default 0,
  status text not null default 'done' check (status in ('done', 'failed')),
  error text,
  created_at timestamptz not null default now()
);
create index if not exists ort_import_runs_tracker_idx on public.ort_import_runs (tracker_id, created_at desc);

create table if not exists public.ort_email_optouts (
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (tracker_id, email)
);

create table if not exists public.ort_trend_topics (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  topic text not null,
  picked text not null default 'auto' check (picked in ('auto', 'user')),
  position smallint not null default 0,
  unique (tracker_id, topic)
);

create table if not exists public.ort_trending (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  kind text not null check (kind in ('site', 'market')),
  keyword text not null,
  source text not null check (source in ('gsc', 'bing', 'google_trends')),
  growth_pct numeric,
  impressions int, prev_impressions int, clicks int,
  position numeric(6,2),
  search_volume int,
  topic text,
  fetched_at timestamptz not null default now(),
  added_keyword_id uuid references public.ort_keywords(id) on delete set null
);
create index if not exists ort_trending_tracker_idx on public.ort_trending (tracker_id, kind);

create table if not exists public.ort_shares (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.ort_trackers(id) on delete cascade,
  token_hash text not null unique,
  token_encrypted text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.ort_keyword_lists (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  source text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ort_keyword_list_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  list_id uuid not null references public.ort_keyword_lists(id) on delete cascade,
  keyword text not null,
  metrics jsonb not null default '{}',
  unique (list_id, keyword)
);
create table if not exists public.ort_research_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  source text not null,
  params jsonb not null default '{}',
  rows int not null default 0,
  estimated_cost numeric(14,8) not null default 0,
  cost numeric(14,8) not null default 0,
  results jsonb not null default '[]',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- price table (brief section 14) and the settings tables (click curve, thresholds)
create table if not exists public.ort_rates (
  key text primary key,                                    -- e.g. serp_google_standard_page
  provider text not null,
  unit text not null,
  price numeric(14,8) not null,
  checked_on date not null default current_date,
  updated_at timestamptz not null default now()
);
create table if not exists public.ort_settings (
  key text primary key,                                    -- click_curve | rec_thresholds | ai_model | ...
  value jsonb not null,
  source text,
  updated_at timestamptz not null default now()
);
create table if not exists public.ort_heartbeat (
  id int primary key default 1 check (id = 1),
  last_tick_at timestamptz,
  last_worker_at timestamptz,
  tick_interval_seconds int not null default 60
);
insert into public.ort_heartbeat (id) values (1) on conflict do nothing;

-- the shared job engine: allow the ort_* kinds in aiv_jobs (brief 6A: reuse the repo's engine, no second queue)
alter table public.aiv_jobs drop constraint if exists aiv_jobs_kind_check;
alter table public.aiv_jobs add constraint aiv_jobs_kind_check check (kind in (
  'tracker_answer', 'extract', 'serp_post', 'serp_collect', 'page_fetch', 'page_scan', 'page_plan', 'research_source',
  'reputation_step', 'traffic_import', 'bot_import', 'recommendations', 'market_mentions',
  'ort_noop', 'ort_serp_post', 'ort_serp_collect', 'ort_serp_poll', 'ort_import_merge', 'ort_keyword_metrics', 'ort_research',
  'ort_competitor_backfill', 'ort_recommendations', 'ort_trending_site', 'ort_trending_market', 'ort_page_compare',
  'ort_ai_analysis', 'ort_report_email', 'ort_import_auto_add', 'ort_maintenance'));
-- ledger: the provider's own task id, unique, so a pingback and the poll arriving together never count a task twice
alter table public.aiv_usage add column if not exists provider_task_id text;
create unique index if not exists aiv_usage_task_idx on public.aiv_usage (provider_task_id) where provider_task_id is not null;
alter table public.aiv_usage add column if not exists module text not null default 'aiv';

-- imports are views over the data the analytics pages already store (brief 4A: no second sync).
-- Search Console: one row per tracker, keyword and day (device and country rows added up, position weighted by impressions).
create or replace view public.ort_import_daily with (security_invoker = true) as
select k.id as keyword_id, k.tracker_id, k.client_id, 'gsc'::text as source, g.metric_date as day,
       sum(g.clicks)::int as clicks, sum(g.impressions)::int as impressions,
       case when sum(g.impressions) > 0 then round((sum(g.position_x_impressions) / sum(g.impressions))::numeric, 2) end as position
from public.ort_keywords k
join public.ort_trackers t on t.id = k.tracker_id and t.gsc_enabled and t.gsc_resource_id is not null
join public.gsc_query_metrics g on g.resource_id = t.gsc_resource_id and g.client_id = k.client_id
     and lower(regexp_replace(btrim(g.query), '\s+', ' ', 'g')) = k.keyword
group by k.id, k.tracker_id, k.client_id, g.metric_date
union all
-- Bing Webmaster rows are weekly: each is stored on its week date and covers that week
select k.id, k.tracker_id, k.client_id, 'bing', b.week, b.clicks::int, b.impressions::int, round(b.avg_impression_position::numeric, 2)
from public.ort_keywords k
join public.ort_trackers t on t.id = k.tracker_id and t.bing_enabled and t.bing_resource_id is not null
join public.bing_query_metrics b on b.resource_id = t.bing_resource_id and b.client_id = k.client_id
     and lower(regexp_replace(btrim(b.query), '\s+', ' ', 'g')) = k.keyword;

-- Analytics: landing page sessions and key events by day (the stored data is not split by channel, so the screens
-- label these "for the page, all channels")
create or replace view public.ort_page_traffic_daily with (security_invoker = true) as
select client_id, page_path, metric_date as day, sessions::int as organic_sessions, key_events::numeric as key_events
from public.ga4_page_metrics where is_landing;

-- row level security, updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['ort_trackers','ort_keywords','ort_keyword_series','ort_keyword_metrics','ort_competitors','ort_runs','ort_checks','ort_serps',
    'ort_competitor_positions','ort_recommendations','ort_ai_analyses','ort_page_compares','ort_user_prefs','ort_import_runs','ort_email_optouts',
    'ort_trend_topics','ort_trending','ort_shares','ort_keyword_lists','ort_keyword_list_items','ort_research_runs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id in (select public.my_client_ids()))', t || '_select', t);
    execute format('revoke insert, update, delete on public.%I from authenticated, anon', t);
  end loop;
  foreach t in array array['ort_trackers','ort_keywords','ort_keyword_series','ort_runs','ort_checks','ort_user_prefs','ort_keyword_lists']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
  end loop;
  foreach t in array array['ort_locations','ort_languages','ort_rates','ort_settings','ort_heartbeat']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    execute format('revoke insert, update, delete on public.%I from authenticated, anon', t);
  end loop;
end $$;
-- shares hold encrypted tokens: members never read them directly
drop policy if exists ort_shares_select on public.ort_shares;
revoke select on public.ort_shares from authenticated, anon;

-- starting prices and thresholds (brief sections 4, 4C, 9, 10, 14), confirmed again in stage D
insert into public.ort_rates (key, provider, unit, price) values
  ('serp_standard_page', 'dataforseo', 'page', 0.0006), ('serp_priority_page', 'dataforseo', 'page', 0.0012), ('serp_live_page', 'dataforseo', 'page', 0.002),
  ('trends_task_standard', 'dataforseo', 'task', 0.0027), ('trends_task_live', 'dataforseo', 'task', 0.011),
  ('labs_call', 'dataforseo', 'call', 0.012), ('labs_row', 'dataforseo', 'row', 0.00012), ('ads_volume_1000', 'dataforseo', '1000 keywords', 0.09),
  ('onpage_page', 'dataforseo', 'page', 0.0015), ('ai_input_per_million', 'anthropic', '1M tokens', 4), ('ai_output_per_million', 'anthropic', '1M tokens', 20)
on conflict (key) do nothing;
insert into public.ort_settings (key, value, source) values
  ('click_curve', '[19.38,9.64,6.02,3.88,2.68,1.86,1.37,1.10,0.94,0.81,0.67,0.62,0.57,0.52,0.47,0.42,0.37,0.33,0.30,0.27]', 'Advanced Web Ranking, Google US, July 2026 (re-read before shipping)'),
  ('rec_thresholds', '{"min_impressions":150,"click_rate_factor":0.5,"drop_places":5,"priority_high":120,"priority_medium":30}', 'brief section 10'),
  ('ai_model', '"claude-opus-5-5"', 'brief section 10A')
on conflict (key) do nothing;
