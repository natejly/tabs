# NM-D1 review 2 (feat/native-mac-nm-d1, e45a0593c)
Verdict: changes.

(Only reason: the scoped run does not finish green. The one failure is on origin/build too and is not from this package; see Blocking. No NM-D1 defect found.)

## Base
- git fetch done. origin/build (2548415c6) is an ancestor: 0 behind, 3 ahead.
- `git merge-tree --write-tree --name-only origin/build HEAD` is clean.

## Build merges read as new code
- 11908e52b (earlier merge): the combined diff shows hand resolution only in pageDialogs.ts and popups.ts. In both, build's new imports (externalDetail, externalRemembers, isGuestHanded, isPrivateSession, siteOfUrl removal) and the package's `windowBg` / `cssColorToHex` imports are all kept. No build change lost. Typechecks clean.
- e45a0593c (this round's merge of 2548415c6): no conflict hunks, nothing resolved by hand. QF-E1 and QF-D1 content is intact.
- The first merge of the three is below origin/build..HEAD (already in build); not re-read.

## Closed items (evidence)
- NM-017 warnBeforeQuit default off: protocol DEFAULT_SETTINGS, server settings.ts (`=== true`), main state.ts and events.ts, Settings.tsx and context.tsx menu toggle all agree; registry entry keeps `was: ['Hold ⌘Q to quit']`. Test "Warn before quitting is off by default everywhere it is read" passes, and fails on build sources.
- NM-017 ⌘W: closeAction truth table probed over all 48 input combinations; matches spec (window closes when Stage inactive or hidden, else hide-stage / close-tab / close-tab-and-window). Stage.tsx and context.tsx fall-through (`handled` flag) read correctly.
- NM-019: setAppTheme before first window, saved theme validated by cleanTheme (`__proto__`, `constructor`, null all give 'system'); hideWindow leaves full screen before hide (probe with a fake window); Dock click no longer steals focus; visual zoom pinned; restorableBounds for an old file with no fullScreen field gives false.
- NM-020: trafficMetrics probed: macOS 26 gives x 12, cy 19, w 60; older gives 20, 19, 54; a reported button position gives cy = y + 7. chromeVars output exact. Preload validates number types.
- NM-021: no hard-coded white windows (test guard passes); popups adoptBg goes through cssColorToHex. Probed: rgb(256..), NaN alpha, `;background:url(x)` suffix, transparent, alpha under 1, color(srgb) all give null; rgb, rgba(,1), `rgb(1 2 3 / 100%)` give hex.
- Added tests fail without the fix: with the 27 modified source files restored to origin/build, 9 of 30 fail (windowLifecycleLogic.test.ts, frame.test.ts, the four popOut / lifecycle tests added by the package). Tree restored afterward, `git status` empty.

## Blocking
1. Not verified green: `pnpm test:scoped --no-e2e` exits 1 with 63/64 pass in the desktop batch.
   - Failing test: popOut.test.ts "pop-out channel set covers every desktop method the viewer tree calls and no privileged ones", `EISDIR: illegal operation on a directory, read`.
   - Cause: the test does readdirSync on renderer/src/plugins/docs and reads every entry as a file, but docs/inplace/ is a directory (files CodeBlockView.tsx, ImagePicker.tsx, ImageView.tsx on origin/build).
   - It also fails with all package source reverted to origin/build, so it predates NM-D1 and is not caused by it. The package did not touch that test body.
   - Fix direction: make the scan recurse (or skip directories) in popOut.test.ts, in a small commit on this branch or on build. A pass needs the scoped run green, so I cannot sign off until then. Re-run review the moment it is fixed; nothing else is needed.

## Minor
- en.json drops "Default (Inter)" and adds "Ink" (and es.json lacks a translation for the new "Warn before quitting" strings). Looks like catalogue sync, not NM-D1; PR body should say so or the keys be checked.
- Existing users with a stored explicit `warnBeforeQuit: true` keep hold-to-quit; everyone without a stored value now quits at once. The PR body should name this.
- Real title-bar double click, full-screen close, Dock reopen and traffic-light placement remain device-untested (carried from review 1).

## Commands run
- `git fetch origin`; `git merge-tree --write-tree --name-only origin/build HEAD` (clean); `git show --cc` on both merges.
- Typecheck, through heavy.sh: desktop (node and web tsconfigs), protocol, server. All exit 0.
- `pnpm test:scoped --no-e2e` through heavy.sh: the desktop batch 63 pass, 1 fail (popOut channel test above, pre-existing).
- Probe file (zzProbeNmd1r2.test.ts, 6 tests on cssColorToHex, cleanTheme, windowBgOf, closeAction, hideWindow, trafficMetrics, restorableBounds): 6 pass, 0 fail. Deleted afterwards.
- Reverted-source run of the four test files: 12 pass, 9 fail (expected), tree restored.
- `git status` clean at the end.
