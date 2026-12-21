# T3 vs Tabs: Terminal, files, viewers, open in editor (wt-graph, 2026-12-19)

Tabs places: server `plugins/claude-code/{shell,viewroutes,term,termroutes,termhand,worktreefiles,ports,attach}.ts`; renderer `plugins/claude-code/tab/{Terminal,TerminalTab,DockTerm,Files,dock,views}.tsx`, `plugins/coding/TermView.tsx` (xterm), `plugins/docs/*` (Library viewers), `plugins/office/*`, `components/QuickLook.tsx`, `main/openInEditor.ts`. No open PR (#1512-#1519) touches this area (#1518 is timeline-only).

| id | name | status | effort | value | gap |
|---|---|---|---|---|---|
| 01 | Integrated host terminals per thread | have | S | low | node-pty/tmux owner shells per session worktree (shell.ts shellStart), remote via daemon; 100x28, no TERM_PROGRAM |
| 02 | Terminal drawer | have | S | low | DockTerm.tsx, Cmd+J, drag resize (120 min), height persisted globally |
| 03 | Multiple terminals per thread | partial | S | low | tab strip + new/close buttons (max 4/session, 12 total); no new/close/cycle shortcuts |
| 04 | Split terminals and groups | missing | M | low | no split panes in the dock |
| 05 | Terminal as panel tab / pop-out | have | S | low | Stage secondary view `terminal` + standalone `terminal` tab (TerminalTab.tsx) |
| 06 | Persistent sessions and scrollback | partial | M | medium | 512 KiB in-memory, replay by offset on reattach; not on disk, lost on server restart |
| 07 | Shell selection and startup | have | S | low | loginShell(): $SHELL, zsh, bash, sh with -l; no override env var (macOS only) |
| 08 | Ghostty-based emulator | have | S | low | xterm.js + WebGL + unicode11 (TermView.tsx); no Kitty keyboard / IME polish claims |
| 09 | Terminal theme and font settings | partial | S | low | theme follows light/dark live; no font size / separate terminal font setting |
| 10 | Selection, copy and paste | have | S | low | xterm selection, Cmd+C, Ctrl+Shift+C/V off Mac (termKeys.ts), bracketed paste via xterm |
| 11 | Terminal context menu | missing | S | low | no right-click menu |
| 12 | Add terminal output to chat | partial | S | medium | "Hand to Bot" lets a Bot read the terminal; no selection-to-composer chip |
| 13 | Scrollback navigation | have | S | low | xterm native (5000 lines, Shift+PageUp); no Jump-to-latest item |
| 14 | Find in terminal | missing | S | low | no xterm SearchAddon |
| 15 | Prompt editing shortcuts | missing | S | low | no Cmd+K / Option+arrows / Cmd+Backspace mapping |
| 16 | Clickable URLs | missing | S | medium | no WebLinksAddon; could open in Bot browser tab |
| 17 | Clickable file paths | missing | M | low | no path link provider |
| 18 | BROWSER script | not_applicable | S | low | Linux-only in T3 |
| 19 | Running-process detection | partial | S | low | only `claude` child detection (termhand claudeUnder); labels are "Shell n", no indicator |
| 20 | Closing terminals | partial | S | low | close kills pty, exit banner with Run again; no confirm setting |
| 21 | Terminals and thread settle | partial | S | low | shells swept on session delete / tab close; no settle concept |
| 22 | Shared terminals, read-only viewing | partial | S | low | multiple sockets share pty; phones watch-only; shells home-device only |
| 23 | Project scripts and setup in terminals | partial | S | low | Scripts menu + ConfirmRun runs package.json scripts; no setup/settle scripts |
| 24 | Provider-instance env in terminals | not_applicable | S | low | Tabs signs in via profiles (profileauth.ts), not terminal env |
| 25 | Terminal restores missing worktree | missing | S | low | shellStart fails if cwd gone |
| 26 | Terminal accessibility and touch | missing | S | low | xterm screenReaderMode not enabled |
| 27 | Files panel with file tree | partial | S | medium | Files.tsx lazy tree, show-ignored, refresh, edit; no persisted expansion, resizable column, type icons |
| 28 | Tree search, refresh, expand all | partial | S | medium | refresh only |
| 29 | File tree context menu | partial | S | medium | none in coding tree; Library has Reveal/Download/Copy path (FileMenu) |
| 30 | Drag files to composer / out | missing | M | low | no tree drag |
| 31 | File picker (quick open) | partial | M | medium | composer `@` file search + Open box; no Cmd+P palette that opens the file |
| 32 | Project content search | missing | M | medium | no find-in-files UI/route |
| 33 | File tabs: preview vs kept | partial | M | low | single preview pane in Files view; Library files open as Stage tabs |
| 34 | Breadcrumbs and folder navigation | missing | S | low | plain path text |
| 35 | Source viewer | partial | S | medium | highlighted + gutter, 256 KB cap; no wrap toggle, copy, :line reveal |
| 36 | In-place editing with autosave | partial | S | low | textarea + explicit Save, version-conflict guard; no autosave |
| 37 | Quote or comment on selected lines | partial | M | medium | Library CodeView "Ask Bot to change this" + FileReview; none in coding Files |
| 38 | Markdown preview | partial | S | medium | Library renders md (chunked, mermaid in fences, find); coding Files shows source only |
| 39 | HTML file preview | have | S | low | Files "Open as page" (htmlPage.open), Library sandboxed iframe (Preview.tsx) |
| 40 | CSV/TSV table view | have | S | low | CsvView/SheetView |
| 41 | Mermaid file preview | missing | S | low | only fenced blocks in markdown |
| 42 | Image preview | partial | S | low | fit/100% toggle (ImageView); no zoom, pinch, copy image |
| 43 | Audio and video preview | partial | S | low | QuickLook players only; FileViewer says no preview |
| 44 | PDF viewer | have | S | low | PdfView.tsx pdf.js, pager, zoom, find (page-level) |
| 45 | Office document previews | have | S | low | plugins/office viewers and editors, LegacyQuick for doc/xls/ppt/rtf/odt |
| 46 | Password-protected previews | missing | M | low | no unlock prompt |
| 47 | EPUB reader | missing | M | low | |
| 48 | Jupyter notebook preview | missing | S | low | |
| 49 | Archive / disk image browsing | missing | M | low | |
| 50 | SQLite browser | missing | M | low | |
| 51 | Font preview | missing | S | low | |
| 52 | Large and binary file handling | partial | S | low | 256 KB truncate + binary note; no streaming viewer |
| 53 | Download / save files | have | S | low | FileViewer download, FileMenu |
| 54 | Chat attachment previews | have | S | low | FileViewer isAtt path, Add to Files |
| 55 | Open in editor | partial | S | medium | button opens VS Code then Cursor else Finder; EDITOR_APPS exists but no picker, no last-used, no JetBrains/line:col, no shortcut |
| 56 | Remote workspaces over SSH | missing | M | low | Tabs uses paired daemon instead |
| 57 | Reveal in file manager | have | S | low | revealPath, FileMenu, BotFiles |
| 58 | Workspace file RPC surface | have | S | low | viewroutes /files /file GET/PUT, attach listFiles, remote listing |
| 59 | Workspace index and ignore rules | partial | S | low | per-query listing, git check-ignore; no watched index |
| 60 | Multi-repository workspaces | missing | L | low | |
| 61 | Worktree layout command approval | not_applicable | S | low | no t3.json layout commands |
| 62 | Process launching / containment | not_applicable | S | low | Linux/Windows; ports.ts covers the dev-server list on macOS |
