# BG-DL review 1 (fix/bg-desktop-logic, 296f1e0d2)
Verdict: changes.

## Base
- `git rev-list --count HEAD..origin/build` = 0: the branch is current. merge-tree with origin/build is clean.
- merge-tree against the sibling branches: feat/native-mac-nm-d1 clean; feat/native-mac-nm-s1 conflicts only in components/stage.css (not this package); fix/qa-qf-e2 CONFLICTS in packages/desktop/src/test/pluginModules.test.ts (see blocking 1).

## Closed items
- 877 codeTimeline, 2063 r5verify, 2185 seamless, 1777 noShims, 2221 settingsRegistry, 307 webGuard, 2213 settingsNames, 1319 hiddenViewsHoldNoStream, and the 10 "already pass" names: all pass in my run of the 20 owned files (129 tests, 126 pass, 3 fail; the 3 are the owned-elsewhere names below). Log /private/tmp/rv-own.log.
- Product proof: with SpokenToolHost.tsx, context.tsx, WorktreeSettings.tsx and protocol settings-registry.ts checked out from the parent 1d3ce55b5, settingsRegistry "every registry id is marked ..." and spokenToolHost "opens no stream" fail (10 pass, 2 fail); restored with git checkout HEAD, git status clean. Log /private/tmp/rv-proof.log.
- SpokenToolHost: holds no useEvents; subscribes through bus `on('entry')`, which returns an unsubscribe; context.tsx emits once per entry from the one global stream; spokenText filters the selected Bot, author agent, replay (createdAt < mount) and repeats. I found no behaviour gap against the old per-Bot stream.
- DIFF_TOGGLES refactor (tuples to objects with `setting`) keeps ids, labels, descriptions and keys one for one.
- Typecheck: `pnpm -C packages/desktop typecheck` exit 0 (my run, /private/tmp/rv-tc.log under $TMPDIR); `pnpm -C packages/protocol exec tsc --noEmit` exit 0. No server file changed, so no server typecheck needed.
- `pnpm test:scoped --no-e2e` (protocol 6 of 6 via settings-registry.test.ts; desktop 104 tests, 101 pass, 3 fail: "desktop descriptors keep their registration order", "surfaces exist for exactly the old panel/settings owners", "pop-out channel set covers every desktop method ..."). The 3 are the names the spec records as owned by QF-E2 (2) and NM-S1/NM-D1 (1). Log /private/tmp/rv-scoped.log.
- crewmate-engine.js regeneration: crewmateWeb test passes; diff is generator output only.

## Blocking
1. pluginModules.test.ts edit is out of scope and collides with QF-E2. The spec says "owned by QF-E2 ... do not touch here", yet the branch edits both assertions (adds botcomputer and watches). The edit does not make the tests pass (actual still has devicepanel, pulls and more), and `git merge-tree origin/fix/qa-qf-e2 HEAD` reports CONFLICT in packages/desktop/src/test/pluginModules.test.ts. Repro: run that merge-tree. Fix direction: restore the file to origin/build (`git checkout origin/build -- packages/desktop/src/test/pluginModules.test.ts`), commit; QF-E2 then merges clean and keeps its own rewrite.

## Minor
- r5verify.test.ts: the spec asked for "every CODE_KEYS chord appears in the group" plus `>=`; only the `>=` count was added, so the test is weaker than planned (the six-key listed loop is unchanged). Consider asserting each CODE_KEYS chord.
- popOut.test.ts "pop-out channel set" stays red here (desktop:downloadFile missing from POPOUT_CHANNELS, ipc.ts:67); the recursive-walk edit is right but the package does not fix the product line. Acceptable as owned by NM-S1/NM-D1; the INT merge must confirm it.
- spokenToolHost.test.ts: the first test is a source-text regex check (no behavioural test of the bus wiring); trailing-space nit on `new Set()) , 'Hello there'`. codeTimeline.test.ts line has a missing space before 'a different note is still drawn'.
- Full desktop suite not run by the fixer; allowed (no core plumbing file in the pkg-common list changed). I did not run it either.

## Commands run
- merge-tree and fetch checks above.
- Owned files: `tsx --tsconfig tsconfig.web.json --experimental-test-module-mocks --test --test-timeout=120000 <20 files>` via heavy.sh: 126 of 129.
- Parent-proof run as described: 2 fail without the fix, 10 pass.
- typecheck desktop, protocol tsc, test:scoped --no-e2e: as above.
- Probe files: none left; git status clean.
