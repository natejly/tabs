# iOS parity with desktop

Audit of user-facing PRs merged into `build` (up to #192, plus #186 from `main`), as of 2026-10-25.
Desktop: `packages/desktop/src/renderer/src`. iOS: `ios/Boathouse` (app) and `ios/BoathouseKit` (Kit).
"Done*" = ported in the ios-parity-1025 branch. Nothing here is device-tested; the app builds for the simulator and Kit tests pass.

| PR | Feature | Desktop | iOS status | Notes |
|---|---|---|---|---|
| #188 | Shimmer status until tokens stream, then dots; dots clear on end/error/stop; no rowing boat | `TypingIndicator`, `WorkingMark` removed | Done | Already on iOS: `Typing.*` in Kit `SpeakerRuns.swift`/`Visibility.swift`, `StatusShimmer`/`TypingBubble` in `ChatView.swift`. Reuses `presenceLine(activity)` else "Thinking…". Bot and crew chats. `TypingTests` cover clearing. |
| #192 | Claude Code live sessions: hooks handshake, trust dialog | server | N/A | Server only. iOS doesn't show a trust-dialog `waiting` state. |
| #191 | Worker session cards | `Workers.tsx` | Done* | `BotEditorView.swift`: shell/build cards now open the Bot's screen. They were disabled before. CLI cards open Terminals. |
| #190 | Codex CLI sessions | `code/*` | Done | Generic terminals list. Codex-specific label and icon not checked. |
| #189 | Live TUI over websocket | `code/TermView.tsx` | Done* | Kit `Terminal.swift` `TermSocket`/`TermFrame` (`bearer.<token>` subprotocol). `TerminalPanel.swift` uses ws first and falls back to `term?after=` polling. Not live-tested. |
| #188 (rowing) | Rowing animation removed | | Done | |
| #187 | Context tab: TOC, category tabs, blank/error states | `ContextPanel.tsx` | Done* | `ContextView.swift` existed but wasn't in `project.pbxproj`, so build was broken. Now registered. |
| #186 | Screen legibility and zoom | `ScreenCard.tsx` | Done* | Quality comes from the server. `ScreenView.swift` adds pinch zoom (1–5x), pan, and a full-screen button. Taps are mapped through the zoom. While zoomed in, swipe pans the image instead of scrolling the Bot's screen. |
| #185 | Collapsed task-event summary line | `EntryView.tsx` | Done | `EventLineRow` in `EntryRow.swift`. |
| #184 | File card: no Edit/Close, title chevron collapse | `DocCanvasView.tsx` | Done* | `ViewerSheet.swift`: Edit button removed (Save shows when text changes), title chevron collapses the body. Close stays because a sheet needs a dismiss. No "Fullscreen" label: the viewer is already full screen. |
| #183 | Crew sender avatar top-left, first bubble of a run | `Chat.tsx` | Done | `SpeakerRow` in `ChatView.swift`. |
| #182 | Computer opens on Screen | `RightPane.tsx` | Done | "Bot's computer" opens `ScreenView`. Terminals is a separate sheet. |
| #181 / #169 | One screen per Bot | noVNC | N/A | iOS has a single polled `ScreenView`. |
| #180 / #179 / #174 / #175 / #163 / #170 | Voice: on-device transcription, AEC, barge-in, early answer | | Done | Shipped with iOS in those PRs. |
| #176 / #177 | Terminals panel, chats open at newest, crew avatars, typing dots | | Done | iOS-originated. |
| #172 | Coding session cards, Live default | `BotCoding.tsx` | Done | Full-row `NavigationLink`s in `TerminalsPanel`. Live is the server default. |
| #162 / #167 / #173 | Live CLI terminals | | Done | Kit `Terminal*.swift`. |
| #165 | Bot icons animate by state | `avatarMotion.ts` | Done | Kit `AvatarMotion.swift`. |
| #160 | Unhide bots: Hidden (N), Unhide menu | `Sidebar.tsx` | Done | `SidebarView.swift`. |
| #158 | Todo single card view | `PlanCard.tsx`, `todoDag.ts` | Done* | New `PlanCardView.swift` plus Kit `PlanOrder.swift` (dependency order, cycle-safe, cancelled hidden, "N done" fold). Dev-mode ids and edge text not ported. |
| #157 | Context window panel; voice survives hide | `ContextPanel.tsx` | Done / N/A | `ContextBarView`. Keep-alive is Electron-only. |
| #153 / #149 | Long-press / right-click Bot menu | Sidebar | Done | `.contextMenu` in `SidebarView.swift`. |
| #147 | Library full-screen viewer | `FullView.tsx` | Done | `fullScreenCover(ViewerSheet)`. Split scroll sync is desktop-only. |
| #136 | Details empty state | `RightPane.tsx` | N/A | iOS hides empty sections. |
| #135 | Jump to latest | `Chat.tsx` | Done | `ChatView.swift`. |
| #129 / #122 | Hide cancelled tasks; tasks/todo; routines card | `lib/tasks.ts` | Partial* | New Tasks section in `BotEditorView` (cancelled hidden via `PlanOrder.visibleTasks`). **Gap:** no routines toggle and no grouped Routines card. |
| #128 | File thumbnails | `FileThumb.tsx` | Done* | `FileThumb` in `FilesView`/`LibraryView` uses QuickLook through `ThumbnailCache` (image and PDF first page), falling back to the type icon. Text-crop thumbnails not ported. |
| #272 | Approvals: standing per-Bot grants, pending queue, trusted domains; Always allow only on grantable cards | Settings > Autonomy, `ApprovalCardView` `canAlways` | Done | Settings > Permissions (`AutonomySettingsView`): Autonomy level picker (same labels and PUT as desktop; no Skip-permissions confirm exists for levels), Waiting for you (approve/deny/deny all), Standing permissions (revoke via `allowTools`), Trusted domains. `ApprovalRules.canAlways` now needs `grant` and no `remember`; a 400 on Always allow shows a toast. `AutonomyModelTests`-style cases in `ParityTests`. |
| cookie-import-3 | Settings > Logins: all Bots' Chrome logins, Revoke, Renew, Import (expiry choice, sensitive typed-name rule) | `ChromeLogins.tsx` (Settings > Computer) | Done* | `LoginsSettingsView` + `LoginsImportSheet` in `SettingsPagesView.swift`, Kit `ChromeLogins.swift` (`LoginsModel`). Import waits on the Mac's Keychain prompt ("Approve on your Mac"). **Gap:** no "Sign in on the Bot's computer" button (use the Bot's Screen); device-untested. |
| #263 | `voiceAckMs` quick-acknowledgement delay | none (server setting) | Done | Picker in the phone's Voice settings (Off, 0.8, 1.2 default, 2 s), written with `patchSettings`. |
| #119 / #139 / #148 / #150 / #155 / #115–#117 | Earlier iOS parity work | | Done | |
| #111 #126 #130 #131 #137 #149(drag) #167(window) #21 #28 | Traffic lights, ⌘K, Esc exits, ⌘ badges, split-screen and window drag, sidebar resize | | N/A | Desktop-only by nature. |

## Gaps left
- Settings > Permissions has no "Always ask me before" list (desktop `Settings.tsx` Autonomy). Not built. The level picker is built.
- Routines toggle and grouped Routines card (#122/#129).
- Trust-dialog `waiting` state for Claude Code sessions (#192). Optional.
- Text-crop file thumbnails (#128) and Dev-mode todo ids/edges (#158).
- No feature on this list has been device-tested, and the websocket terminal hasn't been tested against a live server.

## 2026-11-29: delegation from the phone

Built against the current server (#1289-#1294). Compile-checked and Kit-tested only; nothing here was run against a live server or a device.

| Flow | What the phone does now |
|---|---|
| Start work | Home `+` menu and Settings > Work: "Send a task" (pick a Bot, text, photos, opens its chat; "New Bot" from the same sheet), plus the existing composer. Uses `POST /api/sendPrompt`. |
| Delegate / spawn | New Work screen (Apps grid, `+` menu): crews (Stop), missions (`/api/missions`: list, create, start/pause/resume/stop; plan and review cards still come in the crew chat), background workers (`/api/tasks`, Stop). Bots have no "spawn" API beyond these. |
| Coding sessions | Work > New coding session: Run on (machines by name with Online/Offline, offline disabled), folder from approved repos or the folder browser (adds the repo), agent, task. `CodeSessionView` shows status and machine, sends follow-ups, interrupts, stops, opens the Terminals panel. |
| Approvals | A "N need you" badge on every screen but Home opens the whole queue (`PendingQueueSheet`); Approve and Not now answer in place. App icon badge and ntfy push are unchanged. |
| Where things run | Server and machine names come from `GET /api/instance`, `/api/devices` and `/api/claude-code/machines`, not "Mac". Bot editor and Settings > General have "Run work on" Auto/Cloud/Local (`runOn`). |
| Backends | Settings > Backends (`ServersView`): pair to add, switch, rename (phone-only alias), remove. Tokens stay in the Keychain. Each backend has its own cache and unsent-message folder, so switching keeps both. Reconnect backoff is 2 s doubling to 30 s with jitter. Banner: "Reconnecting to <name>…" (non-blocking) and "Can't reach <name>. Retrying in Ns" with Retry now and Switch backend. |
| Owner grant | `GET /api/devices/me` `grant` is read; with `pnpm pair --owner --phone` the owner-only routes work (without `--phone` the server refuses the code). On a limited phone those controls are off, with a note saying how to turn them on. On a 403 the phone says it has limited access and to pair again with an owner code. |

Also fixed: the Settings list test now includes the Backends page (#1294).

Gaps:
- Per-machine "Commands on" is in the Kit API but has no screen. (Rename is in Settings > Devices, on a phone with full control.)
- Quick compose takes photos only; documents need the chat composer. There is no "new chat" API: a chat is a Bot.
- Session detail is status plus terminal; no transcript, diff or per-call approval card view (approve those through Needs you). Sessions on another machine have no terminal and no git views (server answers 409).
- Missions: no plan editor or step review UI on the phone; use the crew chat cards.
- Per-backend push (ntfy) topics are not split by backend. The backend list is not shared with the desktop's.
- The old single-server cache is discarded once on first launch; unsent messages move under the active backend.

## Pair once, reach every server
- iOS pairs with one server, then `POST /api/mesh/join` saves a token for each linked server (hourly on foreground), falls back to a server's other addresses when its host is unreachable, and the Backends list can remove (tombstoned), add by address and code, rename, and set a default. Desktop has no equivalent UI (CLI linking only). Design: docs/specs/pair-once-mesh.md.
