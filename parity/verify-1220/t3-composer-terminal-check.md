# Independent check: composer-chat and terminal-files at 68a506a21 (86 rows)

Method: git objects only (git grep / git show). No tests run. Test names confirmed present by grep; baseline red names (i21-m-desktop, i21-m-server, bg-*) contain none of the cited tests.
Format: id | agree | my status | evidence

## Disagreements (5)
- composer-chat-54 | NO | PARTIAL | lib/dictation.ts:8-10 is toggle only (Cmd+D / Cmd+Shift+D); T3 row names Auto/Hold/Toggle modes, dictation in citation/diff/PR comments and a global indicator. Real-mic limit is true, but the code gap is independent of it.
- terminal-files-03 | NO | DONE | termParity.test.ts:5,44-47 imports and asserts termCmdKey (split, stack, next, null off-Mac), so it is tested, not untested.
- terminal-files-12 | NO | PARTIAL | reviewComments.ts:95 refOf gives 'the terminal' and quoteTerm (:118) stores only excerpt; no terminal name and no line range, which T3 row requires. Test only names 'terminal output'.
- terminal-files-31 | NO | DONE | server ignorerules.test.ts:4,22 imports and asserts fuzzyMatch (ranges) and rankMatches; ranking is covered.
- terminal-files-38 | NO | DONE_UNTESTED | fileText.test.ts only tests slugOf; MarkdownPreview, Open preview (Files.tsx:244,371) and find in preview have no test.

## composer-chat
composer-chat-01 | yes | PARTIAL | Transcript windowed, not virtualized; typed rows exist.
composer-chat-02 | yes | DONE | WorkRows/ToolThumbs/timeline exist; static test only.
composer-chat-04 | yes | DONE | codeTimeline.test.ts:52 'fold ... Worked for' present; red test is a different one (orchestrating session).
composer-chat-06 | yes | DONE | Markdown.tsx:278 alerts, :90 AUTO_DIR walker sets dir auto, :376 template dir auto; mdActions.test.ts 'parses alerts' and 'heading slugs and thread, citation links' exist.
composer-chat-07 | yes | DONE_UNTESTED | Markdown.tsx:140 wrap state, :160 wrap button, :161 Run on SHELL_LANGS; no test.
composer-chat-08 | yes | DONE_UNTESTED | MermaidBlock.tsx:58 retry state, :79 'Open larger'; no test of them.
composer-chat-10 | yes | DONE | mdparity.test.ts name present.
composer-chat-12 | yes | DONE | ImageViewer.tsx:28-82 zoom, wheel/pinch, pan, arrows, Save/Copy/Add to chat; video exists in MediaRow.tsx:66 and QuickLook; zoom test present.
composer-chat-13 | yes | DONE_UNTESTED | reactions.tsx:98,130 Copy toolbar; EntryView.tsx:393 '(empty response)'.
composer-chat-14 | yes | DONE_UNTESTED | Transcript.tsx:60 Show more, :88-94 Copy prompt (copy-prompt testid).
composer-chat-17 | yes | DONE | codeFind.test.ts and server transcript.test.ts names present.
composer-chat-18 | yes | DONE | turnRail.test.ts 'turn marks pair each owner message' present.
composer-chat-21 | yes | PARTIAL | usage-limit row test present; parent-side 'Created thread' row not found.
composer-chat-22 | yes | DONE | subagentModel.ts and test exist.
composer-chat-23 | yes | PARTIAL | tab/PlanCard.tsx read in full: only Expand/Collapse, Accept/Edit/Reject; no Copy/Download/Save menu (grep of renderer finds none; only admin-request copy in CodeSessionTab).
composer-chat-24 | yes | DONE | approvalCard.test.ts, codeCard.test.ts exist.
composer-chat-25 | yes | DONE_UNTESTED | QuestionCard.tsx:55-57 digits 1-9 pick option, :79-81 Previous/Next, :26 fold; no QuestionCard test.
composer-chat-27 | yes | PARTIAL | cards listed exist; feedback and move-thread cards not found.
composer-chat-30 | yes | DONE | uploads.test.ts name present.
composer-chat-32 | yes | DONE | ImageAnnotator.tsx, Lightbox.tsx:34 Draw (only when agentId), imageMarks.test.ts exist.
composer-chat-34 | yes | DONE | reviewComments.ts:3 REVIEW_KINDS, :122 addPageChip; Undo test present.
composer-chat-35 | yes | DONE | mentions.ts:10-14 projects/models/computers groups; test present.
composer-chat-36 | yes | DONE | mentions.test.ts pasted chat link present.
composer-chat-37 | yes | DONE | server mentionctx.ts recentPrs: gh plus forge list for GitLab/Azure/Forgejo, Bitbucket empty; '# trigger' test present.
composer-chat-38 | yes | DONE | commands.test.ts name present.
composer-chat-41 | yes | DONE | choiceKeys.ts:25 enterSend; tests exist.
composer-chat-42 | yes | DONE | e2e/pr/fix-queued-edit-remove.spec.ts exists (not run); outbox.test.ts exists.
composer-chat-44 | yes | DONE_UNTESTED | NewTabCoding.tsx:371 go(background), :383-384 Promise.allSettled fan-out, extras; no test.
composer-chat-45 | yes | PARTIAL | Composer.tsx:153,319 fast/speed menu; no host/workspace/branch controls found.
composer-chat-47 | yes | DONE_UNTESTED | CcParts.tsx:27 SuggestionChip; no test.
composer-chat-48 | yes | DONE | composerStash.test.ts name present.
composer-chat-49 | yes | DONE | composerDrafts.test.ts exists.
composer-chat-51 | yes | DONE | composerPrefs2.test.ts name present.
composer-chat-53 | yes | DONE | composerPrefs2.test.ts name present.
composer-chat-54 | NO | PARTIAL | see Disagreements. Also the cited test name in the row is real (dictation.test.ts:7 title uses unicode cmd symbols).
composer-chat-55 | yes | PARTIAL | no grok/openrouter/elevenlabs in voice plugin or renderer plugins (grep).
composer-chat-56 | yes | PARTIAL | SettingsVoice.tsx:72-140 only language, streaming, device, idle-unload; no dictionary/translate/filler/test mic.
composer-chat-57 | yes | MISSING | no rawAudio/keep-audio code in desktop or server.
composer-chat-58 | yes | PARTIAL | readAloud.ts boundary highlight, system voices only.
composer-chat-60 | yes | NEEDS_REAL_ACCOUNT | fakes only.
composer-chat-62 | yes | NO_PACKAGE_BY_DESIGN | gap file line '62 text generation | not_applicable'; T3 row is a background text-model feature that Tabs fills with its background-model slot.
composer-chat-64 | yes | DONE | display-settings.test.ts names present.

## terminal-files
terminal-files-03 | NO | DONE | see Disagreements.
terminal-files-05 | yes | DONE_UNTESTED | views.tsx:16 registerSecondaryView terminal; TerminalTab.tsx; no test.
terminal-files-06 | yes | DONE | shell.ts:39 SHELL_CAP 512 KiB, shellpersist.test.ts:9,24 present. Caveat: T3 keeps 8 MiB/5000 lines and 128 inactive sessions; Tabs cap is smaller, behaviour (disk, restart, history) matches.
terminal-files-07 | yes | DONE_UNTESTED | shell.ts:111 loginShell, :130 args -l; no test.
terminal-files-08 | yes | DONE_UNTESTED | TermView.tsx:127 imports xterm, Fit, Unicode11, Webgl.
terminal-files-11 | yes | DONE_UNTESTED | TermPane.tsx:69,82 ContextMenu.
terminal-files-12 | NO | PARTIAL | see Disagreements.
terminal-files-13 | yes | DONE_UNTESTED | TermView.tsx:151 scrollback 5000; TermPane.tsx:65 Jump to latest.
terminal-files-14 | yes | DONE | termFind.ts findInRows; termParity.test.ts:26 present.
terminal-files-18 | yes | NO_PACKAGE_BY_DESIGN | gap file '18 BROWSER script | not_applicable' (Linux-only in T3).
terminal-files-19 | yes | DONE | procs.ts:43 foregroundCommand; termlabel.test.ts:14 present.
terminal-files-21 | yes | PARTIAL | flags.ts:16 settle calls closeIdleShells (lifecycle.ts:52, busy shells stay, untested); no stopOnSettle; autoSettleDue (lifecycle.test.ts) ignores running subprocesses, T3 blocks auto-settle on them.
terminal-files-24 | yes | NO_PACKAGE_BY_DESIGN | gap file '24 ... not_applicable' (profiles, not terminal env).
terminal-files-25 | yes | DONE_UNTESTED | wtsafe.ts:45 ensureFolder used at runner.ts:2107, viewroutes.ts:186; no test of it anywhere.
terminal-files-26 | yes | DONE_UNTESTED | TermView.tsx:62 screenReaderMode; keyRules.ts F6 cycleArea; keybindings tests cover F6 chord only.
terminal-files-27 | yes | DONE | Files.tsx:34 persisted prefs, :254-255 persisted expansion and tree width; filesTree.test.ts has 5 tests.
terminal-files-28 | yes | DONE_UNTESTED | Files.tsx:256 EXPAND_CAP, :297 tree search; no test.
terminal-files-31 | NO | DONE | see Disagreements.
terminal-files-32 | yes | DONE | grepjob.test.ts:40 present; searchindex.test.ts exists.
terminal-files-33 | yes | DONE | panelSurfaces.test.ts:20 present.
terminal-files-34 | yes | DONE_UNTESTED | Files.tsx:116-119,210-212 crumbs and sibling menu; no test.
terminal-files-37 | yes | DONE | reviewComments.test.ts:7 and fileReview.test.ts:58 present.
terminal-files-38 | NO | DONE_UNTESTED | see Disagreements.
terminal-files-39 | yes | DONE_UNTESTED | Files.tsx:189,226 Open as page; only isHtmlName test.
terminal-files-40 | yes | PARTIAL | no Csv/Sheet reference in coding Files.tsx, FileViews.tsx, openFile.ts or fileTab.ts.
terminal-files-41 | yes | DONE_UNTESTED | FileViews.tsx:21 isMermaidName; no test.
terminal-files-42 | yes | DONE_UNTESTED | FileViews.tsx:15 lists heic/heif/tif/tiff, MediaPreview zoom/copy/save; the claimed 'HEIC/TIFF via sips' is not in the viewer path (sips only in imagefit.ts for attachments), so rendering depends on the browser.
terminal-files-44 | yes | PARTIAL | no pdf reference in coding Files; Files.tsx:237 'No preview' for binary.
terminal-files-45 | yes | PARTIAL | same grep, no office reach.
terminal-files-46 | yes | PARTIAL | Library/attachments only (docs/Unlock.tsx, PasswordPrompt.tsx).
terminal-files-47 | yes | PARTIAL | server files/inspect.ts epubChapter; Library only.
terminal-files-48 | yes | DONE_UNTESTED | FileViews.tsx:224 NotebookPreview.
terminal-files-49 | yes | PARTIAL | inspect.ts listArchive; Library only.
terminal-files-50 | yes | PARTIAL | sqlitePage in server files/inspect.ts; Library only.
terminal-files-51 | yes | PARTIAL | lib/inspect.ts:5 fontOk; Library only.
terminal-files-53 | yes | DONE_UNTESTED | viewroutes.ts:157 file/download.
terminal-files-54 | yes | DONE_UNTESTED | docs/FileViewer.tsx:55-66 isAtt path.
terminal-files-56 | yes | NEEDS_REAL_ACCOUNT | editorPref.ts:28 tabs.sshHosts; fileLink.test.ts:17-21 asserts remoteEditorUrl for vscode and zed (fake host).
terminal-files-57 | yes | DONE | openInEditor.test.ts:48 present.
terminal-files-58 | yes | DONE | viewroutes.test.ts and fileranges.test.ts exist.
terminal-files-59 | yes | DONE | searchindex.test.ts:10 present.
terminal-files-60 | yes | DONE | multirepo.test.ts:24 present.
terminal-files-61 | yes | NO_PACKAGE_BY_DESIGN | gap file '61 ... not_applicable'.
terminal-files-62 | yes | NO_PACKAGE_BY_DESIGN | gap file '62 ... not_applicable'.
