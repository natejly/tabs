# Parity verification at build 68a506a21: composer-chat and terminal-files

Method: code read from git objects of 68a506a21 only (git grep / git show). Tests were not run. A test is cited by file and test name, and none of the cited names is in i21-m-desktop.names or i21-m-server.names. Known-red tests that touch these areas: `composer: "+" Attach files button, no mic button, no talk mode, no read-aloud control, no attach caps` (desktop composerUi.test.ts) asserts the pre-voice, pre-caps composer and is stale against this build; it covers no row here. `an orchestrating session: hundreds of auto-approval notes...` is red in codeTimeline.test.ts, so other tests in that file are cited by name only.
No row is DECLINED: DECISIONS.md answer 2 ("Match T3 fully") overrides the old cuts, and section 0 of PARITY-BACKLOG-2 lists only git-review-25 and providers-44 as having no package. Rows the gap files mark not_applicable (T3 Linux-only or no Tabs equivalent) are reported as NO_PACKAGE_BY_DESIGN with that reason, though they are not in section 0.
Package ids come from PARITY-BACKLOG(-2). "none" means the row was already built before the parity packages.

## Counts

| status | composer-chat | terminal-files | total |
|---|---|---|---|
| DONE | 45 | 31 | 76 |
| DONE_RED | 0 | 0 | 0 |
| DONE_UNTESTED | 7 | 17 | 24 |
| PARTIAL | 8 | 9 | 17 |
| MISSING | 1 | 0 | 1 |
| DECLINED | 0 | 0 | 0 |
| NO_PACKAGE_BY_DESIGN | 1 | 4 | 5 |
| NEEDS_REAL_ACCOUNT | 2 | 1 | 3 |
| total | 64 | 62 | 126 |

## Biggest real gaps

- composer-chat-57 raw audio messages: absent (searched raw audio, rawAudio in voice plugin, registry, composer).
- composer-chat-55/56/58 voice: Apple speech, local whisper and OpenAI exist; no Grok/OpenRouter/ElevenLabs destinations, no dictionaries, translate, filler removal, mic priority, cleanup model, no local TTS models.
- composer-chat-23 plan card has no Copy / Download as markdown / Save to workspace menu.
- composer-chat-01 timeline is windowed (300 rows) with content-visibility, not virtualized.
- terminal-files-40/44/45/46/47/49/50/51: CSV table, PDF, Office, password unlock, EPUB, archive/DMG, SQLite and font viewers exist, but only in the Library/attachment viewer (docs/FileViewer.tsx:114, InspectView.tsx). The coding Files view (tab/Files.tsx, FileViews.tsx) renders text, markdown, html, notebook, image, audio and video; any other binary shows "No preview for this file" (Files.tsx:237).
- terminal-files-21 settle closes idle shells only; no stopOnSettle, and a running process does not block settling.

## composer-chat

- composer-chat-01 | PARTIAL | P42 | tab/Transcript.tsx (windows 300 rows; McpAppCard at line 142; html canvas card), tab/tab.css:285 and styles.css:2450 content-visibility, model.ts:85 "Worktree created", model.ts:86 "Worktree setup" row | test: codeTimeline.test.ts (row building) | not virtualized, T3 virtualizes; typed rows, MCP app and html rows, worktree rows exist
- composer-chat-02 | DONE | none | tab/WorkRows.tsx, tab/ToolThumbs.tsx, tab/timeline.ts | codeTabParity.test.ts (work rows) | static check only for the look
- composer-chat-03 | DONE | P06 | lib/visibility.ts:77 zenEntries, server settings.ts:162 toolCallFilter all/failures/zen | composerPrefs2.test.ts "zen keeps only the last reply of each turn" | failures-only and zen both present
- composer-chat-04 | DONE | none | tab/timeline.ts "Worked for" fold, WorkRows Thinking/Thought | codeTimeline.test.ts (Worked for tests, not the red one) |
- composer-chat-05 | DONE | P06 | settings-registry.ts:146 chat.response-streaming, server settings.ts:170, components/Chat.tsx:352 paragraph mode, lib/composerPrefs.ts:14 finishedBlocks | composerPrefs.test.ts "finishedBlocks keeps whole paragraphs and closed fences only" | per-project override not built (P06 notes Tabs has no per-project text-generation scope); coding-session project default exists (registry coding.default-responseStreaming)
- composer-chat-06 | DONE | P41 | components/Markdown.tsx:278 GitHub alerts, :90 dir=auto, :376 artifact templates, heading anchors, thread chips | mdActions.test.ts "parses alerts", "insight fences become an alert...", "heading slugs and thread, citation links" |
- composer-chat-07 | DONE_UNTESTED | P41 | Markdown.tsx:140 wrap toggle, :161 Run on shell blocks (runIn), Copy, Save | none found | wrap and Run buttons are UI only
- composer-chat-08 | DONE_UNTESTED | P41 | components/MermaidBlock.tsx:58 retry state, :79 Open larger, source toggle | only mermaidClosed streaming gate in uploads.test.ts | no test of Retry or Open larger
- composer-chat-09 | DONE | P41 | Markdown.tsx:130 tableCsv, :389-393 Copy as Markdown / CSV / image menu, Save table | mdActions.test.ts "formats a table" | Copy as image has no test
- composer-chat-10 | DONE | none | Markdown.tsx loadMath (remark-math, rehype-katex), lib/mathBlocks.ts | mdparity.test.ts "display and bracket delimiters render as maths..." |
- composer-chat-11 | DONE | P26 | Markdown.tsx:216-222 Open file / Open diff / Copy relative path link menu, useChatLinks.ts | fileLink.test.ts "reply file links: path, line and column forms...", "relative reply links resolve under the session folder..." |
- composer-chat-12 | DONE | P41 | components/ImageViewer.tsx:28 zoom, pan, Ctrl+scroll, pinch, prev/next, Save, Copy, Add to chat; inline video/audio | mdActions.test.ts "zoom keeps the point under the cursor and clamps" | video playback itself untested
- composer-chat-13 | DONE_UNTESTED | P41 | tab/Transcript.tsx:72-82 hover footer Copy message, Fork from this response, Read aloud, time; entries/reactions.tsx:98 Bot chat toolbar with Copy; entries/EntryView.tsx:393 "(empty response)" | msgtime.test.ts covers the time text only | footer buttons untested
- composer-chat-14 | DONE_UNTESTED | P41 | Transcript.tsx:60 Show more fold, :88-94 Copy prompt, sender labels Agent/Automation, Steer labels | msgtime.test.ts (time only) | fold and labels untested
- composer-chat-15 | DONE | P09 | tab/rewind.ts, tab/RewindDialog.tsx:13, server plugins/claude-code/rewind.ts | CodeRewind.test.ts "rewound ranges void the rows after the rewound-to turn...", server rewind.test.ts, checkpoint.test.ts |
- composer-chat-16 | DONE | P02 | tab/ReviewSelection.tsx, tab/ReviewChips.tsx:49 "Reply to this response", palette.ts:56 "Ask in side chat", reactions.tsx:132 Read aloud | reviewComments.test.ts "reply chips name the response by its opening; terminal output and side chats say where they came from" | chips sit above the box, not inline at the caret
- composer-chat-17 | DONE | P19 | components/ThreadFind.tsx (Bot chat), tab/CodingFind.tsx and tab/findRows.ts (coding), server transcript find | codeFind.test.ts "findRows matches owner, reply and plan text...", server transcript.test.ts "find returns this session's matching owner and Bot messages..." | chat.find rebind entry not added (Mod+F exists)
- composer-chat-18 | DONE | P42 | tab/TurnRail.tsx, Transcript.tsx:320, previousturn/nextturn bindings | turnRail.test.ts "turn marks pair each owner message with the start of its reply", "rail maths" | look is not statically checkable
- composer-chat-19 | DONE | none | lib/followScroll.ts:3 nextFollow, components/JumpToLatest.tsx, lib/scrollKeep.ts | followScroll.test.ts, tabKeep.test.ts |
- composer-chat-20 | DONE | P42 | tab/model.ts:70 Divider, sdkmsgs/runner notes "Compacting" then "Context compacted" with tokens and reason | turnRail.test.ts "Compacting folds into the compaction result with its reason", "a failed compaction replaces the pending row" |
- composer-chat-21 | PARTIAL | P42 | model.ts:82 Forked from conversation rows, Resume now on usage limit, Run interrupted + Retry | turnRail.test.ts "the usage-limit note is a row, not hidden status chatter", "lifecycle notes become dividers with their actions" | parent-side "Created thread" row not built (P42: broke delegate.test); only the helper's own first row has Open chat
- composer-chat-22 | DONE | none | tab/AgentsRunning.tsx, tab/Tasks.tsx, tab/subagentModel.ts | subagentModel.test.ts "resolution order: reported beats the call input beats the inherited model" |
- composer-chat-23 | PARTIAL | none | tab/PlanCard.tsx:26 collapse/expand | planCard.test.ts | searched Copy|Save|Download|Export in PlanCard.tsx and "Download as markdown|Save to workspace": none; T3 plan menu absent
- composer-chat-24 | DONE | none | entries/ApprovalCard.tsx, ApprovalCardView.tsx, tab/keys.ts approve/deny | approvalCard.test.ts, codeCard.test.ts "cardModel: every phase has one chip word..." |
- composer-chat-25 | DONE_UNTESTED | P21 | tab/QuestionCard.tsx:79-81 Previous/Next, number keys, auto-advance, collapse | choiceKeys.test.ts covers number keys for choice cards, not QuestionCard | no direct test
- composer-chat-26 | DONE | P21 | QuestionCard.tsx:71-72 Attach files, server claude-code/answerfiles.ts, prompts.ts:23 | server answerfiles.test.ts |
- composer-chat-27 | PARTIAL | P21 | tab/ElicitCard.tsx (MCP sign-in), widgets.tsx:170 link-machine card, server linkmachine.ts, model.ts:86 worktree setup card, request_secret | linkmachine.test.ts, elicit.test.ts | no agent feedback-report card (reason 3 in P21), no agent move-thread request card
- composer-chat-28 | DONE | P111 | components/composer/RichField.tsx, ComposerField.tsx:25-38, setting richComposer in protocol/src/index.ts:360 | mdLive.test.ts "softEnter: list, quote, exit, fence indent, plain", "tabKey..." | default is false (index.ts:777); switch in Settings > Chat
- composer-chat-29 | DONE | P06 | lib/composerPrefs.ts:8 enterSends, :25 MAX_PROMPT_CHARS 120000, pasteBecomesFile | composerPrefs.test.ts "send shortcut", composerPrefs2.test.ts "a paste past the cap always attaches; a large one only when the switch is on" |
- composer-chat-30 | DONE | none | lib/uploads.ts:18 checkUpload, lib/image.ts:23 prepareImage, components/Composer.tsx | uploads.test.ts "checkUpload: type only; 25 files of any size are accepted" | the red composerUi test is stale and not the cover
- composer-chat-31 | DONE | P06/P25 | Composer.tsx:4 folderPathText, folder drop and Attach > Folder | composerPrefs2.test.ts (folderPathText assertion) | local server only
- composer-chat-32 | DONE | P92 | ImageAnnotator dialog, shared/imageMarks.ts, composer chip and Lightbox Draw button | imageMarks.test.ts |
- composer-chat-33 | DONE | P113 | Composer.tsx:628 chip opens Preview, docs/FileViewer.tsx:52 Load anyway, InspectView, server files/unlock.ts | server files/inspect.test.ts "lists a zip and opens a text entry in place...", unlock.test.ts "decrypts an agile Office package...", desktop uploads.edge.test.ts |
- composer-chat-34 | DONE | P02 | tab/reviewComments.ts:3 REVIEW_KINDS (comment, quote, reply, terminal, element, annotation...), :122 addPageChip | reviewComments.test.ts "a removed chip comes back with Undo...", "comments become file:line context ahead of the words" | chips above the box, not at the caret; terminal excerpts never expire
- composer-chat-35 | DONE | P74 | tab/mentions.ts, Composer.tsx @ list with models, projects, computers | mentions.test.ts "coding @ list: models group; # trigger; kept mentions", "coding @ list: projects and computers groups..." | server mentionctx.test.ts
- composer-chat-36 | DONE | P74 | Sessions row drop, pasted boathouse://chat link (chatLinkId) | mentions.test.ts "coding @ list: ... snapshot sessions, pasted chat link" |
- composer-chat-37 | DONE | P74 | `#` picker for GitHub, GitLab, Azure, Forgejo via read-only list commands | mentions.test.ts (# trigger), server mentionctx.test.ts forge list parsing | needs real forge CLIs to prove live; Bitbucket has no CLI
- composer-chat-38 | DONE | none | lib/commands.ts (/btw at :19-85, /plan at :21), tab/useCommands.ts | desktop commands.test.ts "parseCommand: name, args, case, non-commands" |
- composer-chat-39 | DONE | P43 | `$` picker and `:name` expander, components/SkillChips.tsx, Composer.tsx:615, NewTabCoding | protocol skillPicker.test.ts "dollar and colon words are read at the caret...", server skillfiles.test.ts |
- composer-chat-40 | DONE | none | tab/GoalSection.tsx:16, goal parsing in Composer | server goal.test.ts "an engine report confirms a pending goal...", goalresend.test.ts |
- composer-chat-41 | DONE | none | lib/choiceKeys.ts enterSend, lib/outbox.ts | choiceKeys.test.ts "enterSend: only the platform's own modifier sends now...", outbox.test.ts |
- composer-chat-42 | DONE | none | lib/queuedEdit.ts, onSendQueued | e2e/pr/fix-queued-edit-remove.spec.ts (e2e, not run here), outbox.test.ts "reload restores Not sent bubbles..." |
- composer-chat-43 | DONE | none | tab/Composer.tsx:97 stop, Force stop | server robust.test.ts section "4. force stop" |
- composer-chat-44 | DONE_UNTESTED | P38 | components/NewTabCoding.tsx:371 go(override, confirm, background), :202 shift-click extra models, :383 one session per pick in a group | none found | the fan-out needs real engines for a live check
- composer-chat-45 | PARTIAL | P06 | components/ComposerModel.tsx:194 effort step keys, tab/Composer.tsx:153-319 fast mode and Speed menu, ModelChip, mode and permission chips | composerPrefs2.test.ts "effort steps clamp at the ends" | no host, workspace or branch controls in the composer; no confirmed narrow-width "More composer controls" fold
- composer-chat-46 | DONE | P06 | lib/composerPrefs.ts:40 recallStep, Composer.tsx:4 | composerPrefs2.test.ts "prompt recall walks older prompts and back to the draft" |
- composer-chat-47 | DONE_UNTESTED | none | tab/CcParts.tsx SuggestionChip, tab/Composer.tsx | none found |
- composer-chat-48 | DONE | P112 | lib/composerStash.ts, components/ComposerStash.tsx, Mod+S in both composers | composerStash.test.ts "stash: empty drafts are refused, newest first, 100 cap...", "isStashKey is plain Cmd+S" |
- composer-chat-49 | DONE | none | lib/composerDrafts.ts, tab/draftKey.ts | composerDrafts.test.ts |
- composer-chat-50 | DONE | P20 | components/usePastedSecrets.tsx, Composer.tsx:110, tab/Composer.tsx:141, lib/secretPaste.ts | secretPaste.test.ts "keys are found bare or as NAME=value...", "looksPastedKey: one key-shaped value arriving in one step is a paste..." | server-side sanitiser deliberately not built (P20 reason 5)
- composer-chat-51 | DONE | P06 | tab/compactChip.ts, coding Composer Compact chip | composerPrefs2.test.ts "compact chip shows only for a long idle Claude session with a lapsed cache" |
- composer-chat-52 | DONE | P06 | components/ComposerBanners.tsx:15 ComposerBannerStack, Chat.tsx:537 | composerPrefs2.test.ts "banner stack: most urgent first, dismissed stay closed" |
- composer-chat-53 | DONE | P06 | lib/composerPrefs.ts:61 redirectsToComposer, Composer.tsx:423 | composerPrefs2.test.ts "typing on the transcript goes to the composer, digits stay with a question" |
- composer-chat-54 | NEEDS_REAL_ACCOUNT | P123 | components/DictateButton.tsx, Composer.tsx:49-154 useDictateInsert, lib/dictation.ts, plugins/voice/DictationHost.tsx, server plugins/voice POST /api/voice/transcribe | dictation.test.ts "Cmd+D and Cmd+Shift+D toggle on a Mac...", "one recording owner at a time"; server voice.test.ts (mock via BOATHOUSE_VOICE_MOCK) | needs a real microphone and speech model; fake covers the route and key logic; Cmd+D toggle only, no Hold/Auto modes; the red composerUi "no mic" test is stale
- composer-chat-55 | PARTIAL | P123/P124 | plugins/voice/SettingsVoice.tsx, local whisper models and Use existing, Apple speech (main/appleSpeech.ts), cloud transcriber capability | server voice.test.ts | no Grok/OpenRouter/ElevenLabs destinations, no connected-environment transcription found
- composer-chat-56 | PARTIAL | P123 | registry voice.language, voice.streaming, voice.device, voice.idle-unload, Unload now | none | searched dictionar|translate|filler|test microphone in voice plugin and registry: none; no dictionaries, translate, filler/silence filtering, mic priority, Test microphone or cleanup model (P123 states these are outside the package)
- composer-chat-57 | MISSING | none (no package owns it) | n/a | n/a | searches: "raw audio|rawAudio|raw-audio" in plugins/voice, protocol settings-registry, Composer.tsx: no hits
- composer-chat-58 | PARTIAL | P41/P125 | lib/readAloud.ts (word-boundary highlight at :6), plugins/voice/ReadAloudBar.tsx (pause, seek, speed, voice), reactions.tsx:132, "Read from here", server POST /api/voice/speak | readAloudText.test.ts (sentence seeking), mdActions.test.ts "read aloud skips code and markup" | system voices only; no local Kokoro/Piper, Grok, OpenRouter or ElevenLabs providers; OpenAI speech cannot run (no key stored)
- composer-chat-59 | DONE | P44 | server plugins/canvas/tools.ts:52,73 html_render, html_preview, canvas card zoom and full screen, canvas.htmlWidth | server canvas.test.ts:251 "html_render publishes an html canvas, embeds local pictures and hides them from reads"; genui.test.ts "html_preview: folds console lines..." |
- composer-chat-60 | NEEDS_REAL_ACCOUNT | P80/P110 | plugins/mcp/McpAppCard, tab/Transcript.tsx:142, tab/ViewTab.tsx, appTab.ts, Codex mcpServerStatus bridge | server mcp-apps.test.ts, claude-code/mcpapps.test.ts "blocksOf reads CLI blocks, Codex JSON results and plain text" | needs a real MCP Apps server and real Claude/Codex CLIs; P110 says the mcp_call shape against the real Claude CLI is unverified; fakes cover the logic
- composer-chat-61 | DONE | P61 | main/links.ts:8 boathouse://draft handler (text only, capped, never sends) | desktop links.test.ts "a draft link only fills text: invisible characters go, length is capped" |
- composer-chat-62 | NO_PACKAGE_BY_DESIGN | none | background-model slot | none | gap file marks not_applicable; not in PARITY-BACKLOG-2 section 0
- composer-chat-63 | DONE | P68 | components/ThreadAnnouncer.tsx, lib/screenReader.ts, Chat.tsx:501 | display-settings.test.ts "screen reader: status only says status...", "window title leads with the status only when the setting is on" | real VoiceOver not run
- composer-chat-64 | DONE | P68 | registry appearance.chat-width (settings-registry.ts:155), appearance.timestamp-format (:158), fonts, wrap | display-settings.test.ts "chat and preview width presets", "time format: 24-hour and 12-hour override the locale", "typography..." |

## terminal-files

- terminal-files-01 | DONE | none | server plugins/claude-code/shell.ts:164 shellStart, node-pty via term.ts | term.test.ts "spawnNodePty is a real pty: input reaches the program and it exits", remoteshell.test.ts |
- terminal-files-02 | DONE | none | tab/DockTerm.tsx, tab/dock.ts:10 DOCK_MIN 120 | e2e/pr/feat-coding-terminal-cmdj.spec.ts (e2e, not run), termKeys.test.ts "the close key and Mod+J keep leaving the terminal..." |
- terminal-files-03 | DONE_UNTESTED | P45 | coding/termKeys.ts:41 termCmdKey (new, close, prev, next), tab/Terminal.tsx list, TermPane onCmd | termParity.test.ts covers groups only | the chord function has no test
- terminal-files-04 | DONE | P45 | tab/termGroups.ts:14 addSplit, Terminal.tsx | termParity.test.ts "groups: up to four share a pane, the layout follows the shells that exist" |
- terminal-files-05 | DONE_UNTESTED | none | tab/views.tsx:16 secondary view terminal, tab/TerminalTab.tsx | none found directly |
- terminal-files-06 | DONE | P28 | shell.ts:39 SHELL_CAP 512 KiB, plugins/claude-code/shellpersist.ts (250 ms debounce to disk) | shellpersist.test.ts "terminal scrollback survives a server restart as history", "a restored terminal starts a fresh shell only when asked..." | T3 keeps 8 MiB; Tabs replays 512 KiB; shell is restarted only on ask
- terminal-files-07 | DONE_UNTESTED | none | shell.ts:111 loginShell, :130 args -l | none found |
- terminal-files-08 | DONE_UNTESTED | none | coding/TermView.tsx:127 xterm + FitAddon + Unicode11 + webgl | none for the emulator itself |
- terminal-files-09 | DONE | P45/P68 | settings terminalFontSize (CodingEngine.tsx:37), TermPane.tsx:70 fontSize, separate terminal font from P68 | display-settings.test.ts "typography: defaults emit nothing, picks map to vars, terminal shares the code font unless separate" |
- terminal-files-10 | DONE | none | coding/termKeys.ts:8 termClipboardKey | termKeys.test.ts "Ctrl+Shift+C copies and Ctrl+Shift+V pastes off the Mac..." |
- terminal-files-11 | DONE_UNTESTED | P45 | tab/TermPane.tsx:69,82 ContextMenu (Add to chat, Copy, Paste, Select all, Jump to latest) | none |
- terminal-files-12 | DONE | P45/P02 | TermPane.tsx Add to chat, reviewComments kind terminal | reviewComments.test.ts "reply chips name the response by its opening; terminal output and side chats say where they came from" | line-range label not confirmed
- terminal-files-13 | DONE_UNTESTED | none | TermView.tsx:151 scrollback 5000, menu Jump to latest | none |
- terminal-files-14 | DONE | P45 | coding/termFind.ts:4 findInRows, TermPane.tsx:73 find bar | termParity.test.ts "find: matches per row, the search starts at the newest and steps with wrap-around" | own buffer scan, no SearchAddon
- terminal-files-15 | DONE | P45 | coding/termKeys.ts:26 termPromptKey, TermView.tsx:169 | termParity.test.ts "prompt keys: Mac chords edit the line, nothing else is taken" |
- terminal-files-16 | DONE | P45 | coding/termLinks.ts:13 findLinks, TermPane.tsx:46 open-link | termParity.test.ts "links: URLs lose trailing punctuation, paths carry their line and column" |
- terminal-files-17 | DONE | P45 | termLinks.ts, TermPane.tsx:53 | termParity.test.ts "links: paths resolve against the terminal folder, home and file://" |
- terminal-files-18 | NO_PACKAGE_BY_DESIGN | none | n/a | none | gap file: Linux-only in T3 (not_applicable); not in section 0
- terminal-files-19 | DONE | P45 | server procs.ts:43 foregroundCommand, viewroutes.ts:43, tab/useTermRunning.ts | server termlabel.test.ts "a terminal is labelled by its foreground job, none at a bare prompt" |
- terminal-files-20 | DONE | P45 | tab/Terminal.tsx:95 confirm, :109 Process exited, shell.ts:159, setting terminalConfirmClose | termlabel.test.ts "closing hangs the shell up, then kills what is left after the grace" |
- terminal-files-21 | PARTIAL | P15 | server flags.ts:16 and lifecycle.ts:52 closeIdleShells on settle | none | no stopOnSettle/runOnSettle, and a running subprocess does not block settling
- terminal-files-22 | DONE | P120 | server sharedterm.ts:18 shareRole, sharedGrid, read-only viewers, settings sharedTerminals (default off, labelled unverified) | sharedterm.test.ts, termroutes.test.ts "terminal websocket: replay, live output, input only when it may drive" | the earlier "home device only" cut is overridden by DECISIONS answer 2; a paired phone is not tested live
- terminal-files-23 | DONE | P12 | server projectactions.ts:15,38 (worktree-create and settle triggers), tab/Details.tsx:196 Project actions menu, Terminal.tsx:81 package.json scripts | projectactions.test.ts "runs a command with the TABS_ variables, and serialises per key" | runs in a non-terminal runner by DECISIONS Q3, not in a terminal tab
- terminal-files-24 | NO_PACKAGE_BY_DESIGN | none | n/a | none | gap file: not_applicable (Tabs signs in via profiles); not in section 0
- terminal-files-25 | DONE_UNTESTED | P45 | server wtsafe.ts:45 ensureFolder, runner.ts:2107, viewroutes.ts:22 | none found |
- terminal-files-26 | DONE_UNTESTED | P45 | TermView.tsx:62 screenReaderMode, setting terminalScreenReader, lib/keyRules.ts:19 F6 | none | real VoiceOver not run
- terminal-files-27 | DONE | P31 | tab/Files.tsx (tree, hide column, persisted prefs at :34), tab/filesTree.ts | filesTree.test.ts "flattens single-folder runs and stops at a branch", "icons and width" |
- terminal-files-28 | DONE_UNTESTED | P31 | Files.tsx:256 EXPAND_CAP expand/collapse all, tree search, Cmd+F focus | none for search |
- terminal-files-29 | DONE | P31 | Files.tsx:373-374 Copy path, Copy mention, Open with, Open, Download (viewroutes.ts:157) | desktop main/openInEditor.test.ts "the tree's Open hands the OS only data files, never a script or an app" | menu entries other than Open untested
- terminal-files-30 | DONE | P31 | Files.tsx:347 startFileDrag (Option-drag), :392 draggable rows | filesTree.test.ts "a drop on the composer: many rows, one row, a bad payload falls back, nothing is empty", "keyboard stepping clamps...; a drag carries the whole selection..." |
- terminal-files-31 | DONE_UNTESTED | P17 | tab/Finder.tsx, server filesearch.ts:34 fuzzyMatch, :58 rankMatches, palette entries Go to file and Search in files | none for fuzzyMatch/rankMatches (only filesearch.test "search options" for text search) |
- terminal-files-32 | DONE | P17 | Finder.tsx text mode, server grepjob.ts, searchindex.ts | grepjob.test.ts "search job: first answer carries a job until done...", searchindex.test.ts ".ignore hides tracked and new files...content search honours it", filesearch.test.ts |
- terminal-files-33 | DONE | P102 | tab/fileTab.ts, tab/fileScroll.ts, single click preview tab and double click kept | panelSurfaces.test.ts "a file remembers its scroll position per session" | the old "deliberately reduced" cut was overridden by DECISIONS answer 2
- terminal-files-34 | DONE_UNTESTED | P31 | Files.tsx:116-118 crumbs and crumb dropdown menu | none |
- terminal-files-35 | DONE | P46 | tab/FileViews.tsx (LargeText, wrap setting fileWrap), Files.tsx:88 :line reveal, copy loaded text | fileText.test.ts "peaks scales to the loudest bar; slugOf numbers repeats; shebangLang reads the interpreter", server fileranges.test.ts "legacy encodings are detected, decoded and made read-only" |
- terminal-files-36 | DONE | P46 | Files.tsx:141 autosave pref, 409 version guard, CRLF restore | fileText.test.ts "restoreEndings keeps CRLF, mixed endings and new lines", fileReview.test.ts "editor state: a Bot version while there are unsaved edits is a conflict..." | autosave itself untested
- terminal-files-37 | DONE | P02 | tab/ReviewSelection.tsx, gutter marks in Files and Diff | reviewComments.test.ts "comments become file:line context ahead of the words", fileReview.test.ts "line range of a selection, and the ask prompt" |
- terminal-files-38 | DONE | P46 | Files.tsx:27 MarkdownPreview, Open preview menu, find, heading links | fileText.test.ts (slugOf) | find in preview untested
- terminal-files-39 | DONE_UNTESTED | none | Files.tsx:4-5 isHtmlFileName/newFileTab "Open as page", docs Preview.tsx sandbox | uploads.test.ts "isHtmlName" only |
- terminal-files-40 | PARTIAL | none | CsvView/SheetView exist in plugins/docs (Library and attachments) | csv.test.ts, sheetFit.test.ts | coding Files view has no CSV/TSV table (searched csv in Files.tsx and FileViews.tsx: none); a worktree CSV shows as text
- terminal-files-41 | DONE_UNTESTED | P46 | FileViews.tsx:21 isMermaidName, imported in Files.tsx:27 | none |
- terminal-files-42 | DONE_UNTESTED | P46 | FileViews.tsx:77-89 ImageView fit, zoom, copy path, save; HEIC/TIFF through sips | none for the viewer (attach.test.ts sips test is for attachments) | HEIC needs a Mac server
- terminal-files-43 | DONE | P46 | FileViews.tsx:40-56 audio waveform scrubber, video, "No preview" card | fileText.test.ts "peaks scales to the loudest bar..." | playback needs a real browser
- terminal-files-44 | PARTIAL | none | PdfView.tsx (pdf.js, pager, zoom, find) in plugins/docs reached from Library/attachments (docs/FileViewer.tsx) | server pdf.test.ts | coding Files view has no PDF (searched pdf in Files.tsx, FileViews.tsx: none; Files.tsx:237 shows "No preview for this file")
- terminal-files-45 | PARTIAL | none | plugins/office viewers/editors and LegacyQuick for Library files | officePreviews.test.ts, sheetFidelity.test.ts | not reachable from the coding Files view; Open (default app) is the only route for worktree files
- terminal-files-46 | PARTIAL | P113 | server files/unlock.ts, zipcrypt.ts, FileViewer Unlock form | unlock.test.ts "decrypts an agile Office package, and tells a missing password from a wrong one", "reads an encrypted OpenDocument text only with the right password" | Library and attachments only; ODF Blowfish unsupported (reason 2)
- terminal-files-47 | PARTIAL | P113 | server files/inspect.ts:182 epubChapter, plugins/docs/InspectView.tsx | inspect.test.ts "reads an EPUB chapter with scripts and external references removed" | Library and attachments only; no read-along highlight
- terminal-files-48 | DONE_UNTESTED | P46 | FileViews.tsx:22 isNotebookName, :224 NotebookPreview | none |
- terminal-files-49 | PARTIAL | P113 | files/inspect.ts:80 listArchive, files/dmg.ts, InspectView | inspect.test.ts "lists a zip and opens a text entry in place...", unlock.test.ts "lists an HFS+ image..." (darwin only) | Library and attachments only; APFS DMG, bzip2/LZFSE unsupported
- terminal-files-50 | PARTIAL | P113 | files/inspect.ts:139 sqlitePage | inspect.test.ts "pages a SQLite file 50 rows at a time and refuses unknown table names" | Library and attachments only
- terminal-files-51 | PARTIAL | P113 | lib/inspect.ts fontOk, InspectView font specimen | inspect.test.ts (kind by extension) | Library and attachments only; no font-specific test
- terminal-files-52 | DONE | P46 | FileViews.tsx:292-338 LargeText "Load anyway", range reads, binary "No preview" card, server fileranges | fileranges.test.ts "slices never split a multi-byte character and chain to the end", "flags binary and serves media only by extension" |
- terminal-files-53 | DONE_UNTESTED | P31 | viewroutes.ts:157 GET file/download, FileMenu, FileViewer download | none |
- terminal-files-54 | DONE_UNTESTED | none | docs/FileViewer.tsx attachment path, Add to Files | none |
- terminal-files-55 | DONE | P26 | main/openInEditor.ts:40 EDITOR_APPS, :60 openInEditor, picker, JetBrains line/col, appChords.ts openeditor | openInEditor.test.ts "a named editor opens through `open -a` with its fixed app name...", fileLink.test.ts "JetBrains and Gateway links, installed editors..." | chord is Mod+Shift+O, not Cmd+O (taken by Files view)
- terminal-files-56 | NEEDS_REAL_ACCOUNT | P26 | lib/editorPref.ts:28 tabs.sshHosts, vscode-remote/zed/Gateway links | fileLink.test.ts "editor goto and remote links" (fake URL building) | needs a real remote host and installed editor to prove
- terminal-files-57 | DONE | none | main revealPath, FileMenu, BotFiles | openInEditor.test.ts "terminal/xcode never get a file (its folder instead), finder reveals a file..." |
- terminal-files-58 | DONE | none | server viewroutes.ts /files, /file GET/PUT, /file/download, attach listFiles | viewroutes.test.ts (mock), fileranges.test.ts |
- terminal-files-59 | DONE | P17 | server searchindex.ts (watched per-worktree index, 25,000 cap), ignorerules.ts (.gitignore and .ignore) | searchindex.test.ts ".ignore hides tracked and new files, a ! line brings back a .gitignore one, a new file shows up..." | no git-grep fallback beyond grepjob shape
- terminal-files-60 | DONE | P105 | server multirepo.ts, taskfolder.ts, per-repo git routes | multirepo.test.ts "a plain folder of repositories: discovery, selection, task folder, removal" | the old "low value" cut was overridden by DECISIONS answer 2
- terminal-files-61 | NO_PACKAGE_BY_DESIGN | none | n/a | none | gap file: not_applicable (no t3.json layout commands); not in section 0; worktree layout commands exist separately (wtlayout.ts)
- terminal-files-62 | NO_PACKAGE_BY_DESIGN | none | n/a | none | gap file: not_applicable (Linux/Windows containment; ports.ts covers macOS); not in section 0
