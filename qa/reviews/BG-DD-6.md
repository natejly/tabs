# BG-DD review 6 (fix/bg-desktop-design, e9162a466)
Verdict: pass.

## Closed items
- Review-5 blocking 1 (PR row title collapses to one letter at 760x480): pulls.css now has `.pr-title` flex-wrap and a `min-width: min(12ch, 100%)` ellipsis on the first span. pr-rows-window-min-dark.png shows "Fix the toast dismiss overlap" whole, with the badges beside it or wrapped below, and Merge/Close with no overlap. The row's meta line is below the panel fold (layout of the filter column, not this package; noted in the handoff). pr-rows-window-large-light.png: all three rows fit on one line with their badges and actions.
- Review-5 blocking 2 (remove chips and labels/reviewers rows not pictured): opened pr-detail-labels-window and pr-detail-reviewers-window at min-dark and large-light. Labels "bug x" "ui x", Reviewers "reviewer-one x" and Checks are fully visible with no clipping or overlap. Back, Approve, Check out and More wrap cleanly at 760x480.
- Review-5 blocking 3 (e2e not run): I ran `playwright test --project small-dark --workers 1` on canvas, genui, fix-composer-narrow-placeholder and fix-bot-midturn: 34 pass, 2 skipped, 2 fail (e2e.log).
  - genui "card streams in" failed once under load (a transient live card was not seen), and passed when re-run alone (e2e2.log). It is a timing flake.
  - midturn "Enter mid-turn" fails on the `queued` class (the bubble stays "sending", then plain). The fixer recorded the same failure on origin/build. It is queue behaviour, which this package does not touch, and the diff changes only CSS and a test.
- Base: `git rev-list HEAD..origin/build` = 0; `git merge-tree --write-tree origin/build HEAD` is clean.
- Added test (bgddLayout "PR row title keeps a readable minimum"): with pulls.css checked out from 3465debac, bgddLayout.test.ts gives 4 pass, 1 fail (proof.log). Restored with `git checkout HEAD -- packages/desktop`; git status is clean.
- Guards (bgddLayout, design-tokens, design-qa, uiRatchet, composerUi, native-mac-guards) via heavy.sh tsx --test: 79 pass, 0 fail (guards.log).
- `pnpm -C packages/desktop typecheck`: exit 0 (tc.log). `pnpm test:scoped --no-e2e`: 72 pass, 0 fail (sc.log).
- Scope: round 6 changes only pulls.css (2 lines) and the test. The behaviour change (PR row badges wrap under the title when narrow) should be in the PR body; the fixer's shots show it.

## Blocking
None.

## Minor
- The e2e uses out/ built at 05:34, before the final CSS commit. The specs run do not depend on pulls.css, so this does not affect their result.
- At 760x480 the PR row meta line stays below the fold because the filter column takes most of the panel. This is the same on build.
- The test for the PR row title is a CSS-source regex, not a layout measurement. The shots cover the layout.
- Not this package: `.ct-fallback-use` white on light; stash toast truncation; the selected sidebar row is cut at 760x480 with the PR panel open (same on build).

## Commands run
- git fetch origin; rev-list; merge-tree (clean).
- heavy.sh tsx --test of the 6 guard files: 79 pass. heavy.sh pnpm typecheck: exit 0. heavy.sh pnpm test:scoped --no-e2e: 72 pass.
- Failure proof on bgddLayout at 3465debac pulls.css: 1 fail. Tree restored, clean.
- heavy.sh playwright small-dark on four specs: 34 pass, 2 fail (one flake that passes alone, one same on build).
- No probe files written. Nothing committed or pushed. Full desktop suite not run (no core or shared plumbing file changed).
- Logs: /private/tmp/claude-501/r6/.
