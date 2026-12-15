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
