## P47 Browser tab management and per-tab utilities (rest of the package)

First PR #1555 built: tab menu Reload, Hard reload, Duplicate, Close others, Close to the right, Cmd+Shift+R in the tab, link drop on the strip. This pass builds everything it left out.

**Built in this pass**
- browser-preview-22: ask before closing an agent-used (driven) tab (lib/closeItem.ts); Recently closed now keeps the page address so Cmd+Shift+T reopens it.
- browser-preview-14: Clear cookies and site data (this site), Clear cache, in the tab menu, the page's more menu and the Tab menu; reload button right-click menu with "Empty cache and hard reload"; new IPC web:clearCache.
- desktop-shell-16: Close tabs on a selection, Mute site in the tab menu (the chip's speaker button already existed), Close others/right on the selection.
- chrome-behavior-033: menu-bar Tab menu (New Tab, New Tab to the Right, Reopen Closed Tab, Duplicate, Pin, Mute, Reload, Hard Reload, Next/Previous, Move Left/Right, Close, Close Others, Close to the Right, Clear Cookies, Clear Cache, Home).
- chrome-behavior-009: "Split with a copy" in the tab menu opens a copy of the page in a new right pane.
- chrome-behavior-013: Home button (before the address) and Cmd+Shift+H (also a menu item); Home is the New tab page.
- chrome-behavior-045 and chrome-visual-038: multi-select tabs (shift-click range, cmd/ctrl-click toggle, Esc clears), selected look, menu actions cover the selection. Cmd/Ctrl-click on a chip used to open it beside; that moved to Alt-click (Chrome's meaning wins).
- chrome-behavior-052: Recently closed persisted across restarts (own storage key, survives closing the last tab).
- chrome-behavior-061: Shift-click on a link opens a new window (popup window), was a tab. Test changed on purpose (webGuard.test.ts).
- chrome-behavior-079: Shift-click Reload hard reloads; right-click Reload menu.
- chrome-behavior-118: Finder HTML files dropped on the strip open as file pages. PDFs go through the same path (type added, drop accepted); whether the webview's PDF viewer renders it is unverified.
- chrome-behavior-006: Ctrl+Shift+PageUp/PageDown move the tab (appChords tabmoveprev/tabmovenext, labelled in keybindings).
- chrome-behavior-012: Esc stops a load (forwarded from the page only while it loads); Cmd+Shift+R now also leaves a focused page (OWNER_TAB_CHORDS hardreload).
- chrome-behavior-049: New tab to the right, Mute, Clear cookies/cache added to the tab menu (Reading list and Move to new window variants: Open in new window already exists; Reading list is not part of this package).
- chrome-behavior-008 (Duplicate) and the rest of the first PR: re-checked in code, done.

**Left out**
- none (Reading list in chrome-behavior-049 is a separate Chrome feature, not a P47 row).

**Settings added:** none.

**QA should check:** right-click tab with several selected (shift/cmd-click) and run each item; Tab menu in the menu bar; Esc during a slow load from inside the page; Cmd+Shift+R and Cmd+Shift+H with the page focused; shift-click a link (new window); drop an .html and a .pdf from Finder on the strip (PDF unverified); quit and relaunch, then Cmd+Shift+T; close a tab a Bot is driving (confirm); Clear cookies on a signed-in site; Ctrl+Shift+PageUp/PageDown.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
