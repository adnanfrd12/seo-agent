-- AI Visibility: competitive plan status, competitor page reading and scans, the wider prompt database,
-- AI bot visits from Cloudflare, and the weekly deep reputation run. Adds tables and columns only; changes no existing data.
-- Safe to run twice.

-- ---------------------------------------------------------------- game plan status (Competitive research, section 6)
create table if not exists public.aiv_plan_actions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  competitor text not null,                    -- lower-cased competitor name the action belongs to
  action_key text not null,                    -- the rule id, e.g. create-<topic>, improve-<topic>, mentioned
  type text not null,
  title text not null,
  status text not null default 'suggested' check (status in ('suggested', 'planned', 'in_progress', 'done', 'dismissed')),
  target_prompt_ids jsonb not null default '[]',
  done_at timestamptz,
  baseline jsonb,                              -- {you, them, prompts, runs, at}: share of answers naming each on the action's prompts when marked done
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, competitor, action_key)
);
create index if not exists aiv_plan_actions_client_idx on public.aiv_plan_actions (client_id);

-- ---------------------------------------------------------------- page reading and page scan (sources 2 and 3)
alter table public.aiv_citation_pages add column if not exists word_count int;
alter table public.aiv_citation_pages add column if not exists headings jsonb;
alter table public.aiv_citation_pages add column if not exists last_modified timestamptz;
alter table public.aiv_citation_pages add column if not exists answer_early boolean;
alter table public.aiv_citation_pages add column if not exists has_table boolean;
alter table public.aiv_citation_pages add column if not exists has_list boolean;
alter table public.aiv_citation_pages add column if not exists figures int;
alter table public.aiv_citation_pages add column if not exists schema_types jsonb;
alter table public.aiv_citation_pages add column if not exists fetch_error text;
alter table public.aiv_citation_pages add column if not exists scanned_at timestamptz;
alter table public.aiv_citation_pages add column if not exists scan_cost numeric(14,8) not null default 0;

-- ---------------------------------------------------------------- wider prompt database (DataForSEO LLM Mentions)
create table if not exists public.aiv_market_mentions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  competitor_domain text not null,
  platform text not null,                      -- chat_gpt | google
  question text not null,
  ai_search_volume int,
  monthly_searches int,
  cited boolean not null default true,         -- false: the engine retrieved the page but did not cite it
  sources jsonb not null default '[]',
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (brand_id, competitor_domain, platform, question)
);
create index if not exists aiv_market_mentions_client_idx on public.aiv_market_mentions (client_id);

-- ---------------------------------------------------------------- AI bot visits (Cloudflare)
create table if not exists public.aiv_bot_visits (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  day date not null,
  bot text not null,
  category text not null check (category in ('live', 'search', 'training')),
  path text not null,
  status int not null,
  requests int not null default 0,
  created_at timestamptz not null default now(),
  unique (client_id, day, bot, path, status)
);
create index if not exists aiv_bot_visits_client_day_idx on public.aiv_bot_visits (client_id, day desc);

-- ---------------------------------------------------------------- deep reputation run (section 10)
create table if not exists public.aiv_reputation_runs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  brand_id uuid not null references public.aiv_brands(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  stage text not null default 'topics',
  trigger text not null default 'manual',
  fingerprint text,
  topics jsonb not null default '[]',          -- [{pillar, topic, why}] x 24
  engines jsonb not null default '[]',
  judge_model text,
  overall numeric,
  pillars jsonb,                               -- [{pillar, score, topics, note}]
  summary jsonb,                               -- three bullets
  explanation text,
  awareness numeric,
  low_data boolean not null default false,
  cost numeric(14,8) not null default 0,
  error text,
  started_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists aiv_reputation_runs_brand_idx on public.aiv_reputation_runs (brand_id, started_at desc);
-- one live run per brand
create unique index if not exists aiv_reputation_runs_live_idx on public.aiv_reputation_runs (brand_id) where status = 'running';

create table if not exists public.aiv_reputation_cells (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  run_id uuid not null references public.aiv_reputation_runs(id) on delete cascade,
  pillar text not null,
  topic text not null,
  engine text not null,
  answer text,
  has_data boolean not null default false,
  score numeric,                               -- -10 .. +10
  sentiment text check (sentiment is null or sentiment in ('positive', 'neutral', 'negative')),
  rationale text,
  template_hash text,
  cost numeric(14,8) not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, topic, engine)
);
create index if not exists aiv_reputation_cells_run_idx on public.aiv_reputation_cells (run_id);

-- ---------------------------------------------------------------- triggers and row level security (same rules as the core tables)
do $$
declare t text;
begin
  foreach t in array array['aiv_plan_actions', 'aiv_reputation_runs', 'aiv_reputation_cells'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_updated_at', t);
  end loop;

  foreach t in array array['aiv_plan_actions', 'aiv_market_mentions', 'aiv_bot_visits', 'aiv_reputation_runs', 'aiv_reputation_cells'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id in (select public.my_client_ids()))', t || '_select', t);
  end loop;
end $$;

-- the deep reputation watchdog: a run with no activity for 180 minutes is marked failed with its stage
create or replace function public.aiv_reputation_watchdog()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.aiv_reputation_runs
     set status = 'failed', error = coalesce(error, 'No activity for 180 minutes at stage ' || stage), finished_at = now()
   where status = 'running' and last_activity_at < now() - interval '180 minutes';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.aiv_reputation_watchdog() from public, anon, authenticated;
grant execute on function public.aiv_reputation_watchdog() to service_role;
