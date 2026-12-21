# Fix design: terminal-files area (PTF)

Area: terminal panes and terminal links, file views, file chips and file links, diffs, file search, attachment text extraction.
Read at build commit bf76608f6, from git objects only. Nothing was run. Path shorthand used below:

- R = packages/desktop/src/renderer/src
- D = packages/desktop/src
- S = packages/server/src

Inputs: DECISIONS.md (Match T3 fully; Chrome parity; native Mac look; general purpose by default; model agnostic; "Build every row"), the repo CLAUDE.md rules (plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts; shortcuts only in appChords.ts or, for field-scoped keys, shared/fieldChords.ts when TAB-1 lands; selects for known option sets; the words "Dev mode"), the t3/terminal-files.* files, the three check passes of batch t3-composer-terminal, merged-rows-3.json, t3-drift-final.json, inflight-files.json, PACKAGES-R1.md and NATIVE-MAC.md section 4.2 ("Files owned").

## Summary

- 33 rows needed action: 15 PARTIAL, 0 MISSING, 0 DONE_RED, 17 DONE_UNTESTED, 1 NEEDS_REAL_ACCOUNT (56, owner QA).
  - PARTIAL rows: terminal-files-10, 12, 16, 19, 21, 23, 40, 44, 45, 46, 47, 49, 50, 51, 58 (15 rows).
  - DONE_UNTESTED rows: terminal-files-05, 07, 08, 11, 13, 25, 26, 28, 34, 38, 39, 41, 42, 43, 48, 53, 54 (17 rows).
  - NEEDS_REAL_ACCOUNT: terminal-files-56.
- 21 T3 change items, all confirmed at bf76608f6 (none already fixed by merged work).
- 9 fix packages (PTF-1 to PTF-9) and 2 test packages (PTF-T1, PTF-T2).
- No row in this area is DONE_RED, so no package takes over a red test. BG-DL keeps the webGuard shortcut tests.
- Shared-file note: PTF-1 and PTF-2 both edit TermView.tsx and TermPane.tsx, PTF-3, PTF-5 and PTF-T2 each add to viewroutes.ts, PTF-4 and PTF-5 both edit Files.tsx. The "waitsFor" lists below therefore include PTF ids as an ordering inside this design (PTF-1 then PTF-2; PTF-4 then PTF-5 then PTF-6; PTF-T2 last). Everything else in waitsFor is a package outside this design.
- Packages new CSS goes into new files (for example R/plugins/claude-code/tab/docviewers.css), never into view.css, tab.css, stage.css or styles.css, which NM-S1, NM-S2, NM-B2 and NM-J1 own.
- NM-K (last, title= to Tip and raw select/button migrations over about 112 files) merges after everything here and rebases over it. It is not listed in any waitsFor.
- Check-pass evidence on the existing code that the main session should know: the terminal "Hand to Bot" and "Add to chat" paths already exist; the host-folders approval subsystem (S/plugins/claude-code hostfolders) already gives read-only access outside the worktree; the mesh port forward (api.forwardPort, lib/previewTunnel.ts) already exists; the Library viewers (R/plugins/docs, R/plugins/office) are keyed by Library file ids and need a session-path source adapter to be reused in the coding Files view.

---

### PTF-1: Terminal links (spaces, OSC 8, existence check, remote localhost) and the file metadata route

- id: PTF-1; kind: fix; size: M
- Rows: terminal-files-16 (PARTIAL), terminal-files-58 (PARTIAL).
- Drift key: terminal-desktop:33b8f11731 540ca82c80 4f3eb66d4e d50e17d4cb 2719012a22 4709c22d70 b4fc3210fb ed1bbb508a cf41a802fe e40e7def8a b6d017c9ad dcbac32c38 e8a66f3993 cb6e605b09 388327cc29 e42ac9a633 d87c8b5e07 277fd0ff1b 2ce0dfc3ba d56b975a14

Sub-items (all build unless stated):

1. Paths with spaces stay whole (drift, medium). At bf76608f6 R/plugins/coding/termLinks.ts:6-7 allows only backslash-escaped spaces. For `/Users/dev/My App/main.c:7` the match starts at `App/main.c:7`; `absPath` (line 38) then joins that to the cwd, so the click opens the wrong file or none. Build: `findLinks` takes an optional `exists(abs)` oracle. It tries a spaced candidate first (absolute, `~/`, `./` or `file://` path, or a terminal-cwd prefix that itself contains spaces, up to `:line[:col]` or `(line,col)`), and keeps the bare shorter path as the fallback. Cover the output formats the drift commits name: gcc/clang, tsc, bash, PHP, Python, MSVC/C# `(line,col)`, valgrind, Raku, PowerShell, groovyc, gtest, dash, hadolint, git config, checkbashisms, mandoc/groff, SWIG, Verilog, codespell, cpplint, Docutils, pydocstyle.
2. Link only after a metadata check (row 16/17 gap in the check report: Tabs links text that looks like a path and toasts on failure; T3 confirms existence first). Build: new server route `POST /api/claude-code/sessions/:id/files/meta` taking up to 64 worktree-relative or approved-host-folder paths and returning `{ path, kind: file|dir|missing, size, mime }` per path (this is also terminal-files-58's batch metadata). TermView asks it once per visible logical line (debounced, cached per line text) before it underlines a path. The URL path of a link is unchanged.
3. OSC 8 hyperlinks (row 16). Build: pass xterm's `linkHandler` option in TermView so `ESC ] 8 ; ; url ST text` links are underlined and activate through the same `onLink` path as plain URLs (same Cmd/Ctrl-click flip to the system browser, same "Open links in" setting).
4. Localhost links on a remote environment open through a port forward (row 16). Build: in TermPane's `openUrl`, when the session runs on a paired computer and the URL host is localhost, 127.0.0.1 or [::1], call the existing `api.forwardPort(peer, port)` and open the returned `localPort` (reuse lib/previewTunnel.ts, the same move BrowserStrip already offers). The forward is the existing mesh-forward feature; no new tunnel is built. Under DECISIONS answer 3 (port forwarding is built against fakes, off by default and labelled "unverified") the new click path calls the forward only when the owner's existing forwarded-ports setting is on, and the toast says the page is on another computer otherwise.
5. `allowMissing` on the file read (row 58). Build: `GET .../file?path=...&allowMissing=1` returns `{ missing: true }` with 200 instead of a 404 for a path that does not exist. Used by item 2's fallback and by the open-file box.
6. Not applicable (see the list at the end): absolute host-path reads, and path-completion browse.
   - Main-session call, revision 1 (DECISIONS "Parity fix plan after revision 1" item 8): terminal-files-58's path completion when browsing for files is NOT APPLICABLE and stays so. Reason: Go to file (Finder.tsx, filesearch.ts) finds a file inside a workspace and the folder browser (`/api/claude-code/browse` with FolderBrowser) walks folders, so the owner can already reach any file T3's completion would offer; a second completion route would repeat them.
   - What row 58 does get from this package: the batch metadata route (sub-item 2) and `allowMissing` (sub-item 5). Those are built; only the completion and the unrestricted absolute read are not applicable.

Files it will touch (real paths at bf76608f6):
- R/plugins/coding/termLinks.ts
- R/plugins/coding/TermView.tsx
- R/plugins/claude-code/tab/TermPane.tsx
- R/plugins/claude-code/tab/viewApi.ts
- R/lib/previewTunnel.ts (read only unless a helper must be exported)
- S/plugins/claude-code/viewmeta.ts (new; one `registerMeta(app, ctx, base)` call is added in viewroutes.ts)
- S/plugins/claude-code/viewroutes.ts (the one registration line and the `allowMissing` flag)
- D/test/termLinksSpaces.test.ts (new)
- S/plugins/claude-code/viewmeta.test.ts (new)

Tests it adds (each fails on bf76608f6 because it asserts behaviour or imports a module that does not exist there):
- termLinksSpaces.test.ts: "a spaced absolute path with :line keeps the whole path" (`/Users/dev/My App/main.c:7` links from the first slash); "a terminal cwd with spaces prefixes a relative path"; "a bare shorter path is the fallback when the spaced candidate does not exist"; "MSVC (line,col), gcc, tsc, PHP and Python forms with spaces"; "no link is made for a path the exists oracle rejects".
- termLinksSpaces.test.ts: "an OSC 8 link produces a link range with the url as its target" (through the pure `oscLinkTarget` helper the package extracts).
- viewmeta.test.ts: "meta returns kind, size and mime for up to 64 paths and 400 for more"; "a path outside the worktree is reported missing, never read"; "allowMissing returns missing:true with 200"; "a read-only sharing role cannot call meta" (same `denyNonOwner` pattern as the shell routes).
- termLinksSpaces.test.ts: "localhost on a remote session resolves to a forward move" (pure function over previewTunnel's `tunnelMoves`).

Blocking review items:
- No path that fails the metadata check or lies outside the worktree and approved host folders may be opened or read; the meta route must never return file contents.
- The meta route is owner-only (same guard as the shells routes); a phone or a read-only share gets 403.
- No new feature code in core files; the route lives in a new plugin file.
- The port-forward click does nothing new when the forwarded-ports setting is off.
- Performance: a 5000-line scrollback must not trigger a meta call per row; one batched call per visible line set.

waitsFor: QF-F1 (viewroutes.ts), TAB-8 (not started; plans one generic host call in TermView.tsx).

---

### PTF-2: Terminal keys, copy and paste, scroll keys, and the Add to chat chip

- id: PTF-2; kind: fix; size: M
- Rows: terminal-files-10 (PARTIAL), terminal-files-12 (PARTIAL), terminal-files-13 (DONE_UNTESTED; the missing keys are built here, the existing parts are tested here).
- Drift keys: none.

Sub-items:

1. Select all by key (row 10): Cmd+A on the Mac, Ctrl+Shift+A elsewhere, while a terminal has focus. Today select all exists only in the context menu (TermPane.tsx:63). Build in `termKeys.ts` (`termSelectKey`), handled in the TermView key handler. Not an app chord, so it does not go in appChords.ts (it lives with the other terminal-scoped keys in termKeys.ts, as today).
2. Copy and paste keys (row 10): off the Mac, Ctrl+Insert copies, Shift+Insert pastes, and plain Ctrl+C copies when a selection exists (otherwise it is the interrupt). Mac Cmd+C and Cmd+V get tests. The existing off-Mac branch of termKeys.ts is the home for these; they are built because that branch already ships and the row names them.
3. Paste behaviour (row 10): bracketed paste is already xterm's. Build `termPaste.ts`: normalise CRLF to CR, chunk at 65,536 code units, and cancel the remaining chunks on Ctrl+C, Ctrl+D, blur or a foreground-process change (the shells route already reports `running`).
4. Scroll keys (row 13): Cmd+Shift+Home and Cmd+Shift+End on the Mac, Ctrl+Shift+Home and Ctrl+Shift+End elsewhere, jump to the start and to the latest output; in alternate-screen or mouse-tracking programs the keys go to the program. Shift+PageUp and Shift+PageDown are xterm's own and only get a test. "Jump to latest" in the menu exists (tested here).
5. Add to chat chip (row 12): the chip names the terminal and the line range of the rows that hold text, as T3 does ("Terminal 2 lines 14-31"). Today `quoteTerm` (reviewComments.ts:118) stores only the excerpt and `refOf` prints "the terminal". Build: `quoteTerm(sessionId)(text, { name, from, to })`; the `ReviewItem` for kind terminal gets optional `label`, `from`, `to`; `refOf` and the sent message use them ("Terminal output from Terminal 2, lines 14-31"). TermView's `onQuote` passes the selection's row range (the handle's `selection()` already returns `from` and `to`; the floating "Add to chat" button drops them today). Rows that hold no text at the start and end of the selection are trimmed from the range.
6. Not applicable: Windows Ctrl+V paste and Linux middle-click paste (see the list at the end).
7. Mouse selection details in row 10 (double and triple click, edge autoscroll, Shift-drag local in mouse tracking) are xterm's own and only get a note in the test file's header; no code.

Files:
- R/plugins/coding/termKeys.ts
- R/plugins/coding/termPaste.ts (new)
- R/plugins/coding/TermView.tsx
- R/plugins/claude-code/tab/TermPane.tsx
- R/plugins/claude-code/tab/reviewComments.ts
- D/test/termKeys.test.ts (existing, extended)
- D/test/termPaste.test.ts (new)
- D/test/reviewComments.test.ts (existing, extended)

Tests (all fail on bf76608f6):
- termKeys.test.ts: "Cmd+A on the Mac and Ctrl+Shift+A elsewhere select all"; "Ctrl+Insert copies and Shift+Insert pastes off the Mac"; "Ctrl+C copies with a selection and interrupts without one (off the Mac)"; "Cmd+C and Cmd+V on the Mac map to copy and paste"; "Cmd/Ctrl+Shift+Home/End scroll to start and latest, and pass through in the alternate screen".
- termPaste.test.ts: "CRLF becomes CR"; "text over 65,536 code units is split on that boundary and never inside a surrogate pair"; "Ctrl+C, Ctrl+D, blur and a process change cancel the rest".
- reviewComments.test.ts: "a terminal chip carries the terminal name and line range"; "refOf prints 'Terminal 2 lines 14-31' and falls back to 'the terminal' for an old chip"; "withReviews writes the name and range into the message"; "an old stored chip without a label still loads".

Blocking review items:
- Ctrl+C with a selection must still interrupt when nothing is selected; the key must never swallow the interrupt in the alternate screen.
- The chip format change keeps old stored chips loading (no data loss on stored drafts).
- Keys stay terminal-scoped in termKeys.ts and never collide with appChords.ts (the existing `termPassesToApp` tests keep passing).

waitsFor: PTF-1 (same TermView.tsx and TermPane.tsx), TAB-8 (not started; TermView.tsx).

---

### PTF-3: Terminal running indicator on thread rows and backoff polling

PLAN.md split (item B): this package keeps sub-items 1 and 2 (row 19: the running route, `useTermRunningMap`, RowLines mark, backoff polling) with files termrunning.ts, viewroutes.ts, useTermRunning.ts, viewApi.ts, Details.tsx, RowLines.tsx and the termrunning and termPoll tests. Sub-items 3 to 6 (auto-settle blocking, stopOnSettle terminals, project actions in terminals; rows 21 and 23) moved to PTF-10 with the lifestate, lifesweep, lifecycle, flags, projectactions, projectfile, finish and shell files.

- id: PTF-3; kind: fix; size: L
- Rows: terminal-files-19 (PARTIAL), terminal-files-21 (PARTIAL), terminal-files-23 (PARTIAL).
- Drift keys: none.

Sub-items:

1. Thread-row running indicator (row 19). The header mark exists (CodeSessionTab.tsx:457, useTermRunning.ts) but thread rows show nothing. Build: a new owner-only route `GET /api/claude-code/terminals/running` returning the ids of sessions that have a live shell with a foreground process (computed from the same `procs.ts` foregroundCommand data the shells route uses); a `useTermRunningMap` hook polls it; `sessions/RowLines.tsx` shows the same pulsing mark beside the state dot. The header hook switches to the same source.
2. Backoff polling (row 19): the poll goes from 1 s while something changes to 60 s when nothing has changed for a while, and pauses while the window is hidden (today a fixed 5 s). Pure helper `nextPollDelay(prev, changed)` so it can be tested.
3. Running process blocks auto-settle (row 21). Build in lifestate.ts `autoSettleDue`: a session with a live shell that has a foreground subprocess is not due, unless that shell is flagged `stopOnSettle`. The sweep (lifesweep.ts) passes the running-shell set in; `autoSettleDue` stays pure.
4. `stopOnSettle` terminals (rows 21, 23): shells started by a project action with `stopOnSettle: true` are closed when the session settles even if busy, and do not block auto-settle. Idle closing (`closeIdleShells`) exists; it also gets the busy `stopOnSettle` case, and is tested (it is untested today).
5. Project actions run in a terminal (row 23). Today `runProjectAction` runs headless and posts a note. Build:
   - A manual action starts a shell through `shellStart` with the existing `script` option, reusing an idle action terminal of that session when one exists, and the Details panel reveals the terminal (the same `wantShell` and `onView('terminal')` calls the package-script runner already uses).
   - `runOnWorktreeCreate` actions run in a terminal the same way, started without stealing focus.
   - `runOnSettle` actions run in a terminal that `finish.ts` awaits before git removes the worktree; the terminal closes on success and stays (as history, kept by shellpersist) on failure, and the session note still records the outcome.
   - `projectfile.ts` gains optional `stopOnSettle` per action (and keeps `runOnSettle`, `runOnWorktreeCreate`, `autoOpenPreview`); the dev-server (`autoOpenPreview`) path keeps its URL-detection and `stopAction` behaviour.
   - The existing gates stay: project scripts on for the repo, owner-started untainted sessions only, no remote sessions (`runAutomatic`).
6. The earlier note "per DECISIONS Q3" in the old verified file is wrong (DECISIONS.md answer 3 does not decline terminal-run actions), so nothing here is declined.

Files:
- S/plugins/claude-code/lifestate.ts
- S/plugins/claude-code/lifesweep.ts
- S/plugins/claude-code/lifecycle.ts
- S/plugins/claude-code/flags.ts
- S/plugins/claude-code/projectactions.ts
- S/plugins/claude-code/projectfile.ts
- S/plugins/claude-code/finish.ts
- S/plugins/claude-code/shell.ts (a `stopOnSettle` and `actionId` field on the shell record and StartOpts)
- S/plugins/claude-code/termrunning.ts (new; registered by one line in viewroutes.ts)
- S/plugins/claude-code/viewroutes.ts
- R/plugins/claude-code/tab/useTermRunning.ts
- R/plugins/claude-code/tab/viewApi.ts
- R/plugins/claude-code/tab/Details.tsx
- R/plugins/claude-code/sessions/RowLines.tsx
- S/plugins/claude-code/lifecycle.test.ts (extended), S/plugins/claude-code/projectactions.test.ts (extended), S/plugins/claude-code/termrunning.test.ts (new), D/test/termPoll.test.ts (new)

Tests (all fail on bf76608f6):
- lifecycle.test.ts: "a session with a running terminal subprocess is not due for auto-settle"; "a stopOnSettle terminal does not block auto-settle"; "closeIdleShells closes idle shells and a busy stopOnSettle one, and keeps a busy ordinary one" (untested today).
- projectactions.test.ts: "a manual action starts a shell with the TABS_ variables and reuses an idle action terminal"; "a settle action closes its terminal on success and keeps it on failure"; "runOnWorktreeCreate starts a terminal, not a headless run"; "stopOnSettle is read from project.json and rejected when not a boolean".
- termrunning.test.ts: "the running route lists only sessions with a live shell that has a foreground process"; "a sharing role gets 403".
- termPoll.test.ts: "delay grows from 1 s to 60 s when nothing changes and resets on a change"; "polling pauses when hidden".

Blocking review items:
- finish.ts must never hang: a settle terminal that does not exit hits the existing action timeout, then settle continues and the worktree removal still happens.
- Running a project action in a terminal keeps the owner-started, untainted and no-remote gates (an agent session must never gain a way to run a project action in a visible shell).
- The terminals route and the shell routes stay owner-only; the new route does not leak process names to a share role.
- No change to loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts.

waitsFor: QF-H (shell.ts), QF-M (projectactions.ts, projectfile.ts), QF-F1 (viewroutes.ts).

---

### PTF-4: Coding Files view reaches the CSV, PDF and Office viewers

PLAN.md split (item B), revised in revision 1 (review tf-rs item 1): PTF-11 builds the pure helpers FIRST (lib/csv.ts sniffing and linear parse, lib/textFold.ts, lib/termText.ts, the SHEBANG list in lib/fileText.ts, and a pure `notebookMarkdownOutput` helper in lib/termText.ts, with their tests and all the viewer drift keys); this package WAITS FOR PTF-11 and owns the wiring: the Files.tsx branch, FileViews.tsx (including NotebookPreview), DocViewers.tsx, docviewers.css, CsvView.tsx, PdfView.tsx, FileViewer.tsx. Ownership per sub-item: 1, 2, 4 and 6 are here; 3 splits into helper (PTF-11) and wiring (here); 5 splits into helper (PTF-11) and the PdfView.tsx wiring (here); 7 splits into helper (PTF-11) and the NotebookPreview wiring (here); 8 is wholly PTF-11. The wiring halves are what the row tests (rows 40, 44, 45, 48) exercise.

- id: PTF-4; kind: fix; size: L
- Rows: terminal-files-40 (PARTIAL), terminal-files-44 (PARTIAL), terminal-files-45 (PARTIAL).
- Drift keys: shared:99bb134b09 f5bb42ca5a ab71cb6993 192e344af9 ; web-a:ba550fd805, 72a576c31d ; shared:0f28c2ff06 d48c7e919b ; web-a:6894b2eea8 ; server-a:f522f52209

At bf76608f6 the coding Files view (tab/Files.tsx) has no CSV, PDF or Office branch: a binary shows "No preview for this file" (Files.tsx:237). The viewers exist only for Library and attachment ids (R/plugins/docs, R/plugins/office).

Sub-items (all build):

1. A session-path source adapter: `DocViewers.tsx` (new) wraps the Library viewers so they take `{ name, load(): Promise<ArrayBuffer>, rawUrl }` from `viewApi.raw(sessionId, path)` instead of a Library id. Needed by this package and PTF-5. The package decides the smallest change: either a `source` prop on the viewers, or a thin shim. Existing Library callers must render exactly as before.
2. CSV and TSV table in Files (row 40): header row, row numbers, zebra rows, windowed rows (`visibleRows` from lib/sheet), copy of selected cells or all rows, the first 1,024 columns, a toggle back to source. Reuses CsvView.
3. Delimiter detection (drift): the helper `sniffDelimiter(text)` in lib/csv.ts (leading `SEP=;` line, a ragged semicolon file, a delimiter inside quotes) and the linear `parseCsv` are built by PTF-11 (already merged when this package starts). Here: CsvView.tsx and the Files branch call the sniffer; TSV by extension still means tab.
4. PDF in Files (row 44): PdfView reached through the adapter; page list cap 2,000, previous and next, zoom, Fit width, pinch, internal links, Save. Whatever of that PdfView lacks is added here (the package confirms each with a test).
5. PDF find folds dashes, quotes and hyphenation (drift web-a:ba550fd805, 72a576c31d): the helper `lib/textFold.ts` (dashes, curly quotes, ligatures, accents, `letter-` plus newline plus `letter` joins) is built by PTF-11. Here: PdfView.tsx:117-118 uses it on both the page text and the query, with a test that a query "co-operate" finds a page that wraps "co-" and "operate" across a line break. Row 44's "matches across line breaks, hyphenation, ligatures, accents and CJK" is covered by the helper plus this wiring.
6. Office viewers in Files (row 45): DOCX (up to 1,000 pages), XLSX, PPTX (up to 500 slides, speaker notes, hidden-slide marker) reached through the adapter; ODT, ODS, ODP and RTF through the existing LegacyQuick path as text and images; 50 MB limit; Fit width and reading-size controls.
7. Notebook output fixes: the helpers `stripTerminalControls(text)` (lib/termText.ts, ported from the regexes at S/plugins/claude-code/nativesessions.ts:49-52; removes OSC, DCS, CSI and `ESC c`, collapses carriage-return redraws) and `notebookMarkdownOutput` (picks `data['text/markdown']` when `text/plain` is IPython's `<IPython.core.display.Markdown object>` label or `text/markdown` exists with no text) are built by PTF-11. Here: NotebookPreview (FileViews.tsx:238) calls both and renders the markdown through Markdown (drift shared:0f28c2ff06 d48c7e919b, web-a:6894b2eea8).
8. (Versioned shebangs, drift server-a:f522f52209: wholly PTF-11, nothing here.)

Files:
- R/plugins/claude-code/tab/Files.tsx
- R/plugins/claude-code/tab/FileViews.tsx
- R/plugins/claude-code/tab/DocViewers.tsx (new)
- R/plugins/claude-code/tab/docviewers.css (new)
- R/plugins/docs/CsvView.tsx
- R/plugins/docs/PdfView.tsx
- R/plugins/docs/FileViewer.tsx (only if the adapter needs a prop; Library output unchanged)
- D/test/docViewers.test.ts (new), D/test/csvWiring.test.ts (new), D/test/pdfFind.test.ts (new)
(The lib files and their tests belong to PTF-11; revision 1 moved them out of this list.)

Tests (all fail on bf76608f6):
- csvWiring.test.ts: "CsvView and the Files branch pick the delimiter with sniffDelimiter" (a SEP=; file renders three columns).
- pdfFind.test.ts: "PdfView matches a hyphenated, ligature or accented query through the fold".
- docViewers.test.ts: "the viewer kind for csv, tsv, pdf, docx, xlsx, pptx, odt, rtf is chosen by extension"; "a notebook with text/markdown shows the markdown, not the IPython label"; "notebook output with terminal control sequences renders stripped".
- A server-free e2e spec (written, run by the QA round, not by this package): files-viewers.spec.ts opens one of each type in a throwaway repo.

Blocking review items:
- Library and attachment viewers must render unchanged for their existing callers (the adapter is additive).
- Sandboxing stays: Office and PDF content render in the existing sandboxed paths (officeSandbox.ts, sanitizeTree); no new unsandboxed HTML.
- Size limits are enforced client-side before bytes are read into memory.
- New CSS only in docviewers.css; no edit to view.css, tab.css or stage.css.

waitsFor: PTF-11 (revision 1: the helpers), QF-C1 (docs/FileViewer.tsx), BG-DD (Files.tsx), NM-J1 (not started; tab/view.css and tab/details.css; this package adds no CSS there, but the Files toolbar markup it changes sits beside them).

---

### PTF-5: Coding Files view reaches encrypted documents, EPUB, archives, SQLite and fonts (session-path inspect routes)

- id: PTF-5; kind: fix; size: L
- Rows: terminal-files-46, 47, 49, 50, 51 (all PARTIAL; the Library and attachment viewers exist, the coding Files view cannot reach them).
- Drift keys: web-b:7817305181 ; server-b:92faad2271, 34bb4ed832

Sub-items (all build):

1. Session-path inspect routes: `S/plugins/claude-code/viewinspect.ts` (new) mounts `GET and POST .../sessions/:id/file/inspect`, `.../file/protection`, `.../file/unlock` and `.../file/unlock-text`, resolving the worktree-relative (or approved host folder) path with the same safe resolver viewroutes.ts uses, then calling the pure functions in files/inspect.ts and files/unlock.ts (`listArchive`, `readEntry`, `sqlitePage`, `epubChapter`, `decryptOffice`, `unlockOdf`). The password travels only in a POST body and is never stored. The 64 MB inspect cap and the 4 GB dmg cap apply.
2. Encrypted Office and OpenDocument files in Files (row 46): "This file requires a password" prompt, retry on a wrong password, then the normal preview, through `Unlock.tsx` and `PasswordPrompt.tsx` over the adapter from PTF-4.
3. EPUB in Files (row 47): chapter picker, previous and next chapter, reading size. (Embedded media and read-along are PTF-6.)
4. Archives and disk images in Files (row 49): .zip .jar .tar .gz .tgz .dmg listings with folders, sizes and modified dates; text and images inside open in place (first 1 MB) with Back to archive. (Extra dmg formats are PTF-6.)
5. SQLite in Files (row 50): tables list, 50 rows per page, previous and next, read only.
6. Font specimen in Files (row 51): woff, woff2, ttf, otf up to 10 MB, validated before showing.
7. EPUB chapter titles skip aria-hidden nodes (drift web-b:7817305181): `plain()` in the toc title builder (inspect.ts:199-200) drops `aria-hidden="true"` elements first.
8. EPUB with a literal `%` in a file name, and a missing chapter (drift server-b:92faad2271, 34bb4ed832): `decodeURIComponent` at inspect.ts:171, 192, 193 and 199 is guarded; the code tries the decoded then the literal zip entry; and a missing chapter follows the manifest `fallback` item instead of throwing "Chapter missing".

Files:
- S/plugins/claude-code/viewinspect.ts (new)
- S/plugins/claude-code/viewroutes.ts (one registration line)
- S/plugins/files/inspect.ts
- S/plugins/files/inspectroutes.ts (only if the shared `run` is exported for reuse)
- S/plugins/files/unlock.ts (export only if needed)
- R/plugins/docs/InspectView.tsx
- R/plugins/docs/Unlock.tsx
- R/plugins/claude-code/tab/Files.tsx
- R/plugins/claude-code/tab/DocViewers.tsx
- R/plugins/claude-code/tab/viewApi.ts
- R/lib/inspect.ts
- S/plugins/files/inspect.test.ts (extended), S/plugins/claude-code/viewinspect.test.ts (new), S/plugins/files/unlock.test.ts (extended)

Tests (all fail on bf76608f6):
- viewinspect.test.ts: "a worktree zip lists its entries through the session route"; "a path outside the worktree is a 400"; "a wrong password on an encrypted docx returns 409 and a right one returns the package"; "a database pages 50 rows at a time"; "a sharing role gets 403 for unlock".
- inspect.test.ts: "an EPUB whose manifest href contains a literal % opens"; "a missing chapter falls back to the manifest fallback item"; "a chapter title built from `<span aria-hidden>icon</span>Title` is 'Title'".

Blocking review items:
- The unlock routes keep the existing guarantee that passwords are never logged, stored or put in a URL.
- Host-folder and worktree path resolution has no traversal (a `..` test and a symlink-out test).
- Zip-bomb and size limits unchanged; no archive entry is ever executed or mounted by this package.
- Owner-only for unlock; share roles cannot read decrypted bytes.

waitsFor: QF-H (inspect.ts, inspectroutes.ts, unlock.ts), QF-F1 (viewroutes.ts), NM-S1 (docs/InspectView.tsx), BG-DD (Files.tsx), PTF-4 (adapter, Files.tsx).

---

### PTF-6: Inspect format depth: encrypted ODF, bzip2, LZFSE and APFS disk images, EPUB media and read-along

- id: PTF-6; kind: fix; size: M
- Rows: terminal-files-46, 47, 49 (the parts the check named as unsupported or missing: "ODF Blowfish unsupported", "no read-along highlight", "APFS/bzip2/LZFSE unsupported").
- Drift keys: none.

Sub-items (all build):

1. ODF encryption with Blowfish (row 46): unlockOdf today cannot read files that use Blowfish-CFB. Electron's crypto has no Blowfish. Build a small pure TypeScript Blowfish (decrypt only) with its published S-box constants in a new file, and test it against the standard published test vectors. If the package cannot ship the constants cleanly, it reports DECISIONS reason 2 ("Electron 45 crypto has no Blowfish; a vendored cipher was the workaround tried") for this one sub-item and finishes the rest.
2. bzip2 (row 49): `.tar.bz2` and `.bz2` listings go through macOS's bundled `/usr/bin/bzip2 -dc` run with a hard byte cap and a timeout through execFile with an argument list (no shell). If the binary is missing, the viewer says so.
3. LZFSE-compressed and APFS dmg (row 49): `dmg.ts` reads HFS+ only. First a short isolated spike (DECISIONS reason 5: own PORT above 46000, data root under the temp dir, through heavy.sh): `hdiutil imageinfo` plus `hdiutil attach -readonly -nobrowse -noautoopen -noverify` on a tiny test dmg built in the temp dir, read the listing, `hdiutil detach`. If the spike shows no safe path (for example the attach prompts the user or auto-opens), the package reports reason 5 for APFS and LZFSE and keeps HFS+. If it is safe, it is built behind a server setting that is off by default and labelled unverified (the file is read as untrusted data; nothing is executed; the mount is always detached in a finally block).
4. EPUB embedded audio and video and captions (row 47): chapter HTML may carry media. The sanitizer allows `<audio>`, `<video>` and `<track>` whose sources are entries inside the same EPUB, served as capped data: URLs (4 MB each). External sources stay blocked.
5. EPUB read-along (row 47): "Read aloud" and pause in the Epub reader of InspectView, using the existing `readAloud.ts` (boundary highlight, system voices) over the chapter text, highlighting the sentence being read.

Files:
- S/plugins/files/unlock.ts
- S/plugins/files/odfblowfish.ts (new)
- S/plugins/files/dmg.ts
- S/plugins/files/inspect.ts
- R/plugins/docs/InspectView.tsx
- R/lib/readAloud.ts (read only unless a chapter-text entry point must be exported)
- S/plugins/files/unlock.test.ts (extended), S/plugins/files/odfblowfish.test.ts (new), S/plugins/files/inspect.test.ts (extended)

Tests (fail on bf76608f6):
- odfblowfish.test.ts: "decrypts the standard Blowfish test vectors"; "an ODF package encrypted with Blowfish-CFB unlocks with the right password and returns 409 with a wrong one".
- inspect.test.ts: "a .tar.bz2 lists its entries"; "bzip2 output over the byte cap is refused"; "an EPUB chapter keeps an in-book audio source as a data URL and drops an external one".
- dmg.test.ts (only if the spike passes): "an APFS image lists through hdiutil and is always detached".
- D/test/epubReadAlong.test.ts: "sentence boundaries over a chapter produce the highlight ranges in order".

Blocking review items:
- No execution of anything found inside an archive or image; no shell string composition (execFile argument lists only); output byte caps and timeouts on every child process.
- Any mount is read-only, no-browse, no-auto-open, and detached in finally even on error.
- The spike result is written into the PR body, with the reason-5 wording if it fails.

waitsFor: PTF-5 (same inspect.ts, InspectView.tsx), QF-H (inspect.ts, unlock.ts), NM-S1 (docs/InspectView.tsx).

---

### PTF-7: Attachment text extraction for RTF, OpenDocument, EPUB, notebooks, and Office text quirks

- id: PTF-7; kind: fix; size: M
- Rows: none.
- Drift keys: server-a:fea0b309ad 9ed7a43470 9a18eb312c 37491ea6dd 332bff2502 615eca3d97 d5dbb11a20 e798ca5683 ec7ac5d746 29d5adbaa5 ; server-a:cb038ea3f0 c4cf149bd5 5adda9b2be 98bac8e1ae 8d394896d6 8ed3065892 ; server-b:63a124aa14, 554a0fdabe, 1660039089, 19c44db7b1, 62da8d8e7c, 7fea651170

At bf76608f6 uploads/detect.ts keeps `epub`, `odt`, `ods`, `odp` as `other` with no extracted text (OTHER_EXT), `rtf` and `ipynb` are not known, and uploads/parse.ts extracts only PDF, DOCX (mammoth), XLSX, PPTX, CSV and text.

Sub-items (all build; the model reads text, so this is model agnostic and needs no provider):

1. RTF extractor (new `extractRtf.ts`): strips groups and control words, handles `\'hh` and `\uN` escapes, `\par`, `\tab`, tables, ignores binary `\bin` and `\pict` groups, with a nesting cap.
2. OpenDocument extractor (`extractOdf.ts`): ODT, ODS and ODP text from content.xml (paragraphs, headings, lists, tables, sheet rows, slide text), including text typed into form controls (drift server-b commits) and notes; encrypted packages report "password protected" instead of garbage.
3. EPUB extractor (`extractEpub.ts`): spine order, chapter text, the title and author from the package metadata. Shares the manifest and percent-decoding fixes from PTF-5 by exporting a small helper rather than copying (the helper is added to `uploads/` so it does not need inspect.ts).
4. Notebook extractor (`extractIpynb.ts`): cell sources in order, with outputs as text; terminal control strings (OSC, DCS, CSI, `ESC c`) and carriage-return redraws stripped; embedded images are dropped, not inlined.
5. DOCX text keeps super and subscripts, check boxes and symbol glyphs (drift server-a:cb038...): `docx()` in parse.ts (line 73) maps `<sup>`, `<sub>`, ticked and unticked check boxes (`☑`, `☐`) and w:sym glyphs instead of stripping tags; embedded OLE objects are named, not inlined (drift server-b:...).
6. PPTX and XLSX runs keep the same marks (`runs()` at parse.ts:172) and check boxes.
7. `detect.ts` gains the new kinds (`rtf` and `ipynb` by extension; the others move out of OTHER_EXT's "no text" note), `limits.ts` SUPPORTED_TYPES lists them, and the extract worker routes them. No change to UploadKind in the protocol: the new kinds ride on kind `other` with extracted text, which the attachment pipeline already supports.

Files:
- S/uploads/parse.ts
- S/uploads/detect.ts
- S/uploads/limits.ts
- S/uploads/extract.worker.ts
- S/uploads/extractRtf.ts (new)
- S/uploads/extractOdf.ts (new)
- S/uploads/extractEpub.ts (new)
- S/uploads/extractIpynb.ts (new)
- S/uploads/extractors.test.ts (new; fixtures are built in the test from strings and zips, no binary fixtures)
- S/uploads/office.test.ts (extended)

Tests (all fail on bf76608f6):
- extractors.test.ts: "RTF: escapes, unicode, tables and skipped binary groups"; "ODT: paragraphs, lists, tables and form-control values"; "ODS rows and ODP slide text"; "EPUB: spine order, title, a literal % in a file name"; "ipynb: sources in order, outputs as text, control strings gone, images dropped"; "an encrypted ODF reports password protected"; "a deeply nested RTF stops at the nesting cap".
- office.test.ts: "DOCX keeps x², H₂O, ☑ and ☐ and a Wingdings bullet glyph as the real characters"; "PPTX run text keeps superscripts".
- uploads.test.ts: "detect maps rtf and ipynb and the OpenDocument kinds to an extractable type".

Blocking review items:
- Every extractor runs in the existing extract worker with the same timeout, memory and zip-bomb limits; none writes outside the worker.
- Extracted text is untrusted content like any attachment text (the existing taint path); no new prompt text in prompt.ts.
- No change to the protocol UploadKind unless the review proves it unavoidable (then it is its own commit).

waitsFor: QF-H (uploads/extract.worker.ts).

---

### PTF-8: Viewer fixes: spreadsheet merged cells, Word link clicks, tooltip arming, Markdown thumbnails

- id: PTF-8; kind: fix; size: S
- Rows: none.
- Drift keys: web-a:69409ef27a ; web-b:78b39fa536 ; web-b:e3932dcd99 ; web-b:fc867678f5, 08e1622ba2, f550fc1b38, aa0de7423c

Sub-items (all build):

1. Spreadsheet keyboard moves and merged cells (web-a:69409ef27a): after `ctrlJump` and plain arrow steps in SheetEditor.tsx (lines 348-364), map the target into `merges.list`; land on the merge's top-left cell; step past the merge the move started in; the same at the used-range edge.
2. Word preview links (web-b:78b39fa536): DocxViewer.tsx:138-144 skips opening a link when `getSelection()` is not collapsed (selecting text inside a link no longer opens the browser).
3. Tooltip arming (web-b:e3932dcd99): in ui/Tooltip.tsx the open timer arms on pointerenter and opens only after the next pointermove over the trigger, so a trigger that appears under a resting pointer (the Save button under a fresh citation comment) gets no covering tip. Keyboard focus-visible opening is unchanged.
4. Markdown thumbnails (web-b:fc867678f5, 08e1622ba2, f550fc1b38, aa0de7423c, raised by the checker): `mdPlainLines` in files/thumb.ts keeps task state (`- [x] done` becomes `☑ done`, `- [ ] todo` becomes `☐ todo`) and puts a space between adjacent images `![a](u)![b](u)` instead of gluing the alt texts.

Files:
- R/plugins/office/SheetEditor.tsx
- R/plugins/office/DocxViewer.tsx
- R/ui/Tooltip.tsx
- S/plugins/files/thumb.ts
- D/test/sheetNav.test.ts (new; the pure merge-landing helper is exported from sheetGeom.ts or a new sheetMerge.ts)
- D/test/tooltipArm.test.ts (new; the arming state machine is extracted as a pure function)
- S/plugins/files/thumb.test.ts (extended)

Tests (all fail on bf76608f6):
- sheetNav.test.ts: "Ctrl+Arrow into a merged range lands on its first cell"; "a plain step from inside a merge leaves it"; "the used-range edge snaps to the merge origin".
- tooltipArm.test.ts: "pointerenter alone does not open; pointerenter then pointermove does"; "focus-visible still opens at once".
- thumb.test.ts: "a task list line keeps its check state"; "adjacent images keep a space between their alt texts".
- docxLinkClick (in sheetNav.test.ts's sibling docxViewer.test.ts, new): "a click with a non-collapsed selection does not open the link".

Blocking review items:
- The Tooltip change is shared UI: all existing tooltip tests and the ui rules (docs/ui/REFERENCE.md) stay green, and the delay values do not change.
- NM-E (tooltip help-tag style) owns the visual side of Tooltip.tsx; this package changes behaviour only.

waitsFor: QF-C1 (thumb.ts, thumb.test.ts), BG-SV1 (thumb.test.ts), NM-S1 (SheetEditor.tsx), NM-E (not started; ui/Tooltip.tsx).

---

### PTF-9: Diffs and links: PR changes/sha URLs, test-file names, split diff scroll, bare file-path links, structured grep results

- id: PTF-9; kind: fix; size: M
- Rows: none.
- Drift keys: providers-forge:42c8ba140f ; shared:7dcb36ef22 ; shared:73cfeaa6d5 ; web-b:6a6d2f17db ; shared:098167be2f 34cb751696 ; shared:8663095077

Sub-items (all build):

1. GitHub `/pull/<n>/changes/<sha>` commit URLs (providers-forge:42c8ba140f and shared:7dcb36ef22): `shaOfUrl` (diffNav.ts:16) accepts `/pull/<n>/changes/<sha>` and still rejects `..` ranges and `/files/`; PlainMarkdown's `urlTransform` no longer drops the link; PR_LINK (pulls/PrLink.tsx:11) accepts `/pull/N/changes/<sha>` and carries the commit into the diff scope.
2. Standalone test files hidden as tests (shared:73cfeaa6d5): `isTestFile` (diffModel.ts:80) also matches root `test.js`, `spec.ts` (`^(test|spec)\.[cm]?[jt]sx?$`), `.e2e.`, `.stories.`, `FooTest.java`, `FooTests.cs`, `foo_spec.rb`.
3. Split diff scroll restore (web-b:6a6d2f17db): CodeDiff.tsx keeps the top visible line (file path and line number) before a re-render or layout switch and restores to it afterwards.
4. Bare file paths with line anchors in reply prose and inline code become links (shared:098167be2f 34cb751696): a remark pass `lib/mdFileLinks.ts` (new) turns `src/a.ts:12`, `src/a.ts#L12-L20`, `./a.ts:4:2` and extensionless files (`Makefile:3`, `Dockerfile#L5`) into the same links `parseFileLink` already opens, including when the text is inside inline code; fenced blocks are never touched; `parseFileLink`'s RELATIVE rule (shared/fileLink.ts) learns the extensionless known names. Markdown.tsx adds the pass with one list entry.
5. Structured grep results (shared:8663095077): `lib/grepResult.ts` (new) parses ripgrep and grep tool output, the multi-file `path:line:text` form, the single-file form with no path prefix, and a literal `File:` prefix kept (the drift's edge case); ToolCard.tsx's Grep body shows file groups with clickable `path:line` using the same file-link opener.

Files:
- R/plugins/claude-code/tab/diffNav.ts
- R/plugins/pulls/PrLink.tsx
- R/plugins/claude-code/tab/PlainMarkdown.tsx
- R/plugins/claude-code/diffModel.ts
- R/plugins/claude-code/CodeDiff.tsx
- D/shared/fileLink.ts
- R/components/Markdown.tsx
- R/lib/mdFileLinks.ts (new)
- R/components/entries/ToolCard.tsx
- R/lib/grepResult.ts (new)
- D/test/diffModel.test.ts (extended), D/test/fileLink.test.ts (extended), D/test/mdFileLinks.test.ts (new), D/test/grepResult.test.ts (new), D/test/diffScroll.test.ts (new)

Tests (all fail on bf76608f6):
- diffModel.test.ts: "shaOfUrl reads /pull/12/changes/<sha> and rejects ranges with .. and /files/"; "isTestFile: test.js, spec.ts, a.e2e.ts, Foo.stories.tsx, FooTest.java, foo_spec.rb are tests; contest.js is not".
- fileLink.test.ts: "Makefile:3 and Dockerfile#L5 are file links where a cwd is known".
- mdFileLinks.test.ts: "src/a.ts:12 in prose and in inline code links; a fenced block does not; a web address with a port does not"; "a trailing full stop and a closing bracket stay outside the link".
- grepResult.test.ts: "single-file output has no prefix"; "multi-file output groups by file"; "a literal File: prefix at the start of a match line is kept as text".
- diffScroll.test.ts: "scroll anchor stores the top visible line and restores it after a layout switch" (pure anchor helper).

Blocking review items:
- The bare-path pass must never link inside code fences, URLs or already-linked text; and must only link a path that resolves under the session's folder (same rule as parseFileLink with a cwd).
- Markdown.tsx is a shared render path: the transcript performance test and the markdown parity tests (mdparity.test.ts) stay green.
- No change to the hidden-tests default or its stored preference.

waitsFor: BG-DD (PrLink.tsx, PlainMarkdown.tsx, Markdown.tsx), NM-S1 (Markdown.tsx), NM-H1 (not started; owns Markdown.tsx), NM-J1 and NM-F1 (not started; own CodeDiff.tsx).

---

### PTF-10: Running process blocks auto-settle, stopOnSettle terminals, project actions run in terminals

Split from PTF-3 (PLAN.md item B). Kind fix, size M. Rows terminal-files-21 and terminal-files-23.
Build: sub-items 3, 4, 5 and 6 of the old PTF-3 section above (that text is the specification): `autoSettleDue` treats a session with a live shell that has a foreground subprocess as not due unless the shell is flagged `stopOnSettle`; `closeIdleShells` also closes a busy `stopOnSettle` shell and is tested; project actions run through `shellStart` with the existing `script` option (manual action, `runOnWorktreeCreate`, `runOnSettle` awaited by `finish.ts`), `projectfile.ts` gains an optional boolean `stopOnSettle` per action. This is the one owner of stopOnSettle and of actions in terminals: PAT-17 (project file keys, actions editor) reads these and does not rebuild them.
Files: CC/lifestate.ts, lifesweep.ts, lifecycle.ts, flags.ts, projectactions.ts, projectfile.ts, finish.ts, shell.ts.
Tests (fail on the build): the lifecycle, projectactions tests from the old PTF-3 list (running subprocess not due; stopOnSettle does not block; closeIdleShells cases; a manual action starts a shell and reuses an idle one; a settle action closes on success and stays on failure; runOnWorktreeCreate starts a terminal; stopOnSettle read from project.json and rejected when not a boolean).
Blocking review items: as the old PTF-3 list (finish.ts never hangs; the owner-started, untainted, no-remote gates stay; the terminals routes stay owner-only; no change to loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts).
waitsFor: none outside the plan (in-flight QF-H, QF-M, QF-F1 are gated automatically by shared files).

### PTF-11: Viewer text fixes: csv sniffing, text fold, terminal text, file text

Split from PTF-4 (PLAN.md item B); revision 1 (review tf-rs item 1) makes this package run FIRST and PTF-4 wait for it. Kind fix, size S.
Drift keys: shared:99bb134b09 f5bb42ca5a ab71cb6993 192e344af9; web-a:ba550fd805, 72a576c31d; shared:0f28c2ff06 d48c7e919b; web-a:6894b2eea8; server-a:f522f52209.
Build (pure helpers only; the wiring is in PTF-4): (a) lib/csv.ts: `sniffDelimiter(text)` (leading `SEP=;`, ragged semicolon file, delimiter inside quotes) and a linear `parseCsv` (indexOf scan instead of per-character append); (b) new lib/textFold.ts (U+2010/U+2011 and other dashes to `-`, curly quotes, ligatures, accents by NFKD minus marks, `letter-` newline `letter` joins); (c) new lib/termText.ts: `stripTerminalControls` (ported from S/plugins/claude-code/nativesessions.ts:49-52) and `notebookMarkdownOutput`; (d) lib/fileText.ts line 54 `SHEBANG` gets ruby, perl, php and versioned names (`ruby3.2`, `perl5.38`, `php8`). If server-a:f522f52209 needs a server file, add it and tell the main session so waves.mjs is re-run.
Files: R/lib/csv.ts, textFold.ts (new), termText.ts (new), fileText.ts, and D/test csv.test.ts (extended), textFold.test.ts (new), termText.test.ts (new), fileText.test.ts (extended).
Tests (all fail on bf76608f6): "sniffDelimiter reads SEP=;, picks semicolon for a ragged file, ignores a comma inside quotes"; "parseCsv parses a 200,000-row file within a counted-operations budget"; "a hyphen finds U+2011 and U+2010"; "line-wrap hyphenation joins across chained breaks"; "curly and straight quotes match"; "ligatures and accents match"; "strips OSC, DCS, CSI and ESC c"; "keeps the last carriage-return redraw of a progress line"; "notebookMarkdownOutput picks text/markdown over the IPython label"; "ruby3.2, perl5.38 and php8 shebangs resolve".
waitsFor: none (QF-C1 and the others gate by file if they touch these lib files).

### PTF-T1: Tests for the terminal rows

- id: PTF-T1; kind: test; size: M
- Rows (DONE_UNTESTED): terminal-files-05, 07, 08, 11, 25, 26. (Row 13 is built and tested in PTF-2.)
- Drift keys: none.
- Where a test shows the behaviour is incomplete, the package builds the missing part, and says so in its report.

Tests:
- 05 "views.test": the stage secondary view `terminal` is registered once, labelled, and TerminalTab mounts a TermPane with the session's cwd (through the registry's lookup, no DOM).
- 07 "shellselect.test": `loginShell` returns `$SHELL` when it exists and is executable, else zsh, else bash, else sh; `shellArgv` passes `-l`; `scriptArgv` runs `pm run name`; a `$SHELL` that is a non-existent path falls back. (If T3's override env var is judged wanted by the main session it is a separate item; none is built here.)
- 08 "termTheme.test" and "termAddons.test": the theme picker (`themeOf`) is extracted to a pure function: light uses the GitHub-light ANSI set, dark the dark set, surface selects `--surface` over `--bg`, missing CSS variables fall back; the addon loader is exposed through a small seam so a fake Terminal proves fit, Unicode 11 and WebGL load, and a WebGL failure or context loss leaves the DOM renderer.
- 11 "termMenu.test": `termMenuItems` (extracted from TermPane's `items`): Add to chat and Copy disabled without a selection, Paste disabled when read only, Add to chat absent without a session, shortcuts differ on and off the Mac, Jump to latest last.
- 25 "wtsafe.test": in a throwaway git repo under the temp dir, `ensureFolder` recreates a removed worktree from its branch and says so, returns the "branch is gone" message when the branch is gone, locks an existing worktree, and does nothing for a folder that is not the session's own. Also a server route test that the shell start route for a session with a missing folder recreates it first (viewroutes.ts:186).
- 26 "termAccess.test": `screenReaderMode` follows the setting live; the F6 area cycle includes the terminal; the composer keeps focus when a terminal starts after the owner returned to typing (`mayFocus`).

Files (new test files; production files only where a test shows a gap):
- D/test/views.test.ts, D/test/termTheme.test.ts, D/test/termAddons.test.ts, D/test/termMenu.test.ts, D/test/termAccess.test.ts (all new)
- S/plugins/claude-code/shellselect.test.ts, S/plugins/claude-code/wtsafe.test.ts (new)
- R/plugins/coding/TermView.tsx, R/plugins/claude-code/tab/TermPane.tsx (small extractions)
- S/plugins/claude-code/shell.ts, S/plugins/claude-code/wtsafe.ts (only if a test finds a gap)

Blocking review items:
- A test that only re-asserts the implementation's constants is not a test; each case must be able to fail when the behaviour breaks.
- The extractions must not change behaviour (all existing term tests stay green).
- Tests touching git use a throwaway repo under the temp dir and no real remote.

waitsFor: PTF-1, PTF-2 (same TermView.tsx and TermPane.tsx), QF-H (shell.ts), TAB-8 (not started; TermView.tsx).

---

### PTF-T2: Tests for the file-view rows (and the HEIC and TIFF gap they expose)

- id: PTF-T2; kind: test; size: M
- Rows (DONE_UNTESTED): terminal-files-28, 34, 38, 39, 41, 42, 43, 48, 53, 54.
- Drift keys: none.
- Where a test shows the behaviour is incomplete, the package builds the missing part. One is already known and is built here.

Tests:
- 28 "filesTree.test" extended: expand all stops at EXPAND_CAP and skips ignored folders; the tree search filters to matching paths and says "More matches available. Refine your search." past 200; the find shortcut focuses the search field.
- 34 "fileCrumbs.test": `crumbs(path)` builds the breadcrumb list; the sibling dropdown lists the folder's entries and marks blocked ones; clicking a crumb navigates to the folder view; a host-folder path opens read only.
- 38 "mdPreview.test": rendered Markdown toggles with the remembered preference; "Open preview" opens rendered directly; chunking splits a 5,000-line file; task checkboxes write the change back through `toggleTask` with a version check; Find in preview counts matches and steps with Enter and Shift+Enter; heading links use `slugOf`.
- 39 "htmlPreview.test": `isHtmlFileName` for .html and .htm; "Open as page" builds the sandboxed page request (no scripts from the file reach the app); the source toggle works; scroll position survives a view switch (`fileScroll`).
- 41 "mermaidFile.test": `isMermaidName` for .mmd and .mermaid; a bad diagram shows the error and the source, not a blank.
- 42 "imageView.test" and a server `viewroutes.heic.test`: the image kinds set; zoom limits 0.1 to 8; fit and actual size. **Known gap, built here:** Chromium in Electron does not decode HEIC, HEIF or TIFF, and the "via sips" note in the old evidence is only in attachments (imagefit.ts). The package adds `?as=png` to `file/raw` (darwin only, `sips -s format png` through execFile with an argument list, size-capped, cached by mtime), and MediaPreview asks for it for heic, heif, tif and tiff. On a non-Mac server the viewer shows "No preview" with Save.
- 43 "audioVideo.test": the audio extension set; `peaks` scaling (exists); a decode failure shows the "No preview for this audio" card with Save; keyboard seek keys and Space; video shows Save video.
- 48 "notebookPreview.test": numbered cells, text, HTML and image outputs, "Saved outputs only. Code is never executed." (runs after PTF-4's output fixes, which it also covers).
- 53 "download.test": `file/download` returns an attachment disposition with a safe filename and refuses a path outside the worktree; the FileMenu Download action calls it and shows the pending toast.
- 54 "attachmentPreview.test": the FileViewer attachment path (`isAtt`) loads through the attachment id, "Add to Files" copies the original, and a missing original shows "The original is gone".

Files (new test files; production files only where a test shows a gap):
- D/test/fileCrumbs.test.ts, D/test/mdPreview.test.ts, D/test/htmlPreview.test.ts, D/test/mermaidFile.test.ts, D/test/imageView.test.ts, D/test/audioVideo.test.ts, D/test/notebookPreview.test.ts, D/test/attachmentPreview.test.ts (new); D/test/filesTree.test.ts (extended)
- S/plugins/claude-code/viewroutes.heic.test.ts (new)
- S/plugins/claude-code/viewroutes.ts (the `as=png` conversion)
- R/plugins/claude-code/tab/FileViews.tsx (the MediaPreview request)
- R/plugins/claude-code/tab/Files.tsx, R/plugins/docs/FileViewer.tsx (small extractions for crumbs and the attachment path only)

Blocking review items:
- The `as=png` conversion runs the converter with an argument list only, a byte cap, a timeout, and only for the five listed extensions; never a shell string.
- Browser-dependent behaviour (zoom canvas, audio decode) is tested through the pure parts; the e2e is left to the QA round.

waitsFor: PTF-4, PTF-5 (Files.tsx, FileViews.tsx, DocViewers), PTF-11 (revision 1: the notebook test depends on its output helpers and the PTF-4 wiring), PTF-1, PTF-3 (viewroutes.ts), QF-F1 (viewroutes.ts), QF-C1 (docs/FileViewer.tsx), BG-DD (Files.tsx).

---

## Not applicable

Each reason is grounded in DECISIONS.md or in Tabs having no such subsystem. The main session judges these.

- terminal-files-10: Windows Ctrl+V paste and Linux middle-click paste. Tabs is a macOS-only app (DECISIONS "Native Mac look", pass 3 on row 57: "WSL/Windows parts do not apply to a Mac app"). Middle-click paste is an X11 selection convention with no equivalent in the Electron Mac build. The off-Mac Ctrl+Shift+C/V, Ctrl+Insert and Shift+Insert chords are still built (PTF-2) because termKeys.ts already carries that branch.
- terminal-files-58: reading an absolute host path through the file route. Tabs already has the owner-approved, read-only host-folders subsystem (S/plugins/claude-code hostfolders, viewApi.hostApi) for files outside the worktree; an unrestricted absolute read would bypass that approval. The terminal path links reach outside files through the editor opener, and T3 gates the same read behind `filesystem:read` scopes, which Tabs expresses as owner approval.
- terminal-files-58: filesystem path-completion browse for files. Tabs has `/api/claude-code/browse` with FolderBrowser for folders, and Go to file (Finder.tsx, filesearch.ts) with fuzzy ranking for files inside a workspace. No second completion route is needed.
- terminal-files-47: the standalone `epub-preview.html` page. T3 serves it for its embedded web preview; Tabs opens viewers inside its own tabs and Quick Look and has no standalone viewer-page host.

## Already fixed

None. Every row and every drift item above was confirmed open at bf76608f6 (for example: no OSC 8 or `linkHandler` in the renderer, no `stopOnSettle` or running-subprocess check in lifestate.ts:17, no `/pull/N/changes/` pattern in diffNav.ts:16, no RTF, ODF-text, EPUB-text or ipynb extractor in uploads/parse.ts and detect.ts:23-27, `SHEBANG` at fileText.ts:54 knows only sh, python and node).

## ownerQA

- terminal-files-56 (NEEDS_REAL_ACCOUNT): remote workspaces over SSH, editor links. `lib/editorPref.ts:28` (`tabs.sshHosts`), `fileLink.test.ts` asserts the vscode-remote and Zed URLs against a fake host. The owner opens a file from a coding session on a real linked or SSH computer and checks the VS Code remote, Zed and JetBrains Gateway links, and the "No SSH route" message.
- Also by hand (not NEEDS_REAL_ACCOUNT, from the packages above): terminal-files-26 VoiceOver read-through of a terminal (the row's own note says VoiceOver was not run); PTF-1 localhost link through a real forward to a paired computer; PTF-6 APFS dmg listing on a real image if the spike passes.
