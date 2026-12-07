-- Faster row-level security.
--
-- Every client-data policy used `public.is_client_member(client_id)`. That function runs once PER ROW, so a page
-- reading a client's ~30,000 Search Console rows ran it 30,000 times per scan (get_gsc_summary: 4.7 s for a signed-in
-- user, 0.27 s without RLS). This migration adds `public.my_client_ids(roles)`, which returns the clients the
-- signed-in user can reach, and rewrites those policies to `client_id in (select public.my_client_ids(...))`.
-- Postgres runs that sub-select once per query and checks each row against the result (a hash lookup).
--
-- Who can see what does not change: my_client_ids() applies exactly the rules of is_client_member()
-- (organization owners/admins see every client of their organization; others see the clients they are members of,
-- unless deactivated in that organization). is_client_member() itself is kept for other callers.
-- Safe to run more than once.

create or replace function public.my_client_ids(p_roles text[] default null)
returns setof uuid language sql stable security definer set search_path = public as $$
  select c.id
  from public.clients c
  join public.organization_members om on om.organization_id = c.organization_id
  where om.user_id = (select auth.uid()) and om.status = 'active' and om.role in ('owner', 'admin')
    and (p_roles is null or om.role = any (p_roles))
  union
  select m.client_id
  from public.client_members m
  join public.clients c on c.id = m.client_id
  where m.user_id = (select auth.uid())
    and (p_roles is null or m.role = any (p_roles))
    and not exists (
      select 1 from public.organization_members om
      where om.organization_id = c.organization_id and om.user_id = m.user_id and om.status = 'deactivated');
$$;
revoke all on function public.my_client_ids(text[]) from public;
grant execute on function public.my_client_ids(text[]) to authenticated, service_role;

-- Rewrite every policy whose condition calls is_client_member(client_id[, roles]).
do $$
declare
  p record;
  v_using text;
  v_check text;
  v_sql text;
  n int := 0;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') ~ 'is_client_member\(client_id' or coalesce(with_check, '') ~ 'is_client_member\(client_id')
  loop
    v_using := p.qual;
    v_check := p.with_check;
    -- with roles: is_client_member(client_id, ARRAY['owner'::text, 'admin'::text])
    v_using := regexp_replace(v_using, '(public\.)?is_client_member\(client_id, (ARRAY\[[^\]]*\])\)', '(client_id IN (SELECT public.my_client_ids(\2)))', 'g');
    v_check := regexp_replace(v_check, '(public\.)?is_client_member\(client_id, (ARRAY\[[^\]]*\])\)', '(client_id IN (SELECT public.my_client_ids(\2)))', 'g');
    -- without roles: is_client_member(client_id)
    v_using := regexp_replace(v_using, '(public\.)?is_client_member\(client_id\)', '(client_id IN (SELECT public.my_client_ids()))', 'g');
    v_check := regexp_replace(v_check, '(public\.)?is_client_member\(client_id\)', '(client_id IN (SELECT public.my_client_ids()))', 'g');

    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    n := n + 1;
  end loop;
  raise notice 'rls_speed: % policies now use my_client_ids()', n;
end $$;
