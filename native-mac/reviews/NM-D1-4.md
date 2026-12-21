# NM-D1 review 4 (feat/native-mac-nm-d1, 38254549e)
Verdict: pass.

## Base
- git fetch done. origin/build is an ancestor: 0 behind, 6 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 3142eb4ff).
- Since review 3 (e1f9851b9) the branch has a build merge (cb9e0a44a) and round 4 (38254549e: 11 files, two test mocks plus nine locale lines).

## Blocking item from int1222: closed
- privateAllow.test.ts and privatePopupAllow.test.ts now give their `./window` mocks a `windowBg: () => '#ffffff'`. Only these two tests mock main/window.ts (checked with grep over test/ and main/); popOut, frame, glassFrame and windowLifecycle import the real module.
- Fails without the fix: with both test files restored to 38254549e~1, the run fails 4 of 4 ("The requested module './window' does not provide an export named 'windowBg'"). Restored, `git status` clean.
- With the fix, privateAllow, privatePopupAllow, native-mac-guards, popOut, frame, windowLifecycle, glassFrame and windowLifecycleLogic tests: 64 pass, 0 fail (tsx with the package's own flags, --test-timeout=120000).
- The locale commit only removes the stale quit-hint key from nine locales; no code reads it.

## Blocking
None.

## Minor
- `pnpm test:scoped --no-e2e` exits 1 on this head. Cause: scripts/test-scoped.mjs (line 27) runs the desktop tests without `--experimental-test-module-mocks`, so privateAllow.test.ts and privatePopupAllow.test.ts die with "mock.module is not a function" (the other 64 pass). This is a runner gap, not an NM-D1 defect: the package's own `pnpm test` script passes the flag and both files pass with it. The files only enter the scoped set because the package had to edit them. Fix in a separate change: add the flag to `tsxArgs['packages/desktop']`. The main session should not read the scoped exit code on this branch as a regression.
- Carried from review 3: PR body should name the stored `warnBeforeQuit: true` behaviour, `downloadFile` now allowed in pop-outs, the en.json "Ink" catalogue sync and the missing es.json translation.
- Real title-bar double click, full-screen close, Dock reopen and traffic-light placement remain device-untested.

## Commands run
- `git fetch origin`; merge-tree check (clean); `git show 38254549e`; `git diff --stat origin/build...HEAD`.
- Typecheck through heavy.sh: desktop tsconfig.node.json and tsconfig.web.json, protocol, server. All exit 0.
- `pnpm test:scoped --no-e2e` through heavy.sh: exit 1, 64 pass, 2 fail (the mock.module runner gap above).
- Focused run, 8 files, package flags: 64 pass, 0 fail. Revert proof: 0 pass, 4 fail; tree restored.
- No probe files created; `git status` clean at the end.
