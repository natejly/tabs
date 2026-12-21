# Native-Mac audit: window chrome and native integration (main process)

Scope: `packages/desktop/src/main`, `src/preload`, `build/`, `electron-builder.config.mjs`, read at origin/build (`wt.noindex/nm-shots`, Electron 45.3.4).
Evidence method: code read of every `new BrowserWindow` (11 sites), `Menu`, `Tray`, `Notification`, `dialog` call, plus one runtime dump of Electron 45.3.4's default application menu (throwaway script in the scratchpad, accessory policy, no Tabs code). REFERENCE-HIG.md does not exist yet, so no numbers are taken from it; where a pixel value matters the row says "measure from imessage-ref.webp / a live capture".
Not run: no Tabs window was launched, so rows marked (verify) are code-derived and need one capture to confirm.

## Summary

| ID | Title | Severity | Effort |
|---|---|---|---|
| W-01 | View menu ships Reload, Force Reload, Toggle Developer Tools in production | high | S |
| W-02 | No Help menu at all (and the Help appends are dead code) | high | S |
| W-03 | Menu bar holds about a quarter of the app's commands | high | M |
| W-04 | Title bar double-click does nothing | high | S |
| W-05 | Every app-chrome right-click is an HTML menu (33 handlers, 22 files) | high | L |
| W-06 | All scroll bars are hidden app-wide | high | S |
| W-07 | App icon is a flat .icns (macOS 26 "icon jail") | high | M |
| W-08 | Edit menu: duplicate Paste and Match Style, Find after Speech, no Spelling/Transformations | medium | S |
| W-09 | ⌘W never closes a window; Close Window moved to ⌘⇧W | medium | S |
| W-10 | ⌘Q is hold-to-quit (Chrome's), not instant | medium | S |
| W-11 | View menu: "Toggle Sidebar" ⌘B, "Toggle Full Screen", no ⌃⌘S | medium | S |
| W-12 | Menu items never update enabled or checked state | medium | M |
| W-13 | Traffic-light position is built on Big Sur geometry | medium | S |
| W-14 | Pop-out windows are not drawn like the main window | medium | M |
| W-15 | Basic-auth sign-in is an HTML page in a window | medium | M |
| W-16 | Text-field and link menus miss Look Up, Share, Services, Spelling and Grammar | medium | M |
| W-17 | No Dock menu | medium | S |
| W-18 | Notifications have no actions, no grouping | medium | M |
| W-19 | App theme is applied to the OS only after the renderer loads | medium | S |
| W-20 | Accent colour reaches only two glass surfaces; highlight colour unused | medium | M |
| W-21 | Close hides the window; full screen and Window menu not handled | medium | S |
| W-22 | Page context menu has no Look Up or Share | low | S |
| W-23 | App-menu Settings… has no separator; About panel is bare | low | S |
| W-24 | Hard-coded white backgrounds on popup, snap-shot and helper windows | low | S |
| W-25 | Quick entry is a floating window, not an NSPanel | low | S |
| W-26 | Window restoration drops full screen, display and hidden state | low | S |
| W-27 | Files dropped on the window or the Dock icon do nothing useful | low | M |
| W-28 | App chrome has no explicit zoom guard | low | S |
| W-29 | Tray menu: "Quit", no Quit Tabs, duplicates the Dock badge | low | S |
| W-30 | No tabbing identifier and no tab items in the Window menu | low | S |
| W-31 | Splash and permission helper windows are bare frames | low | S |
| W-32 | Web-text editing limits (smart quotes, autocorrect) | low | L |

32 rows, 7 high.

---

### W-01 View menu ships Reload, Force Reload, Toggle Developer Tools in production
- Evidence: runtime dump of Electron 45.3.4's default menu (what `Menu.getApplicationMenu()` returns when the app sets none): `View > Reload [reload] CmdOrCtrl+R`, `Force Reload [forcereload] Shift+CmdOrCtrl+R`, `Toggle Developer Tools [toggledevtools] Alt+Command+I`. `main/index.ts` never builds its own menu; it appends to the default (`index.ts:264-321`) and rebuilds from the live items with `menuTpl` (`menuTpl.ts:4`), which keeps those roles. Nothing is gated on `app.isPackaged`. `index.ts:285` adds a second "Hard Reload" ⌘⇧R next to the role's "Force Reload" ⇧⌘R.
- Native target: Finder, Messages, Mail and Notes have no Reload and no developer tools in View (HIG, Menus: "Don't display app-specific commands that don't belong"; Electron docs, Menu roles). Developer items belong behind a hidden or dev-only switch.
- Fix: build the application menu from an explicit template in a new `main/appMenu.ts` instead of mutating the default. Drop `reload`, `forceReload`, `toggleDevTools` roles; keep "Dev mode" (already exists) and put DevTools under the existing View > Developer submenu, shown only when `getDevMode()` or `!app.isPackaged`. "Reload" becomes the Browser tab's reload (`web('reload')`), ⌘R labelled "Reload This Page", enabled only with a Browser tab in front. Remove the duplicate Hard Reload/Force Reload pair. Files: `index.ts`, new `appMenu.ts`, `menuTpl.ts`.
- Severity: high. Effort: S.

### W-02 No Help menu at all (and the Help appends are dead code)
- Evidence: runtime dump shows top-level menus App, File, Edit, View, Window only; there is no `help` role item. `index.ts:294` `appendToMenu(menu.items, 'help', item('Report an Issue…'...))` and `index.ts:309-313` `menu?.items.find((i) => i.role === 'help')?.submenu` (appends "Reveal logs") both find nothing, so neither item is ever shown. The Help search field macOS draws for a `help` menu does not exist.
- Native target: every Mac app has a Help menu whose first row is the system search field (HIG, Menus > Help menu; Electron `role: 'help'`). Typing in it searches all menu items.
- Fix: add `{ role: 'help', submenu: [Tabs Help, Keyboard Shortcuts, Report an Issue…, Reveal Logs] }`. macOS adds the search field itself. Files: the new `appMenu.ts`, remove the two dead blocks in `index.ts`.
- Severity: high. Effort: S.

### W-03 Menu bar holds about a quarter of the app's commands
- Evidence: `shared/appChords.ts:9-18` defines 50 chords (`APP_CHORDS`). Menu items that exist: Open Location, Print, Stop, Hard Reload, Developer (2), Actual Size/Zoom In/Zoom Out, Dev mode, Toggle Sidebar, History (Back, Forward, Full History), Find (4), Settings…, Close Window. No menu item for New chat ⌘N, Open/Quick switcher ⌘K, Stop ⌘., Stage ⌘I, Thread ⌘T, Reopen ⌘⇧T, Layout and split chords (⌘⌥1-3, ⌘⇧\), Files ⌘⇧E, Bot 1-9 ⌘1-9, sections ⌃1-3, Approval ⌘⇧A. `File` is `Close Window ⌘⇧W`, `Open Location…`, `Print…` (runtime dump plus `index.ts:284`).
- Native target: macOS shows every command and its shortcut in a menu; users discover shortcuts there and Help search finds them (HIG, Menus: "Make every command available in a menu"; Messages: File > New Message ⌘N, Window > Messages, Edit > Find…).
- Fix: generate the menu from `APP_CHORDS` plus a label table in one place (`appMenu.ts`): File (New Chat, Open…, New Bot, Pop Out, Close ⌘W, Print…), View (Show/Hide Sidebar, Show/Hide Stage, Layout submenu, Enter Full Screen), Go (Back, Forward, Bot 1-9, Sections), Window (Minimize, Zoom, tab items, Bring All to Front). Items use `registerAccelerator: false` and send the existing IPC/`web:nav` message, so `appChords.ts` stays the single source (constraint). `appKeys.ts` `applyChords` already remaps accelerators on rebind; reuse it.
- Severity: high. Effort: M.

### W-04 Title bar double-click does nothing
- Evidence: no handler for a title-bar double-click anywhere in `src/main`, `src/preload` or the renderer (`git grep -n "AppleActionOnDoubleClick"` finds nothing; `dblclick`/`onDoubleClick` hits are only `StageGrid.tsx`, `ResizableEmbed.tsx`, `InlineName.tsx`). The window uses `titleBarStyle: 'hiddenInset'` (`frame.ts:30`) and the whole top strip is `-webkit-app-region: drag` (`toprail.css:2`, `openbot.css:136`, `styles.css:227`). Per the owner brief Electron does not run the system action for a hidden title bar (verify on the capture: double-click the empty strip).
- Native target: double-click on the title bar runs System Settings > Desktop & Dock > "Double-click a window's title bar to": Zoom, Minimize or Do Nothing (HIG, Windows; Finder, Messages and Notes all obey it).
- Fix: `preload` exposes `titlebarDouble()` fired from a `dblclick` listener on `.top-rail, .window-row, .main-drag` (targets that are drag regions, not buttons); main handler `desktop:titlebarDouble` reads `systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string')`: `Maximize`/unset runs `win.isMaximized() ? win.unmaximize() : win.maximize()` (macOS zoom), `Minimize` runs `win.minimize()`, `None` does nothing. Note `dblclick` does not fire inside a drag region on macOS, so use a `mousedown` count or a thin no-drag overlay with its own drag; test both. Files: `ipc.ts`, `preload/index.ts`, `toprail.css`/`openbot.css`, small hook in `renderer`.
- Severity: high. Effort: S.

### W-05 Every app-chrome right-click is an HTML menu
- Evidence: `git grep -c onContextMenu` in `renderer`: 33 handlers across 22 files: `Sidebar.tsx` 6, `SheetEditor.tsx` 3, `RoutineCard.tsx` 3, `BrowserStrip.tsx` 2, and 1 each in `AddressBar.tsx`, `BotFiles.tsx`, `BotPillMenu.tsx`, `FileMenu.tsx`, `LibraryCard.tsx`, `LibraryList.tsx`, `Lists.tsx`, `Markdown.tsx`, `PickOverlay.tsx`, `PrimitivesGallery.tsx`, `WebToolbar.tsx`, `lib/keyRules.ts`, `BrowserTab.tsx`, `SessionsPanel.tsx`, `claude-code/tab/Files.tsx`, `TermPane.tsx`, `PrLink.tsx`, `ui.tsx`. They render `ui/Menu.tsx`; no IPC pops a native menu (`git grep -n "popupMenu\|desktop:menu"` is empty). Only text and link menus are native (`webMenu.ts:61`, `:104`).
- Native target: context menus are NSMenu: vibrancy material, system font and 13pt rows, 5pt radius (26: larger), shadow outside the window frame, keyboard type-ahead, submenu behaviour, Services, and they can extend past the window edge (HIG, Context menus; Finder, Messages).
- Fix: add `desktop:popupMenu(template, x, y)` returning the chosen id (`Menu.buildFromTemplate(...).popup({ window, callback })`, ids only cross IPC, click handlers stay in the renderer). Give `ui/Menu.tsx` a `context` mode that calls it on macOS and falls back to the HTML menu elsewhere or when the menu has custom rows (sliders, search fields: these two are the only reasons to keep HTML). Convert the 33 call sites through the primitive so no site changes. Files: `main/ipc.ts`, `preload/index.ts`, `ui/Menu.tsx`, `docs/ui/REFERENCE.md`.
- Severity: high. Effort: L.

### W-06 All scroll bars are hidden app-wide
- Evidence: `renderer/src/styles.css:215-216`: `* { scrollbar-width: none; }` and `::-webkit-scrollbar { display: none; width: 0; height: 0; }`; the one exception is `.codeblock pre` (`styles.css:928`). `.rail-scroll` repeats it (`:545-546`).
- Native target: Chromium on macOS draws the system's overlay scrollers, which follow System Settings > Appearance > "Show scroll bars" (Automatically, When scrolling, Always). With a mouse and "Always", every scroll area shows a track; with a trackpad the thumb flashes on scroll (HIG, Scroll views).
- Fix: delete the global rule so Chromium draws the native scroller; keep `scrollbar-width: none` only on rails and strips that are deliberately paged (tab strip, chip rows). Do not set `::-webkit-scrollbar` styles, because that switches off the native overlay scroller. Main process needs nothing. Files: `styles.css`, plus any `.bs-scroll`/strip rules that rely on it; re-check the edge-fade masks.
- Severity: high. Effort: S.

### W-07 App icon is a flat .icns (macOS 26 "icon jail")
- Evidence: `electron-builder.config.mjs` `mac.icon: 'build/icon.icns'`; `build/` has `icon.icns`, `icon.png`, `icon.svg`, `icon-sizes/` and no `.icon` bundle or `Assets.car`; `index.ts:242` sets the dock icon from `icon.png` in dev. `afterPack.mjs` only flips fuses.
- Native target: since macOS 26 an app without an `Assets.car` icon (Icon Composer `.icon`, `CFBundleIconName`) is drawn inside a grey rounded plate in the Dock, Launchpad and Cmd-Tab, visibly smaller than every other icon (Apple, "Creating your app icon using Icon Composer"; Electron docs, Application Distribution).
- Fix: author `build/Tabs.icon` in Icon Composer from `icon.svg` layers; in `afterPack.mjs` run `xcrun actool Tabs.icon --compile <app>/Contents/Resources --app-icon Tabs --platform macosx --minimum-deployment-target 26.0 --output-partial-info-plist …`, then add `CFBundleIconName: Tabs` through `mac.extendInfo`. Keep `icon.icns` for older systems. Files: `build/`, `afterPack.mjs`, `electron-builder.config.mjs`. Needs a packaged build to verify (not run here).
- Severity: high. Effort: M.

### W-08 Edit menu: duplicate Paste and Match Style, Find after Speech, no Spelling/Transformations
- Evidence: runtime dump: `Paste and Match Style [pasteandmatchstyle] Cmd+Option+Shift+V`, Substitutions, Speech. `index.ts:307` appends a second item `Paste as Text` with the same role and ⌘⇧V, so the menu shows two items for one action. `index.ts:301-306` appends the Find submenu after Speech (`appendToMenu` always appends). Missing: Spelling and Grammar and Transformations (Electron 45 has no roles for them). AutoFill, Start Dictation and Emoji & Symbols are added by macOS itself for an `editMenu` role (verify in a live window).
- Native target: Edit = Undo, Redo, ─, Cut, Copy, Paste, Paste and Match Style ⌥⇧⌘V, Delete, Select All, ─, Find ▸, Spelling and Grammar ▸, Substitutions ▸, Transformations ▸, Speech ▸, (system) AutoFill, Start Dictation, Emoji & Symbols (Mail, Notes).
- Fix: in the new `appMenu.ts` Edit template use roles in that order, one Paste and Match Style (⌥⇧⌘V; ⌘⇧V is a Chrome addition, add it as a hidden-accelerator alias only if a chord requires it), Find submenu in the Find slot, `{ role: 'showSubstitutions' }` etc. Spelling and Grammar gets a hand-made submenu (Check Spelling While Typing as a checkbox bound to `session.spellCheckerEnabled`, plus the system Show Spelling item left out because no public API opens that panel). Files: `appMenu.ts`.
- Severity: medium. Effort: S.

### W-09 ⌘W never closes a window; Close Window moved to ⌘⇧W
- Evidence: `menuLogic.ts:3` `CLOSE_WINDOW_ACCEL = 'CmdOrCtrl+Shift+W'`, applied at `index.ts:320`; `shared/appChords.ts:13` `close: 'Mod+W'` closes the open chat thread, never the window.
- Native target: ⌘W closes the front window (or tab); ⌥⌘W closes all; ⇧⌘W closes the window when tabs exist (Safari). Messages ⌘W closes the window and the conversation stays.
- Fix: with the one-chat-per-Bot shell, make ⌘W close the window when no thread/tab is closable and the Stage has nothing open; keep thread closing as "Close Thread" ⌘W only when one is open, and show both honestly in File (Close Tab / Close Window ⇧⌘W, as Safari does). Label the item per state (W-12). Files: `menuLogic.ts`, `appMenu.ts`, renderer `close` chord handler.
- Severity: medium. Effort: S.

### W-10 ⌘Q is hold-to-quit (Chrome's), not instant
- Evidence: `windowLifecycle.ts:52-55` `holdToQuit`: a ⌘Q press shows a hint and quits only on a second press within the gate; wired at `index.ts:318`. `state.warnBeforeQuit` gates it.
- Native target: ⌘Q quits immediately, after a sheet only if there is unsaved work (HIG, Managing app quit; Finder, Messages, Notes). Hold-to-quit is Chrome and Safari 18's own Quit-warning option, off by default in Safari.
- Fix: default `warnBeforeQuit` off; keep the running-Bots sheet (`confirmQuitRunning`, which is a native sheet, good). If kept, move it behind a Settings switch labelled "Warn before quitting". Files: `index.ts`, `windowLifecycle.ts`, the settings default.
- Severity: medium. Effort: S.

### W-11 View menu: "Toggle Sidebar" ⌘B, "Toggle Full Screen", no ⌃⌘S
- Evidence: `index.ts:267` `label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+B'`; runtime dump `Toggle Full Screen [togglefullscreen] Control+Command+F`; the comment says "the label can't track it". Dev mode ⌘⌥⇧D sits as a plain View item (`:265`).
- Native target: View > "Show Sidebar" / "Hide Sidebar" ⌃⌘S and "Enter Full Screen" / "Exit Full Screen" ⌃⌘F, labels flip with state (Finder, Mail, Notes).
- Fix: the renderer already owns the state; push it with `desktop:viewState { sidebar, stage, fullscreen }` (the main process already sends `desktop:fullscreen`) and relabel through `item.label = …`. Keep ⌘B as the app chord and show ⌃⌘S as the menu's accelerator alias (add `hidesidebar`-style chord in `appChords.ts`). Replace the role with a custom item for fullscreen so the label flips. Files: `appMenu.ts`, `appChords.ts`, `preload`, renderer store.
- Severity: medium. Effort: S.

### W-12 Menu items never update enabled or checked state
- Evidence: no `.enabled`, `.checked` or `.label` assignment after build (the only `enabled` writes are the hidden zoom roles, `index.ts:292`). `Print…`, `Stop`, `Back`, `Forward`, `Find Next`, `Open Location…`, `Hard Reload` are always enabled whatever is in front (a chat has no Back). The menu is rebuilt wholesale in `applyChords` (`appKeys.ts:20`), which also resets any state.
- Native target: unavailable commands are dimmed; checkbox items show a check (Layout, Show Stage) (HIG, Menus: "Disable menu items that don't apply").
- Fix: one `menuState` store in main (`setMenuState({canBack, canForward, hasBrowserTab, hasThread, layout…})`) fed by a throttled `desktop:menuState` IPC from the renderer; `appMenu.ts` exposes `apply(state)` that mutates `getMenuItemById(...)`. Do not rebuild the menu for state. Files: `appMenu.ts`, `ipc.ts`, `preload`, renderer hook.
- Severity: medium. Effort: M.

### W-13 Traffic-light position is built on Big Sur geometry
- Evidence: `frame.ts:6-27`: `TRAFFIC_BUTTON = 14`, `TRAFFIC_PITCH = 20`, `TRAFFIC_INSET = 14`, `TRAFFIC_Y = 13`; `darwinFrame` sets `titleBarStyle: 'hiddenInset', trafficLightPosition: {x: 14, y: 13}`; the rail width `RAIL_MIN = 76` is derived from them. `setWindowButtonPosition` is not called (Electron 45 also has `getWindowButtonPosition`).
- Native target: on macOS 26 the buttons are drawn at a larger size with more spacing and inset into the glass toolbar; Messages (imessage-ref.webp) shows the lights centred on the toolbar band with the sidebar's first row aligned beneath them. Measure the exact inset and diameter from the reference and from one capture of the live window.
- Fix: after the first `ready-to-show`, call `win.getWindowButtonPosition()` and have main publish the measured button rect (`getWindowButtonPosition` plus fixed 3-button width read through a one-off `win.getBounds()` diff) to the renderer as CSS vars (`--traffic-w`, `--traffic-cy`) so the rail, the toolbar and the first row line up on any macOS version; set the position with `y = toolbarCentre - measuredButton/2`. Keep constants only as the fallback. Files: `frame.ts`, `window.ts`, `openbot.css`, `frame.test.ts`.
- Severity: medium. Effort: S.

### W-14 Pop-out windows are not drawn like the main window
- Evidence: `popout.ts:36-40`: `new BrowserWindow({ ...b, minWidth, minHeight, title, show: false, icon, webPreferences })`: default frame, no `backgroundColor` (white flash in dark), no vibrancy, no `titleBarStyle`, no `trafficLightPosition`. `ready-to-show` shows it. Chat, session and tab pop-outs run the whole app (`apps` set) yet get a stock title bar over a differently drawn renderer.
- Native target: auxiliary windows of the same app share chrome (Notes' pop-out note, Messages' conversation window): unified title bar, same material, same traffic-light inset, `Window` menu entry.
- Fix: reuse `darwinFrame()` + `backgroundColor`/`vibrancy` from `createWindow` through a shared `baseWindowOptions()` in `window.ts`; viewers (doc, canvas, file) keep a native title bar but get `backgroundColor: windowBg()` and `titleBarStyle: 'default'` explicitly. Add the same `nativeTheme` sync. Files: `popout.ts`, `window.ts`.
- Severity: medium. Effort: M.

### W-15 Basic-auth sign-in is an HTML page in a window
- Evidence: `pageDialogs.ts:63-86` `SHEET()` builds `<input>`/`<button>` with `font:13px -apple-system`, 5px padding, default Chromium button and field chrome, loaded into a `BrowserWindow` (`:86`, 380x230, `modal` with `parent` = sheet). Plain `<button>`s with no accent default button.
- Native target: a sheet with NSAlert styling: icon, bold message, secondary text, Username and Password fields in rounded NSTextField style, default blue Sign In button, Cancel (Safari's authentication sheet; HIG, Sheets).
- Fix: style the sheet with the primitives' tokens (field, button, default-button accent, `color-scheme`) in one small shared CSS string, set `backgroundColor`, use `vibrancy: 'sheet'`; or render it through the main renderer (`ui/Dialog`) and keep the window only as the carrier. Files: `pageDialogs.ts`, shared CSS.
- Severity: medium. Effort: M.

### W-16 Text-field and link menus miss Look Up, Share, Services, Spelling and Grammar
- Evidence: `webMenu.ts:61-71` (`installAppTextMenu`) builds only the web menu's items (`webMenuLogic.ts:46-65`): Undo, Redo, Cut, Copy, Paste, "Paste and match style" (renamed to "Paste as text" at `:70`), "Select all" (sentence case at `webMenuLogic.ts:55-57`), spelling suggestions, "Check spelling while typing", Writing direction, Emoji. No Look Up, no Share, no Services, no Substitutions/Transformations/Speech, no blank-space menu (it returns when nothing is editable or selected, `:67`).
- Native target: NSTextView menu: spelling suggestions, Learn Spelling / Ignore, ─, Look Up "word", Translate, Search with Google, ─, Cut, Copy, Paste, Paste and Match Style, ─, Spelling and Grammar ▸, Substitutions ▸, Transformations ▸, Speech ▸, ─, Services ▸, AutoFill ▸, Share ▸. Title Case items (Messages, Notes).
- Fix: for the app windows build items with Title Case labels and roles (`role: 'cut'|'copy'|'paste'|'pasteAndMatchStyle'|'selectAll'|'delete'`), add `Look Up "<word>"` (`wc.showDefinitionForSelection()`, public macOS API), `Services` (`role: 'services'`), a Share submenu (`new ShareMenu({ texts: [selection] }).menu`, public), Speech (`startSpeaking`/`stopSpeaking`), Substitutions. Keep the Chrome-cased list for the browser area. Files: `webMenu.ts`, `webMenuLogic.ts`.
- Severity: medium. Effort: M.

### W-17 No Dock menu
- Evidence: `git grep -n "setMenu" -- main` has no `app.dock.setMenu`; the Dock only has the system items. Badge is set (`tray.ts:40` `app.dock?.setBadge(badgeLabel(...))`), which is the pending-approval count and is fine.
- Native target: the Dock menu lists the app's windows plus app-specific commands (Messages: New Message; Notes: New Note; Mail: New Message, Get New Mail).
- Fix: `app.dock.setMenu(Menu.buildFromTemplate([New Chat, Stop All Agents, Resume, Open Settings…]))` in `tray.ts` `refresh()` next to `setBadge`, reusing the tray's items; add `app.dock.setBadge` only when approvals exist (already). Files: `tray.ts`.
- Severity: medium. Effort: S.

### W-18 Notifications have no actions, no grouping
- Evidence: `notify.ts:21` `new Notification(opts)` with `{ title, body, silent }` only (`:55`, `:128`); no `actions`, `hasReply`, `groupId`/`threadIdentifier`, or `sound`. Approvals are the main banner, yet approving needs opening the app. Dock bounce for approvals is `critical` (`:64`), which bounces until the app is activated; `bounce('informational')` is the native choice for non-blocking news.
- Native target: Messages banners carry Reply; Calendar banners carry Accept/Decline; one notification stack per thread (HIG, Notifications; Electron `Notification` `actions` on macOS).
- Fix: approvals get `actions: [{type:'button', text:'Approve'}, {type:'button', text:'Deny'}]` plus the body; handle `action` events by calling the existing approval endpoint; chat messages use `groupId` per Bot where the Electron 45 API provides it, and `hasReply` is not needed. Switch non-approval bounces to `informational`. Files: `notify.ts`, `logic.ts`.
- Severity: medium. Effort: M.

### W-19 App theme is applied to the OS only after the renderer loads
- Evidence: `nativeTheme.themeSource` is written in one place, `ipc.ts:121` (`desktop:setTheme`), when the renderer reports the theme. `createWindow` reads `nativeTheme.shouldUseDarkColors` for `windowBg()` (`window.ts:42`, `:93-98`) and the vibrancy material before that. A Light theme on a dark Mac (or the reverse) opens with the wrong material and wrong `backgroundColor` for the first frames, then flips. `windowBg()` is only two colours (`#101010`, `#ffffff`), not the theme's `--bg`.
- Native target: apps that override appearance (Xcode with a theme) set `NSApp.appearance` before the first window; no flash.
- Fix: persist the theme id in `local-settings` (main already has `getDevMode()` etc.), set `nativeTheme.themeSource` in `app.whenReady` before `open()`, and take `backgroundColor` from `themeById(id).bg`. Files: `local-settings.ts`, `index.ts`, `window.ts`, `ipc.ts`.
- Severity: medium. Effort: S.

### W-20 Accent colour reaches only two glass surfaces; highlight colour unused
- Evidence: `accent.ts:6-14` reads `AppleAccentColor`; `glassAccent.ts` darkens it until white text passes 4.5:1; the only consumers are `--glass-sys-accent` (`main.tsx:45`), i.e. the selected Bot row and owner bubble under Liquid Glass. `::selection` uses `--accent-soft` (`styles.css:211`), not the system highlight; `AppleHighlightColor` and `systemPreferences.getColor('selected-text-background')` are never read. Listener: `subscribeNotification('AppleColorPreferencesChangedNotification')` plus focus (good).
- Native target: accent colour drives selection, focus rings, default buttons, switches, sliders and sidebar selection; text selection uses the highlight colour; both follow System Settings live (HIG, Color > System colors; Messages uses accent for outgoing bubbles).
- Fix: publish `{accent, accentText, highlight}` (add `systemPreferences.getColor('selected-text-background')`) to the renderer for all modes, not only glass; map `--accent` and `--accent-soft`/`::selection` to them when the theme is "System" (themes with their own palette keep it). Keep the 4.5:1 guard only for text on accent. Files: `accent.ts`, `main.tsx`, `styles.css`, `shared/glassAccent.ts`.
- Severity: medium. Effort: M.

### W-21 Close hides the window; full screen and the Window menu are not handled
- Evidence: `index.ts:140-146`: the main window's `close` is prevented and `win.hide()` runs; `showMain()` (`:154-160`) also calls `app.focus({ steal: true })` on every Dock click. `win.hide()` on a full-screen window leaves an empty full-screen Space on macOS (verify). The hidden window is not in the Window menu.
- Native target: red button and ⌘W close the window; the app stays running and Dock click reopens it (Messages, Mail); closing a full-screen window leaves full screen first; `activate` needs no steal.
- Fix: in the `close` handler `if (win.isFullScreen()) { win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false); return }`; on `activate` use `mainWindow.show()` without `steal` (steal only for `second-instance`/open-url); add Window > "Tabs" list entry (the `window` role lists visible windows, so `minimize` rather than `hide` is the other option). Files: `index.ts`.
- Severity: medium. Effort: S.

### W-22 Page context menu has no Look Up or Share
- Evidence: `webMenu.ts:75-114` `installWebMenu`: Chrome's list (Open link in new tab, Save as, Search the web, Translate, Inspect). No `showDefinitionForSelection`, no Share, no Services.
- Native target: Safari/Chrome on macOS add Look Up "word", Share ▸ and Services ▸ on selection (Chrome shows Look Up and Services; browser area keeps Chrome's layout, DECISIONS "Native Mac look").
- Fix: add Look Up (`wc.showDefinitionForSelection()`) after the Search entry and a Share submenu from `ShareMenu`, both only on selection or link; leave the rest. Files: `webMenu.ts`, `webMenuLogic.ts`.
- Severity: low. Effort: S.

### W-23 App-menu Settings… has no separator; About panel is bare
- Evidence: `index.ts:296` inserts `Settings…` ⌘, at the index of `services`, giving About, ─, Settings…, Services without the separator after Settings…; `index.ts:74` `app.setAboutPanelOptions({ applicationName: 'Tabs', credits: 'Everything is a tab' })` (no `applicationVersion`, `version`, `copyright`, `iconPath`). The app is `app.setName('Boathouse')` (`:61`) so default labels read "About Boathouse"/"Hide Boathouse" until `menuTpl` regexes them (`menuTpl.ts:4`).
- Native target: About Tabs, ─, Settings… ⌘,, ─, Services ▸, ─, Hide Tabs ⌘H, Hide Others ⌥⌘H, Show All, ─, Quit Tabs ⌘Q; About shows icon, name, version (build), copyright.
- Fix: build the app menu explicitly in `appMenu.ts` with `label: 'Tabs'` strings (no regex), a separator after Settings…, and complete the About options with `copyright` and `iconPath`. Files: `index.ts`, `appMenu.ts`.
- Severity: low. Effort: S.

### W-24 Hard-coded white backgrounds on popup, snap-shot and helper windows
- Evidence: `popups.ts:91` `backgroundColor: '#ffffff'` and `title: 'Popup'`; `snapShot.ts:26` `backgroundColor: '#ffffff'`; `pageDialogs.ts:86` and `permHelper.ts:34` set none (default white); `startupWindow.ts:11` page uses `Canvas`.
- Native target: windows paint the system window background and follow dark mode (`NSColor.windowBackgroundColor`).
- Fix: `backgroundColor: windowBg()` (export it from `window.ts`) on all of these; popups take the page's own background after load. Files: the four above.
- Severity: low. Effort: S.

### W-25 Quick entry is a floating window, not an NSPanel
- Evidence: `quick-entry.ts:23-34`: `frame: false`, `alwaysOnTop`, `setAlwaysOnTop(true, 'floating')`, `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true, skipTransformProcessType: true})`, and `show()` calls `app.focus({ steal: true })` first (`:55`), which brings Tabs forward over the app the owner was in.
- Native target: Spotlight and Quick Note are non-activating panels: they appear over the current app and full-screen Spaces without raising the other windows of the app. Electron: `type: 'panel'` (macOS).
- Fix: add `type: 'panel'` for the macOS variant and drop `app.focus({ steal })` when the panel is key-capable; verify keyboard focus still works. Files: `quick-entry.ts`.
- Severity: low. Effort: S.

### W-26 Window restoration drops full screen, display and hidden state
- Evidence: `windowLifecycle.ts:19-25` saves `getNormalBounds()` and `maximized`; no `isFullScreen`; restore reads the same (`window.ts:90-97`). On relaunch a full-screen window opens windowed. Pop-outs restore bounds only (`popout.ts:36`).
- Native target: macOS restores windows, Space, full-screen state and the front chat (NSWindow state restoration).
- Fix: save and restore `fullscreen`; on `ready-to-show` call `win.setFullScreen(true)` when saved. Files: `windowLifecycle.ts`, `windowLifecycleLogic.ts`, `window.ts`.
- Severity: low. Effort: S.

### W-27 Files dropped on the window or the Dock icon do nothing useful
- Evidence: `window.ts:79-92` `will-navigate`: a file dropped outside a drop zone is blocked (comment: "arrives as file:///that/file"); `index.ts:232` `open-file` accepts only `.html`; `electron-builder.config.mjs` `fileAssociations` only html/htm.
- Native target: dropping files anywhere on a Messages window attaches them to the composer; dropping on the Dock icon opens or attaches them (HIG, Drag and drop).
- Fix: a window-level `dragover`/`drop` handler in the renderer that routes any file drop to the composer attach path; on `open-file` for other types attach to the front chat; extend `fileAssociations` for common types with `rank: 'Alternate'`. Files: renderer `App.tsx`, `index.ts`, `electron-builder.config.mjs`.
- Severity: low. Effort: M.

### W-28 App chrome has no explicit zoom guard
- Evidence: `webZoom.ts:58` sets `setVisualZoomLevelLimits(1, 3)` for Browser-tab guests only; the main window never sets limits or handles `zoom-changed`; the View zoom roles are hidden (`index.ts:292`). Pinch and ⌘-scroll behaviour on the app chrome is therefore Electron's default (verify; Chromium ⌘-scroll zoom may still apply).
- Native target: app UI never scales with pinch; only content (a photo, a page) zooms.
- Fix: in `createWindow`, `win.webContents.setVisualZoomLevelLimits(1, 1)` and a `zoom-changed` handler that resets `setZoomLevel(0)`. Files: `window.ts`.
- Severity: low. Effort: S.

### W-29 Tray menu: "Quit", no Quit Tabs, duplicates the Dock badge
- Evidence: `tray.ts:30-37` items "Stop all agents", "Resume", "Open Tabs", "Quit"; the status line is a disabled first row; `tray.setTitle(count)` repeats the Dock badge.
- Native target: status items are optional; if present, "Quit Tabs", title case, no duplicate counters.
- Fix: relabel to "Quit Tabs"; make the menu-bar item opt-in in Settings (default off). Files: `tray.ts`, settings.
- Severity: low. Effort: S.

### W-30 No tabbing identifier and no tab items in the Window menu
- Evidence: `git grep tabbingIdentifier` is empty; Window menu from runtime dump: Minimize, Zoom, Bring All to Front only.
- Native target: Window menu offers Show Tab Bar, Merge All Windows, Move Tab to New Window when the app supports window tabs; Messages and Notes show the standard entries.
- Fix: set `tabbingIdentifier: 'tabs'` on the main and pop-out windows only if native window tabs are wanted; otherwise set `app.commandLine`-free opt-out via `systemPreferences.setUserDefault('NSWindowAllowsAutomaticTabbing', 'boolean', false)` before windows exist so macOS does not add "Show Tab Bar". Files: `index.ts` or `window.ts`.
- Severity: low. Effort: S.

### W-31 Splash and permission helper windows are bare frames
- Evidence: `startupWindow.ts:19` `frame: false` 320x120, plain page, no vibrancy or rounded shadow; `permHelper.ts:34` `frame: false` helper with `roundedCorners: true`, `hasShadow: true`.
- Native target: Setup and progress UI uses a standard window or a HUD (`vibrancy: 'hud'`, 10px radius).
- Fix: `vibrancy: 'hud'`, `visualEffectState: 'active'`, `roundedCorners: true`, `hasShadow: true` on the splash, matching `permHelper`. Files: `startupWindow.ts`.
- Severity: low. Effort: S.

### W-32 Web-text editing limits (smart quotes, autocorrect)
- Evidence: Electron renderers use Chromium text fields; the macOS "Correct spelling automatically", smart quotes/dashes, text replacement and inline predictive text of NSTextView do not apply. Spelling underlines work (`webMenu.ts:50-52` offers suggestions).
- Native target: Notes and Messages apply System Settings > Keyboard > Text Replacements and auto-correct.
- Fix: with public APIs only the closest is a renderer-side text-replacement pass reading `NSUserDictionaryReplacementItems` through `systemPreferences.getUserDefault('NSUserDictionaryReplacementItems', 'array')`; implement in the composer only. Record as a known limit if declined.
- Severity: low. Effort: L.

---

## Checked and already native (no row)

- Main window: `show: false` + `ready-to-show` (`window.ts:121`), `minWidth 760 / minHeight 480`, saved bounds restore with display check, `visualEffectState: 'followWindow'` (inactive sidebar when the window loses focus), transparent background under vibrancy and `#101010`/`#ffffff` otherwise, Reduce Transparency and Increase Contrast live (`window.ts:111-120`), trackpad swipe back/forward (`window.ts:131`).
- Navigation to arbitrary URLs inside the app window is blocked and sent to `openExternalSafe`; popups use the guarded handler.
- Dock badge shows pending approvals; approval banners bounce; click opens the card.
- Page zoom on Browser tabs is Chrome's, stored per site (`webZoom.ts`).
- Dialogs are `showMessageBox` sheets attached to the window in most places (`pageDialogs.ts`, `pairing.ts`, `workspaceMain.ts`); the unparented fallbacks are `confirmQuit` (uses `getAllWindows()[0]`) and `showStartupFailure`.
