# Acceptance walkthrough result (local, 2026-12-15)

Checked by hand in the local browser (signed in as an admin of the ledsandsign client) against the real Supabase database, with `ORT_PROVIDER=fake` so no DataForSEO ranking call was paid. The real places list (free) and the free account check were used. Pass means the expected result was seen. This is not yet the automated suite the brief asks for.

| Step | Result | How |
|---|---|---|
| 1 Tracker list opens first | pass | list, stat cards, empty state, no console error |
| 2 New tracker form, live cost | pass | place picked from the stored list (Cleveland, Ohio), cost card changes per engine, poisoned fix line, competitors off |
| 3 Free-text place and no source are refused | not run | |
| 4 Save with Run now, run starts | pass | tracker saved, run of 10 checks started |
| 5 Run finishes, spend within 15% of estimate | pass | estimate $0.01836, real $0.018 (fake provider models the price) |
| 6 Tracker page lists all keywords | pass | 5 keywords, none shows 0 or 101 |
| 7 Column order, no tick boxes yet | pass | headings read in the brief's order |
| 8 Who ranks matches Current ranking | pass | site at 7 in both |
| 9 Magnifier opens a live search | not run | link built with place; not opened |
| 10 Heading row sticks, Show all after 50 | partly | sticky seen; 50+ rows not seeded |
| 11 Big arrow on narrow window | pass | arrow present, table scrolls inside, page does not |
| 12 Column chooser remembered | not run | |
| 13 Edit keywords shows tick boxes and buttons | pass | |
| 14 Add keywords dialog | partly | text and prices correct ("2 new, 1 already tracked", run price change, lookup $0.0752); not submitted because it makes a paid volume call |
| 15 to 17 Pause, run without mobile, resume, remove | not run | |
| 18 Done editing hides tick boxes | pass | |
| 19 Compare with other dates | not run | needs 2 days of checks |
| 20 Going up card filters | not run | |
| 21 Recommendations, Analyse with AI | not run | AI call is paid; price shown on the button ($0.15) |
| 22 to 23 Search Console import and source chips | not run | no Search Console on the test tracker |
| 24 to 25 Competitors | not run | |
| 26 Keyword research | partly | page loads, price shown before the click; no paid search made |
| 27 Runs and connections | pass | run history, ledger total, connections, no credits anywhere |
| 28 Budget blocks a run | not run | |
| 29 Scheduled run starts by itself | not run | the tick route was called locally; a scheduled run was not forced |
| 30 Share link, read only, off means nothing | pass | no run, cost, edit or other-tracker link; turning it off made the address 404 |
| 31 Phone width | pass | no page scroll sideways, current ranking beside the keyword |
| 32 Other project cannot see it | not run | needs a second user |
| 33 No console error on any screen | pass | tracker list, form, tracker page, runs, research: none |
| Self-test (free) | pass | all 8 lines passed |

## Found and fixed during this run
- The shared job queue is also drained by the live site's scheduler. A job for a build that is not deployed yet fails with "No handler". Until the branch is deployed, local runs race with it. Fixed for the future: the poll job now also re-orders pending checks that have no order job, and polls cover queued runs too.
- The fake provider kept its tasks in one route's memory, so a poll from another route found none. It now keeps them on `globalThis` and includes the tracker's own site.
- A place search showed "No place matches" while the search was still running (open).
