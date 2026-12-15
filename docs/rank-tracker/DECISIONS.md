# Decisions

1. Table prefix `ort_` instead of `rt_`. The repo already has `rt_scans`, `rt_keywords`, `rt_runs`, `rt_results`, `rt_tasks`, `rt_groups`, `rt_report_configs` for the GMB geogrid scanner, which the brief says to leave alone. Same names would collide.
2. Route `/organic-rank-tracker`; the existing `/rank-tracker` stays as it is.
3. "Project" in the brief is `clients` here; `client_id` on every table.
4. Job engine: reuse `aiv_jobs` (widen the kind check with `ort_*` kinds) and the aiv worker, instead of a second queue. Brief section 1A allows mapping 6A onto an existing job system.
5. Cost ledger and budget: reuse `aiv_usage` and `aiv_settings.monthly_budget`.
6. Imports: SQL views over `gsc_query_metrics` and `bing_query_metrics` (brief 4A: do not copy data that is already stored). Bing rows are weekly.
7. The brief and reference were not on disk; both were recovered from the artifact preview (the brief is embedded in its "Build prompt" tab) and saved here. The older BRIEF.md in Downloads is the AI visibility brief, not this one.

## Provider facts
(to be filled in stage D with the date each documentation page was read)

## Stage C notes
8. Tracker links its imports by `gsc_resource_id` / `bing_resource_id` (integration_resources rows) as well as the display text `gsc_property` / `bing_site`, because the stored query data is keyed by resource.
9. `ort_import_daily` is a security-invoker view: Search Console rows are summed over device and country per day, position = sum(position_x_impressions) / sum(impressions). Bing rows are weekly and sit on their week date.
10. Analytics: the stored `ga4_page_metrics` is not split by channel, so `ort_page_traffic_daily` gives landing-page sessions for all channels. Screens must label it "for the page, all channels" until a channel split exists (brief 4B asks for organic only).
11. Run box and one-open-run rule is enforced in the database: one queued or running full run per tracker.
12. Default schedule is "once" (0) so an insert without a weekday is valid; the form always sends the weekday or month day for 7, 14 and 30.
13. Metric dictionary generated from the reference file's definitions (70 terms, same count as the artifact header).
