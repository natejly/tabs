# P39 Project grouping, scoping and bulk actions (full build)

Branch feat/parity-p39 (no earlier PR existed). Sessions list = packages/desktop/.../plugins/claude-code/sessions/SessionsPanel.tsx; server in packages/server/src/plugins/claude-code.

## Rows built in this pass
- threads-projects-16 Thread menu: right-click (Shift+F10) menu on a row: Open beside, Rename (dialog), Regenerate title (new route POST /sessions/:id/regen-title), Mark read/unread, Pin, Settle, Group, Link pull request, Copy (Thread ID, Path, Branch, PR link, PR number), Project settings, Delete.
- threads-projects-17 Multi-select: Cmd/Ctrl-click toggles, Shift-click selects a range (the open session is the start), right-click the selection for Settle, Mark unread, Regenerate titles, Pin/Unpin, Add to group, Delete with one confirmation; Esc clears. Alt-click now opens beside (Cmd-click used to).
- threads-projects-18 Pin and drag: pinned order is custom (pinOrder, POST /sessions/pin-order); drag onto a pinned row to pin and place, onto an unpinned row to unpin, onto the Settled header to settle.
- threads-projects-23 Undo: pin, unpin, settle, bring back, group changes and ungroup show a 5 s Undo toast; Mod+Z (new `undo` chord, off inside text fields, editors, terminals and web pages) undoes the newest.
- threads-projects-25 Thread groups: named coloured groups (collection claude_code_groups, routes under /groups), collapsible with most urgent status, drop a row on the header, group pin / settle all / ungroup / New session in group; forks and helper sessions join the parent's group. Setting off by default.
- threads-projects-26 Group by project: Settings > Connections > Claude Code > Sessions list "Group sessions: By project" gives collapsible project folders (colour mark, status dot, six rows with Show more/less, + new session). Off by default.
- threads-projects-27 Grouping across checkouts: "Group checkouts" By repository (default, origin remote read per computer), By repository path, Keep separate; per-project override.
- threads-projects-39 Link PR and copy references: "Link pull request to thread" in the palette and row menu (dialog with link/unlink; the server already auto-links), Mod+Alt+C copies the PR link, Mod+Alt+K the number, Mod+Alt+P pins the open session; Copy > Thread ID.
- threads-projects-52 Project settings: per-project colour (18), icon (built-in, emoji, image file inside the folder, else folder favicon via GET /repos/:id/icon, else monogram), pinned, archived (hidden from the start box picker, pinned first), grouping override, Remove with its sessions.

## Rows left out
- Drop of a session on another project folder opens "Move to project" (row 26 detail): reason 4, threads-projects-30 (move thread) is owned by another package, which has not merged.
- Project/machine scope filter (named in the backlog text, row threads-projects-09): reason 4, owned by the package holding threads-projects-09.
- Custom order of unpinned/active sessions (row 18 detail): the list is ordered by time under date or project headings; only pinned order is custom.

## Settings added (all on Settings > Connections > Claude Code > Sessions list)
sessionsLayout date | project (default date); projectGrouping repository | path | separate (default repository); threadGroups off. Chords: pinthread Mod+Alt+P, copypr Mod+Alt+C, copyprnum Mod+Alt+K, undo Mod+Z.

## QA later
Right-click menu and selection with real data; drag reorder; Mod+Z in the Sessions list vs a text field; project folders with two checkouts of one repo (one on another computer); favicon fetch; groups beta flow; archived project missing from the start box; Alt-click opens beside.
