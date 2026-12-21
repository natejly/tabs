# P15 (full): snooze, auto-settle, archive and settled sections

Branch feat/parity-p15, built from origin/build and merged with it twice (P39 rewrote the Sessions panel meanwhile; the snooze, sweep, paging and archive features were re-applied on top of its folders, groups, selection and undo stack). No earlier P15 PR existed.

## Rows built in this pass
- threads-projects-01: Snoozed section (collapsed, with Wake); Settled is paged by the server (`GET /api/claude-code/settled`, 20 a page, Show more with Retry on failure); created-time sort (`sessionSort` setting, Select in the list header and in Settings).
- threads-projects-19: settling closes the session's idle shells (live `shell` terminals with no child process); settling the open session closes its tab and opens the next row; drag over several rows' settle buttons settles the range (bring-back sweeps the same way); settle, bring back and snooze taps made while the server is unreachable queue in localStorage and flush on reconnect; Mod+Shift+S settles the open session (new chord `settle` in appChords.ts, cheat sheet row, keybinding label).
- threads-projects-20: server sweep on the 15 s tick settles non-live sessions with nothing waiting after N idle days or when the PR is merged or closed; per-session "Never settle automatically" in the row's More menu.
- threads-projects-21: Snooze menu on each row (presets, Custom... date/time or length, Indefinitely). A snoozed session keeps working and leaves Active, Recent and search of the list; it wakes when the time passes (tick), or early when it finishes, fails or asks for you, or when a message reaches it. Wake sets a Woke pill (also closes the P14 "Woke" pill leftover, reason 4 there).
- threads-projects-22: Archive (row More menu). Archived sessions leave the list and search, and refuse new messages from the owner, Bots, routines and delegation (steer, resume, ownerSend all refuse with 409). Unarchive from Settings > Archive.
- settings-misc-26: the Threads settings the backlog lists for Tabs: snooze presets (up to 8, editable), auto-settle days / on merge / keep PR sessions, sort order. They sit in Settings > Connections > Claude Code > "Sessions list".
- settings-misc-56: Settings > Archive page: archived sessions with search (title, project, engine, branch), Unarchive, Delete.

## Left out
- None. Archived Bots stay where they are (Bench); the new Archive page lists coding sessions, which is what the row's evidence (threads) covers.

## Settings added (claude-code plugin, server defaults and validation in CODE_SETTINGS)
- `snoozePresets` text, '' = in:60, in:180, at:today:18:00, at:tomorrow:09:00, at:1:09:00
- `autoSettleDays` number 0-90, default 7 (0 = off)
- `autoSettleOnMerge` toggle, default true
- `autoSettleKeepPrs` toggle, default false
- `sessionSort` select updated | created, default updated
Registry rows: coding.session-sort, coding.auto-settle-days, coding.auto-settle-merge, coding.auto-settle-keep-prs, coding.snooze-presets, archive.sessions (new Archive page, nav group Agents).

## Tests
protocol codeSnooze.test.ts; server lifecycle.test.ts (auto-settle rules, wake, archive refusal, reactivate); desktop codeSessionsList.test.ts (snoozed split, created sort, sweep range), offlineQueue.test.ts. Updated on purpose: settings registry counts (+6 rows), settingsFreeze page list and chord table (+archive, +settle), nav.test desktopOnly (+archive, no phone screen), claude-code settings.test key list.
Failures that were already there (not mine): settingsFreeze chord table lacks findnext/findprev/findsel; shortcuts.test "history (Mod+Y) has no row in CHEAT_SHEET"; ModelSelect.tsx(45) and cli-chat/client.test typecheck errors.

## QA later
- Snooze: presets, Custom (date and length), Indefinitely; a snoozed running session finishing wakes it with a Woke pill; timed wake with Tabs open and closed.
- Auto-settle: a 7-day idle session and a merged-PR session settle by themselves (default is ON, like T3: expect old finished sessions to move to Settled on first run); pinned, running, waiting and "Never" ones stay.
- Settle: idle shell closes, a shell running a dev server stays; settling the open tab opens the next; drag-sweep over rows; Mod+Shift+S; offline tap queues and sends after reconnect.
- Settled paging (more than 20), sort by Created.
- Archive: message from owner, Bot and a routine to an archived session is refused; Settings > Archive search, Unarchive, Delete.
- Electron, packaged build and real forge PR states untested.
