# Prompt: Google Business Rank Tracker (new dashboard tab)

Copy everything below the line into a new Claude Code session in this repo, and attach the same screenshots.

---

Build a new dashboard tab called **Google Business Rank Tracker**. Use exactly that name in the sidebar, page titles and breadcrumbs. It is a geo-grid rank tracker for Google Business Profiles: a business is searched for its keywords from every point of a grid on the map, and the rank at each point is shown as a coloured dot. The attached screenshots are the reference: copy their layout and flow. Use the **Local Brand Manager style for the dots, the keyword cards and the history strip**, and the GMB-tracker style for the reports list, the new-report form and the tabs. Keep this dashboard's colours, fonts and components.

## Before you write code
- Read `AGENTS.md`. This is Next.js 16 and the API differs from older versions, so check `node_modules/next/dist/docs/` before you use routing, server actions or caching.
- Read what already exists and reuse it. Don't duplicate it:
  - `src/lib/geogrid/shared.ts` has the grid maths (`gridPoints`), the metrics (AGR, ATGR, SoLV, SoV), `band` and `rankColor`.
  - `src/lib/geogrid/run.ts` holds the DataForSEO scan loop, with workers, `rankIn` and `competitorsIn`.
  - `src/components/geogrid/*` has the map dots, compare view and CSV export.
  - `src/lib/dataforseo/client.ts` has `dfsPost`, `dfsTaskPost` and the per-org budget in `budget.ts`.
  - `src/lib/lbm/api.ts` has the LBM geogrids and configs.
  - `src/components/dashboard/source.tsx` provides `SourceScope` and `SourceNote`, which put a "Source: …" line on every card.
  - `src/app/api/cron/geogrid` is the cron.
- The existing **Geo-Grid** tab (`/geo-grid`, tables `geogrid_scans` and `geogrid_schedules`) must keep working. Don't remove or change it. The new tracker is a separate route, `/rank-tracker`, with its own tables.

## APIs (one Google key for all Google calls)
- **Google Maps JavaScript API** draws the map, the grid dots and the click-to-add or remove points.
- **Places API (New)** finds the business by name or address: Autocomplete, then Text Search, then Place Details for name, address, `place_id`, CID, lat/lng and category. Use **Places (Legacy)** only as a fallback when a field is missing.
- **Google Maps URL** input: resolve short links (`maps.app.goo.gl`) on the server, then read the place_id, CID or coordinates. Look up anything still missing with Places.
- **Key setup:**
  - Read the key from env: `GOOGLE_MAPS_API_KEY` on the server and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in the browser.
  - Add both to `.env.example` with empty values. Never commit the key or hardcode it.
  - The browser key must be restricted by HTTP referrer in Google Cloud. Tell me to do that; don't do it yourself.
  - If the key is missing, show a clear "Add the Google Maps API key" state. Don't let the page crash.
- **DataForSEO** (already connected; per-org budget in `budget.ts`) does the rank checks, one search per grid point per keyword per list:
  - **Google Maps:** `/serp/google/maps/live/advanced`. This list is always on.
  - **Local Pack:** `/serp/google/organic/live/advanced`, reading the `local_pack` items. Optional.
  - **Local Finder:** `/serp/google/local_finder/live/advanced`. Optional.
  - **All lists:** send `location_coordinate: "lat,lng,zoom"` and `depth: 20`. Match the business by CID first, then place_id, then a normalised name.
  - Record the real `cost` from each response. Before a run, show the estimate: points × keywords × lists × price per check. Do this live in the form footer, e.g. "49 points × 2 keywords = 98 checks per list · $0.0588 per run".
  - Refuse a run that would go over the org budget, and say why.
- **Local Brand Manager:** has a "Show LBM scans" toggle. When on, the location's existing LBM geogrids (`gbp_geogrids` / `lbm/api.ts geogrids`) appear in History as read-only runs, labelled "Source: Local Brand Manager API". Our own runs are labelled "Source: DataForSEO API".
- **Source lines:** every card, chart and table gets a `SourceNote`.
  - Rank data: DataForSEO API.
  - Business details: Google Places API.
  - AGR, ATGR, SoLV and averages: "· Calculated".

## 1. Reports list (`/rank-tracker`, screenshots 1 and 4)
- **Header:** "Google Business Rank Tracker", with a Guide button, Import and **+ New report**. Tabs: **Reports (count)** and **Groups**.
- **Toolbar:**
  - Search by name or address.
  - List chips: Google Maps, Local Pack, Local Finder. Picking one changes the columns' data.
  - Filters: Schedule, Tags and Result sets, plus toggles for "Dropped since last run" and "Actions dropped". Sort by "Last run".
  - Table / Cards view switch, and a **View** menu to show or hide columns.
- **Table columns:** checkbox, Report, Maps avg, In the pack, Finder avg, Last runs, Actions (30 days), Schedule, Last run and Next run.
  - Report: name, address, then chips for grid ("Square 11×11"), radius ("10km") and tags.
  - Maps avg: a coloured rank pill plus a change arrow vs the previous run, or "1 run".
  - Last runs: a sparkline.
  - Schedule: One-time, Daily, Weekly, Twice per month or Monthly.
- **Running state:** a running report shows a live progress bar in Last run ("Running 34% · 33 / 98 grid checks"). The bar keeps updating if the user opens the report.
- **Row actions:** open, rename inline, tag, run now, duplicate, delete (with a confirm).
- **Bulk actions on selected rows:** run, tag, delete. Pagination: "Showing 1 to 6 of 6 results".
- **Groups tab:** group reports under one name (e.g. one per client location).

## 2. New report / Edit config (screenshots 3, 7, 8, 9 and 10)
The form sits in a left panel with four collapsible steps; the map is on the right. Each step header shows a summary ("49 of 49 points on", "2 keywords, 1 list", "Monthly"). The top right has Cancel and **Save and run**. Add a "Hide form" toggle.

1. **Business and area**
   - **Search With:** Business name search (Places Autocomplete), Google Maps URL (with a "Fetch Address" button) or Address / coordinates. Show the found business card: name, address and category. The map pin can be dragged to move the grid.
   - **Grid shape:** Square, Circle or Draw an area (polygon; only points inside it are kept).
   - **Size:** 3×3 up to 21×21, odd numbers only.
   - **Radius:** a preset list plus a custom value. **Units:** mi or km/m.
   - **Use Radius toggle (ON by default):**
     - ON: the radius is the distance from the centre to the outer edge of the grid, so the points spread over the whole area. The client uses this.
     - OFF: the same field becomes **Spacing**, the distance between two neighbouring points. Show a "(?)" tooltip explaining the difference.
   - **Live map:** the grid redraws instantly as the business, shape, size, radius or units change. Each point is a dark "+" dot with a small ✕.
     - Click a dot to turn it off; click the map to add a point.
     - Shift-drag selects several dots; Delete removes the selection; ⌘/Ctrl-Z undoes.
     - A "Turn off points where no one lives" option is a nice-to-have.
     - A distance ruler shows the grid width (e.g. "1 km").
2. **Keywords and result sets**
   - Keywords go in a textarea, one per line, with a count.
   - Location (country) and Language.
   - **Lists to track:**
     - Google Maps: always on.
     - Local Pack: + price per check.
     - Local Finder: + price per check.
     - Each list has a one-line explanation.
   - Speed: Normal, or High (2× price).
   - **Data source:** "SERP API: DataForSEO".
   - Keywords can carry tags ("Money KWs Near Me").
3. **Schedule**
   - Frequency: One time, Daily, Weekly, Twice per month or Monthly.
   - Time window: run from–to.
   - "Run on any days" toggle; when off, pick days of the week or a day of the month.
   - Timezone search.
   - Scheduled runs keep the same grid every time, so runs compare point by point.
4. **Report and integrations**
   - Comparison baseline: "Changes vs previous run" or vs a chosen run.
   - Report title.
   - Leave the rest out for now.

The **footer** always shows the live cost: points, keywords, checks per list, $ per run and ≈ $ per month for the schedule.

## 3. Report view (`/rank-tracker/[id]`, screenshots 2, 11, 12, 13 and 14)
- **Top bar:**
  - Breadcrumb, the report name with a switcher dropdown to jump between reports, "100 keywords", the schedule chip and a More menu (rename, duplicate, edit config, delete).
  - A run status pill ("Dec 3 · complete") that opens a dropdown of all runs; picking one loads that run's data everywhere on the page.
  - **Compare** and **Run now**.
- **Map:**
  - The real Google map with the LBM-style dots: round, the rank number inside, the colour scale 1 → 20 green → red, and grey for "21+ not in top 20".
  - The legend can be hidden. Map tools: ruler, layers, recenter, fullscreen, zoom.
  - **Keyword picker** at the top left of the map ("roof leak repair near me 8.7 ↓0.8"). It opens a searchable list with sort (worst first / best first), tag filter, avg rank, a sparkline and the change for each keyword, and has **+ Add** and **Manage** buttons.
  - Run stepper: ‹ Dec 3 (latest run · vs Nov 10) ›.
  - Click a dot to open a popover with the top 20 businesses at that point, our position highlighted.
  - The map / panel divider can be dragged.
- **Tabs below the map:**
  - **Overview:**
    - KPI cards with sparkline and change: Avg rank, In top 3, Share of local voice, Not in top 20.
    - "121 spots by rank": a stacked bar plus rows 1–3, 4–10, 11–20 and not in top 20, each with its change.
    - "Who beats you here": the top 8 by avg rank with SoLV, our row highlighted, then "All competitors →".
    - "Avg rank over the last runs": a line chart.
    - A "Showing: [business ▾]" selector, so any competitor's own grid can be viewed.
  - **Competitors:**
    - Every business found in this run for the keyword.
    - Columns: #, business (with a website link), rating and review count, avg rank, SoLV, distance from us, hours, primary and additional categories, phone.
    - Search, a View menu for columns, Export CSV and pagination.
    - The data comes free with the same SERP results, so there are no extra calls. The client said competitors are optional, so keep the tab light.
  - **Keywords:**
    - Columns: checkbox, keyword plus tags, a "Paused" badge, Maps avg plus change, SoLV, Last runs sparkline, and a **Tracking toggle** (enable/disable).
    - Paused keywords are skipped in runs and cost nothing.
    - The ⋯ menu per row: run this keyword now, edit tags, pause/resume, delete.
    - Above the table: search, Status filter, Tags filter, View, and **+ Add keywords**.
    - Bulk: run, pause, resume, tag, delete.
  - **Spot:** pick any grid point to see its rank history across runs and its top 20 list.
  - **History** (screenshot 14):
    - A run timeline with ‹ › arrows, a date-range filter ("All time") and notes flags on runs (add a note to a run).
    - Each run circle shows its avg rank.
    - Views: "Every run", "Date ranges" and "Trend".
    - A grid of run thumbnails (mini dot grids with date and avg). Click one to show it on the map.
    - A "Compared with [run ▾]" selector.
- **LBM-style keyword layout** (screenshots 5, 6 and 16), the client's preferred layout:
  - A left column of keyword cards: date, keyword, AGR, ATGR and SoLV pills, the big avg with its change, "avg x.xx", a small trend chart and a thumbnail of the latest grid.
  - The map is on the right; under the map is a strip of history thumbnails for that keyword, one per run.
  - Under the map, the run info: created date, Google region, grid "13×13, 1km", AGR, ATGR and SoLV.
  - The map toolbar has: Run now (all keywords), PNG, CSV, GIF (an animation over runs), Repeat (re-run this keyword only), Share, Delete (this keyword's run) and Competitors.
  - Offer this as a "Cards" layout switch on the report view. Clicking a keyword card loads it on the map.
- **Compare** (screenshot 18):
  - Pick 2 runs (or tick 2 history thumbnails) to see them side by side.
  - Each side shows the date and AGR / ATGR / SoLV, with the change shown as coloured chips.
  - Show both grids and the business header (name, CID, place_id, address).
  - Print PDF.

## 4. Progressive report (the client says this is the most important part)
- For each keyword, show one grid per month in a row (Mar, Apr, May … Oct) with AGR / ATGR / SoLV under each, then the latest month's grid large.
- **Date range picker:** e.g. Jan 1 – Mar 1 2026.
- **Run dates are picked automatically:** each month uses the run nearest to the chosen day (e.g. the 3rd). Every month's date stays **editable** with a dropdown of that month's runs, because runs sometimes happen on the 4th, 6th or 9th instead of the 3rd.
- Choose which keywords to include.
- Export to PDF; reuse the existing report / PDF code in `src/components/report`.
- Save the configuration so next month's report builds itself and can still be edited.

## 5. Data model (give me the migration file; I apply migrations myself in Supabase. Do not apply it.)
Create `supabase/migrations/<next timestamp>_rank_tracker.sql` with these tables, all `client_id` scoped:
- `rt_reports`: name, business (name, address, place_id, cid, lat, lng, category), shape, size, radius, unit, use_radius, spacing, `points jsonb` (each point's lat, lng and on/off), lists[], speed, language, location, schedule (freq, window, days, timezone), next_run_at, group_id, tags[], created_by and timestamps.
- `rt_groups`.
- `rt_keywords`: report_id, keyword, tags[], tracking bool, created_at; unique on (report_id, lower(keyword)).
- `rt_runs`: report_id, status (queued, running, complete, failed), progress_done, progress_total, cost, started_at, finished_at, note, source (dataforseo or lbm) and error.
- `rt_results`: run_id, keyword_id, list, `ranks jsonb`, `points jsonb` (rank plus top 20 per point), agr, atgr, solv, found and searched.
- `rt_progressive_reports`: the saved configuration, range and per-month run picks.

Copy the RLS pattern from `20261130000041_geogrid_scans.sql`: members of the client can select, and only the server writes with the service role. Add indexes for the list page and the history queries.

## 6. Running and scheduling
- Runs execute on the server in batches with workers, like `runScan`. Write progress to `rt_runs` as they go. The UI polls it, or uses Supabase realtime, so the progress bar is live on both the list and the report.
- Runs must survive the request timeout: queue them and let `/api/cron/rank-tracker` (added to `vercel.json`) drain the queue and start due scheduled reports.
- Failed points are retried once. A run that only partly completes is marked "complete with gaps", and the gaps are shown, never hidden.
- Only org members who can edit may create, run or delete. Viewers only read.

## 7. Done means
- I can find a business by name and by Maps URL, change the shape, size, radius, units and Use Radius, and watch the grid redraw. I can see the cost, save and run, see the progress bar on the list, and open the report.
- Overview, Competitors, Keywords, Spot and History all work with real data. The run dropdown switches data; Compare and the progressive report work and export to PDF.
- Keywords can be added, tagged, paused and resumed, run one at a time or in bulk, and deleted (with a confirm).
- Schedules create runs on time.
- The existing Geo-Grid tab and the rest of the dashboard are unchanged.
- `tsc`, eslint and `npm test` pass. Add unit tests for the grid maths (radius vs spacing, circle and polygon filtering), the metrics and the progressive month-picking.
- Verify in the browser at desktop and mobile widths. Use the cheapest test (a 3×3 grid with 1 keyword on the Maps list only) and tell me the cost before running anything bigger.
- Spend only small, stated amounts on API calls.
- Commit, push, and report what was done and what wasn't, honestly.
