# T3 drift web-b: independent check (Tabs build 68a506a21)

33 items checked. 31 agree, 2 disagree.

## Disagreements

- 33c9e09a29 (8-bit palette TIFF): the first call said NEW_GAP ("no TIFF preview"). Wrong. packages/server/src/plugins/claude-code/worktreefiles.ts:181 maps tif/tiff to image/tiff and :208-228 converts it to PNG with macOS sips (native decoder, so palette colours are right). Non-Mac refuses with "previews only on a Mac". Verdict COVERED (Mac only). The T3 bug was in T3's own JS decoder worker, which Tabs does not have.
- fc867678f5, 08e1622ba2, f550fc1b38, aa0de7423c (task markers and badge image labels in previews): the first call said NOT_APPLICABLE. Tabs has no minimap or collapsed PR comment, but it does have a Markdown-to-plain preview: packages/server/src/plugins/files/thumb.ts mdPlainLines (line 38+). Line 48 turns `- [x] done` into `• done` (checked state lost). Line 50 replaces `![a](u)![b](u)` with `ab` (no space between adjacent badge images). Same bug class, low value, shown on .md file thumbnails. Verdict SAME_BUG (low).

## Agreed, with notes

- fd36a439f0: Markdown.tsx code block (aria-label Copied), CopyButton.tsx, MermaidBlock.tsx all swap the label. COVERED.
- 7817305181: inspect.ts:179 `plain()` strips tags only, no aria-hidden skip, and :199-200 feed it. SAME_BUG confirmed.
- 35614a3276: T3 fix is inside a duplicate-file dedupe in intake. Tabs has no dedupe anywhere (components/Composer.tsx addFiles ~337, ComposerExtras.tsx add). So the repeat-paste feature is absent, but the specific bug cannot occur. NEW_GAP stays, value none unless dedupe is added.
- d29d98dc16, 7bd151fc2e: mdShortcuts.ts indent (shifts only; numbered items use 3 spaces) and enter (an empty item just drops its marker, it does not lift one level). No renumbering. NEW_GAP confirmed.
- f2e435ab44: DiagnosticsResources.tsx uses tables and sparklines, no tile grid. COVERED (really not applicable, no harm).
- ecac20cf02, 1200615a00, c4110f040a: no workspace focus controller; mentions are plain text (lib/mentions.ts chipsFor on submit). NOT_APPLICABLE confirmed.
- a5ee470f16: gap confirmed, but the real Tabs path for coding sessions is plugins/claude-code/tab/findRows.ts:8 (rows of kind text, owner, plan, note, task and so on; CodeQuestionCard from protocol/src/codeSession.ts:27 is not a Row). Bot threads: server transcript.ts:109. Both skip answered question text.
- d3c5949d94, 765c20d5f5, ce0d8aed1b: no Worker besides pdf.js; CSV is parsed whole by lib/csv.ts in docs/CsvView.tsx and TextPreview.tsx (first rows only); LargeText in tab/FileViews.tsx reads 1 MB slices. NOT_APPLICABLE confirmed.
- eb54453b89: Tabs has no optimistic saved overlay. Files.tsx:181 handles a deleted file (404 sets gone). NOT_APPLICABLE confirmed.
- 28d84c0cac: Composer.tsx:338 needs type in IMAGE_TYPES and name kind image; ComposerExtras.tsx guess() uses type.startsWith('image/') and gives the preview only then. SAME_BUG confirmed (medium).
- 3d39b55f54: join.ts:8 LOOPBACK has three literals and :33 applies it to remote backend urls; previewGuard.ts:42 isLoopbackHost is the fuller check. SAME_BUG confirmed (a remote url of 0.0.0.0 or 127.0.0.2 gets a pairing code).
- 0720113cd7, d658bfd40f, 38e98df10f: officepdf.ts OFFICE_NAME includes rtf, odt, ods, odp; LegacyQuick uses LibreOffice PDF, else a plain way out. COVERED.
- 556edda61d: SettingsShortcuts.tsx:55 filters label and key only; "Always (no condition)" is only a placeholder in WhenField (:108). NEW_GAP confirmed.
- ed50ba785b: Markdown.tsx header shows lang only (:160); fence meta is read only for `html preview`. NEW_GAP confirmed.
- 8677ecac3c: ThemeEditor.tsx:172 and envtheme.ts:116 use freeThemeId against the running list. COVERED.
- 5ee2fad260: palette shows no time for sessions (Omnibox.tsx sub() uses repo, state, bot); `at` ranks by endedAt/startedAt/createdAt (sessions/model.ts:18), not last activity. NEW_GAP confirmed.
- 78b39fa536: DocxViewer.tsx:138-144 opens the link on every click, no selection check. SAME_BUG confirmed.
- 881c369d02, 216bf83faf, 4ecd565be6, 18c8d04f50, 37c32c8bce, be5a38b797: searches found no Tabs equivalent (PROJECT_ICONS select at ReposSettings.tsx:190; no script keybindings; no subagent tooltip; pop-outs are whole windows; no drag-resize viewport UI, only Bot CDP emulation in main/botRelayShim.ts; theme set imperatively). NOT_APPLICABLE confirmed.
- e3932dcd99: ui/Tooltip.tsx onPointerEnter calls later() with no pointermove gate. SAME_BUG plausible (Chromium raises pointerenter on layout under a resting pointer); low.
- 6a6d2f17db: CodeDiff.tsx has no scroll restore at all (only scrollIntoView for goto at :189-203). NEW_GAP weak; Tabs lacks the feature rather than having the bug.
- 1be6f98433: UsageModels.tsx:33 rebuilds the override and omits blank cache fields. COVERED.
- bacacfbcb3, a32321ec40: mdActions.ts fragmentToMarkdown has no img or details case; table cells use textContent. NEW_GAP confirmed.
- 228ba69e51: threadFind.ts rangesIn advances by needle length, matches stay apart. COVERED.
- aa893fc2cc: onboarding/CodingAgents.tsx shows "Start sign-in" again while login.phase is waiting with no url; ProfileLogin (protocol/src/engineProfiles.ts:26) has no message. NEW_GAP confirmed.

## Missed commits (user-facing, not in the list)

- c98084f42b (delegated-task wake folds away the answer above it): Tabs tab/timeline.ts foldTurn (:408-418) hides every text row except the last one of a turn behind "Worked for". A long answer followed by more work in the same segment (a task wake) would fold. Probable NEW_GAP/SAME_BUG; not confirmed against a real wake log.
- 2cd53f0012 (Escape during IME composition): COVERED. Composer.tsx:721-722 and tab/Composer.tsx:375-376 check isComposing. The popup-close Escape (Composer.tsx:708, tab/Composer.tsx:373) does not, a small residual.
- 2fb6728537 (.dmg preview): Tabs has server plugins/files/dmg.ts. COVERED.
- 0df46fead3 (Escape cancels project rename): Tabs ReposSettings has no rename field. NOT_APPLICABLE.
- 77d01777e4 (whitespace-only secret field): Tabs has no secret request card (searched secret_request, SecretRequest, requestSecret). NOT_APPLICABLE.
- 0b5c1d5fff (palette input focus when enabled): Omnibox always focuses on open. NOT_APPLICABLE.
- Perf-only commits (522942fe73, 697011d138, 0902090b8e, 9c254daf52, 0fbe6bc58f) left as internal.
