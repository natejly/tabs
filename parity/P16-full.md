# P16 full: command palette, quick open and recent-thread switcher

Rows built (threads-projects-11, -12, -47, -48). No first-round PR existed; built on feat/parity-p16 from origin/build.

## Built
- 11 Palette (Omnibox, Cmd+K): coding sessions of every project in the box (new Sessions filter); typing matches session title and project and adds server full-text matches (codeApi.search, snippet shown); empty box lists the actions first, then the 12 newest sessions (pinned, then live, then settled last); project rows ("New session in <project>"); searchable submenus (a `drill` command refills the box with `> New session in `, options also match at the root); Cmd+1-9 pick a row (badges on the first nine rows, Shift opens beside); closing returns focus to the message box.
- 12 Action catalog (plugin palette actions, plugins/claude-code/palette.ts and plugins/core/palette.ts): New session in <project> / without a project; for the open coding session: Copy session ID, path, branch, link to the chat; Restart agent session (stop then resume); Pin / Unpin; Settle / Unsettle; Link pull request from the clipboard; Show forwarded ports (opens the Details panel); Change theme (Light, Dark, Midnight, System).
- 47 Jump: hold hints now appear after 200 ms (was 300); previous / next message in the open thread are rebindable chords (Alt+Up / Alt+Down, replayed to KeyNav, so the typing rules stay); Cmd+1-9 and the strip/sidebar steppers already existed.
- 48 Recent-tab switcher (components/RecentSwitcher.tsx, lib/recentTabs.ts): Ctrl+Alt+Tab (and Ctrl+Tab when the setting is on) lists up to ten tabs by last visit; Tab steps, releasing the modifier opens the pick, Esc cancels, a rebound key with no modifier switches straight to the previous tab.

## Settings added
- recentSwitcher (Settings > Keybindings, "Ctrl+Tab switches by recent use"), default off: Ctrl+Tab stays Chrome's strip order.
- New rebindable chords: recentnext Ctrl+Alt+Tab, recentprev Ctrl+Alt+Shift+Tab, turnprev Alt+Up, turnnext Alt+Down.

## Left out
None. "Open pull requests / issues / workflows / usage" palette entries and Go to file / Find in thread / Search project contents belong to P17, P19, P29 and P82+ surfaces; they add their own palette actions through palette.ts.

## Tests
omnibox.test.ts (sessions, full-text, drill; empty order changed on purpose: actions lead), recentTabs.test.ts, keybindings.test.ts; settings-registry count tests bumped (+1 row). Typecheck: protocol, desktop, server show only the errors origin/build already has (ModelSelect.tsx, cli-chat/client.test.ts). Pre-existing failing tests unchanged: settingsFreeze, settingsRegistry (devices.server, label mismatches).

## QA later
Cmd+K with coding on: sessions list, full-text hit opens the session, New session in <project> opens the start box on that project. Open a coding tab and run each session action. Ctrl+Alt+Tab hold, Tab, release; Ctrl+Tab with the setting on, including from a Browser tab. Hold Cmd 200 ms for badges. Cmd+1-9 inside the palette picks rows without opening a Bot. Theme change from the palette.
