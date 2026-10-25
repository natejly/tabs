# QA 2026-10-25 — shard: layout + iOS parity

Base: origin/build at 6c08b696. Scope narrowed by the coordinator to flows changed by PRs #195-#222 (#216 routines/crew details, #210/#217 fullscreen, #204 HTML render). Context tab and split-screen drag were not touched by those PRs and were not re-tested. Headless only: Playwright/Electron against a throwaway fake-provider server (own port/data root), desktop unit tests, and an iOS simulator build (no xcodegen, no device). No packaged build.

New spec: `packages/desktop/e2e/pr/qa-layout-ios-1025.spec.ts` (5 tests, passes on large-dark and small-light).

| Area | Result | Evidence |
|---|---|---|
| Cmd+I agent details: Routines section | PASS | new spec test 1: a seeded routine is listed under the Routines heading |
| Cmd+K empty search: Routines, New routine, New bot, New crew | PASS | new spec test 1; `feat-agent-details-routines.spec` |
| Crew right-click, Details (Dev mode) | PASS after fix | **bug:** choosing Details from the Bot/crew context menu while a different chat was showing did not open the pane. `select()` remounts `Chat`, but `requestPane` emitted `open-pane` immediately, so the outgoing chat consumed the request. Fixed in `Sidebar.tsx` (`showDetails`: emit only when that chat is already showing; otherwise the new `Chat` consumes it on mount). New spec test 2 covers a crew; the same code path serves Bots. The crew context menu only exists in Dev mode (by design since the Dev mode rename); outside it, crew Details is reachable with Cmd+I |
| Library fullscreen: back arrow, Esc, Edit, X to library | PASS | new spec test 3, `fix-fullscreen-back-arrow.spec`, `library-fullscreen.spec` |
| No auto-open when a bot writes a file | PASS | new spec test 5 (file created over the API while the chat is open: no viewer, pane or side panel). The old test in `fix-fullscreen-back-arrow.spec` looked for a button that does not exist and always timed out; removed |
| HTML files render in a `canvas://f` sandbox, Edit source/Rendered toggle | PASS | new spec test 4: `src` starts with `canvas://f/`, sandbox has `allow-scripts` without `allow-same-origin`, script-bearing HTML renders |
| iOS simulator build | PASS after fix | **bug:** `CrewDetailsView.swift` (#216) was never added to `project.pbxproj`, and #217 passed an `agentId` that does not exist in `UserBubble` (`EntryRow.swift:171`). The build failed before; both fixed by hand (no xcodegen) and `xcodebuild ... generic/platform=iOS Simulator` now succeeds |
| iOS parity (read only) | PASS by reading | routines in `BotEditorView` and `CrewDetailsView`; viewer pushed on the nav stack with X to `.files(agentId)`, markdown Edit/Done, HTML via `OfflineWebView`. Not run on a device |

## Other fixes
- Removed `e2e/pr/agent-details-routines.spec.ts`: it imported a non-existent `../helpers` and duplicated `feat-agent-details-routines.spec.ts`.

## Still failing / not covered
- `palette.test` "settingsEntries: empty by default, Dev mode pages gated" fails on build already (known since #126).
- Not covered: Context tab, split-screen drag (out of the narrowed scope), Esc in the new spec (covered by `library-fullscreen.spec`), iOS UI behaviour (only compiled), packaged Electron.

Totals: desktop unit 752/753, typecheck clean, e2e new spec 10/10 (two projects), related pr specs 6/6 after the stale test removal, iOS simulator build succeeded.
