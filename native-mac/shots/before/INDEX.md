# Tabs native-Mac screenshots (before)

122 images in this folder, named `<surface>__<variant>.png`. Variants: glass-light, glass-dark = Liquid Glass on; solid-light, solid-dark = Liquid Glass off. Captured by tools/capture.mjs. Isolation check: talks to own port 46101: true; any :4000: false.

Every shot is a real window capture of the app's own test window (screencapture -l <CGWindowID>), 3200x2000 px for the 1600x1000 window (Retina), so traffic lights and native vibrancy show. The window was never focused (BOATHOUSE_NO_FOCUS): the traffic lights are the inactive grey and no focused shot exists.

## Caveats that apply to every file

- App state: origin/build 7bc2d5f89 does not build as committed on macOS. tools/build.sh repairs five source problems in memory (an untracked vite config; no tracked file was edited): (1) a `//` comment in pulls/PrDetail.tsx line 80 swallows the rest of the line; (2) ThreadFind.tsx imports `* as api` where `{ api }` is exported; (3) `./SideChat` resolves to sideChat.ts instead of SideChat.tsx on a case-insensitive disk; (4) NewTabCoding.tsx lost the `extras`/`onExtra` props of EnginePicker, so the Start coding page crashed ("This could not be shown"); (5) reviewComments.ts `load()` returns a new empty array on every read, so any coding session tab with no review comments loops in useSyncExternalStore (React error 185) and crashes. Without (4) and (5) the coding surfaces cannot be shot. These are real bugs on origin/build, not capture artefacts.
- The window is never focused (BOATHOUSE_NO_FOCUS): traffic lights are the inactive grey and the sidebar selection is the unfocused state in every file. No focused shot exists, because focusing would steal focus from the owner. BOATHOUSE_E2E_VIBRANCY_ACTIVE=1 keeps the vibrancy in its active look.
- Native menus: every menu, context menu and popover in this app is DOM-drawn, so they show in the window capture. The Quick entry window is a separate window, captured by its own window id.
- The Atlas transcript grows by one "nmapprove" turn per variant (Escape denies a waiting approval, so each variant raises a fresh one); the first variants have fewer rows above the waiting card. The error toast and approval card are real states of the fake model, not mock-ups.
- Liquid Glass off (solid-*) renders the narrow icon rail instead of the wide Bot list sidebar; that is how this build looks with the option off.
- Window sizes: main surfaces 1600x1000 (captured at 3200x2000 on this Retina display); the three `*-narrow` surfaces 900x600.
- Crew chat: the crew's own run was still "Thinking" when captured, so its transcript shows no messages.
- Coding session runs the fake codex (fakecodex.mjs) in a throwaway git repo (three changed files, +9 -2); "Skip permissions" mode. Browser area uses three local pages (Harbor Notes, Docs, Pricing) from a static server; the bookmarks bar is not shown in this build's browser toolbar.
- Typing indicators, timestamps and avatars (random shapes and colours) differ between runs.

| file | what it shows | variant | method | caveat |
|---|---|---|---|---|
| browser__glass-dark.png | Browser area: three local tabs, bookmarks bar, omnibox focused | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser__glass-light.png | Browser area: three local tabs, bookmarks bar, omnibox focused | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser__solid-dark.png | Browser area: three local tabs, bookmarks bar, omnibox focused | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser__solid-light.png | Browser area: three local tabs, bookmarks bar, omnibox focused | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-menu__glass-dark.png | Chrome-style browser menu (three-dot button) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-menu__glass-light.png | Chrome-style browser menu (three-dot button) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-narrow__glass-dark.png | Narrow window 900x600: browser area | glass-dark | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| browser-narrow__glass-light.png | Narrow window 900x600: browser area | glass-light | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| browser-newtab__glass-dark.png | New tab page in the Stage | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-newtab__glass-light.png | New tab page in the Stage | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-omnibox-suggest__glass-dark.png | Omnibox with a typed query and suggestions | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-omnibox-suggest__glass-light.png | Omnibox with a typed query and suggestions | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-tab-menu__glass-dark.png | Right-click menu on a browser tab | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| browser-tab-menu__glass-light.png | Right-click menu on a browser tab | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__glass-dark.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__glass-light.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__solid-dark.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__solid-light.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main-narrow__glass-dark.png | Narrow window 900x600: sidebar and Atlas chat | glass-dark | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| chat-main-narrow__glass-light.png | Narrow window 900x600: sidebar and Atlas chat | glass-light | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| chat-main-top__glass-dark.png | Atlas chat scrolled to the top: first owner bubble and the long markdown reply (headings, table, code) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main-top__glass-light.png | Atlas chat scrolled to the top: first owner bubble and the long markdown reply (headings, table, code) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main-top__solid-dark.png | Atlas chat scrolled to the top: first owner bubble and the long markdown reply (headings, table, code) | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main-top__solid-light.png | Atlas chat scrolled to the top: first owner bubble and the long markdown reply (headings, table, code) | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-diff__glass-dark.png | Coding session, diff view of three changed files | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-diff__glass-light.png | Coding session, diff view of three changed files | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-diff__solid-dark.png | Coding session, diff view of three changed files | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-diff__solid-light.png | Coding session, diff view of three changed files | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-files__glass-dark.png | Coding session, files view | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-files__glass-light.png | Coding session, files view | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-files__solid-dark.png | Coding session, files view | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-files__solid-light.png | Coding session, files view | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__glass-dark.png | Coding session (fake codex, throwaway git repo): timeline | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__glass-light.png | Coding session (fake codex, throwaway git repo): timeline | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__solid-dark.png | Coding session (fake codex, throwaway git repo): timeline | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__solid-light.png | Coding session (fake codex, throwaway git repo): timeline | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__glass-dark.png | Sessions list (Start coding session panel) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__glass-light.png | Sessions list (Start coding session panel) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__solid-dark.png | Sessions list (Start coding session panel) | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__solid-light.png | Sessions list (Start coding session panel) | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-terminal__glass-dark.png | Coding session, Terminal view | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-terminal__glass-light.png | Coding session, Terminal view | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-terminal__solid-dark.png | Coding session, Terminal view | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-terminal__solid-light.png | Coding session, Terminal view | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| composer__glass-dark.png | Composer with a multi-line draft focused, in the Atlas chat | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| composer__glass-light.png | Composer with a multi-line draft focused, in the Atlas chat | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| composer__solid-dark.png | Composer with a multi-line draft focused, in the Atlas chat | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| composer__solid-light.png | Composer with a multi-line draft focused, in the Atlas chat | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| confirm-delete-bot__glass-dark.png | Confirm dialog: delete a Bot (cancelled afterwards) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| confirm-delete-bot__glass-light.png | Confirm dialog: delete a Bot (cancelled afterwards) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| crew-chat__glass-dark.png | Crew group chat | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| crew-chat__glass-light.png | Crew group chat | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| ctx-bot-row__glass-dark.png | Right-click menu on a Bot row in the sidebar | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| ctx-bot-row__glass-light.png | Right-click menu on a Bot row in the sidebar | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| ctx-message__glass-dark.png | Right-click menu on a message | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| ctx-message__glass-light.png | Right-click menu on a message | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| empty-bot__glass-dark.png | Empty state: a Bot with no messages | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| empty-bot__glass-light.png | Empty state: a Bot with no messages | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| onboarding__glass-dark.png | First-run setup wizard (Settings > General > Run setup again) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| onboarding__glass-light.png | First-run setup wizard (Settings > General > Run setup again) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| palette__glass-dark.png | Command palette (⌘K) with results | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| palette__glass-light.png | Command palette (⌘K) with results | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| palette-empty__glass-dark.png | Command palette, empty query | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| palette-empty__glass-light.png | Command palette, empty query | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-attach__glass-dark.png | Attach menu from the composer | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-attach__glass-light.png | Attach menu from the composer | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-model-picker__glass-dark.png | Model picker popover from the composer | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-model-picker__glass-light.png | Model picker popover from the composer | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-slash__glass-dark.png | Slash command menu in the composer | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| popover-slash__glass-light.png | Slash command menu in the composer | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| quick-entry__glass-dark.png | Quick entry window, shown by the test (the global shortcut is not pressed) | glass-dark | native window capture of the Quick window id | window n/a, unfocused |
| quick-entry__glass-light.png | Quick entry window, shown by the test (the global shortcut is not pressed) | glass-light | native window capture of the Quick window id | window n/a, unfocused |
| settings-about__glass-dark.png | Settings > About | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-about__glass-light.png | Settings > About | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-advanced__glass-dark.png | Settings > Advanced | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-advanced__glass-light.png | Settings > Advanced | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-appearance__glass-dark.png | Settings > Appearance with the Liquid Glass switch and opacity slider | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-appearance__glass-light.png | Settings > Appearance with the Liquid Glass switch and opacity slider | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-appearance__solid-dark.png | Settings > Appearance with the Liquid Glass switch and opacity slider | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-appearance__solid-light.png | Settings > Appearance with the Liquid Glass switch and opacity slider | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-archive__glass-dark.png | Settings > Archive | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-archive__glass-light.png | Settings > Archive | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-chat__glass-dark.png | Settings > Chat | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-chat__glass-light.png | Settings > Chat | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-connections__glass-dark.png | Settings > Connections | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-connections__glass-light.png | Settings > Connections | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-general__glass-dark.png | Settings > General (modal route) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-general__glass-light.png | Settings > General (modal route) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-general__solid-dark.png | Settings > General (modal route) | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-general__solid-light.png | Settings > General (modal route) | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-general-narrow__glass-dark.png | Narrow window 900x600: Settings > General | glass-dark | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| settings-general-narrow__glass-light.png | Narrow window 900x600: Settings > General | glass-light | native window capture (screencapture -x -o -l) | window 900x600, unfocused |
| settings-keybindings__glass-dark.png | Settings > Keybindings | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-keybindings__glass-light.png | Settings > Keybindings | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-labs__glass-dark.png | Settings > Labs | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-labs__glass-light.png | Settings > Labs | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-models__glass-dark.png | Settings > Models | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-models__glass-light.png | Settings > Models | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-safety__glass-dark.png | Settings > Safety | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-safety__glass-light.png | Settings > Safety | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-search__glass-dark.png | Settings search results | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-search__glass-light.png | Settings search results | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-serving__glass-dark.png | Settings > Serving | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-serving__glass-light.png | Settings > Serving | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-tools__glass-dark.png | Settings > Tools | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| settings-tools__glass-light.png | Settings > Tools | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-computer__glass-dark.png | Stage panel, Computer segment (/screen) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-computer__glass-light.png | Stage panel, Computer segment (/screen) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-computer__solid-dark.png | Stage panel, Computer segment (/screen) | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-computer__solid-light.png | Stage panel, Computer segment (/screen) | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-details__glass-dark.png | Stage panel (⌘I), Details segment | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-details__glass-light.png | Stage panel (⌘I), Details segment | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-details__solid-dark.png | Stage panel (⌘I), Details segment | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-details__solid-light.png | Stage panel (⌘I), Details segment | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-library__glass-dark.png | Stage panel, Library segment | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-library__glass-light.png | Stage panel, Library segment | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-library__solid-dark.png | Stage panel, Library segment | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| stage-library__solid-light.png | Stage panel, Library segment | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| toast__glass-dark.png | Error toast (Something went wrong, Try again, Dismiss) after a failed turn | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| toast__glass-light.png | Error toast (Something went wrong, Try again, Dismiss) after a failed turn | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| tooltip__glass-dark.png | Tooltip on a toolbar button | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| tooltip__glass-light.png | Tooltip on a toolbar button | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |

## Not captured

none
