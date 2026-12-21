# LG-RAIL handoff (round 7, feat/lg-rail, head cc316e03b)

Spec: qa/fix-LG-RAIL.md (Rounds 5 to 7). Review: native-mac/reviews/LG-RAIL-main7.md. PR body: prs/LG-RAIL.md. Worktree wt.noindex/lg-rail. Pushed.

## State
- Rounds 5, 6 unchanged: foot = + / Library / Settings; Update dialog phases (`nothingToUpdateLine`).
- Round 7:
  - Merged origin/build twice: bbd7b0f67 (merge b3517e401, 3 conflicts resolved by hand, see spec) and the next build tip (merge cc316e03b, clean, 38 commits).
  - ab9325205: Sidebar.tsx ResizeObserver on `.rail-scroll` re-shows the active tile on list height change; rail-sites.css `scroll-padding-block`; e2e `visibleHeight` assertion in feat-lg-rail.spec.ts; updates.ts `updateLine`/`nothingToUpdateLine` through `t()`; null status = "Not checked yet."; en.json re-extracted; 3 stale keys removed from the 10 locale files; tests in updateDialogPhases.test.ts (8).
- Shots: native-mac/shots/LG-RAIL/before-r7 (origin/build bbd7b0f67) and after-r7, 12 runs and 12 contact sheets each, all opened; MANIFEST at after-r7/MANIFEST.md. Capture driver script was scratchpad/lgr7-capture.sh (not in repo): 12 runs a side, `--only chat-main,chat-main-narrow`, sizes default/760x480, `--force-pressure` or not, variants/IC/RT.
- Baseline e2e on build: 5 fail on build, 4 on branch (subset), logs scratchpad/lgr7-e2e-base-*.log.

## Commands (node 22 PATH first; through heavy.sh; TMPDIR=wt.noindex/qa-tmp/lgr7, BOATHOUSE_NO_FOCUS=1 for e2e)
- unit: `pnpm -C packages/desktop exec tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 src/test/updateDialogPhases.test.ts src/test/updates.test.ts src/test/railFoot3.test.ts src/test/sidebar-glass-rail.test.ts src/test/i18n.test.ts`: 40 pass (lgr7-unit2.log, on ab9325205).
- typecheck desktop exit 0 and protocol exit 0 (on ab9325205); desktop again exit 0 on cc316e03b; `pnpm test:scoped --no-e2e` exit 0 on both.
- e2e: build with native-mac/tools/build.sh, then `pnpm exec playwright test -c e2e/playwright.config.ts --project=large-dark e2e/pr/feat-lg-rail.spec.ts`: 6/6 on ab9325205 (lgr7-e2e1.log). Revert proof (parent Sidebar.tsx b3517e401 over the fix): 6/6 fail, 44 px missing (lgr7-proof-e2e.log); restored, tree clean.

## Left
- e2e not re-run on cc316e03b (second merge was clean; typecheck and scoped tests pass). Re-run feat-lg-rail.spec.ts if the reviewer wants it.
- `i18n check` still lists WorktreeSettings.tsx (build's). Glass railMin 220 untouched (decided).
- Worktree wt.noindex/lg-rail-before (detached at bbd7b0f67, built) exists for before shots; do not delete here, main session decides.
- GP-5 must merge first (main session).

## Pitfalls
- heavy.sh queue waits 10-30+ minutes (pressure level 2); run in the background with unique log names; one job (the capture) waited about 30 minutes alone.
- Do not rebuild packages/desktop/out while a capture run uses it.
- capture.mjs shoots chat-main-narrow only in glass; Bot avatars are random per data root, so before/after faces differ.
- Playwright headless shell 1248 is missing; contact sheets need executablePath of chromium_headless_shell-1243.
- Removing a source string means pruning its key from src/shared/locales/*.json by hand (i18n.test.ts fails on keys not in en.json).
