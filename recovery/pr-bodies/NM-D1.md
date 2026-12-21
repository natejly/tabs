NM-D1: window behaviour, traffic lights, aux windows

## Summary
- NM-017: Cmd+W closes the window (a closable tab first, then the Stage, then the window; `shared/closeAction.ts` decides) and Cmd+Q quits at once. The "Warn before quitting" setting now defaults to off everywhere (protocol, server, desktop state, Settings). The running-Bots sheet is unchanged.
- NM-019: theme-first window colour (no dark flash on a light start; the saved theme is applied before the first window), close from full screen leaves full screen first, a Dock click reopens without stealing activation, UI zoom is pinned on the main window, and full screen is saved and restored.
- NM-020: traffic lights are measured and placed at x 12, 35 and 58, y 19 on macOS 26. Main publishes `--traffic-x`, `--traffic-cy` and `--traffic-w`, and the rail variables derive from them.
- NM-021: pop-out and helper windows share the unified chrome with no second title row and no white in dark. Popups, the snapshot flash, the page-dialog sheet and the permission helper use `windowBg()`. The G-15 guard baseline is now 0.
- Review rounds added: the pop-out channel test now scans the viewer folders recursively, which exposed that `desktop:downloadFile` (used by `Markdown.tsx`) was missing from `POPOUT_CHANNELS`; it is added. Round 4 gives the `./window` mocks in `privateAllow.test.ts` and `privatePopupAllow.test.ts` a `windowBg`, and removes the stale quit-hint locale key from nine locale files.

## Tests
- New `packages/desktop/src/test/windowLifecycle.test.ts`; additions to `windowLifecycleLogic.test.ts`, `frame.test.ts` (lights pinned to y 12 on purpose) and `popOut.test.ts`.
- Review 2 proof: with the 27 modified source files restored to build, 9 of 30 tests in the four touched test files fail. Review 3: with `ipc.ts` restored, the popOut channel test fails with "downloadFile missing from POPOUT_CHANNELS". Review 4: with the two mock files restored, 4 of 4 fail ("does not provide an export named 'windowBg'").
- Review 4 at head: privateAllow, privatePopupAllow, native-mac-guards, popOut, frame, windowLifecycle, glassFrame and windowLifecycleLogic tests, run with the package's own flags and `--test-timeout=120000`: 64 pass, 0 fail. Typecheck of desktop (node and web), protocol and server: exit 0.
- `pnpm test:scoped --no-e2e` exits 1 on this head (64 pass, 2 fail): `scripts/test-scoped.mjs` runs desktop tests without `--experimental-test-module-mocks`, so the two mock-using files die with "mock.module is not a function". That is a runner gap, not an NM-D1 defect; both pass under the package's own `pnpm test`. Separate fix: add the flag to `tsxArgs['packages/desktop']`.

## Review
- `audit-1219/native-mac/reviews/NM-D1-1.md` (pass), `NM-D1-2.md` (changes: scoped run red on a popOut test that also fails on build), `NM-D1-3.md` (pass, e1f9851b9), `NM-D1-int1222.md` (changes: two test mocks lacked `windowBg` on the merged tree), `NM-D1-4.md` (pass).
- Passing verdict: review 4, head 38254549e. The PR head is 38254549e, so it equals the reviewed head. At review 4 the branch was 0 behind origin/build and `git merge-tree` was clean.

## Notes
- Behaviour the owner will notice: Cmd+Q no longer asks and Cmd+W closes the window. A user with a stored `warnBeforeQuit: true` keeps hold-to-quit; everyone without a stored value now quits at once.
- `downloadFile` is now allowed in pop-outs, so Download in a pop-out file card works. The handler only copies a file under the home or tmp folder into Downloads, a sibling of the already-allowed `saveDelivered` and `revealPath`.
- Catalogue: `packages/desktop/i18n/en.json` drops "Default (Inter)" and adds "Ink" (catalogue sync, not this package). `es.json` drops the old warn-before-quit string and has no translation for the new one.
- Untested on a device: a real title-bar double click, close from full screen, Dock reopen and traffic-light placement on hardware (`audit-1219/native-mac/reviews/NM-D1-4.md`, carried from reviews 1 to 3). Before and after captures are kept in `audit-1219/native-mac/shots/NM-D1/` and are not attached here.
- Deviations (stated in the spec): NM-019 item 6 (listing the hidden window in the Window menu) is not done because AppKit lists only visible or minimized windows (LIMITS L-12). `y` is 12, not 13, because the shared row line is at 19. No title-bar double-click handler was added.
- Merge order (Native-Mac track): after NM-0, NM-A1, NM-C and NM-A2, before NM-S1. `ipc.ts` is shared with QF-H #1775. NM-S1 also adds `desktop:downloadFile` to the pop-out channels, the same one-line change.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
