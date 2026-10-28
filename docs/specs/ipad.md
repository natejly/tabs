# iPad app

Phase 1: the iOS app runs natively on iPad (universal build). iPhone behaviour is unchanged.

## Done
- Universal target: `TARGETED_DEVICE_FAMILY = "1,2"` (app + UITests, Debug/Release) in `project.pbxproj` and `project.yml`. Info.plist and `project.yml` add `UISupportedInterfaceOrientations~ipad` (all four). `UIRequiresFullScreen` is absent so Split View and Stage Manager work. Edited by hand; do not run xcodegen (drops mic/audio/UITests settings).
- Layout (`RootView`): `NavigationSplitView` (sidebar 280/320/400, detail `NavigationStack` rooted at a "Pick a Bot" empty state) when `idiom == .pad && horizontalSizeClass == .regular`. Everything else (iPhone incl. Pro Max landscape, Slide Over, narrow Stage Manager) keeps the plain `NavigationStack`. `path` is not cleared on size changes.
- `AppState`: `split`, `showNewBot`, `open(_:)` (split replaces `path = [d]`, phone appends), `orderedBotIds` (main, pinned, crew members, recent; de-duplicated; from `Rail.model`).
- Sidebar rows (`ChatRow`): in split a `Button` calling `state.open` with a `Theme.surface2` selected background; `NavigationLink` on the phone. `.hoverEffect(.highlight)` on rows, `.hoverEffect()` on chat circle buttons.
- `ChatView` top bar in split: no back button, header top-leading, "Toggle files" button before the menu (Bot chats only), persisted in `@AppStorage("ipad-inspector")`.
- Files inspector: `.inspector` on the detail stack in `RootView` showing `FilesView(agentId:)` for `path.first` when it is a Bot chat (280/340/420).
- Connection banner: stacked above the split view (a top `safeAreaInset` does not inset `NavigationSplitView` columns); compact keeps the inset.
- Composer: Send has Cmd+Return. On iPad a hardware Return sends and Shift+Return inserts a newline (`onKeyPress`, same guard as the Send button).

| Shortcut | Action |
|---|---|
| Cmd+N | New Bot |
| Cmd+1..9 | Open Bot 1..9 in sidebar order |
| Cmd+[ / Cmd+] | Previous / next Bot |
| Opt+Cmd+I | Toggle Files inspector |
| Cmd+Return | Send |
| Return / Shift+Return | Send / newline (iPad, hardware keyboard) |

Gotcha: a nested `NavigationStack` inside the inspector content, or `.inspector` attached in `ChatView`, made the pushed chat silently not appear in split (empty state stayed). Keep `.inspector` on the detail stack and the content a bare `FilesView`. Cost: no nav title in the inspector, and opening a file pushes its viewer onto the detail stack (`path = [chat, viewer]`).

## Verified
- `swift test --package-path ios/BoathouseKit`: 200 tests, 0 failures.
- `xcodebuild build` Boathouse for iPad Pro 13-inch (M5) and iPhone 18 Pro simulators: pass.
- `IPadLayoutUITests` on iPad Pro 13-inch (M5): pass (empty state and sidebar row coexist, tap opens composer, sidebar stays).
- `ScreenUITests` on iPhone 18 Pro: all pass except `testTypingIndicator`, which fails identically on `origin/build` (pre-existing).

## Untested
Hardware keyboard (shortcuts, Return/Shift+Return), pointer hover, Stage Manager / Split View / Slide Over resizing, real device.

## Next phases
- P2: Mac-style details pane parity (Bot details, context, routines as inspector tabs); viewer opens in the detail or inspector instead of pushing; crew inspector.
- P3: multi-window (`UIApplicationSupportsMultipleScenes`, open chat in a new window, drag a row to make a window); drag-and-drop files into the composer; pointer context menu on rows.
- P4: Pencil/Scribble; Mac Catalyst evaluation; arrow-key navigation of the sidebar list; Esc shortcut; iPad UI tests for rotation.
