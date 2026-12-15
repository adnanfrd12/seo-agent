# Organic Rank Tracker: build status

Branch `organic-rank-tracker`. Last updated: 2026-12-15. Nothing is pushed or merged.

## Stages
- [x] A  Read the codebase, plan, status, decisions, brief and reference saved
- [ ] B  Design foundation (no separate page: the screens reuse the AI Visibility design kit and `ort.css`)
- [x] C  Migrations 20261217000053 (core) and 20261217000054 (query layer), RLS, metric dictionary. Both applied and checked read-only.
- [x] D  DataForSEO provider, results page reader, prices, fake provider (provider facts not yet re-checked against the docs)
- [x] E  Job kinds, run pipeline, tick, pingback, poll safety net
- [x] F  Imports (views over GSC, Bing data). GA4 is not split by channel.
- [x] G  Tracker list, form, run box, cost estimate
- [x] H  Tracker page and keyword list
- [x] I  Recommendations, who ranks, compare, Analyse with AI
- [x] J  Trending searches
- [x] K  Competitors
- [x] L  Keyword research, lists, tracker picker, `?kw=` prefill
- [x] M  Emails, sharing, shared report, unsubscribe
- [x] N  Runs and connections, budget, prices, click curve and thresholds
- [~] O  System health and self-test done and passing. The 33-step acceptance run is not an automated browser suite yet (see ACCEPTANCE-RESULT.md).

## Checks that pass
Type check, lint, 122 tests (19 for this module), production build (all 8 routes), local run end to end with the fake provider through the real tick route.

## Needs a person
- Review ACCEPTANCE-RESULT.md. Steps marked "not run" need a paid DataForSEO or Claude call, an import connection or a second user.
- Decide whether to push the branch and apply nothing else (both migrations are already applied).
- The local test left two test trackers ("ORT local test" with one stuck open run, and "ORT local test 2") and about $0.018 of fake spend in the cost ledger of the ledsandsign client. Remove them in the app or tell the assistant to.

## Not finished
- Automated Playwright suite for the 33 steps.
- Provider facts and prices re-read from the current DataForSEO docs (DECISIONS.md, "Provider facts").
- Google Analytics numbers are not organic only.
- Page compare does not run JavaScript.
- The "Check it live" link place parameter is unverified.
- Design not compared side by side with the artifact.
