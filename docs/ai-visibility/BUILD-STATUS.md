# Build status

Branch: `ai-visibility-tracker`. Read this, PLAN.md and DECISIONS.md before resuming.

## Stages (Part 1)
- [x] A0. Read the codebase and the reference; PLAN.md, DECISIONS.md, this file. ("Before" screenshots of every page for Part 2: deferred to the start of Part 2.)
- [x] A1. Design foundation: tokens, chart theme, shared components, dev gallery (`/dev/aiv-gallery`). Checked at 1440 and 390 against the reference; screens in `screens/a1-*`.
- [ ] A. Data model + RLS, job engine (tick + worker), provider factory, connection status, usage and pricing.
- [ ] B. Trackers (list, form, Once, live estimate), run pipeline and extraction, reruns, Run tracker with progress.
- [ ] C. Google AI Overview and AI Mode via DataForSEO.
- [ ] D. Metric dictionary and SQL query layer.
- [ ] E. Report shell, Overview and Prompts sections, origin tags.
- [ ] F. Competitors and Citations, cited page fetch.
- [ ] G. Fanouts.
- [ ] H. Sentiment and deep reputation run.
- [ ] I. Prompt research, prompt lists, tracker picker dialog.
- [ ] J. AI traffic (GA4) and AI bot visits (Cloudflare).
- [ ] K. In-app results (app capture flag, not-available states).
- [ ] L. Competitive research and game plan.
- [ ] M. Page plans.
- [ ] N. Recommendations, Runs and connections, schedule, OPERATIONS.md, tests, e2e, design review, FINAL-REPORT.md.
- [ ] O. Part 2: the rest of the app on the new interface.

## Section 19 checklist
1. [ ] Fresh database: migrations apply, types, build clean.
2. [ ] Access: two users in two clients cannot see each other's data.
3. [ ] A real run end to end (or recorded responses, stated).
4. [ ] No duplicates on rerun; paused does not run; Once shows Manual; disconnected engine cannot be ticked.
5. [ ] Every figure traces to runs.
6. [ ] Every control works against the database.
7. [ ] Money in dollars before and after; budget blocks.
8. [ ] States seen: empty, loading, error, not connected.
9. [ ] No sample names from the reference in code or seeds.
10. [ ] Five screens compared with the reference at 1440px and 390px.
11. [ ] FINAL-REPORT.md.

## Needs a person
- Apply each migration in Supabase (owner's standing rule), in file order.
- Add engine keys in Integrations: OpenAI, Google AI (Gemini), Perplexity, xAI, DeepSeek, Mistral (Anthropic and DataForSEO are already set), and a read-only Cloudflare token with its zone.
- Set the monthly AI Visibility budget per client.
- Approve the merge and the production deploy.
