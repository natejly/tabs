# iOS look: messaging shape, Apple parts

Paths are under `ios/Boathouse` unless said. Line numbers are as of 2026-12-25. Nothing here can be compiled on Linux.

## Principles
1. Looks like a messaging app: a flat list of Bots, a plain chat, one rounded composer.
2. System parts first: navigation bar, `List`, `.searchable`, `Menu`, sheets. Delete custom drawing.
3. Glass only on controls (system bars, composer, jump button). Cards and rows stay opaque.
4. Text styles only, 44 pt targets, colours from `Theme` only, SF Symbols.
5. Nothing is removed from the app; extras move one level down.
6. Where the messaging shape and Apple's guidelines disagree, Apple wins (opaque cards, system header, visible controls, large title, readable grey).

## Must not change
- Server calls, payloads, `BoathouseKit` logic.
- Approval safety: `ApprovalRules.ui`/`canAlways`, `ApprovalDetail.canApprove` and cut note, expiry, offline disable, Face ID for `ApprovalSensitivity`, the "Always allow?" confirm, owner-only errors, notification actions. No "Allow all".
- Permission and model sheets, every confirmationDialog, deep links, Lock, outbox, draft restore on failed send.
- Identifiers: `botPill chatMore crewMemberStack speakerAvatar speakerName typingIndicator statusShimmer workingPresence slashMenu fresh-divider md-table voice-overlay voice-thread terminalRow-* terminalWeb`.
- Labels: `More`, `Scroll to latest`, `Attach`, `Send`, `Hands-free`, `Hold to talk`, `Take control`, `Hand back`, text field `Type`, placeholder `Ask <name>`, `Pick a Bot`, `Scan the QR code`, `Approve`, `Deny`, terminal key labels.
- Home row accessibility label starts `"<name>, "` (UI tests use BEGINSWITH).
- `.inspector` stays on the detail stack in `RootView` (see `ipad.md` gotcha). Do not run xcodegen.
- New Swift files need hand edits to `project.pbxproj`, so add none.

## Step 0: shared pieces (programmer A, first, `App/Theme.swift`)
```swift
enum Metrics {
    static let tight: CGFloat = 4, gap: CGFloat = 8, inner: CGFloat = 12, gutter: CGFloat = 16
    static let cardRadius: CGFloat = 16, bubbleRadius: CGFloat = 20
    static let tap: CGFloat = 44, rowAvatar: CGFloat = 44, headerAvatar: CGFloat = 28, heroAvatar: CGFloat = 96
    static let bubbleWidth: CGFloat = 0.8          // share of the column
}
extension View { func tapTarget() -> some View { frame(minWidth: Metrics.tap, minHeight: Metrics.tap).contentShape(Rectangle()) } }
```
- `Theme.agentBubble` (line 40): dark themes `surface2`, light themes `surface`.
- `card(_:radius:)` (line 108): defaults `Theme.card`, `Metrics.cardRadius`.
- `AccentButtonStyle` (206): same signature; `.body.weight(.semibold)`, `minHeight: Metrics.tap`, horizontal padding 20. Keep it (the default theme's accent is near white in dark, so `.borderedProminent` would hide its label).
- `Theme.radiusBubble` = `Metrics.bubbleRadius`. Keep `glassSurface`, `GlassGroup`, `glassCircle`, `glassSheet`. Delete `glassPill` once A has removed its use.
- The default accent equals the text colour, so system toolbar buttons and the user bubble are already black/white. Other themes keep their colour.
- Haptics: `.sensoryFeedback` (iOS 17) on the view that changes. No new setting.

## Home (`Views/Sidebar/SidebarView.swift`) — A
- `NavigationStack` root becomes `List` `.listStyle(.plain)`, `.scrollContentBackground(.hidden)`, `Theme.bg`, `.navigationTitle("Bots")`, large title. Delete `top` (172), `bottom` (214), `.toolbar(.hidden…)`, both `safeAreaInset`s, `showSearch`, `searching`.
- Toolbar leading: initials button with connection dot and badge, 44 pt, label unchanged ("Profile and settings, …"); opens `AppSettingsSheet`. Unreachable also shows symbol `wifi.exclamationmark` (not colour alone).
- Toolbar trailing: `Menu` `plus`, label "New bot, task or session": New Bot, New crew, divider, `Menu("Work")` with Send a task, New coding session, Work in progress.
- Search: `.searchable(text: $query, prompt: "Search Bots and crews")`. iOS 26 puts it at the bottom itself; 17 under the title. Results as today; empty: `ContentUnavailableView.search(text:)`.
- Pinned (main + pins): first row, `LazyVGrid` of 3 (`.adaptive(minimum: 96)`), `BotCrewmate` 72 (`@ScaledMetric`), name `.caption` one line, `.plain` buttons, unread dot top right, waiting badge `exclamationmark.circle.fill` in `Theme.warn`. iPad selection: `Theme.surface2` rounded square. Label "<name>, Pinned, <preview>". Keep `botActions` context menu. At accessibility text sizes show pins as normal rows.
- Row (`ChatRow`, 483): `HStack(spacing: Metrics.inner)`, avatar `rowAvatar`; name `.headline`; time `.subheadline` `text3`; preview `.subheadline` `text3`, 1 line (2 at accessibility sizes); no separators (`.listRowSeparator(.hidden)`), no chevron (stays a `Button`). Unread: 10 pt accent dot and name stays headline. Waiting: symbol `hand.raised.fill` + "Waiting for you: …" in `warn`. Remove the white star badge (501) since pins are now tiles. Label "<name>, <time>, <preview>[, unread]".
- `BotActions` (556): add swipe leading Pin/Unpin (`pin`), Read/Unread (`message.badge`); trailing Hide/Unhide (`eye.slash`), Archive (`archivebox`, same `askArchive`). Delete stays in the context menu with its alert. Main Bot: unread only. Move the restore-on-tap (567) into the row's `open` closure.
- Sections: crews, "Unassigned", "Hidden (n)" as `Section` headers with the current buttons, `.subheadline.weight(.semibold)`; chevron SF `chevron.right` rotated, `tapTarget()` (now 28x28, 127); crew unread gets "unread" in its label (140).
- Empty/offline (`emptyState`, 103): `ContentUnavailableView` with `wifi.exclamationmark` (Retry, Backends…), `bubble.left.and.bubble.right` "No Bots yet" (New Bot), or `ProgressView` "Connecting to …". `.refreshable` stays.
- Delete `HomeBotCard` (287), `StatusDot` (428), `CountDot` (811), `AppsGridSheet` (342), `BotPickList` (398) and `showApps`: all unused after this.
- `NeedsYouCard` (238): text styles (`.caption.weight(.semibold)`, `.headline`, `.subheadline`), `Metrics.cardRadius`. Buttons and logic as they are.
- `NewBotSheet`/`NewCrewSheet`: colour circles get `tapTarget()` (712) and `.isSelected` trait.

## Shell and settings — A
- `Views/RootView.swift`: screen viewer `.sheet` -> `.fullScreenCover` (59). `BHIcon` at 29 and 168 -> SF `person.crop.circle`, `lock.fill`. Banner switch button 32x28 (148) -> `tapTarget()`; drop `minimumScaleFactor`, allow 2 lines. Toast `.footnote` stays; post it to VoiceOver with `UIAccessibility.post(notification: .announcement, …)`.
- `App/Nav.swift`: delete `EdgeSwipeBack` and the `UINavigationController` extension (no screen hides the system bar except the iPad empty state). `PlaceholderView` `.headline` is fine.
- `Views/Settings/AppSettingsSheet.swift`: pass `SettingsPagesView(open: { dismiss(); state.open($0) })`. Swatches 26x26 (153) -> `tapTarget()`, `.isSelected` on theme and accent.
- `Views/Parity/SettingsPagesView.swift` 14-86: replace the hand-drawn cards with `List` `.insetGrouped`, large title, `NavigationLink` rows with `Label`, `.badge(state.approvalBadge)` on safety. Groups: This phone (initials, connection state), usage card, a "Work" section only when `open` is given (Library `books.vertical`, Coding `chevron.left.forwardslash.chevron.right`, Crews `person.3`, Apps `square.grid.2x2`), then `SettingsIA.groups`. Fixed sizes at 35-59, 137-155 -> text styles.
- `Views/Pairing/PairingView.swift`: centred column: three still `BotCrewmate`s (our own art, hidden from VoiceOver), `.largeTitle.bold()`, one grey line, primary capsule "Scan the QR code", secondary "Paste pairing link", then `DisclosureGroup("Enter a code instead")` with today's two fields and Pair (open if `url` is filled). "Cancel" moves to a `.cancellationAction` toolbar item in a `NavigationStack`. Title says "Tabs".
- `Views/Work/QuickComposeSheet.swift`: unchanged apart from text styles.

## Chat (`Views/Chat/ChatView.swift`) — B
- Delete `circle` (337), `topBar` (341) and `.toolbar(.hidden…)` (154). Use `.navigationBarTitleDisplayMode(.inline)`, `.toolbarRole(.editor)` (system back, no back text).
- `.principal`: phone: `Button` with avatar `headerAvatar` + name `.headline`, status `.caption2` `text3` under it while busy; id `botPill`, same hint; opens details. Crew: the existing `crewHeader` menu, avatars 26.
- Trailing `Menu` `ellipsis`, label "More", id `chatMore`. Sections: Model, Permissions / Library, Computer, Coding / Past threads, Bot settings, Start fresh.
- iPad (`state.split`): same principal, plus trailing `display` "Computer" and `folder` "Toggle files".
- List: `Theme.bg` (not `page`), row spacing 8 (2 inside a run: offset -6 replaces -10 at 100 and 216), gutter 16. Stamp `.caption` `text3`. "Load earlier" `.footnote` with `tapTarget()`.
- Empty: `ContentUnavailableView` "No messages yet". Error: keep `LoadNote`. Loading before first page: centred `ProgressView`. Offline bubbles keep Sending / Not delivered; Retry and Delete (≈OutboxBubble) get `tapTarget()`.
- Jump button: `Image(systemName: "arrow.down")`, centred above the composer, `glassCircle()`, same label.
- Add `.sensoryFeedback(.impact(weight: .light), trigger: state.sends[id] ?? 0)` and `.warning` when `sheetCandidate` becomes non-nil.
- `TypingBubble`, `StatusShimmer`: `agentBubble`, `.body`; keep Reduce Motion paths.

## Messages and cards (`Views/Chat/EntryRow.swift`) — B
- Text `.body` (258, 264, 337, 354; `ChatView` 488), padding 14x10.
- User bubble: keep `Theme.accent`/`accentFg`, radius 20 all corners; 6 pt only where a run joins (no tail: `OwnerBubble.shape`, 279). Width: replace `UIScreen` (281) with `.containerRelativeFrame(.horizontal) { w, _ in w * Metrics.bubbleWidth }` used as a max (wrap so short text still hugs); if that stretches the bubble, use `.padding(.leading, 56)` only.
- Bot bubble: `agentBubble`, same shape mirrored, `Spacer(minLength: 40)`.
- Cards (`Card`, 165; DocCard, OpenRow, plan, questions, choice, widget): `card()`; titles `.subheadline.weight(.semibold)`; primary button trailing; no glass. Choice options: rows with a lettered square A, B, C, min 44, `.isSelected`.
- File card (`DocCardView`): keep thumbnail. `OpenRow`: symbol 44 tile, title, detail.
- `HandoffCard` (113): buttons "Take control" (primary), "Open screen", "Cancel"; wrap with `ViewThatFits` (H then V).
- `ReactionMenu` (403): `ControlGroup` of emoji with `.controlGroupStyle(.compactMenu)` (iOS 16.4, guard; plain buttons before), then Reply `arrowshape.turn.up.left`, Copy `doc.on.doc` (new, pasteboard only).
- `QuoteButton` (366): outline capsule, `tapTarget()`. Reaction pills 44 high.
- `CanvasEmbedRow`: open button 36x28 (885) -> 44; symbol `arrow.up.right.square`; resize handle gets `.accessibilityAdjustableAction`.
- All `BHIcon` (≈215, 220, 468, 578, 751, 881) -> `checkmark`, `chevron.right`, `macwindow`.

## Approvals (`ApprovalCardView.swift`, `ApprovalSheet.swift`) — B
- Card: text styles replace 38, 42, 43, 91. Order: who + badge, title `.headline`, summary `.subheadline`, warnings, expiry, buttons.
- Buttons: "Not now" (left, bordered, label `Deny`), "Approve" (right, filled mate/`onMate`, label `Approve`). "Always allow", "Allow for this chat", "Make this a rule" move into one `Menu("More options")`, 44 pt; same actions and confirm. Keep the chat-scope caption and "Reconnect to answer."
- Status shown by word plus symbol (`checkmark.circle.fill`, `xmark.circle.fill`, `clock`), not colour alone. `.sensoryFeedback(.success/.error)` on status change. Resolved line `tapTarget()`; replace `onTapGesture` with a Button.
- Sheet: fixed sizes 50-114 -> `.title2.bold()`, `.body`, `.footnote`; wrap in `ScrollView`; detents `[.medium, .large]`; Details becomes `DisclosureGroup`; drop `presentationCornerRadius`. Face ID rule unchanged.
- `PlanCardView`: symbol size via `.caption`; "N done" `tapTarget()`.

## Composer (`Views/Composer/ComposerView.swift`) — B
- `GlassGroup { HStack(alignment: .bottom, spacing: 8) }`: (1) `plus` in `glassCircle()`, label Attach; (2) pill `glassSurface(RoundedRectangle(cornerRadius: 22))` with the field (`.body`, 1...6), mic, action.
- Remove the Bot-colour stroke. Mic `mic`, 44x44 (now 36x44, 167), add `.accessibilityAction` that starts/finishes dictation so VoiceOver can use it. Send `arrow.up` in a filled accent circle; hands-free `waveform` same size. Both drawn 32 inside a 44 target.
- Attach menu: Photo library, Camera, Document (as now).
- Reply: outline pill above the field, `xmark` 44 pt, label "Clear reply". `removeX` (222) 44 pt hit.
- Recording: keep the line, text "Listening" on phone (⌘D/Esc hint only with hardware keyboard or iPad).
- Halted: red line with `stop.circle.fill`. Slash menu `.subheadline`/`.footnote`, rows 44.
- Keep iPad Return / Shift+Return.
- From the fourth line, an expand button (label "Edit full screen") above the mic and Send opens the same draft on the whole screen: a `TextEditor` on the composer's own text, its attachments below, Done and Send, and the "Replying will skip the pending card" caption under the bar when the composer has it. No copy of the draft, so closing it loses nothing. `LongDraft` (BoathouseKit) decides when.

## Bot details — C
`BotDetailsView.swift` (signature unchanged), `List` `.insetGrouped` in a sheet with Done:
1. Centred avatar `heroAvatar`, name `.title2.bold()`, status `.subheadline`.
2. Computer (`display`, "Active" while working; sets `state.screen` after `dismiss()`), Library (`books.vertical`, same as chat's `openLibrary`).
3. Routines: `RoutineCard` rows from `api.routines(agentId:)`; hidden when empty. "Run now" follows the run it started (`RunNow` in BoathouseKit); the page reloads its rows when that run ends (`reloadsRoutines`).
4. Context row, Model, Permissions, Bot settings; standing approvals with Revoke.
Line 30 -> text style; ring 34 pt uses `@ScaledMetric`.
- `BotControls.swift`: `SubtitleRow` chevron (50) `.footnote`; sheets otherwise as is.
- `BotEditorView.swift`: only 44 pt targets and text styles.
- `Parity/Shared.swift`: `RoutineCard` loses its own box (plain list row; lines ≈125-133), Toggle labelled with the routine name (now ""), prompt expands by Button. `LoadNote` retry `tapTarget()`.

## Computer (`Views/Chat/ScreenView.swift`) — C
- Black full screen: `NavigationStack`, `.toolbarColorScheme(.dark, for: .navigationBar)`, leading `xmark` "Close", principal avatar + name, no inner full-screen button or second cover (delete the `full` state, its expand button and `fullScreenCover`).
- Picture fills the middle. Bottom `safeAreaInset` on a `.regularMaterial` bar: "Take control" (primary) or "You're in control. The Bot is paused.", note field, "Hand back", type field + Send. Keep password refusal.
- `Color.black` here is the viewer's surround and may stay. Asleep/Wake/Connecting/error states unchanged.

## Call, library, viewers — C
- `TalkView.swift`: fixed sizes (125-215, 301, 310) -> text styles; "Listening" `.title.bold()`; "Open"/"Close" 44 high (now 32); avatar 220 and controls scale down with `ViewThatFits` at large text. `.white` on `bad` (196) -> `Theme.bg`. Keep identifiers.
- `LibraryView.swift` (100-167, 260), `ContextView`, `FilesView`, `ViewerSheet`, `Work/CodeReviewView`: fixed sizes -> text styles, `BHIcon` -> SF Symbol, no layout change.
- Widgets, Live Activity, notifications: no change in this pass.

## Three programmers (no shared files)
| A: home and shell | B: chat | C: details and viewers |
|---|---|---|
| App/Theme.swift (first), App/Nav.swift | Chat/ChatView, EntryRow | Chat/BotDetailsView, BotControls, ScreenView, TalkView |
| RootView, Sidebar/SidebarView | Chat/ApprovalCardView, ApprovalSheet, PlanCardView | Parity/BotEditorView, Shared, ContextView, LibraryView, FilesView |
| Settings/AppSettingsSheet, Parity/SettingsPagesView | Composer/ComposerView, Attach/AttachmentPreview | Viewer/ViewerSheet, Work/CodeReviewView |
| Pairing/PairingView, Work/QuickComposeSheet, IPadLayoutUITests | BoathouseUITests/ScreenUITests | |
- B and C start once step 0 is in.
- UI tests (B): replace `app.buttons["Back"]` with `app.navigationBars.buttons.element(boundBy: 0)` (as `TerminalUITests` does), in `testChatOpensAtBottom`, `testLongHistoryOpensAtLatest`, `testTypingIndicator`, `testCrewSpeakerAvatars`. `testScreenControls` must pass unchanged.
- A: `IPadLayoutUITests` finds "Grok" with `label CONTAINS`; keep that true for a pinned tile.
- Later, not now: stacked-approval paging, full-screen draft editor, unread count on back, floating "Needs you" pill, lock screen widget shapes.

## APIs (checked against developer.apple.com on 2026-12-25)
| API | iOS |
|---|---|
| `searchable`, `presentationDetents`, `toolbarRole`, `UnevenRoundedRectangle`, `ViewThatFits`, `badge`, `toolbarColorScheme` | 16.0 |
| `ControlGroupStyle.compactMenu` | 16.4 |
| `ContentUnavailableView` (and `.search`), `sensoryFeedback`, `containerRelativeFrame`, `onKeyPress`, `inspector`, `defaultScrollAnchor(_:)` | 17.0 |
| `swipeActions`, `refreshable`, `regularMaterial` | 15.0 |
| `accessibilityAdjustableAction` | 13.0 |
| `onScrollGeometryChange`, `defaultScrollAnchor(_:for:)` (already guarded) | 18.0 |
| `glassEffect`, `GlassEffectContainer`, `Glass` (already guarded in Theme) | 26.0 |
iOS 17-18 fallback for glass is the existing `ultraThinMaterial` path; Reduce Transparency gives an opaque surface. On iOS 26 system bars, toolbar buttons and search get glass without any code.

## Check before done (on a Mac)
Build for iOS 17 and 26 simulators; run `ScreenUITests`, `IPadLayoutUITests`; look at dark, light, one colour theme, largest accessibility text, VoiceOver on home, chat and an approval, Reduce Motion, iPad split and Slide Over.
