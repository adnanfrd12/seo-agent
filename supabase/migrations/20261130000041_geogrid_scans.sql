-- Geo-Grid Scans tab: Google Maps rank scans (one Maps search per grid point via DataForSEO) with full history,
-- for the scan gallery, comparisons, the rank delta matrix and the AGR trend; plus the keywords re-scanned
-- automatically each month. Local Brand Manager scans stay in gbp_geogrids and are shown beside these.
-- Written by the server (service role); client members read.
create table if not exists public.geogrid_scans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword text not null,
  business_name text not null,                       -- the business whose rank is shown (the client, or a competitor)
  business_cid text,                                 -- its Google Maps CID, when known
  is_self boolean not null default true,             -- the client's own Business Profile
  grid_size smallint not null check (grid_size between 3 and 15),
  radius_miles numeric(6, 2) not null,               -- centre to the outer row / column
  center_lat double precision not null,
  center_lng double precision not null,
  ranks jsonb not null default '[]',                 -- rank per point, row by row from the north-west ([[3, null, ...], ...]); null = not in the top 20
  points jsonb not null default '[]',                -- [{row, col, lat, lng, rank, top: [{title, cid, rank}] (up to 20)}]
  agr numeric(6, 2),                                 -- average rank where the business appears
  atgr numeric(6, 2),                                -- average rank over all points (not found = 21)
  solv numeric(6, 2),                                -- share of local voice: % of points in the top 3
  sov numeric(6, 2),                                 -- share of voice: weighted visibility, % (rank 1 = 100 ... 20 = 5, not found = 0)
  found smallint not null default 0,
  searched smallint not null default 0,
  cost numeric(10, 5) not null default 0,
  tag text,                                          -- optional label ("Before GBP posts", "Monthly")
  source text not null default 'manual' check (source in ('manual', 'monthly')),
  created_by uuid references auth.users(id) on delete set null,
  scanned_at timestamptz not null default now()
);
create index if not exists geogrid_scans_client_idx on public.geogrid_scans (client_id, scanned_at desc);
create index if not exists geogrid_scans_keyword_idx on public.geogrid_scans (client_id, lower(keyword), scanned_at desc);

alter table public.geogrid_scans enable row level security;
revoke all on public.geogrid_scans from anon;
revoke insert, update, delete, truncate on public.geogrid_scans from authenticated;
grant select on public.geogrid_scans to authenticated;
drop policy if exists geogrid_scans_select on public.geogrid_scans;
create policy geogrid_scans_select on public.geogrid_scans for select to authenticated using (public.is_client_member(client_id));

-- keywords re-scanned automatically once a month (same size and radius each time, so the scans compare point by point)
create table if not exists public.geogrid_schedules (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword text not null,
  grid_size smallint not null check (grid_size between 3 and 15),
  radius_miles numeric(6, 2) not null,
  active boolean not null default true,
  last_run_at timestamptz,
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, keyword)
);
create index if not exists geogrid_schedules_due_idx on public.geogrid_schedules (active, last_run_at);

alter table public.geogrid_schedules enable row level security;
revoke all on public.geogrid_schedules from anon;
revoke insert, update, delete, truncate on public.geogrid_schedules from authenticated;
grant select on public.geogrid_schedules to authenticated;
drop policy if exists geogrid_schedules_select on public.geogrid_schedules;
create policy geogrid_schedules_select on public.geogrid_schedules for select to authenticated using (public.is_client_member(client_id));
