MA-1: a first chat works with any connected route

## Summary
- MA-1-1, 2: a user with no Claude plan but one working route (ChatGPT, a local server, Cursor or Grok) gets a first chat that runs on that route. `globalModel()` swaps in the route model only when the stored model is exactly the default and the plan is off. The stored value is never rewritten. Order is ChatGPT, local, Cursor, Grok; Claude is never a candidate (`firstUsableModel` in `providers/keys.ts`).
- MA-1-3: Health tells the truth. The "No model is connected" row names every route and shows the effective model, and the unattended-jobs row and onboarding `detected.models` use the same route test (`hasModelRoute`).
- MA-1-4: onboarding Connect has a Local model row (opens Settings, Models when no server runs) and hint rows for Cursor and Grok. A connected local, Cursor or Grok route lets the step continue.
- MA-1-5: `settings.ts` gets a generic `routeFallback?: () => string | undefined` hook with no feature names. The onboarding plugin feeds it from a small cache of the last `allProviders` result (refreshed on start, on `onProvidersChanged` and every 20 s).
- MA-1-6: Background (`reviewerModel`) logic is unchanged; `lowModel` for an untouched default follows the model the Bot actually runs.

## Tests
- New: `packages/server/src/plugins/onboarding/models.test.ts` (order and empty case of `firstUsableModel`; the default read as each route's model, ChatGPT beating local, stored value untouched; plan on keeps Claude; owner-chosen model kept; nothing connected keeps the default; Background pick unchanged; Health and `hasModelRoute` for local, Cursor and Grok) and `packages/desktop/src/test/connectRoutes.test.ts`. `health/check.test.ts` summary text updated.
- Review 1: probe plus `models.test.ts` plus `health/check.test.ts`: 29 pass, 0 fail.
- Review 1: `pnpm -C packages/server exec tsc --noEmit` and `pnpm -C packages/desktop typecheck` exit 0.
- Review 1: `pnpm test:scoped --no-e2e` exit 0 (it ran the health, onboarding and settings tests and the desktop connectRoutes tests).
- Failure proof: with `settings.ts` and `health/check.ts` restored to build, `models.test.ts` fails tests 2 and 4 (2 pass, 2 fail). Tests 1 and 3 are regression guards that pass on build.

## Review
- `audit-1219/qa/reviews/MA-1-1.md` (pass), one round.
- Passing verdict: review 1, head 79b33580c. The branch head is 79b33580c, so it equals the reviewed head.
- At review 1 the branch was 0 commits behind build and `git merge-tree` was clean. Build has moved since, so merge build into the branch before merging.

## Notes
- Behaviour the owner will notice: an owner who picked Opus with the plan off and a ChatGPT login now runs on ChatGPT instead of getting an error (accepted: replacing a model that cannot run is never worse). Onboarding shows a Local model row and Cursor and Grok hints.
- Manual QA is gated and was not run (real sign-ins): a fresh data root with only a ChatGPT login, then only a local server. The first chat should answer and Health should show no model warning.
- Open minor items: no test exercises the plugin `start` wiring or the `onProvidersChanged` refresh (the reviewer's probe did); until the first `allProviders` answer returns, a local-only owner can briefly see "No model" in Health; Health shows the global effective model, not a Bot's own; the Cursor and Grok rows are display-only.
- Merge order: no dependency on the other packages in this batch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
