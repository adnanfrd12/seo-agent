-- Organic Rank Tracker: the imported-searches view matched each tracked keyword to Search Console rows through
-- lower(regexp_replace(btrim(query), '\s+', ' ', 'g')) = keyword. With no index on that expression the database read every
-- row of the property (109,000 rows for one site) for every keyword, so ort_import_rows hit the statement timeout and the
-- tracker page took 20+ seconds with the Search Console columns empty. These indexes hold the same expression, so the
-- join looks each keyword up directly and the view and the three functions on it stay unchanged.
create index if not exists gsc_query_norm_idx
  on public.gsc_query_metrics (resource_id, (lower(regexp_replace(btrim(query), '\s+', ' ', 'g'))));
create index if not exists bing_query_norm_idx
  on public.bing_query_metrics (resource_id, (lower(regexp_replace(btrim(query), '\s+', ' ', 'g'))));
analyze public.gsc_query_metrics;
analyze public.bing_query_metrics;
