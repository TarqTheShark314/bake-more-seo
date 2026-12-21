# Gap notes

Niche and market are in this change. The rest is a follow-up list from a pass over `main`. Do not treat the domain stem as a product keyword. See `AGENTS.md`.

Apply `drizzle/0007_project_niche.sql` on Neon before `npm run db:seed`. That seed sets Bake More Pies (`bakemorepies.com`) to agency seeds, including the acronym aeo, and a summary that does not describe a bakery. Token overlap does not expand acronyms on its own, so the acronym is stored as its own seed. `DATAFORSEO_MODE` is unchanged.

## Stem audit

| Feature | Stem-poisoned? | What this change does |
| --- | --- | --- |
| Monthly ideas and overview (`src/lib/schedule/plan.ts`) | Yes. Seeds were `domain.split(".")[0]` plus modifiers. | Uses saved seed keywords and the project's location and language. Skips ideas and overview when seeds are empty. |
| Keyword ideas and lookup panels | The panels did not invent a stem, and they had no project default. | Prefills the project seeds. Hides rows that share no token with the seeds or summary behind "Show off-niche". |
| Keyword overview, ranked keywords, quick wins, gap, overlap, report sample | Results can contain off-niche terms. The queries themselves use a domain as a site target, which is correct. | Same relevance helper. Ranked, quick wins, gap, and overlap stay visible and can be hidden. Report sample shows a count. |
| Content brief, ranks, AEO prompts | Operator-entered. Placeholders and the Riverbend demo used pie copy. Not derived from the hostname. | Placeholder and an off-niche note use the project niche. Demo pie prompts are unchanged. |
| Prospects | System project. Scheduled research already skips it via `clientProjects`. | Seeds stay empty. A direct plan skips ideas and overview. |
| Labs mock ranked and intersection rows | Uses the domain stem as a branded fixture label. | Unchanged. Mock ideas follow the seed the plan sends. |
| `brandToken` | Used to see if the brand string appears in an answer or organization name. | Unchanged. Not a keyword seed. |
| Domain overview, traffic, audits, crawl | The domain is the site being measured. | Unchanged. |

## Follow-ups

1. Closed. Production (Vercel production, or `NODE_ENV=production` outside Vercel preview/dev) fails closed when credentials are missing and `DATAFORSEO_MODE` is not `mock`. Explicit mock stays mock. Preview and local dev without credentials still mock, with a banner that says the results are fixtures.
2. Closed. A blank monthly API budget saves $6. No cap is the checkbox (or the raw value `none`). Stored null remains the explicit no-cap choice.
3. Closed. The project page lists skipped monthly steps: ideas and overview (no seeds), gap and overlap (no competitors), position tracking, and AEO (nothing to check, or the interval is still fresh).
4. Closed. Research panels label failed, budget stop, mock, cached, and empty-success results with a date when one was stored.
5. Closed. `ensureDemoAeo` returns without writing unless the project is Riverbend (demo) on `riverbend.example`, and it leaves prompts that are already saved.
6. Closed. Quick wins with no Search Console property asks to connect one. A connected property with no snapshot says so. An empty positions 4–20 snapshot says the snapshot has no queries there.
7. Closed. Portfolio rows and spend totals already use `clientProjects`. Account budget-stop counts now use the same client project ids, so a Prospects stop does not land in the portfolio total.
8. The domain page falls back to United States · English when the saved location code is not in the market list (`domainMarket` in `src/app/actions/domain.ts`). The monthly plan does not. It sends the codes stored on the project.
9. Keyword cache keys are case-sensitive. `SEO agency` and `seo agency` are two entries, not one collision.
10. Semrush parity still open, and some older specs still say rank tracking and AEO are missing: position-history import (M2), backlinks (N1), ads research (N14), Semrush credential purge (M11), LiveConnect, Google AI Mode, sentiment. README's deferred section is stale on rank tracking.
