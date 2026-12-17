-- GMB Rank Tracker: a per-organization switch, set by platform administrators only, that lets the organization's owners
-- and admins change the date and time of a run (for example of snapshots imported from SEO Utils). Off by default.
alter table public.organizations add column if not exists allow_run_dates boolean not null default false;
-- imported snapshots are found again by their file key, so the same file is never imported twice into a scan
create index if not exists rt_runs_import_key_idx on public.rt_runs (scan_id, ((config->>'import_key'))) where config ? 'import_key';
