-- Business Profile page speed: the "Local rankings (geogrid)" section needs every stored Local Brand Manager scan of
-- the chosen locations (for the history list, without the per-point ranks) and the ranks of the latest scan of each
-- search term (the grids that are drawn). This returns both in one call instead of two reads one after the other.
-- Runs as the caller, so row-level security on gbp_geogrids applies as it does to the page's own reads. Read-only.

create or replace function public.get_lbm_geogrids(p_resource_ids uuid[])
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    -- newest first, at most 5,000, without ranks (same as the page's list read)
    'grids', coalesce((
      select jsonb_agg(to_jsonb(g) order by g.scanned_at desc nulls first)
      from (
        select id, search_term, scanned_at, state, agr, atgr, solv, grid_size, point_distance, distance_measure, image_url, public_url
        from public.gbp_geogrids
        where resource_id = any (p_resource_ids)
        order by scanned_at desc nulls first
        limit 5000
      ) g), '[]'::jsonb),
    -- id -> ranks of the latest scan of each search term that didn't fail
    'ranks', coalesce((
      select jsonb_object_agg(l.id, l.ranks)
      from (
        select distinct on (search_term) id, ranks
        from public.gbp_geogrids
        where resource_id = any (p_resource_ids) and state is distinct from 'error'
        order by search_term, scanned_at desc nulls first
      ) l), '{}'::jsonb)
  );
$$;

revoke all on function public.get_lbm_geogrids(uuid[]) from public, anon;
grant execute on function public.get_lbm_geogrids(uuid[]) to authenticated, service_role;
