-- GMB Rank Tracker: every grid point answers or shows an error, and one keyword's run can be deleted (with undo).
--
--   rt_tasks   + error_code (DataForSEO status code of the last failure), next_at (retry not before), check_url
--                (DataForSEO's link to the same search on Google), matched_by (cid | place_id | name), rank_absolute
--   rt_results + deleted_at: a soft-deleted run of one keyword is hidden everywhere; Undo clears it
--   rt_scans   zoom default 14 (new scans): Local Finder and Maps are searched at the same zoom on every run
--
-- Writes still go through the server (service role); signed-in users keep read-only access through RLS.

alter table public.rt_tasks add column if not exists error_code integer;
alter table public.rt_tasks add column if not exists next_at timestamptz;
alter table public.rt_tasks add column if not exists check_url text;
alter table public.rt_tasks add column if not exists matched_by text check (matched_by in ('cid', 'place_id', 'name'));
alter table public.rt_tasks add column if not exists rank_absolute smallint;
create index if not exists rt_tasks_retry_idx on public.rt_tasks (run_id, next_at) where status = 'pending';

alter table public.rt_results add column if not exists deleted_at timestamptz;
create index if not exists rt_results_live_idx on public.rt_results (scan_id, keyword_id, list, created_at desc) where deleted_at is null;

alter table public.rt_scans alter column zoom set default 14;
