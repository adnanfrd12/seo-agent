-- AI Visibility tracker: core tables, job queue and settings (docs/ai-visibility/BRIEF.md sections 3, 6, 6A, 13).
-- Additive only: new tables with the prefix aiv_ (ai_prompts / ai_checks / ai_usage_events already exist and are kept).
-- The brief's "project" is a client here. Every table carries client_id; members of the client can read its rows,
-- and only server code (service role, after checking membership) writes them, as the rest of this schema does.
-- Safe to run more than once.

-- ---------------------------------------------------------------- brands, topics, tags
create table if not exists public.aiv_brands (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  domain text not null,
  brand_name text not null,
  brand_variants jsonb not null default '[]',
  description text,
  industry text,
  country text not null default 'US',
  language text not null default 'en',
  known_competitors jsonb not null default '[]',        -- [{name, domain}]
  enabled_engines jsonb not null default '[]',
  active_prompts_limit int not null default 200,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists aiv_brands_client_idx on public.aiv_brands (client_id) where deleted_at is null;

create table if not exists public.aiv_topics (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, name)
);
create index if not exists aiv_topics_client_idx on public.aiv_topics (client_id);

create table if not exists public.aiv_tags (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, name)
);
create index if not exists aiv_tags_client_idx on public.aiv_tags (client_id);

-- ---------------------------------------------------------------- trackers
create table if not exists public.aiv_trackers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  name text,
  brand_variants jsonb not null default '[]',             -- first = main name
  country text not null default 'US',
  location text,                                          -- region, city or postal code where the engine supports it
  language text not null default 'en',
  engines jsonb not null default '[]',
  rerun_every_days int check (rerun_every_days is null or rerun_every_days between 1 and 90),  -- null = Once (manual)
  next_run_at timestamptz,
  last_run_at timestamptz,
  status text not null default 'active' check (status in ('active', 'paused')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists aiv_trackers_client_idx on public.aiv_trackers (client_id) where deleted_at is null;
create index if not exists aiv_trackers_brand_idx on public.aiv_trackers (brand_id);
create index if not exists aiv_trackers_due_idx on public.aiv_trackers (next_run_at) where deleted_at is null and status = 'active';

-- ---------------------------------------------------------------- prompt lists (Prompt research)
create table if not exists public.aiv_prompt_lists (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists aiv_prompt_lists_client_idx on public.aiv_prompt_lists (client_id) where deleted_at is null;

create table if not exists public.aiv_prompt_list_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  list_id uuid not null references public.aiv_prompt_lists(id) on delete cascade,
  text text not null,
  keyword text,
  intent text,
  cluster text,
  kind text check (kind is null or kind in ('core', 'edge')),
  sources jsonb not null default '[]',
  ai_volume int,
  ai_volume_trend jsonb,
  search_volume int,
  volume_checked_at timestamptz,
  gsc_clicks int,
  gsc_impressions int,
  gsc_position numeric(6,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (list_id, text)
);
create index if not exists aiv_prompt_list_items_list_idx on public.aiv_prompt_list_items (list_id);
create index if not exists aiv_prompt_list_items_client_idx on public.aiv_prompt_list_items (client_id);

-- ---------------------------------------------------------------- prompts
create table if not exists public.aiv_prompts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  tracker_id uuid not null references public.aiv_trackers(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  topic_id uuid references public.aiv_topics(id) on delete set null,
  list_item_id uuid references public.aiv_prompt_list_items(id) on delete set null,
  text text not null,
  keyword text,
  ai_volume int,
  search_volume int,
  volume_checked_at timestamptz,
  status text not null default 'active' check (status in ('active', 'paused')),
  source text not null default 'manual' check (source in ('manual', 'list', 'research', 'competitor', 'followup', 'gsc', 'bing', 'ga4', 'fanout')),
  source_competitor_id uuid,
  source_detail text,
  added_at timestamptz not null default now(),
  added_by uuid references auth.users(id) on delete set null,
  runs_count int not null default 0,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists aiv_prompts_tracker_text_uq on public.aiv_prompts (tracker_id, lower(text)) where deleted_at is null;
create index if not exists aiv_prompts_client_idx on public.aiv_prompts (client_id) where deleted_at is null;
create index if not exists aiv_prompts_tracker_idx on public.aiv_prompts (tracker_id);
create index if not exists aiv_prompts_brand_idx on public.aiv_prompts (brand_id);
create index if not exists aiv_prompts_topic_idx on public.aiv_prompts (topic_id);

create table if not exists public.aiv_prompt_tags (
  client_id uuid not null references public.clients(id) on delete cascade,
  prompt_id uuid not null references public.aiv_prompts(id) on delete cascade,
  tag_id uuid not null references public.aiv_tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (prompt_id, tag_id)
);
create index if not exists aiv_prompt_tags_tag_idx on public.aiv_prompt_tags (tag_id);
create index if not exists aiv_prompt_tags_client_idx on public.aiv_prompt_tags (client_id);

-- ---------------------------------------------------------------- snapshots and runs
create table if not exists public.aiv_snapshots (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  tracker_id uuid not null references public.aiv_trackers(id) on delete cascade,
  batch_id uuid not null default gen_random_uuid() unique,
  trigger text not null check (trigger in ('schedule', 'manual')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  answers int not null default 0,
  failed int not null default 0,
  total int not null default 0,
  estimate numeric(14,8),
  cost numeric(14,8) not null default 0,
  started_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists aiv_snapshots_tracker_idx on public.aiv_snapshots (tracker_id, started_at desc);
create index if not exists aiv_snapshots_client_idx on public.aiv_snapshots (client_id, started_at desc);

create table if not exists public.aiv_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  tracker_id uuid not null references public.aiv_trackers(id) on delete cascade,
  prompt_id uuid not null references public.aiv_prompts(id) on delete cascade,
  snapshot_id uuid references public.aiv_snapshots(id) on delete set null,
  engine text not null,
  model text,
  capture_mode text not null check (capture_mode in ('api', 'api_search', 'serp', 'app')),
  batch_id uuid not null,
  run_at timestamptz not null default now(),
  answer text,
  detected boolean not null default false,
  mention_count int not null default 0,
  position int,
  in_top3 boolean not null default false,
  owned_citation boolean not null default false,
  sentiment text check (sentiment is null or sentiment in ('positive', 'neutral', 'negative')),
  sentiment_keywords jsonb not null default '[]',
  searched boolean not null default false,
  cost numeric(14,8) not null default 0,
  error text,
  screenshot_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (prompt_id, engine, batch_id)                    -- idempotency key
);
create index if not exists aiv_runs_client_time_idx on public.aiv_runs (client_id, run_at desc);
create index if not exists aiv_runs_brand_time_idx on public.aiv_runs (brand_id, run_at desc);
create index if not exists aiv_runs_tracker_idx on public.aiv_runs (tracker_id, run_at desc);
create index if not exists aiv_runs_prompt_idx on public.aiv_runs (prompt_id, run_at desc);
create index if not exists aiv_runs_engine_idx on public.aiv_runs (brand_id, engine, run_at desc);
create index if not exists aiv_runs_snapshot_idx on public.aiv_runs (snapshot_id);
create index if not exists aiv_runs_batch_idx on public.aiv_runs (batch_id);

create table if not exists public.aiv_run_brands (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  brand_name text not null,
  domain text,
  position int not null,
  mention_count int not null default 1,
  is_own boolean not null default false,
  sentiment text check (sentiment is null or sentiment in ('positive', 'neutral', 'negative')),
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_brands_run_idx on public.aiv_run_brands (run_id);
create index if not exists aiv_run_brands_client_idx on public.aiv_run_brands (client_id);
create index if not exists aiv_run_brands_name_idx on public.aiv_run_brands (client_id, lower(brand_name));

create table if not exists public.aiv_run_citations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  url text not null,
  canonical_url text not null,
  domain text not null,
  title text,
  position int,
  is_owned boolean not null default false,
  near_brand_mention boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_citations_run_idx on public.aiv_run_citations (run_id);
create index if not exists aiv_run_citations_client_domain_idx on public.aiv_run_citations (client_id, domain);
create index if not exists aiv_run_citations_url_idx on public.aiv_run_citations (client_id, canonical_url);

create table if not exists public.aiv_run_fanouts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  query text not null,
  position int,
  probed_domain text,
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_fanouts_run_idx on public.aiv_run_fanouts (run_id);
create index if not exists aiv_run_fanouts_client_idx on public.aiv_run_fanouts (client_id, lower(query));

-- app capture only (In-app results); empty until an app capture source is connected
create table if not exists public.aiv_run_forms (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  question text not null,
  options jsonb not null default '[]',
  preselected text,
  followup_prompt text,
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_forms_run_idx on public.aiv_run_forms (run_id);
create index if not exists aiv_run_forms_client_idx on public.aiv_run_forms (client_id);

create table if not exists public.aiv_run_shopping (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  kind text not null check (kind in ('item', 'ad')),
  title text,
  merchant_domain text,
  price text,
  position int,
  rendered boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_shopping_run_idx on public.aiv_run_shopping (run_id);
create index if not exists aiv_run_shopping_client_idx on public.aiv_run_shopping (client_id);

create table if not exists public.aiv_run_places (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_runs(id) on delete cascade,
  place_name text not null,
  position int,
  rating numeric(3,2),
  reviews int,
  phone text,
  hours text,
  lat double precision,
  lng double precision,
  is_own boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists aiv_run_places_run_idx on public.aiv_run_places (run_id);
create index if not exists aiv_run_places_client_idx on public.aiv_run_places (client_id);

-- ---------------------------------------------------------------- competitors and cited pages
create table if not exists public.aiv_competitors (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  domain text,
  name text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  appearance_count int not null default 0,
  is_confirmed boolean not null default false,
  confidence numeric(4,3),
  is_ignored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists aiv_competitors_brand_name_uq on public.aiv_competitors (brand_id, lower(name));
create index if not exists aiv_competitors_client_idx on public.aiv_competitors (client_id);

create table if not exists public.aiv_citation_pages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  url text not null,
  title text,
  meta_description text,
  mentions_brand boolean,
  links_brand boolean,
  http_status int,
  category text check (category is null or category in ('owned', 'competitor', 'editorial', 'ugc', 'directory', 'review_site', 'video', 'reference')),
  page_type text,
  brands_named jsonb not null default '[]',
  fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, url)
);
create index if not exists aiv_citation_pages_client_idx on public.aiv_citation_pages (client_id);

-- ---------------------------------------------------------------- usage, rates, settings
create table if not exists public.aiv_usage (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid references public.aiv_brands(id) on delete set null,
  provider text not null,
  model text,
  engine text,
  purpose text not null,                                   -- answer | extract | sentiment | serp | research | plan | page_fetch | ...
  run_id uuid references public.aiv_runs(id) on delete set null,
  job_id uuid,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  tokens_cached int not null default 0,
  cost numeric(14,8) not null default 0,
  pricing_mode text not null check (pricing_mode in ('vendor', 'split', 'blended', 'flat', 'unpriced')),
  created_at timestamptz not null default now()
);
create index if not exists aiv_usage_client_time_idx on public.aiv_usage (client_id, created_at desc);
create index if not exists aiv_usage_engine_idx on public.aiv_usage (client_id, engine, created_at desc);
create index if not exists aiv_usage_unpriced_idx on public.aiv_usage (model) where pricing_mode = 'unpriced';

create table if not exists public.aiv_rates (
  model text primary key,
  provider text not null,
  input_per_1k numeric(14,8),
  output_per_1k numeric(14,8),
  cached_per_1k numeric(14,8),
  request_fee numeric(14,8),
  source text not null default 'config',
  synced_at timestamptz not null default now()
);

create table if not exists public.aiv_settings (
  client_id uuid primary key references public.clients(id) on delete cascade,
  monthly_budget numeric(14,2),                            -- US dollars; null = no budget set
  budget_warned_month date,                                -- the month the 80% warning was sent
  engine_weights jsonb,                                    -- null = the defaults in config
  paused boolean not null default false,                   -- stop all claiming for this client
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- admin switches for every client: an engine off for everyone, all claiming off, one job kind off
create table if not exists public.aiv_switches (
  key text primary key,                                    -- 'engine:<key>' | 'claiming' | 'kind:<kind>'
  enabled boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- job queue (section 6A)
create table if not exists public.aiv_jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid references public.aiv_brands(id) on delete cascade,
  kind text not null check (kind in ('tracker_answer', 'extract', 'serp_post', 'serp_collect', 'page_fetch', 'page_scan', 'page_plan',
    'research_source', 'reputation_step', 'traffic_import', 'bot_import', 'recommendations', 'market_mentions')),
  payload jsonb not null default '{}',
  tracker_id uuid references public.aiv_trackers(id) on delete cascade,
  snapshot_id uuid references public.aiv_snapshots(id) on delete cascade,
  engine text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'dead')),
  attempts int not null default 0,
  max_attempts int not null default 3,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  timeout_seconds int not null default 150,
  last_error text,
  idempotency_key text not null unique,
  cost numeric(14,8) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists aiv_jobs_due_idx on public.aiv_jobs (status, run_after);
create index if not exists aiv_jobs_snapshot_idx on public.aiv_jobs (snapshot_id);
create index if not exists aiv_jobs_client_idx on public.aiv_jobs (client_id, created_at desc);
create index if not exists aiv_jobs_running_idx on public.aiv_jobs (locked_at) where status = 'running';

-- Claim the next due jobs. Two workers never take the same job (for update skip locked). Respects the admin switches,
-- the per-client pause and a per-engine in-flight limit, so one provider's rate limit never stalls the others.
create or replace function public.aiv_claim_jobs(p_worker text, p_limit int default 8, p_kind text default null, p_engine text default null, p_engine_cap int default 4)
returns setof public.aiv_jobs
language sql volatile security definer set search_path = public as $$
  with inflight as (
    select engine, count(*)::int as n from public.aiv_jobs where status = 'running' and engine is not null group by engine
  ),
  candidates as (
    select j.id, j.engine, row_number() over (partition by j.engine order by j.run_after, j.created_at) as rn
    from public.aiv_jobs j
    where j.status = 'queued' and j.run_after <= now()
      and not exists (select 1 from public.aiv_switches s where s.key = 'claiming' and not s.enabled)
      and (p_kind is null or j.kind = p_kind)
      and (p_engine is null or j.engine = p_engine)
      and not exists (select 1 from public.aiv_switches s where s.key = 'kind:' || j.kind and not s.enabled)
      and not exists (select 1 from public.aiv_switches s where j.engine is not null and s.key = 'engine:' || j.engine and not s.enabled)
      and not exists (select 1 from public.aiv_settings st where st.client_id = j.client_id and st.paused)
  ),
  allowed as (
    select c.id from candidates c left join inflight f on f.engine = c.engine
    where c.engine is null or c.rn + coalesce(f.n, 0) <= p_engine_cap
    order by c.rn
    limit greatest(p_limit, 1)
  ),
  picked as (
    select j.id from public.aiv_jobs j
    where j.id in (select id from allowed) and j.status = 'queued'
    for update of j skip locked
  )
  update public.aiv_jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1, updated_at = now()
    from picked
   where j.id = picked.id
  returning j.*;
$$;
revoke all on function public.aiv_claim_jobs(text, int, text, text, int) from public, anon, authenticated;
grant execute on function public.aiv_claim_jobs(text, int, text, text, int) to service_role;

-- Put jobs that have been running past their timeout plus a margin back in the queue (a cut-off function is harmless).
create or replace function public.aiv_requeue_stuck(p_margin_seconds int default 300)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.aiv_jobs
     set status = case when attempts >= max_attempts then 'dead' else 'queued' end,
         last_error = coalesce(last_error, '') || case when last_error is null then '' else ' | ' end || 'timed out while running',
         locked_at = null, locked_by = null, run_after = now(), updated_at = now(),
         finished_at = case when attempts >= max_attempts then now() else null end
   where status = 'running' and locked_at < now() - make_interval(secs => timeout_seconds + p_margin_seconds);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.aiv_requeue_stuck(int) from public, anon, authenticated;
grant execute on function public.aiv_requeue_stuck(int) to service_role;

-- Progress of a snapshot: its jobs by status (what the operations bar shows while a run is in flight).
create or replace function public.aiv_snapshot_progress(p_snapshot uuid)
returns table (queued int, running int, done int, failed int, dead int, total int)
language sql stable security invoker set search_path = public as $$
  select count(*) filter (where status = 'queued')::int, count(*) filter (where status = 'running')::int,
         count(*) filter (where status = 'done')::int, count(*) filter (where status = 'failed')::int,
         count(*) filter (where status = 'dead')::int, count(*)::int
  from public.aiv_jobs where snapshot_id = p_snapshot and kind in ('tracker_answer', 'serp_post', 'serp_collect');
$$;
grant execute on function public.aiv_snapshot_progress(uuid) to authenticated, service_role;

-- Dollars spent by a client in the current calendar month (UTC).
create or replace function public.aiv_month_spend(p_client uuid)
returns numeric language sql stable security invoker set search_path = public as $$
  select coalesce(sum(cost), 0) from public.aiv_usage
  where client_id = p_client and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;
grant execute on function public.aiv_month_spend(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- updated_at triggers and row level security
do $$
declare t text;
begin
  foreach t in array array['aiv_brands', 'aiv_topics', 'aiv_tags', 'aiv_trackers', 'aiv_prompt_lists', 'aiv_prompt_list_items', 'aiv_prompts',
    'aiv_snapshots', 'aiv_runs', 'aiv_competitors', 'aiv_citation_pages', 'aiv_settings', 'aiv_jobs'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
  end loop;

  foreach t in array array['aiv_brands', 'aiv_topics', 'aiv_tags', 'aiv_trackers', 'aiv_prompt_lists', 'aiv_prompt_list_items', 'aiv_prompts',
    'aiv_prompt_tags', 'aiv_snapshots', 'aiv_runs', 'aiv_run_brands', 'aiv_run_citations', 'aiv_run_fanouts', 'aiv_run_forms', 'aiv_run_shopping',
    'aiv_run_places', 'aiv_competitors', 'aiv_citation_pages', 'aiv_usage', 'aiv_settings', 'aiv_jobs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id in (select public.my_client_ids()))', t || '_select', t);
  end loop;

  -- shared, no client data: rates and switches are readable by any signed-in user, written only by the server
  foreach t in array array['aiv_rates', 'aiv_switches'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
  end loop;
end $$;
