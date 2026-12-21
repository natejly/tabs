# P120 Shared terminals and read-only viewers (full pass)

Rows built: terminal-files-22.
- Shared grid: one pty, every operating window reports its size, the pty takes the smallest (sharedterm.ts `sharedGrid`), and `{t:'size'}` tells each window to adopt it (TermView).
- One query answerer: the longest-connected operator is the leader; `{t:'answers',on}` tells each window, TermView drops its automatic cursor/attribute reports when it is not the leader, and the server also drops a non-leader's report (`mayType`).
- Closed in one window: the socket poll notices the shell left the registry, sends `{t:'closed'}` and closes; the other windows' lists drop it.
- Read-only viewers: `shareRole` (owner = operate; paired iPhone = watch, or operate with a second switch). Watchers get `readOnly` in hello and in the shell list; input and resize are ignored on the server; Terminal.tsx hides new, scripts, split, close and hand-to-Bot for them.
Rows left out: none.
Settings (claude-code plugin settings, both default false, labelled unverified):
- sharedTerminals: "Share terminals with a paired phone (unverified)"
- sharedTerminalsOperate: "Let a paired phone type in shared terminals (unverified)" (needs the first)
QA later: two desktop windows on one shell (resize, close in one); a paired iPhone with sharing on watches, with typing off cannot type; with sharing off the ws upgrade is 403; the iOS app has no shell watcher yet (not in this row's touches).
Tests: sharedterm.test.ts (new); viewroutes.test.ts mock gained pluginSetting; routeclass WS class for shells ws is now view-only.
Typecheck: server and desktop add no errors in touched files. origin/build already has a syntax error in plugins/pulls/PrDetail.tsx (stray fragment close, line 220) that stops desktop tsc; I checked with it removed locally and did not commit that.
