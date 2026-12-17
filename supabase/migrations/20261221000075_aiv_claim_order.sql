-- AI Visibility: runs finish in the order they started, and Google's answers run 6 at a time.
-- 1. Jobs are claimed oldest run first (created_at before run_after). Before, a retried answer waited behind every fresh job
--    of every later run, so a finished-looking run sat at 309 of 318 until the next run's answers were done.
-- 2. Google AI Overview and AI Mode (DataForSEO, slow but not rate limited at this size) may run 6 at a time;
--    the model engines keep the limit the caller passes (4 by default). Safe to run twice.
create or replace function public.aiv_claim_jobs(p_worker text, p_limit integer default 8, p_kind text default null, p_engine text default null, p_engine_cap integer default 4)
returns setof public.aiv_jobs
language sql
security definer
set search_path to 'public'
as $function$
  with inflight as (
    select engine, count(*)::int as n from public.aiv_jobs where status = 'running' and engine is not null group by engine
  ),
  candidates as (
    select j.id, j.engine, j.created_at, j.run_after,
           row_number() over (partition by j.engine order by j.created_at, j.run_after) as rn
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
    where c.engine is null
       or c.rn + coalesce(f.n, 0) <= case when c.engine in ('aio', 'aim') then greatest(p_engine_cap, 6) else p_engine_cap end
    order by c.created_at, c.run_after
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
$function$;

revoke all on function public.aiv_claim_jobs(text, integer, text, text, integer) from public, anon, authenticated;
grant execute on function public.aiv_claim_jobs(text, integer, text, text, integer) to service_role;

-- answers of Google AI Overview and AI Mode still waiting get the 5 tries new ones get
update public.aiv_jobs set max_attempts = 5 where engine in ('aio', 'aim') and status in ('queued', 'running') and max_attempts < 5;
