# P45 Terminal usability and management (full pass)

Branch feat/parity-p45, PR into build. No earlier PR existed for this package.

## Rows built
- Q3 gate: the Terminal view, header button and the Ctrl/Cmd+Shift+J chord work outside Dev mode (claude.ts terminalAllowed, views.tsx devOnly removed). Shells stay owner-only on the server.
- terminal-files-03: new / close / previous / next chords (Cmd+N, Cmd+W, Cmd+Shift+[ and ]) while a terminal has focus in the Terminal view; a terminal list appears beside the pane when there is more than one. Off the Mac only Ctrl+Alt+[ and ] cycle (Ctrl+N/W/D belong to the shell).
- terminal-files-04: split side by side (Cmd+D) or stacked (Cmd+Shift+D), up to 4 per group, groups headed Single / Side by side / Stacked (termGroups.ts, Terminal.tsx).
- terminal-files-09: Settings "Terminal text size" (8-20, default 12). Terminal colours already follow the theme.
- terminal-files-11: right-click menu (Add to chat, Copy, Paste, Select all, Jump to latest) through the shared ContextMenu.
- terminal-files-12: the right-click menu's Add to chat (and the floating button an earlier PR added) puts the selected output in the session composer as a terminal chip.
- terminal-files-14: find bar (Cmd+F, Ctrl+Shift+F elsewhere) over the scrollback: count, starts at the newest, Enter / Shift+Enter, re-searches as output arrives. No new dependency (own buffer scan).
- terminal-files-15: Mac prompt editing: Opt+Left/Right by word, Cmd+Left/Right line start/end, Cmd+Backspace delete to line start, Cmd+K clear; off in full-screen apps.
- terminal-files-16: http(s) URLs are underlined and open on click in the app's browser (the chat link path), Cmd/Ctrl+click opens the system browser.
- terminal-files-17: file paths (relative, absolute, ~/, file://, shell-escaped spaces, wrapped rows; name:line:col, name(line,col), Python File "x", line n) open in the editor at line:col. Existence is checked when clicked (openInEditor refuses a missing file and a toast says so), not before underlining.
- terminal-files-19: server reports each shell's foreground command (`running`, max 128 chars); it becomes the tab and list label, with a pulsing dot in the terminal list and on the coding tab's Terminal button.
- terminal-files-20: Settings "Confirm closing a terminal" (default on) asks before closing a live terminal; closing sends SIGHUP then SIGKILL after 1 s; a shell that exits on its own prints `[terminal] Process exited` and its tab closes.
- terminal-files-25: opening a terminal in a session whose worktree folder is gone recreates it from its branch (ensureFolder); when it cannot, the error says "Terminal folder does not exist" with the reason.
- terminal-files-26: Settings "Terminal screen-reader mode" (xterm screenReaderMode), pane labelled "Terminal <name>", F6 cycles the terminal pane as a focus area, a starting terminal does not steal focus from the message box. iOS long-press has no terminal surface to attach to.
- providers-67: already in build (runner.ts step phases); nothing to add.

## Rows left out
None.

## Settings added
terminalFontSize 12, terminalConfirmClose true, terminalScreenReader false (Settings > Models > coding card; ids models.terminal-*).

## QA later
Real Electron: Cmd+N/W/D chords reach the terminal and not the app menu; context menu paste; find highlight and scroll; link underline positions on wrapped lines; Add to chat chip; split layouts; SIGHUP close of a running dev server; deleted-worktree restore; VoiceOver reading the terminal; the running dot while a command runs.
