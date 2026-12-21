# T3 drift, chunk web-a (53 commits, T3 main after 338f08bc9e)

Tabs read at build commit 68a506a21. All T3 diffs read (git show per commit). Paths below are under packages/desktop/src/renderer/src unless noted.

## Counts

- Commits read: 53. Internal only (tests, render-count perf): 8. Items: 30 covering 45 commits.
- COVERED: 6 (0e5987384c; d7449c9349; b06635c667; c809266607; 6dd6a1fe3f; 9cd4c72282)
- SAME_BUG: 7 items (69409ef27a; locale number group; 59497185d6; ba550fd805+72a576c31d; 1328ce0d33; f10e4bcd05; 6894b2eea8)
- NEW_GAP: 2 (RTL truncated labels group; 60ced788c2)
- PLANNED: 0
- NOT_APPLICABLE: 15 items

Internal (no item): 0c1f6cd8dd (test), 81c33d2f19 (test), 81e4f6c539 (perf, fewer React renders), 0c5091d8b9 (perf, PR sort), 5e4f37aa06 (perf), ea800f67a2 (perf), bfd9dba008 (perf), 62d7b8c390 (perf).

## Items

1. 69409ef27a | Spreadsheet preview: Ctrl/Cmd+Arrow/Home jumps must land on the first cell of a merged cell, also at the used-range edge | SAME_BUG | value low | Tabs plugins/office/SheetEditor.tsx:348-364 sends Ctrl+Arrow through ctrlJump then moveTo(p) with no merge handling; only mouse clicks snap to a merge origin (lines 321-322). A keyboard jump or step into a merged range leaves the selection on a covered cell. | Proposal: after ctrlJump and plain steps, map the target into merges.list and select its top-left cell (and step past the merge you started in).

2. 110b80c2a4, 67ee179b5b, b1cdc6e21c, a84a7d40ce, d1a872624f | Sizes, durations, token counts and sampling intervals are formatted with the app language's digits and separators | SAME_BUG | value medium | Tabs ships 10 UI languages (shared/i18n.ts:15-28) and has fmtNumber/localeTag (i18n.ts:109-111), but many formatters use raw template digits and toFixed(1): lib/resources.ts:24-29 (mbText, rateText, bytesText), pages/Diagnostics.tsx:15, lib/uploads.ts:41 (fmtSize), lib/composer.ts:213, lib/plugins.ts:65, components/ContextBar.tsx:12 (k tokens), lib/format.ts:98, plugins/claude-code/tab/claude.ts:82-83 (k tokens), components/BotFiles.tsx:25, TrashList.tsx:11, WorktreeSettings.tsx:30, SettingsAbout.tsx:17, plugins/claude-code/tab/MediaRow.tsx:12, Files.tsx:39, shared/botDownloads.ts:20, plugins/voice/SettingsVoice.tsx:110. In German, French, Russian, Polish, Swedish, Portuguese a size shows "1.5 MB" with a dot, and in Arabic-digit locales digits stay ASCII. | Proposal: one fmtBytes/fmtCompact helper on fmtNumber (Intl.NumberFormat with localeTag) and replace those formatters; add a ratchet test that bans toFixed in user text.

3. 59497185d6 | An "Auto" (or any named) reasoning level must not be drawn as a bar level | SAME_BUG | value low | plugins/claude-code/tab/ModelChip.tsx:26 effortBars uses Math.max(EFFORTS.findIndex(...), 0)+1, so any effort value outside low/medium/high/xhigh/max (default, auto, none, minimal from Codex or other engines) renders as one bar (Low) in the 'bars' display (line 55-56). | Proposal: return the label for values not in EFFORTS instead of one bar.

4. ba550fd805, 72a576c31d | PDF find: a regular hyphen finds nonbreaking hyphens; chained line-wrap hyphens stay aligned | SAME_BUG | value low | plugins/docs/PdfView.tsx:116-118 find is `text.toLowerCase().includes(q)` over the server extraction: no folding of U+2010/U+2011 to "-", no join of words split by a line-end hyphen, no quote folding. Searching "well-known" misses "well‑known"; a word wrapped as "exam-\nple" is not found. | Proposal: fold dash and quote variants on both sides and join /(\p{L})-\n(?=\p{L})/ before matching.

5. 1328ce0d33 | Read aloud keeps words apart across a raw or markdown hard line break | SAME_BUG | value medium | lib/readAloudText.ts:8-23 domTextMap walks SHOW_TEXT nodes only. A `<br>` (markdown hard break or raw html) between two text nodes in one block adds nothing, and the "\n" text node after a break is skipped as whitespace (line 15), so "line one<br>line two" is spoken and highlighted as "line oneline two". | Proposal: walk elements too; on a BR set a flag that inserts "\n" before the next text node (as T3 does), exclude BRs inside SKIP.

6. f10e4bcd05 | Keybindings search finds unassigned shortcuts by the word "Unassigned" | SAME_BUG | value low | pages/SettingsShortcuts.tsx:55 filters on label and key text only; an unbound row shows t('Unbound') (line 90), which is not searched, so typing "unbound" returns nothing. | Proposal: add the localized "Unbound" label to the haystack for rows with no binding.

7. 6894b2eea8 | Notebook preview shows saved Markdown output instead of "<IPython.core.display.Markdown object>" | SAME_BUG | value low | plugins/claude-code/tab/FileViews.tsx:238 picks `j(o.text) || j(o.data?.['text/plain'])`; display(Markdown(...)) outputs carry that label in text/plain and the real text in data['text/markdown'], which is never read (only images and text/html, lines 232-237). | Proposal: when text/plain is the IPython Markdown label (or text/markdown exists and there is no text), render data['text/markdown'] through the Markdown component.

8. b4ee75e7fb, 89404fd409, d71edb43df, b03898f0f2 | Truncated user-text labels (PR filter labels, compact task text, pending subagent titles, browser profile names) keep the start of right-to-left text visible | NEW_GAP | value low | Tabs sets dir="auto" only on Markdown blocks (components/Markdown.tsx:87-91) and iMessage rows (plugins/imessage/messages.tsx:27-72); git grep for dir="auto", unicode-bidi and :dir( in renderer finds nothing else. Single-line truncated labels (tl-target/tl-label in plugins/claude-code/tab/WorkRows.tsx:30, agent rows, session titles, label chips and profile badges) inherit the left-to-right UI direction, so an Arabic or Hebrew title is cut at its beginning. | Tabs would need: dir="auto" plus text-align:start on truncated spans that hold user or model text (session and task titles, subagent names, PR labels, profile names, bookmark names).

9. 60ced788c2 | Code block header shows the filename from the fence (title=/filename= or a bare path token), including Unicode names | NEW_GAP | value low | components/Markdown.tsx:137 CodeBlock takes only `lang`; Pre (line 262-275) reads language from className and ignores the fence meta, so the header (line 156) shows the language only. | Tabs would need: read the fence meta (data-meta is already kept, Markdown.tsx:272) for title/filename/path tokens with a Unicode-aware pattern and show it in the code block header.

10. 0e5987384c | /settings root redirect keeps the section anchor | COVERED | value low | lib/nav.ts:66-72: settingsPage and settingsRow parse page and "#row id" independently, and retired page ids resolve through ALIASES (nav.ts:62) so the row survives; there is no router redirect to drop a hash.

11. d7449c9349 | Display math inside right-to-left blocks renders correctly | COVERED | value low | Math is KaTeX (components/Markdown.tsx:34 loads rehype-katex and katex.min.css); KaTeX's stylesheet pins .katex to direction:ltr, so an rtl block (Markdown.tsx:87-91 autoDir) does not mirror the glyphs. T3's bug is in its own SVG math wrapper. Not run in a browser.

12. b06635c667 | Failed worktree setup shows exit status and output tail in details | COVERED | value low | plugins/claude-code/tab/Transcript.tsx:133-135: the Worktree setup card shows the status line (detail, including failed/timed out/exit from server plugins/claude-code/projectactions.ts:24) and a Details block with the log (model.ts:86 parses it).

13. c809266607 | Open edit/create rows do not repeat the file path | COVERED | value low | plugins/claude-code/tab/WorkRows.tsx:30 collapsed row shows verb plus the file name only (full path in the tooltip, line 71); the open body adds a path header (line ~63) with the diff. The same file is named in two forms, not verbatim twice; acceptable.

14. 6dd6a1fe3f | Commit dialog file toggles announce included or not | COVERED | value low | plugins/claude-code/tab/CommitSheet.tsx:86 uses the Checkbox primitive (checked state is native), not an icon button.

15. 9cd4c72282 | Active command row readable in dark custom themes | COVERED | value low | styles.css:622-623: palette rows keep color var(--text) on var(--surface-hover) for the selected row, both theme tokens, so a custom theme controls both; glass mode uses its own pair (liquid-overlay.css:27).

16. 9f2b50647c | Duplicate file labels in grouped file-search results | NOT_APPLICABLE | value low | Tabs has no grouped file-search result list in chat: search tool calls are one-line rows (plugins/claude-code/tab/timeline.ts:164, WorkRows.tsx). The path helper relPath (WorkRows.tsx:273) strips the full session root, so two files cannot collapse to one label. Search: git grep for formatWorkspaceRelativePath returns 0 hits.

17. f59e3bffc0 | Prompt stash: locally cleared orphan entries must not overwrite storage | NOT_APPLICABLE | value low | Tabs stash (lib/composerStash.ts) is a synchronous localStorage list with no pending-image encoding, locks or orphan clearing. Search: pendingImageCount, orphan in composerStash.ts and ComposerStash.tsx return nothing.

18. 42e27909ff | Large cached diffs restore without exhausting React update depth | NOT_APPLICABLE | value low | Tabs does not load patches file by file as the user scrolls: the server returns every file with a capped patch in one call (plugins/claude-code/api.ts:132) and plugins/claude-code/CodeDiff.tsx renders in 400-line bodies. Search: scrollTop, batch and restore in CodeDiff.tsx only match the undo feature.

19. 127c664e50 | Stale diff expansion notice ignores non-breaking space edits | NOT_APPLICABLE | value low | Tabs has no expand-context-from-file for diffs, so there is no stale check. Search: expand, fileContents in CodeDiff.tsx and diffModel.ts, only "show more lines" (CodeDiff.tsx:105).

20. c7768586d3, 63a6c7fc35 | Word preview keeps ZWJ and keycap emoji sequences whole | NOT_APPLICABLE | value low | Tabs previews .docx with docx-preview HTML in a shadow root (plugins/office/DocxViewer.tsx:1-25, DocxPages.tsx), so the browser shapes emoji; T3 draws its own glyph runs. Search: glyph, emoji in plugins/office returns nothing.

21. f8cf181794 | Theme CSS editor line/column readout follows the caret during selections | NOT_APPLICABLE | value low | Tabs' Custom CSS field (components/ThemeEditor.tsx:128) is a plain textarea with no line/column readout. Search: selectionStart, selectionEnd in ThemeEditor.tsx, lib/themeEditor.ts: 0 hits.

22. 76da02b1f4 | Theme Editor inspect hover speed (binary search probing) | NOT_APPLICABLE | value low | Tabs' inspector (lib/themeInspect.ts:16-40) reads computed colours of one element and its first opaque ancestor against token hex values; it does not probe each token, so there is nothing slow to speed up.

23. 3548ddedea | Offline thread triage outbox: an already-sent entry is not treated as cancelled | NOT_APPLICABLE | value low | Tabs has no offline queue for thread triage actions. Its outbox (lib/outbox.ts, ios AppState.swift:89-93) holds only unsent owner messages and the server dedupes replays by messageId. Search: triage in renderer, protocol/src and ios returns only unrelated matches.

24. d5df7f7445, 91e863f9e9 | Terminal script writes: skip preview on cancel; recover from failed plain split-write abort | NOT_APPLICABLE | value low | Tabs terminal input is a websocket to the PTY (plugins/coding/TermView.tsx, server plugins/claude-code/term.ts) with no split-write, bracketed-paste framing or pid-conditional writes (term.ts:128 notes no bracketed-paste markers). Search: plainWrite, bracketedPaste, expectedPid: 0 hits in renderer, server and protocol.

25. 47fce0cef9, e947c6720c, c2e5693d71, c5be61f0bb | Popped-out chats: reply capture, secret input focus, copy of context chips, favorite-editor shortcut use the pop-out window's own document | NOT_APPLICABLE | value low | Tabs pop-outs are separate BrowserWindows that load the whole app in their own renderer (main/popout.ts:11-24, PopOut.tsx), so window and document are already the right ones. Search: window.open( in renderer only opens URLs and media (ClaudeSetupCard.tsx:163, ElicitCard.tsx:52, MediaRow.tsx:79); no React portal into another window.

26. ba034085e3 | Markdown audio preview shows decoded filename | NOT_APPLICABLE | value low | Tabs Markdown does not embed audio players: Search: audio in components/Markdown.tsx returns nothing; audio appears only as tool-output media rows (tab/MediaRow.tsx:58-66) whose names come from the server.

27. 2be0b173ce, 797aa748ff | Archive preview: reset scroll on folder navigation; cache folder rows | NOT_APPLICABLE | value low | Tabs' archive/SQLite/EPUB view is a flat server listing (plugins/docs/InspectView.tsx:10, 66: directories render as plain text, not links), so there is no folder navigation, scroll restore or folder row cache. Folder drill-down would be a feature gap, low value.

28. 1f1a402d23 | Recalled prompts keep literal "@label:7" text that only looks like a terminal label | NOT_APPLICABLE | value low | Tabs has no inline terminal-selection labels or legacy-context upgrade in prompts. Search: inlineTerminalLabel, "terminal label", "terminal context" in renderer and protocol: 0 hits.

29. c415c73379, d2dc1b2b28 | TIFF preview pixel packing speed; encrypted OpenDocument unlock speed | NOT_APPLICABLE | value low | Tabs does not decode TIFF or OpenDocument in the renderer: TIFF goes through the server (server uploads/render.ts:16, worktreefiles.ts:228) and OpenDocument through a server text read or LibreOffice PDF (plugins/docs/FileViewer.tsx:37, plugins/office/QuickPreview.tsx:19). Search: tiff, opendocument in renderer: no decoder.

30. ffaf109b56 | Removing an attachment mid-paste does not drop the pasted copy | NOT_APPLICABLE | value low | Tabs' composer has no draft-level duplicate-file drop (same name, type and size), so a pasted copy is never dropped. Search: dedup, duplicate, "already attached" in renderer: only Bot file duplication and chip dedupe, none for attachments.
