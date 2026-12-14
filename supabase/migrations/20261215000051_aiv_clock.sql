-- The clock for background work (docs/ai-visibility/OPERATIONS.md).
-- The Vercel project is on the Hobby plan, which only allows daily cron jobs, so the frequent calls run from
-- Supabase Cron (pg_cron) with pg_net instead:
--   * every minute:     the AI Visibility tick   POST {app_url}/api/cron/aiv
--   * every 5 minutes:  the rank tracker sweep    POST {app_url}/api/cron/rank-tracker?sweep=1
-- The site address and the cron secret are read at call time from Supabase Vault (names 'app_url' and
-- 'cron_secret'), never stored in this file. Until both secrets exist, the calls do nothing.
-- Safe to run more than once.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.call_app_cron(p_path text)
returns void language plpgsql security definer set search_path = public, extensions, vault as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1;
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || p_path,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end $$;
revoke all on function public.call_app_cron(text) from public, anon, authenticated;

-- scheduling by name replaces an existing job of the same name, so this never schedules twice
select cron.schedule('aiv-tick', '* * * * *', $$select public.call_app_cron('/api/cron/aiv')$$);
select cron.schedule('rank-tracker-sweep', '*/5 * * * *', $$select public.call_app_cron('/api/cron/rank-tracker?sweep=1')$$);
