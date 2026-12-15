# Organic Rank Tracker: build status

Branch `organic-rank-tracker`. Last updated: 2026-12-15.

## Stages
- [x] A  Read the codebase, plan, status, decisions, brief and reference saved
- [ ] B  Design foundation
- [x] C  Migrations, RLS, metric dictionary (migration 20261217000053 written; NOT yet applied, needs a person)
- [ ] D  DataForSEO client, results page reader, tests
- [ ] E  Job engine kinds, run pipeline, tick, pingback
- [ ] F  Imports (views over GSC, Bing, GA4 data)
- [ ] G  Tracker list, form, run box, cost estimate
- [ ] H  Query layer, tracker page, keyword list
- [ ] I  Recommendations, who ranks, compare, Analyse with AI
- [ ] J  Trending searches
- [ ] K  Competitors
- [ ] L  Keyword research, lists, tracker picker
- [ ] M  Emails, sharing, shared report
- [ ] N  Runs and connections, budget, prices
- [ ] O  System health, self-test, acceptance walkthrough (33 steps)

## Needs a person
- Apply migration 20261217000053_ort_core.sql in Supabase (the assistant cannot). Then the assistant checks the tables read-only.
- Confirm the DataForSEO login is in Integrations and the monthly budget is set.
- Approve any paid test run (about fifty cents in total for section 19 item 3).

## Not finished
Everything after stage A.
