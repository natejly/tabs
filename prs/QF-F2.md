# QF-F2: iOS pairing, lock screen, links, parsing (PR #1780)

Findings: ios-01 to ios-07, ios-09 to ios-13 (ios-08 is not in this package). Full detail, all rounds: audit-1219/qa/fix-QF-F2.md.

## What changed
- Round 1: pair and join links wait for the owner's confirmation; lock-screen Approve asks for Face ID; approvals the server cut show a marker and are Deny-only; widget and share intake wait for unlock; deep links `connect` and `code`; Keychain read states; one URL rule with tight ATS; MJPEG length checks; notification text hidden while locked. Review round 1 blockers fixed (see the spec).
- Round 2 (this push): merged origin/build; `GET /api/approvals` (the Home list and the notification Approve button) now carries `detail`, `command` and `detailCut`, and flags any text it shortens. Every iOS path that reads that list is Deny-only for a cut card (Home card, Settings list, notification action, `resolvePending`). `WorkflowsView.swift:19` compile error fixed, so the simulator build passes.
- Decision recorded: ATS stays tight (local networking plus the ts.net exception); the server lists its https name first; the app warns on a raw http tailnet address; NSAllowsArbitraryLoads is never restored.

## Tests
- Server: standing.test.ts "GET /api/approvals carries the card text and flags a cut one" (10/10 in the file). With approvals.ts and the protocol file at the parent commit it fails (9 pass, 1 fail).
- Swift: QFF2Tests.testPendingListCutCardIsDenyOnlyAndSensitive (does not compile without the fix).
- `swift test --skip EventStreamTests`: 416 run, 1 failure (ThemeSyncTests, from build, not this diff).
- Server typecheck clean. Simulator build: BUILD SUCCEEDED.
- Full server suite: 6525 run, 81 fail; none in touched files; the approval-table golden fails the same on the parent.

## Behaviour the owner will notice
- A pending approval with long or cut text shows "Part of this is cut..." and only Not now on Home, in Settings, and via the notification (which opens the app).
- A raw http tailnet IP is warned about; use the https `.ts.net` name.

## Round 3
- The mesh https-first test now reads the owner's self entry through GET /api/mesh (the self route takes a link token only). It fails when mesh.ts stops listing the serve name first, and passes at HEAD.
- Full server suite on this branch vs origin/build, both under heavy load: the failing sets overlap (approval table golden, route classification, core imports, prompt budget, snapshot golden fail on both); the branch-only names pass alone. No failure comes from this package.
- Owner will notice: a pending approval whose summary is over 300 characters is Deny-only on the phone (safe direction).

## Screenshots
None (no layout change beyond one line of text on the Home card).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
