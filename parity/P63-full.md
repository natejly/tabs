## P63 rest: pop-out windows, remaining rows

The first PR (#1570) built pop-out windows for Bot chats, coding sessions and web tabs. This pass closes what it listed as left out.

### Built in this pass
- threads-projects-42, desktop-shell-09: keyboard chord (`popout`, Mod+Alt+O, in appChords.ts, rebindable, labelled in Keybindings) and a command-palette entry "Open in its own window" that pops the front web or coding tab, else the current chat (lib/popFront.ts). The window already focuses an existing pop-out for the same item (main/popout.ts `open`), so a second request never duplicates it.
- desktop-shell-10: shared drafts. Unsent composer drafts use a key scoped to the server only (not the window), so a chat's pop-out starts with the same draft; writes re-read storage first so one window never overwrites the other's drafts; a `storage` listener plus a Composer subscription mirror a change made in the other window (skipped while this window has focus). Zoom mirroring: an owner's tab zooming on a site now applies the level to the same site open in any other window (main/webZoom.ts), as Chrome's per-site zoom. Theme follows nativeTheme (was already global); link to an existing window is the focus-existing rule above.
- browser-preview-33: already built in #1570 (web tab pops out and docks back); verified in code.

### Left out
None.

### Settings added
None. New chord `popout` = Mod+Alt+O (rebindable).

### QA should check (live, Electron)
1. Mod+Alt+O with a web tab, a coding tab and a chat in front; the palette entry does the same.
2. Type a draft in the main window, pop out the chat: same draft; type in the pop-out, switch windows: main shows it.
3. Zoom a site with the same site open in a pop-out and in main: both follow.
4. Known baseline-red: shortcuts.test (wtthread/newwindow share Mod+Alt+N, theme missing from cheat sheet), keybindings "Mod+J" test, nav/settings tests; ModelSelect.tsx typecheck error is on origin/build.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
