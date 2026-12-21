QF-F2: iOS pairing, lock screen, links, parsing

## Summary
- ios-01, 02, 03: pair and join links wait for the owner's confirmation (an alert names the server and host; also on the pairing sheet). Lock-screen Approve asks for Face ID. Approvals the server cut show a marker and are Deny-only on every iOS path (Home card, chat card, peer card, Settings list, notification action, `resolvePending`). `GET /api/approvals` now carries `detail`, `command` and `detailCut`, and flags any text it shortens.
- ios-04, 13: widget-press and share intake wait for unlock. While the phone is locked, notification bodies read "Open Boathouse to see it." and a "Hide notification details while locked" setting (on by default) controls it.
- ios-05, 06, 11: `applyArchetype` builds its query with URL query items; deep links `connect/<plugin>` and `code/<agent>/<session>` are parsed with the desktop's segment rules; MJPEG frame length is checked (negative and over 16 MB are rejected).
- ios-09, 10: one URL rule (`PairingInput.isAllowed`) for every path, with tight ATS (local networking plus an insecure-HTTP exception for `ts.net` only); the server lists its https `.ts.net` name first and the app warns on a raw http tailnet address. Keychain reads tell missing, unreadable and corrupt apart, and an unreadable list blocks saves.
- ios-07, 12: the Live Activity asks for a push token only when the Info.plist flag is set (signed path unverified). `UIBackgroundModes: audio` is kept after review 1 showed hands-free and call sessions rely on it.
- ios-08 is not in this package.

## Tests
- Swift: `ios/BoathouseKit/Tests/BoathouseKitTests/QFF2Tests.swift`, one test per finding, plus `testPendingListCutCardIsDenyOnlyAndSensitive` (it does not compile without the fix).
- Server: `standing.test.ts` "GET /api/approvals carries the card text and flags a cut one" fails at the parent (9 pass, 1 fail). `devices/mesh.test.ts` reads the owner's self entry through `GET /api/mesh` and fails when `mesh.ts` stops listing the serve name first (4 pass, 1 fail).
- Review 3: `tsx --test mesh.test.ts standing.test.ts approvals.test.ts` 51 pass, 0 fail. `tsc --noEmit -p tsconfig.json` in `packages/server` exit 0. `pnpm test:scoped --no-e2e` exit 0 (11 of 11 in the last suite). `tsx --test delegate.test.ts outside.test.ts` 63 pass, 0 fail.
- Review 3: `swift test --skip EventStreamTests` (BoathouseKit): 416 run, 1 failure, `ThemeSyncTests.testCatalogMatchesDesktopThemes`. Neither the test nor the theme file is in this diff, so it comes from build. Review 2: `xcodebuild build` for the iOS Simulator, unsigned: BUILD SUCCEEDED.
- The full server suite fails in files this branch does not touch (approval table golden, route classification, core imports, WeakMap, prompt budget, snapshot golden); they fail on a clean origin/build too.

## Review
- `audit-1219/qa/reviews/QF-F2-1.md` (changes: four blockers, cut-card gate bypass, audio mode, ATS and tailnet link, first-run alert), `QF-F2-2.md` (changes: broken mesh test, full-suite delta unproven), `QF-F2-3.md` (pass).
- Passing verdict: review 3, head af4987068. The branch head is af4987068, so it equals the reviewed head.
- At review 3 the branch was 14 commits behind build; `git merge-tree` is clean. Merge build into the branch before merging.

## Notes
- Behaviour the owner will notice: a pending approval with long or cut text (a summary over 300 characters counts) shows "Part of this is cut..." and is Deny-only on the phone, in Settings and through the notification (which opens the app). A raw http tailnet IP is warned about; use the https `.ts.net` name. Plain http to a tailnet IP passes the app rule but ATS cannot except an IP range (unverified on a device).
- Open minor items: `aps-environment` is `development` in the entitlements file and needs `production` for distribution (signing unverified); a long `detail` with a short command is cut without the flag in `prompts.ts` (pre-existing, covered by the phone's 600-character limit); the notification Approve path and Live Activity signing are device-untested.
- QA before install: pairing alert on a real `boathouse://pair` link (locked and unlocked), Face ID on lock-screen Approve, the cut marker, http to a tailnet IP versus the `.ts.net` name, notification text while locked.
- No screenshots: no layout change beyond one line of text on the Home card.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
