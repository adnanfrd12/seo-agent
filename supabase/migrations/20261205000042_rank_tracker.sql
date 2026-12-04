-- Google Business Rank Tracker: our own geo-grid rank tracking (DataForSEO SERP tasks, one search per grid point,
-- keyword and result list), separate from the Geo-Grid Scans tab (geogrid_scans) and from Local Brand Manager data.
--   rt_groups          groups of scans on the list page
--   rt_scans           a scan configuration: business, grid, keywords' settings, schedule (versioned by config_version)
--   rt_keywords        the scan's keywords; tracking = false pauses a keyword (its history stays)
--   rt_runs            one execution, with a snapshot of the configuration it used (history is never rewritten)
--   rt_tasks           one DataForSEO search: run x keyword x list x grid point, with the rank and the top 20 found
--   rt_results         per run, keyword and list: the rank at every point and the calculated metrics
--   rt_report_configs  saved progressive reports (range, keywords, the run chosen for each period)
-- Written by the server (service role) only; members of the client read.

create table if not exists public.rt_groups (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (client_id, name)
);

create table if not exists public.rt_scans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  group_id uuid references public.rt_groups(id) on delete set null,
  name text not null check (char_length(name) between 1 and 160),
  business jsonb not null default '{}',              -- {name, address, place_id, cid, category, maps_url, phone, website, rating, reviews}
  center_lat double precision not null,
  center_lng double precision not null,
  shape text not null default 'square' check (shape in ('square', 'circle', 'area')),
  grid_size smallint not null check (grid_size between 3 and 21),
  unit text not null default 'mi' check (unit in ('m', 'km', 'mi')),
  mode text not null default 'radius' check (mode in ('radius', 'spacing')),
  radius_m numeric(10, 2) not null,                  -- centre to the outer edge of the grid
  spacing_m numeric(10, 2) not null,                 -- between two neighbouring points
  polygon jsonb,                                     -- [[lat, lng], ...] for shape = 'area'
  points jsonb not null default '[]',                -- [{lat, lng, on, row, col, custom}]
  lists text[] not null default '{maps}',            -- maps | pack | finder
  language_code text not null default 'en',
  location_code integer,
  device text not null default 'desktop' check (device in ('desktop', 'mobile')),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  zoom smallint not null default 13 check (zoom between 4 and 18),
  schedule jsonb not null default '{"freq": "once"}', -- {freq, time, days, dom, every, start, timezone, enabled}
  next_run_at timestamptz,
  tags text[] not null default '{}',
  config_version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rt_scans_client_idx on public.rt_scans (client_id, created_at desc);
create index if not exists rt_scans_due_idx on public.rt_scans (next_run_at) where next_run_at is not null;

create table if not exists public.rt_keywords (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.rt_scans(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword text not null check (char_length(keyword) between 1 and 200),
  tags text[] not null default '{}',
  tracking boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists rt_keywords_unique on public.rt_keywords (scan_id, lower(keyword));
create index if not exists rt_keywords_scan_idx on public.rt_keywords (scan_id);

create table if not exists public.rt_runs (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.rt_scans(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'complete', 'partial', 'failed', 'cancelled')),
  trigger text not null default 'manual' check (trigger in ('manual', 'schedule')),
  config jsonb not null,                             -- the scan configuration used (points, centre, size, distances, lists, business)
  config_version integer not null default 1,
  total integer not null default 0,
  done integer not null default 0,
  failed integer not null default 0,
  est_cost numeric(10, 5) not null default 0,
  cost numeric(10, 5) not null default 0,
  error text,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists rt_runs_scan_idx on public.rt_runs (scan_id, created_at desc);
create index if not exists rt_runs_active_idx on public.rt_runs (status) where status in ('queued', 'running');
-- no overlapping runs of one scan
create unique index if not exists rt_runs_one_active on public.rt_runs (scan_id) where status in ('queued', 'running');

create table if not exists public.rt_tasks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.rt_runs(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword_id uuid not null references public.rt_keywords(id) on delete cascade,
  keyword text not null,
  list text not null check (list in ('maps', 'pack', 'finder')),
  point_idx smallint not null,
  lat double precision not null,
  lng double precision not null,
  status text not null default 'pending' check (status in ('pending', 'posted', 'done', 'failed')),
  dfs_id text,
  attempts smallint not null default 0,
  cost numeric(10, 6) not null default 0,
  rank smallint,                                     -- the business's position (organic listings only), null = not in the results
  top jsonb,                                         -- [{title, cid, place_id, rank, address, rating, reviews, category, phone, hours, lat, lng, domain}]
  error text,
  updated_at timestamptz not null default now(),
  unique (run_id, keyword_id, list, point_idx)       -- one paid search per point, however often a run is advanced
);
create index if not exists rt_tasks_run_status_idx on public.rt_tasks (run_id, status);
create index if not exists rt_tasks_dfs_idx on public.rt_tasks (dfs_id) where dfs_id is not null;

create table if not exists public.rt_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.rt_runs(id) on delete cascade,
  scan_id uuid not null references public.rt_scans(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword_id uuid references public.rt_keywords(id) on delete set null,
  keyword text not null,
  list text not null check (list in ('maps', 'pack', 'finder')),
  ranks jsonb not null default '[]',                 -- rank per point of the run's config (null = not found, -1 = search failed)
  agr numeric(6, 2),
  atgr numeric(6, 2),
  solv numeric(6, 2),
  sov numeric(6, 2),
  found smallint not null default 0,
  searched smallint not null default 0,
  top3 smallint not null default 0,
  top10 smallint not null default 0,
  top20 smallint not null default 0,
  created_at timestamptz not null default now(),
  unique (run_id, keyword_id, list)
);
create index if not exists rt_results_scan_idx on public.rt_results (scan_id, keyword_id, list, created_at desc);

create table if not exists public.rt_report_configs (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.rt_scans(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null default 'Progressive report',
  config jsonb not null default '{}',                -- {from, to, period, anchorDay, list, keywordIds, picks: {period: runId}, labels: {period: text}}
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rt_report_configs_scan_idx on public.rt_report_configs (scan_id);

do $$
declare t text;
begin
  foreach t in array array['rt_groups', 'rt_scans', 'rt_keywords', 'rt_runs', 'rt_tasks', 'rt_results', 'rt_report_configs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_client_member(client_id))', t || '_select', t);
  end loop;
end $$;
