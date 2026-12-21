# Desktop shell: verified parity table (adversarial check 2026-12-19)

Final counts over 52 rows: have 18, partial 24, missing 9, cut 0, not_applicable 1. Corrected rows: 4 (12, 15, 19, 43 evidence).
Checked = I read the Tabs code for this row myself; "no" = mapper's row accepted unchecked.

| id | name | final status | checked | note / evidence |
|---|---|---|---|---|
| 01 | Frameless window, app-drawn title bar | partial | yes | window title is static "Tabs" (index.html), no setTitle; hiddenInset only; #1519 open |
| 02 | Window bounds restore | missing | yes | getNormalBounds only in popout.ts; createWindow always 1280x840 |
| 03 | Native app menu | partial | yes | index.ts appends Dev mode, Toggle Sidebar, Reveal logs; no Check for Updates |
| 04 | Whole-app zoom | have | no | default View roles kept |
| 05 | Reload/DevTools/mod+W | have | yes | appChords close Mod+W, OWNER_TAB_CHORDS reload |
| 06 | Quit confirmation | missing | yes | no confirm/hold code in desktop or renderer |
| 07 | Graceful shutdown/lifecycle | have | yes | window-all-closed keeps tray; hide on close index.ts:137 |
| 08 | Single instance | have | yes | requestSingleInstanceLock, second-instance -> showMain |
| 09 | Thread pop-outs | partial | yes | POP_TYPES canvas, doc, file, attachment, ui only (lib/popout.ts:4). Owner note: pop-outs deliberately exclude meetings/code sessions |
| 10 | Cross-window behaviour | partial | no | |
| 11 | Right panel tabbed surfaces | partial | yes | tabKinds.tsx lists history, canvas, code/codeview, computer, subagent, file, newtab, preview, dlview, web, botweb, browser, pane; no PR/linked/issue/device |
| 12 | Panel layout controls | have | yes | CORRECTED from partial: TopRail.tsx:77 layout buttons carry tip + shortcut (LAYOUT[l].key) |
| 13 | Maximize right panel | have | yes | Full layout, Mod+O |
| 14 | Resizable split | have | no | |
| 15 | Narrow-window layout | have | yes | CORRECTED from missing: Stage.tsx NARROW=960, below it chat and Stage take turns, no Split; stacked panes under narrow stage |
| 16 | Tab management | partial | yes | no Close others/to right, no setAudioMuted; isCurrentlyAudible only in PinnedWorkspaces |
| 17 | Preview vs kept tabs | missing | yes | 'preview' kind is a viewer, not a replaceable tab |
| 18 | Reopen closed tab | have | no | |
| 19 | Proactive panels | partial | yes | CORRECTED from missing: plugins/claude-code/sessions/SessionAutoOpen opens a Bot-started session's tab; no auto Diff/PR after a turn |
| 20 | Sidebar collapse/resize | partial | no | resize removed on purpose |
| 21 | Panel animation setting | missing | no | |
| 22 | Keyboard area movement | partial | yes | no F6 anywhere in renderer |
| 23 | Back/forward | partial | yes | no swipe/app-command/mouse button handling in main or nav.ts |
| 24 | Native context menus | partial | no | |
| 25 | Text/link/image context menu | partial | yes | webMenu.ts attaches only to browser guests (wc.on context-menu), main window has none |
| 26 | File menu / open in editor | partial | no | |
| 27 | Paste as Text | partial | yes | pasteAndMatchStyle only in webMenu |
| 28 | Deep links | partial | yes | index.ts open-url: pair, join, chat, connect; no draft link |
| 29 | Default web browser | missing | yes | electron-builder protocols only boathouse, grokbot-clone |
| 30 | Open folder from terminal | missing | yes | no handler, no launcher |
| 31 | OS drag and drop | partial | yes | NewTabCoding.tsx:376 drop attaches files only; no startDrag in desktop |
| 32 | CLI shim | missing | yes | |
| 33 | Native pickers/dialogs | have | no | |
| 34 | Theme/locale | have | no | |
| 35 | Badge, bring-to-front | have | yes | tray.ts:40 dock.setBadge |
| 36 | SnapShots capture | partial | no | |
| 37 | SnapShots app text | partial | no | |
| 38 | SnapShots settings | missing | no | |
| 39 | SnapShots setup | have | no | |
| 40 | Permission helper | partial | no | |
| 41 | Window security | have | yes | window.ts:41-67 sandbox, isolation, will-navigate, will-frame-navigate, window open handler |
| 42 | Shortcuts over browser page | have | no | |
| 43 | Bundled server, login env | have | yes | evidence corrected: server/src/main.ts:20 resolveLoginPath imports the login PATH (mapper said none) |
| 44 | Splash/failure windows | partial | no | |
| 45 | Crash recovery | partial | yes | crashes.ts:74 reports render-process-gone only, no reload |
| 46 | Full screen | have | yes | window.ts:106 desktop:fullscreen |
| 47 | Custom frontend loader | not_applicable | yes | dev URL only |
| 48 | Menu update check | partial | yes | updater.ts runs only when packaged and BOATHOUSE_GH_TOKEN set; Settings check is for plugins, not the app |
| 49 | Apple Speech bridge | missing | no | |
| 50 | Media/clipboard helpers | partial | no | |
| 51 | Toasts/dialogs | have | no | |
| 52 | Connectivity prompts | partial | no | |
