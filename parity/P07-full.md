## P07 Desktop lifecycle (rest)

Rows built in this pass:
- chrome-behavior-025 and desktop-shell-06: Chrome-style hold-to-quit. Cmd+Q alone shows a "Hold ⌘Q to quit" toast; a double press within 320 ms or a held key (key repeat for 1 s) quits. Menu click, tray and Dock quit at once. The existing "Bots still running" confirm stays after it. Logic in windowLifecycleLogic.ts (makeQuitGate), menu item in windowLifecycle.ts holdToQuit, wired in main/index.ts.
- desktop-shell-44: splash after 1.5 s of waiting for the server ("Starting Tabs…", or "Finishing update · step n of m" while a database upgrade runs; the server writes upgrade-progress.json in db.ts migrate); recovery dialog when the server cannot start (error plus the end of server.log, Open logs, Copy details, Quit). main/startupWindow.ts. Skipped under e2e.
- desktop-shell-01 (Windows/Linux part): titleBarStyle hidden with titleBarOverlay (40 px, colours follow light/dark), renderer pads .window-row by env(titlebar-area-*). frame.ts overlayFrame.

Already built in #1527: desktop-shell-01 (mac), desktop-shell-02, desktop-shell-44 title follow, window-state restore, crash reload.

Left out: none. Not built: T3's "Update" and "Open releases" buttons in the recovery window (the updater uses a private feed with no public releases URL; Check for updates lives in the menu/updater).

Settings added: warnBeforeQuit ("Hold ⌘Q to quit", General page, default on, registry id general.hold-to-quit).

Tests: windowLifecycleLogic.test.ts (quit gate, splash text, failure detail). Registry count asserts bumped (they were already stale on build).
Pre-existing failures seen, not mine: frame.test.ts rail-width regex, settingsSync route duplicate (claude-code prs), ModelSelect/tools.ts/client.test.ts type errors.

QA later: Cmd+Q once (toast), twice quickly (quits), hold (quits after ~1 s); Settings switch off makes Cmd+Q quit at once; start with a slow/failing server (splash, recovery dialog buttons); upgrade a v3 db (splash step text); Windows/Linux window buttons and drag row (unverified, no device).

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
