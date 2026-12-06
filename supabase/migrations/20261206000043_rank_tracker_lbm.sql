-- GMB Rank Tracker: scans imported from Local Brand Manager (read-only copies of LBM geogrid configs and their geogrids).
--   rt_scans.source       'dfs' = our own scans (DataForSEO searches), 'lbm' = imported from Local Brand Manager
--   rt_scans.external_id  the LBM geogrid config id; rt_scans.synced_at  when it was last imported
--   rt_results.external_id the LBM geogrid id, so a sync never imports the same geogrid twice
-- Imported scans never run our paid searches: they have no next_run_at and runs are refused for them.

alter table public.rt_scans add column if not exists source text not null default 'dfs';
alter table public.rt_scans add column if not exists external_id text;
alter table public.rt_scans add column if not exists synced_at timestamptz;
do $$ begin
  alter table public.rt_scans add constraint rt_scans_source_check check (source in ('dfs', 'lbm'));
exception when duplicate_object then null; end $$;
create unique index if not exists rt_scans_external_unique on public.rt_scans (client_id, source, external_id) where external_id is not null;

alter table public.rt_results add column if not exists external_id text;
create unique index if not exists rt_results_external_unique on public.rt_results (client_id, external_id) where external_id is not null;
