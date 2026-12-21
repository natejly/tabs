# Independent check of T3 drift chunk web-a (26 items)

Tabs read at 68a506a21 (git objects only). T3 read through git log and git show only.
Paths below are relative to packages/desktop/src/renderer/src unless noted.

## Result: 24 agree, 2 disagree

Disagreements:
- ba034085e3 (Markdown audio filename): the first call (NOT_APPLICABLE) is wrong. Tabs has inline audio and video in Markdown, so this is COVERED.
- 59497185d6 (Auto reasoning level as a bar): the bug is only latent, not live. Tabs has no Auto level, so this is not a live SAME_BUG.

## Verdicts

1. 69409ef27a, spreadsheet Ctrl/Cmd+Arrow in merged cells: SAME_BUG, agree.
   - plugins/office/SheetEditor.tsx onKey (about 348-364): ctrlJump, plain steps, Home and End all call moveTo(p) directly.
   - moveTo (203-208) does no merge snapping. Only mouse down (321-322) and double click (331) map into merges.list.
   - A keyboard move can therefore land on a covered cell, and Ctrl+End and Ctrl+Home use raw dims.
2. 110b80c2a4, 67ee179b5b, b1cdc6e21c, a84a7d40ce, d1a872624f, locale-formatted numbers: SAME_BUG, agree.
   - shared/i18n.ts:109-111 has fmtNumber and localeTag. None of the formatters use them.
   - Raw toFixed(1) in lib/resources.ts:24-29, lib/uploads.ts:41 (fmtSize), lib/format.ts:98 (formatTokens), components/ContextBar.tsx:12.
   - 30 toFixed(1) hits across the renderer. German, French and Russian show "1.5 MB".
3. 59497185d6, Auto effort drawn as a bar: not a live SAME_BUG, disagree.
   - tab/ModelChip.tsx:26 effortBars uses Math.max(findIndex,0)+1, so an unknown value would draw one bar.
   - Tabs efforts are only low, medium, high, xhigh, max. They come from server modelswitch.ts:10 and protocol codeStart.ts:6 efforts.
   - An empty effort shows nothing (ModelChip.tsx:56).
   - A grep for effort set to auto, none or minimal finds nothing.
   - Tabs has no Auto level. The code path is latent only: if a model's supportedEffortLevels (caps.ts:19) ever returned another value, it would draw one bar.
   - Suggest NOT_APPLICABLE or a one-line hardening.
4. ba550fd805, 72a576c31d, PDF find hyphens: SAME_BUG, agree on the nonbreaking hyphen part.
   - plugins/docs/PdfView.tsx:116-118 is a plain toLowerCase().includes over the server text, with no U+2010 or U+2011 folding and no line-end join.
   - Tabs find only hits whole pages (one hit per page) and draws no highlights. The "highlights stay aligned on chained hyphens" half therefore has no Tabs code. Only matching is affected.
5. 1328ce0d33, read aloud and br: SAME_BUG, agree.
   - lib/readAloudText.ts:8-23 walks SHOW_TEXT only. A hard break from remark-rehype is [br, text "\n"].
   - The "\n" node fails t.data.trim() (line 15) and is skipped. The next text node in the same block gets no separator, giving "line oneline two".
   - Raw br through rehype-raw (Markdown.tsx:96) behaves the same.
6. f10e4bcd05, keybinding search "Unassigned": SAME_BUG, agree.
   - pages/SettingsShortcuts.tsx:55 filters on label, key and show(key) only.
   - The unbound text t('Unbound') (line 90) is not searched.
7. 6894b2eea8, notebook Markdown output: SAME_BUG, agree.
   - plugins/claude-code/tab/FileViews.tsx:232-238 reads images, text/html, o.text and text/plain only. text/markdown is never read.
8. b4ee75e7fb, 89404fd409, d71edb43df, b03898f0f2, RTL truncated labels: NEW_GAP, agree.
   - dir="auto" appears only on Markdown block elements (components/Markdown.tsx:87-91, 376) and iMessage rows (plugins/imessage/messages.tsx).
   - A search for unicode-bidi, bdi, :dir( and dir=auto finds nothing else.
   - Truncated labels (tl-target in tab/WorkRows.tsx:30, subagent rows, session titles) inherit LTR.
9. 60ced788c2, code block filename header: NEW_GAP, agree.
   - Markdown.tsx:271 Pre derives lang only from className. CodeBlock (line 137) header shows lang or 'text' (line 156).
   - dataMeta is kept (line 51) but only isHtmlPreview reads it (line 272).
10. 0e5987384c, settings root link keeps anchor: COVERED, agree.
    - lib/nav.ts:66-72 settingsPage and settingsRow parse the page and the #row independently.
    - resolvePage maps retired ids through ALIASES. No router redirect exists to drop the hash.
11. c809266607, open edit rows do not repeat the path: COVERED, agree (weak).
    - The collapsed row shows verb plus basename (timeline.ts nameOf, WorkRows.tsx Line).
    - The open body adds a full-path header (WorkRows.tsx:71). The two forms differ.
    - Minor: the +N -M counts show in both the row and the file header.
12. 9f2b50647c, duplicate labels in grouped file-search results: NOT_APPLICABLE, agree.
    - Tabs has no grouped file-search results component. Search tool calls are one-line rows (timeline.ts:158-165).
    - @-mention rows use the full relative path as the label (tab/mentions.ts:12), so labels cannot collide.
13. f59e3bffc0, stash orphan-cleared entries: NOT_APPLICABLE, agree.
    - lib/composerStash.ts has no pending-image encoding or orphan clearing. Nothing else in that file matches the T3 change.
    - Side note, a different latent issue: composerStash.ts keeps a per-renderer `mem` cache that is never re-read from localStorage. A stash made in one window or pop-out can be overwritten by another window's write. This is not what T3 fixed. Worth a separate low-priority look.
14. 42e27909ff, large cached diffs: NOT_APPLICABLE, agree.
    - plugins/claude-code/CodeDiff.tsx caps body lines (BODY_LINES, line 86) and has no per-file lazy patch loading or scroll restore.
    - plugins/pulls/PrReview.tsx works on full patches.
15. 127c664e50, stale diff expansion notice: NOT_APPLICABLE, agree.
    - No expand-context-from-file exists in CodeDiff.tsx, diffModel.ts or the PR diff. A search for expand and show more in diff files finds only collapse and expand-all of file rows.
16. c7768586d3, 63a6c7fc35, Word emoji: NOT_APPLICABLE, agree.
    - T3's change is in its own glyph-run layout (word-glyphs.ts). Tabs renders with docx-preview HTML or LibreOffice PDF (plugins/office/DocxViewer.tsx, DocxPages.tsx).
    - A search for emoji, ZWJ and Segmenter in plugins/office finds nothing.
17. f8cf181794, theme CSS caret readout: NOT_APPLICABLE, agree.
    - components/ThemeEditor.tsx:128 Custom CSS is a plain textarea. There is no line/column readout and no selectionStart use.
18. 76da02b1f4, inspect hover speed: NOT_APPLICABLE, agree.
    - lib/themeInspect.ts inspectElement reads three computed styles and walks to the first opaque ancestor. There is no probing to speed up.
19. 3548ddedea, triage outbox: NOT_APPLICABLE, agree.
    - The only outbox is iOS BoathouseKit Outbox.swift for owner messages. It has an attempts field and server-side dedupe by messageId.
    - There is no offline queue of thread triage actions (archive or read). A search for triage hits only the Bot archetype and a composer mention.
20. d5df7f7445, 91e863f9e9, terminal script writes: NOT_APPLICABLE, agree.
    - The closest Tabs feature is "Run in terminal" (tab/CodeSessionTab.tsx:262). It dispatches a single ClipboardEvent paste into xterm's helper textarea, so xterm owns bracketed paste.
    - There is no chunked or split writer, no plainWrite phase and no abort recovery.
21. 47fce0cef9, e947c6720c, c2e5693d71, c5be61f0bb, pop-out document: NOT_APPLICABLE, agree.
    - main/popout.ts:36 creates a new BrowserWindow that loads the whole app. components/PopOut.tsx is a window shell.
    - There is no window.opener or reaching into another window's document.
22. ba034085e3, Markdown audio filename: COVERED, disagree with NOT_APPLICABLE.
    - components/MdEmbed.tsx:17-27 has MediaPlayer, which renders audio and video for mp3, wav, m4a, ogg and flac.
    - MdImg (line 141-168) decodes the src with decodeURIComponent and passes it as name and aria-label.
    - Minor difference: the full decoded path is used, not the basename.
23. 2be0b173ce, 797aa748ff, archive preview: NOT_APPLICABLE, agree.
    - plugins/docs/InspectView.tsx:10 and 66 show a flat server listing. Directories render as plain text ("name/"), with no folder navigation or scroll state.
    - Opening a file and going Back remounts the table at the top. A folder tree is a possible feature gap, not a bug fix.
24. 1f1a402d23, recalled prompts with terminal labels: NOT_APPLICABLE, agree.
    - Tabs has no inline terminal-selection labels (@label:N). Mentions use other prefixes (tab/mentions.ts).
25. c415c73379, d2dc1b2b28, TIFF and encrypted OpenDocument speed: NOT_APPLICABLE, agree.
    - Tabs has no in-renderer TIFF decoder or ODF unlock. api.ts:543 only asks the server for the protection kind and uses a PasswordPrompt.
    - TIFF goes through server and native render (native/render/main.swift, worktreefiles.ts).
26. ffaf109b56, attachment removed mid-paste: NOT_APPLICABLE, agree.
    - tab/ComposerExtras.tsx useAttach adds each file under a fresh key. It has no duplicate-by-name/type/size drop, so there is no code to drop the pasted copy.

## Missed or miscounted commits in the chunk

- d7449c9349 (display math in RTL blocks): NEW_GAP, low.
  - Tabs applies dir="auto" to p, li, blockquote, td, th and h1-h6 (Markdown.tsx:87-91), then runs KaTeX last in mdRehype (line 96).
  - The KaTeX CSS has no direction:ltr, and styles.css:1735-1736 sets none. Formulas inside an RTL paragraph or quote inherit rtl.
  - Static check only. It was not rendered.
  - Fix: direction:ltr and unicode-bidi isolate on .md .katex-display and .katex.
- b06635c667 (worktree setup exit status and output tail after failure): COVERED. tab/Transcript.tsx:134-135 shows the status dot, the detail line and a Details log (up to 4000 chars).
- 6dd6a1fe3f (commit dialog file buttons announce included state): COVERED. tab/CommitSheet.tsx:86 uses a real Checkbox per file with a label, so the state is announced.
- 9cd4c72282 (active command row readable in dark custom themes): COVERED, low risk. styles.css:622-623 sets .palette-list li to color var(--text) and the selected row to --surface-hover. Both are theme tokens, so no accent-foreground mismatch like T3's. Glass mode uses glass-on-accent (liquid-overlay.css:27).
- Internal or test commits, correctly left out: 81e4f6c539, 0c5091d8b9, 5e4f37aa06, ea800f67a2, bfd9dba008, 62d7b8c390 (perf), 0c1f6cd8dd, 81c33d2f19 (tests).

No PLANNED items were in this set, so the INT-1 to INT-8 packages did not need checking.
