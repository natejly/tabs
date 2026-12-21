# INT-5a handoff (round 2, feat/int-5a-ui, head see `git log -1` on the branch; round-1 code 78e4f48bc, review base 111a660d9, stacked on 3b6468d6e = origin/feat/int-4-oauth-life)

Worktree /Users/natejly/Desktop/personal-agent/wt.noindex/intg-5a. Spec + rounds: audit-1219/qa/fix-INT-5a.md. PR body: audit-1219/prs/INT-5a.md. Review: audit-1219/qa/reviews/INT-5a-1.md. Shots: audit-1219/shots/INT-5a-r2/.

## What is built (packages/, unchanged from round 1 unless noted)
- Page `desktop/renderer/src/pages/Integrations.tsx`; cards `components/apps/IntegrationCard.tsx`, stub `IntegrationStub.tsx` (5b replaces), dialog `ConnectIntegrationDialog.tsx`; pure logic `lib/integrations.ts`; nav `lib/nav.ts`; server `plugins/integrations/index.ts` withClasses, `plugins/recommended/*`.
- Round 2: dialog `Guide` + `GuideDetails` (fields between them), `.byo-steps` / `.byo-guide` in styles.css, hint while Sign in is off, `canRetrySignIn` in lib/integrations.ts used for the Banner onRetry. Spec `desktop/e2e/pr/feat-int-5a-ui.spec.ts` (stubbed routes, 17 shots per project).

## Verified (Node PATH first; all through heavy.sh; logs in the session scratchpad i5a2-*.log)
- Unit: `pnpm -C packages/desktop exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 src/test/connectIntegration.test.ts` 12 pass. Proof at parent 111a660d9 (integrations.ts reverted): 0 pass 1 fail (i5a2-proof.log).
- e2e: `pnpm exec playwright test -c e2e/playwright.config.ts e2e/pr/feat-int-5a-ui.spec.ts --project small-dark --project large-light` (needs `pnpm exec electron-vite build` first; build is cached otherwise) 2 pass.
- Typecheck, test:scoped, i18n/ui:ref: see the spec Round 2 and the final result.

## Not done / known
- At 760x480 the Slack dialog body scrolls: fields are below the fold, the Client ID label peeks. Accepted (modal body scroll is the system behaviour).
- Real sign-in never run (owner QA, D13). Pre-existing failures at base (uiRatchet AddressBar raw button; i18n WorktreeSettings) not touched.

## Pitfalls
- tool-guard: no heredocs even by accident; do not edit a file with sed and run it in the same command (edit, then run in a second call).
- Playwright wipes test-results/ on each run: copy shots out right after.
- Modal shots need a 500 ms wait or they catch the fade-in.
- `stubApi` needs the exact path; AppDetail also calls `/api/apps/mcp/servers/<id>` (stubbed, else a 404 console error fails the fixture).
- `pages/Apps.tsx` cannot load in a node test (`import.meta.glob`).
