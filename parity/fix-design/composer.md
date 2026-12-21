# Fix design: composer area (PCO), read at bf76608f6

Scope: the composer in Bot chat and in coding tabs, attachments and upload, dictation and voice, slash commands, queued messages, review comments, drafts, secrets added from the composer, the transcript and its timeline rows.
Inputs: 37 composer-chat rows (PARTIAL 26, MISSING 1, DONE_RED 1, DONE_UNTESTED 9) from merged-rows-3.json, plus 21 T3 change keys. Everything was read from git objects at bf76608f6. Nothing was run.
Paths: R = packages/desktop/src/renderer/src, S = packages/server/src, P = packages/protocol/src, D = packages/desktop/src.

## How the packages are cut

- 17 fix packages (PCO-1 to PCO-17) and 1 test package (PCO-T1). DONE_RED row composer-chat-19 belongs to BG-DL (its red test "scroll: positions are saved by tree path and put back, even when content arrives late" is in bg-dl.names); PCO-T1 adds only the untested open-at-last-message half.
- Eleven packages edit the coding composer R/plugins/claude-code/tab/Composer.tsx (392 lines, one component). To stop them colliding, every package moves new logic into a new sibling file or hook and leaves only a one-line call in Composer.tsx. Chain order inside PCO, because they share that file: PCO-1, PCO-5, PCO-6, PCO-7, PCO-8, PCO-9, PCO-11, PCO-13, PCO-14, PCO-16. Each merges origin/build and its predecessor before review. Never rebase.
- Bot-chat composer (R/components/Composer.tsx, 728 lines) already has the input rules that the coding composer lacks (R/lib/composerPrefs.ts: enterSends, promptLengthError, pasteBecomesFile, recallStep, redirectsToComposer, folderPathText). PCO-1 reuses those pure functions; it does not rewrite the Bot composer.
- Voice: DECISIONS "Match T3 fully" overrides the 2026-11-26 voice cut, and the voice plugin is rebuilt (R/plugins/voice, S/plugins/voice, S/plugins/transcription). Voice rows are therefore build, not cut. Account-gated destinations (Grok, OpenRouter, ElevenLabs) are built against fakes, off by default, and labelled "unverified" in Settings and the PR (DECISIONS owner answer 3).
- Model agnostic: raw audio (PCO-16) is gated on model capability data (an audio-input flag), never on provider or model name; it follows MA-3.
- Repo rules for every package: plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts (a generic hook in its own commit if one is needed); chords in appChords.ts, composer-scoped keys in D/shared/fieldChords.ts (created by TAB-1); selects for known option sets; "Dev mode" wording; strings through t() and `pnpm i18n:check`.
- The BG-DD test `composer: "+" Attach files button, no mic button, no talk mode, no read-aloud control, no attach caps` conflicts with the owner's "Match T3 fully" (a mic button already exists in both composers via DictateButton). BG-DD owns that test. PCO-14, PCO-16 and PCO-17 must not merge before BG-DD decides it.

---

### PCO-1: Coding composer takes the Bot composer's input rules (send shortcut, 120k cap, large paste, recall, focus redirect, folder drop)

PLAN.md: after the precursor PRC-1, put the code in `tab/composerParts/keys.ts` and `send.ts`, not in Composer.tsx (the same applies to PCO-5, 6, 7, 8, 9, 11, 13, 14, 20, 22 and 23, each with its own module named in plan.json).

- kind: fix; size: M
- Rows: composer-chat-29, composer-chat-46, composer-chat-53, composer-chat-31.
- Drift keys: none.
- Confirmed at bf76608f6: tab/Composer.tsx:358 has `maxLength={50_000}` and no cap message; :377 Enter sends with no `sendShortcut` check (the Bot composer applies enterSends at components/Composer.tsx:712); ArrowUp is `editLast` only (:374), no history walk and no ArrowDown; `redirectsToComposer` and `folderPathText` are imported only by components/Composer.tsx; no folder drop and no Attach > Folder in the coding composer.
- Build:
  1. Send shortcut: Enter, modMultiline, mod, from the existing `sendShortcut` setting, in the coding composer; Shift+Enter always a newline; mod+Enter send-now semantics (steer or queue) unchanged.
  2. Cap: 120,000 characters with inline validation (promptLengthError); remove the 50,000 maxLength.
  3. Large paste: 32 KiB or over the cap becomes a text-file attachment; Cmd/Ctrl+Shift+V pastes inline (pasteBecomesFile; `pasteInline` ref already exists).
  4. History recall: ArrowUp in an empty box walks earlier prompts of this session, ArrowDown walks forward and back to the draft. If a queued message is waiting, ArrowUp still pulls it back (Claude Code behaviour, `editLast`).
  5. Focus redirect: typing or pasting while focus is on the transcript goes into the composer; digits stay with an open question card (redirectsToComposer).
  6. Folder attach: a dropped folder or `Attach > Folder…` inserts its path (folderPathText); refused with the Bot composer's message when the server is remote.
- Files (revision 2: the host file tab/Composer.tsx is struck, the code lives in the composerParts modules named in plan.json, see precursors.md "contribution contract"): R/plugins/claude-code/tab/ComposerExtras.tsx, R/lib/composerPrefs.ts, new R/plugins/claude-code/tab/composerInput.ts (a PURE helper module, NOT a part: send-shortcut mapping, cap check, large-paste decision, history walk, focus redirect, folder-drop text; revision 3), the contract slots that carry it, all inside the composerParts modules from plan.json: `send.ts` (`fieldProps` returning `{ maxLength: undefined }` to remove the host's base `maxLength={50_000}` at Composer.tsx:358, the cap message as a `banners` entry, the cap as a `gates` block), `keys.ts` (`keys`: Enter per sendShortcut, ArrowUp and ArrowDown history, focus redirect), `attach.ts` (`onPaste` for the large-paste rule, `onDrop` and `onDragOver` for the folder drop; Shift paste stays inline through the host fallback), with the history cursor held in the part's own `useState` result (`ctx.self`); new D/test/codeComposerInput.test.ts (D/test = packages/desktop/src/test/), new e2e D/../e2e/pr/pco-1-coding-composer-input.spec.ts.
- Tests (each fails at bf76608f6 because composerInput.ts does not exist and Composer.tsx has none of the behaviour): "coding composer: Enter sends per sendShortcut (enter, modMultiline, mod)"; "coding composer: a message over 120,000 characters shows the cap message and does not send"; "coding composer: a 40 KiB paste attaches as a file, Shift+paste stays inline"; "coding composer: ArrowUp walks history, ArrowDown returns to the draft, a waiting queued message wins"; "coding composer: typing on the transcript lands in the box, digits stay with a question"; "coding composer: dropped folder inserts its path, remote server refuses".
- Blocking review items: Bot composer behaviour changes; IME composing Enter sends; Esc/interrupt and send-now broken; a new key, paste or drop handler outside the ComposerPart slots (`keys`, `onPaste`, `onDrop`, `onDragOver`) or a prop set outside `fieldProps`; shortcut not from `sendShortcut`.
- waitsFor: TAB-1 (changes tab/Composer.tsx), NM-H3 (not started; owns the coding composer), TAB-5 (not started; may add one hook line to the coding composer).

### PCO-2: Rich composer on by default, live Markdown proven, ordered-list renumbering

- kind: fix; size: M
- Rows: composer-chat-28.
- Drift keys: web-b:d29d98dc16, 7bd151fc2e.
- Confirmed: P/index.ts:777 `richComposer: false, // ponytail: off until QA has run the composer e2e on it`; T3 default is on. R/lib/mdLive.ts has only helper functions under test (mdLive.test.ts "softEnter: list, quote, exit, fence indent, plain"); the live render has no test. R/lib/mdShortcuts.ts:73 `indent` shifts the line only and :85 `enter` drops the empty marker; siblings are never renumbered, and Enter on an empty item does not restart the numbering of the lifted item's children.
- Build:
  1. Live render and raw markers on cursor entry, triggers (`- `, `1. `, `- [ ] `, `> `, `# `, `---`, three backticks + Enter), Shift+Enter continue or exit, Tab and Shift+Tab, code-block indentation, language picker and highlighting: make each a tested behaviour; build whichever is missing.
  2. Renumber following ordered siblings after Shift+Tab and after Enter lifts an empty item; restart the lifted item's children (T3 d29d98dc16, 7bd151fc2e).
  3. Flip `richComposer` to true in P/index.ts only after the new e2e passes (the "off until QA" condition). The existing switch in Settings (R/pages/Settings.tsx:350) stays. Revision 3: the flip is a deliberate change of an existing default, so in the same commit the package adds ONE entry to the `intended` map of `packages/protocol/src/settingsKeys.baseline.json` (`richComposer`: was false, default true, by PCO-2, reason composer-chat-28); PRC-4's standing suite then accepts exactly that change and nothing else (precursors.md, PRC-4). The fixture is in this package's files.
- Not in this package: composer font family and size (already in Settings > Appearance, settings-registry.ts:161-162).
- Files: R/lib/mdShortcuts.ts, R/lib/mdLive.ts, R/components/composer/RichField.tsx, R/components/composer/mdLiveView.tsx, P/index.ts (one line), D/test/mdLive.test.ts, new D/test/mdShortcuts.test.ts, new e2e pr/pco-2-rich-composer.spec.ts.
- Tests (fail at bf76608f6): "indent then outdent renumbers the following ordered siblings"; "Enter on an empty nested item lifts it and restarts its children at 1"; "richComposer defaults to true"; "RichField renders bold and a list live and shows markers when the caret enters" (CodeMirror state in node, plus the e2e).
- Blocking review items: default flipped without the e2e passing; the agent receiving anything but exact Markdown; IME or paste regressions in RichField; a second shortcut list.
- waitsFor: TAB-1 (RichField.tsx), TAB-4 (not started; rich composer host), NM-H3, and for P/index.ts: QF-C1, QF-F1, QF-E2, QF-M, MA-3, NM-D1, GP-2, INT-1, INT-2, NM-S1 (one-line merge each).

### PCO-3: Timeline folds (stopped, continued, superseded), parent Created-thread row, windowed transcript, model-switch note, find counts answered question cards

- kind: fix; size: L
- Rows: composer-chat-01, composer-chat-04, composer-chat-21.
- Drift keys: mobile:9f2280b0af, web-b:a5ee470f16.
- Confirmed: tab/timeline.ts:407-416 `foldTurn` folds only ok turns as "Worked for"; failed and cut-off turns stay open, no "You stopped after", "Continued for" or "Superseded attempt". Transcript.tsx windows 300 rows (not virtualized). model.ts:82-86 has fork, "Started by session" (child side) and Usage limit rows but no parent-side "Created thread" row. modelswitch.ts switches a session mid-run and writes no transcript marker. S/transcript.ts:109 `find` scans only user_message, assistant_text and plan rows, so answered question cards are not counted although threadFind.ts paints any visible text.
- Build:
  1. foldTurn: "You stopped after {d}" for an interrupted turn, "Continued for {d}" for work after a steer (folds separately), "Superseded attempt" for a retried attempt.
  2. Virtualized list: replace the 300-row window with a measured, windowed list, keeping stable row identity while streaming and keeping the "Show earlier" and follow-scroll behaviour (followScroll.ts, scrollKeep.ts).
  3. Parent-side "Created thread" row with Open chat, written when a helper or side chat is started from the session.
  4. Model-switch note row under the message that changed models (T3 9f2280b0af); written by modelswitch.ts through the existing note entry kind, parsed in model.ts. Revision 1 (review gp-co item 4): this is the ONLY place the note is built, for every engine that switches through modelswitch.ts. PGR-15 (Cursor and Grok next-turn switch) waits for this package and calls the same note writer; PGR-15 no longer builds or tests a note.
  5. Find in thread counts the text of answered question cards (T3 a5ee470f16): index answered question text in transcript.ts `find`.
  6. Run interrupted row has Retry (the row says "failed-send Retry" exists; the interrupted-run Retry is the part to confirm and build).
- Files: R/plugins/claude-code/tab/timeline.ts, tab/model.ts, tab/Transcript.tsx, tab/WorkRows.tsx, tab/timeline.css, S/plugins/claude-code/modelswitch.ts, S/transcript.ts, R/lib/threadFind.ts, D/test/codeTimeline.test.ts, new e2e pr/pco-3-timeline.spec.ts.
- Tests (fail at bf76608f6): "an interrupted turn folds as 'You stopped after'"; "work after a steer folds as 'Continued for' on its own"; "a retried attempt folds under 'Superseded attempt'"; "a model switch writes a note row under the message"; "server find matches an answered question card's text"; "a 5,000-row session renders at most N rows in the DOM and scrolls to the top row" (jsdom); "a helper started from a session shows 'Created thread' in the parent".
- Blocking review items: row identity changing while streaming; scroll-follow or position restore regressed; fold hiding an approval or a failed call; feature code in S/transcript.ts beyond the find indexer (it is not a core file but keep the diff to the indexer).
- waitsFor: NM-S1 (timeline.css, tab.css), BG-DD (tab.css), NM-J1 and NM-H1 (not started; coding surfaces and transcript styling).

### PCO-4: Background-work status with elapsed time and waiting banners, plan card menu, coding-tab screen-reader announcer

PLAN.md split (item B): this package keeps build items 1 (background status), 2 (plan menu) and 5 (announcer; it also takes the coding-tab announcer from PAT-14), rows composer-chat-22, 23 and 63. Build items 3 (typed reply declines an approval) and 4 (agent-raised move-thread card), rows composer-chat-24 and 27, moved to PCO-23; the files ApprovalCardView.tsx, ElicitCard.tsx, Handoff.tsx, routes.sessions.ts, prompts.ts and movethread.ts belong to PCO-23. Size is now M.

- kind: fix; size: L
- Rows: composer-chat-22, composer-chat-23, composer-chat-24, composer-chat-27, composer-chat-63.
- Drift keys: none.
- Confirmed: AgentsRunning.tsx and Tasks.tsx show "{n} agents running" with no elapsed time and have no "Subagent waiting", "Side chat waiting" or "Waiting on you" banners. tab/PlanCard.tsx has collapse and Accept, Edit, Reject but no Copy, Download as markdown or Save to workspace. ApprovalCardView.tsx:210 has Decline and no way to type a reply that declines with feedback. ElicitCard, link-machine, worktree setup, MCP sign-in (ElicitCard.tsx:33) and request_secret exist; there is no agent-raised move-thread card. ThreadAnnouncer is mounted only in Chat.tsx:501.
- Build:
  1. Background work status: elapsed time per running item (subagents, commands, tasks) and inline expand; banners "Subagent waiting" and "Side chat waiting" with Open approval or Open question; "Waiting on you".
  2. Plan card menu: Copy to clipboard, Download as markdown, Save to workspace (path dialog), in both tab/PlanCard.tsx and entries/PlanCard.tsx.
  3. Typing a reply in the composer while an approval is pending declines with that text as feedback to the agent; subagent approvals surface in the parent thread (confirm, build if absent). If the approvals route cannot carry a note, add one optional `note` field to the existing resolve call in its own commit; no new feature code in http.ts.
  4. Agent-raised "move this thread" card (T3 HandoffRequestCard): a plugin tool that asks the owner to move the session to a named machine, answered with the existing ContinueDialog. Registered with one line in the claude-code plugin, logic in a new file.
  5. Screen reader announcer in coding tabs (ThreadAnnouncer mounted in CodeSessionTab, three levels from the existing setting).
- Files: R/plugins/claude-code/tab/AgentsRunning.tsx, tab/Tasks.tsx, tab/PlanCard.tsx, R/components/entries/PlanCard.tsx, R/components/entries/ApprovalCardView.tsx, tab/ElicitCard.tsx, tab/Handoff.tsx, tab/CodeSessionTab.tsx, R/components/ThreadAnnouncer.tsx, R/lib/screenReader.ts, S/plugins/claude-code/routes.sessions.ts, S/plugins/claude-code/prompts.ts, new S/plugins/claude-code/movethread.ts, tab/plan.css, D/test/planCard.test.ts, D/test/approvalCard.test.ts, D/test/display-settings.test.ts.
- Tests (fail at bf76608f6): "plan menu copies, downloads and saves the plan"; "typing while an approval waits declines with the typed words as feedback"; "a running subagent row shows elapsed time"; "a subagent waiting on approval shows a banner with Open approval"; "request_move_thread shows a card and Move opens ContinueDialog"; "the coding tab announces status at 'Status only'".
- Blocking review items: an approval resolved by a stray key or by anything but the owner; the typed reply sent to the agent as a normal message and also declining twice; the move-thread tool callable under Skip without a card; announcer reading reasoning text.
- waitsFor: GP-5 (CodeSessionTab.tsx), QF-A (prompts.ts), QF-M (routes.sessions.ts), NM-S1 (plan.css), NM-H3 and NM-F3 (not started; ApprovalCardView.tsx), NM-J1.

### PCO-5: Composer controls bar: model, effort, permission, host, workspace mode, branch and previous-worktree shortcuts and controls

PLAN.md split (item B): this package keeps build items 1 and 2 (shortcuts in fieldChords.ts and the footer controls; row composer-chat-45; module `composerParts/controls.ts`). Build items 3 (banner stack) and 4 (suggest next prompt), row composer-chat-52 and the three drift keys, moved to PCO-22. Size is now M.

- kind: fix; size: L
- Rows: composer-chat-45, composer-chat-52.
- Drift keys: mobile:202d1247e8,c5a0f723eb; providers-forge:18a09fd550.
- Confirmed: ComposerModel.tsx:194 effort keys, ModelChip, fast mode in the More menu exist; no host, workspace mode, branch or previous-worktree controls with shortcuts; tab/ComposerContext.tsx only lists Host and Workspace as disabled More entries. ComposerBanners.tsx:20-26 holds only no-provider, model-gone and held-offline, Bot chat only (Chat.tsx:537); the coding tab has no stack. `promptSuggestions` is a per-session start option defaulting off (CcStartOptions.tsx:72, ccopts.ts:135); the chip (tab/CcParts.tsx SuggestionChip) has no keyboard accept and there is no global setting.
- Build:
  1. Shortcuts in D/shared/fieldChords.ts (from TAB-1): model, effort (and step), permissions, host, workspace mode, branch, previous worktree. Window-level ones, if any, go in appChords.ts.
  2. Host, workspace mode and branch controls in the coding composer footer, wired to the existing move-machine (Handoff), worktree and switchBranch actions; narrow layouts fold them into the existing "More composer controls" menu.
  3. Banner stack in the coding tab and the missing kinds in both composers: usage-limit recovery (auto-resume, Resume now, snooze), fallback-model and limit notices, thread errors, app update, "Replying to" with Cancel reply, held send ("Edit or press Esc to cancel").
  4. Suggest next prompt: a global setting (registry row, default as the per-session option), Tab or Space accepts the chip when the box is empty, U+3000 counts as Space; a suggestion is requested only for human prompts, not for agent-sent or queued-system messages, and an idle session restarts when the option changes.
- Files (revision 2: tab/Composer.tsx struck, use the composerParts modules in plan.json): tab/ComposerContext.tsx, tab/CcParts.tsx, tab/ModelChip.tsx, R/components/ComposerBanners.tsx, R/lib/composerBanners.ts, R/components/ComposerModel.tsx, R/components/Composer.tsx, R/components/CcStartOptions.tsx, S/plugins/claude-code/ccopts.ts, P/settings-registry.ts, P/index.ts, S/settings.ts, D/shared/fieldChords.ts, D/test/composerBanners.test.ts, D/test/fieldChords.test.ts.
- Tests (fail at bf76608f6): "coding tab shows the banner stack, most urgent first, dismissed stay closed"; "usage-limit banner offers Resume now"; "the model chord assigned in fieldChords.ts (Mod+Shift+L, the existing picker key; Mod+Shift+K stays the coding-tab picker key) opens the model menu in the coding composer, and Mod+Shift+M still cycles the mode (ComposerModel.tsx:87; revision 1, review gp-co item 7: Mod+Shift+M is not reassigned, matching the providers-28 not-applicable call)"; "Space and U+3000 accept the suggestion in an empty box"; "suggestions are not requested for agent-sent prompts"; "settings registry has suggest-next-prompt".
- Blocking review items: Tab accepting a suggestion while an approval card is pending (it belongs to the card); a chord also in appChords.ts (a second list); a control that moves a running session; options changed under a running turn.
- waitsFor: TAB-1 (Composer.tsx x2, fieldChords), BG-DD (Composer.tsx, ComposerBanners.tsx, ModelChip.tsx), NM-S1 (ModelChip.tsx, settings-registry.ts, index.ts), MA-3 (ComposerModel.tsx, index.ts), NM-D1, BG-DL (settings-registry.ts), QF-C1, QF-F1, QF-E2, QF-M, GP-2, INT-1, INT-2 (P/index.ts), NM-H3 and NM-H2 (not started; Composer.tsx, ComposerBanners.tsx, ComposerModel.tsx), TAB-7 (not started; empty-box Tab accept and the pending-approval rule).

### PCO-6: Attachments: MIME fallback, HEIC to JPEG, progress/retry/Attach again, drafts keep attachments, new-draft hero

- kind: fix; size: M
- Rows: composer-chat-30, composer-chat-49.
- Drift keys: web-b:28d84c0cac.
- Confirmed: components/Composer.tsx:338 `isImg` needs `IMAGE_TYPES.includes(f.type)` and tab/ComposerExtras.tsx:13 `guess` needs `type.startsWith('image/')`, so a png with an empty or octet-stream type becomes a document. lib/image.ts has no HEIC path (the server has toPng in S/plugins/claude-code/worktreefiles.ts:228 for the Files view only). No upload progress, retry or "Attach again". composerDrafts.ts:1-2 is "text only; attachments upload on add and are not restored". No "What should we work on?" hero.
- Build:
  1. MIME fallback: when the type is empty or generic, decide image or document from the file extension, in both composers.
  2. HEIC and HEIF: convert to JPEG at upload on the server (reuse the existing toPng helper by import, in a new S/uploads/heic.ts); thumbnail shows.
  3. Progress, retry and "Attach again" on a failed or expired upload; a "Drop files to attach" overlay over the whole timeline.
  4. Drafts keep attachments: store attachment refs next to the draft text; a restored ref that expired shows "Attach again". Images still preparing keep their slot.
  5. New coding draft hero "What should we work on?" with the project chooser.
- Files: R/lib/uploads.ts, R/lib/image.ts, R/lib/composerDrafts.ts, R/plugins/claude-code/tab/ComposerExtras.tsx, tab/draftKey.ts, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), R/components/Composer.tsx, R/components/NewTabCoding.tsx, S/uploads/read.ts, new S/uploads/heic.ts, S/plugins/claude-code/attach.ts, D/test/uploads.test.ts, D/test/composerDrafts.test.ts, S/uploads/uploads.test.ts.
- Tests (fail at bf76608f6): "a png with an empty MIME type is an image in both composers"; "a .heic upload is stored as JPEG"; "a draft restores its attachment chips, an expired one asks to attach again"; "a failed upload shows Retry and retrying succeeds".
- Blocking review items: a size or count cap added (Tabs has none by design); an upload sent with the wrong kind; a draft restoring a file the owner removed; HEIC conversion running on untrusted bytes without the existing sandboxed worker path.
- waitsFor: TAB-1, BG-DD, QF-F1 (multipart.ts), NM-H3, NM-H2, NM-F1 and NM-J1 (not started; NewTabCoding.tsx).

### PCO-7: Context chips at the caret, restore-by-id after a refused send, review-comment re-anchor, terminal excerpt expiry

- kind: fix; size: M
- Rows: composer-chat-34.
- Drift keys: mobile:f49e1f1163; shared:be27b27f1d.
- Confirmed: tab/Composer.tsx:289 restores chips after a refused send with `addReview(...)` and ignores its false return; reviewComments.ts:8,37-41 `REVIEW_MAX = 200` drops restored chips when new ones were added meanwhile (T3 f49e1f1163). Chips sit above the box, not at the caret; terminal excerpts never expire; review comments are fixed when added and never re-anchored when the diff changes (T3 be27b27f1d, which also clamps relocated diff and label text to the schema limits).
- Build:
  1. Restore by id: a failed send puts the original chips back by id, ahead of newer ones, and in-flight chips count against the cap (reserve the count).
  2. Re-anchor a comment when its diff changes (find the quoted lines, relocate, clamp excerpt and label to REVIEW_TEXT_MAX); mark it "outdated" when not found.
  3. Chips inline at the caret in RichField (an atom node that survives copy, paste, undo and stash); the strip above the box stays for the plain-text field.
  4. Terminal-excerpt chips expire (T3: after the terminal buffer rolls over) and show "expired".
- Files: R/plugins/claude-code/tab/reviewComments.ts, tab/ReviewChips.tsx, tab/ReviewSelection.tsx, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), R/components/composer/RichField.tsx, R/components/composer/ComposerField.tsx, R/components/ComposerStash.tsx, D/test/reviewComments.test.ts.
- Tests (fail at bf76608f6): "restoring after a refused send keeps the original chips when new ones were added"; "in-flight chips reserve cap room"; "a comment re-anchors when lines move above it"; "a terminal excerpt chip expires"; "copy and paste of a chip keeps it" (RichField).
- Blocking review items: a chip lost on a failed send; a re-anchored comment pointing at the wrong lines without an outdated mark; a chip text clamp that changes sent text silently.
- waitsFor: TAB-1 (Composer.tsx, RichField.tsx, ComposerField.tsx), BG-DD (ComposerStash.tsx), TAB-4 (rich composer host), NM-H3; after PCO-2 (RichField.tsx) in the PCO chain.

### PCO-8: Slash commands: /fork, /side in Bot chat, Keep-the-current-session undo for /clear; goals show, pause, resume

- kind: fix; size: M
- Rows: composer-chat-38, composer-chat-40.
- Drift keys: none.
- Confirmed: coding commands (P/codeCommands.ts:80-81) have /clear and /side (alias /btw, ALIASES at :54); no /fork. lib/commands.ts (Bot chat) has /clear, /stop, /model, /btw, /plan, no /side and no /fork. `/clear` has no "Keep the current session" undo. parseGoal (P/codeSession.ts:190) handles only set and clear; bare `/goal` shows a hint, not the goal; no pause or resume.
- Build:
  1. /fork in coding tabs and Bot chat, using the existing fork path (Handoff, forkedFrom); /side in Bot chat opens the existing SideChat.
  2. /clear arms a fresh session with a banner "Keep the current session" that undoes it before the first send.
  3. Provider commands must start the message and wait for the running turn instead of steering (T3 rule).
  4. /goal shows the current goal; /goal pause and /goal resume for engines with a native goal (Codex, OpenCode when restored) and as a local pin toggle for pinned engines; goal banner shows the objective.
- Files: P/codeCommands.ts, P/codeSession.ts, R/lib/commands.ts, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), tab/GoalSection.tsx, tab/fresh.ts, R/components/Composer.tsx, S/plugins/claude-code/goal.ts, S/plugins/claude-code/routes.sessions.ts, D/test/commands.test.ts, S/plugins/claude-code/commands.test.ts, S/plugins/claude-code/goalresend.test.ts.
- Tests (fail at bf76608f6): "codeCommands lists fork"; "parseGoal reads pause, resume and a bare /goal"; "/clear shows Keep the current session and undo restores"; "Bot chat lists /side and /fork"; "a provider command typed mid-turn waits for the turn".
- Blocking review items: /clear destroying history with no undo; pause silently dropping a goal; a pinned goal still resent while paused.
- waitsFor: TAB-1 (Composer.tsx), NM-S1 (GoalSection.tsx), BG-DD (Composer.tsx), QF-A (goal.ts), QF-M (routes.sessions.ts), NM-H3.

### PCO-9: Queued message management: reorder, show more, Alt+Up edit keeping the draft, pause and Resume

- kind: fix; size: M
- Rows: composer-chat-42.
- Drift keys: none.
- Confirmed: queuedEdit.ts has edit, remove and send-held; the queue route is S/plugins/claude-code/routes.sessions.ts:270 `/queued/:seq` and http.ts:424 for Bot chat. No reorder, no "3 rows then show more", no pause and Resume after stop or restart; the cited e2e fix-queued-edit-remove.spec.ts was not run.
- Build:
  1. Queue list shows 3 rows then "Show more".
  2. Reorder (drag and keyboard): server op withdraws the entries after the moved position and re-enqueues in the new order; the queue is the engine's own, so this is done through the existing withdraw and re-send, not by editing the engine queue.
  3. Alt+Up edits the newest waiting message without losing the current draft (the draft is parked and returns on save or cancel).
  4. mod+Shift+Enter sends the oldest queued message.
  5. After a stop or server restart the queue pauses and an empty composer offers Resume.
- Files: R/lib/queuedEdit.ts, R/lib/outbox.ts, R/plugins/claude-code/tab/Transcript.tsx, (revision 2: tab/Composer.tsx struck; the queue keys Alt+Up and Mod+Shift+Enter are `keys` entries of composerParts/queue.ts under the contract; revision 3: the `code-edit-queued` and `code-insert` listeners (Composer.tsx:105-106) live in queue.ts's `useState` and call `ctx.setEditing`, `ctx.setText` and `ctx.area`, which PartCtx carries as writers and refs, and the queue-edit state is that part's `ctx.self`), tab/timeline.ts, R/components/entries/OutboxCard.tsx, S/plugins/claude-code/routes.sessions.ts, D/test/outbox.test.ts, new D/test/queueReorder.test.ts, S/plugins/claude-code/queuenext.test.ts.
- Tests (fail at bf76608f6): "reorder moves a queued message and the send order follows"; "Alt+Up edit keeps the current draft"; "a stopped session's queue pauses and Resume sends it"; "the list shows three rows and Show more".
- Blocking review items: a message delivered twice or lost on reorder; the queue resuming by itself after a restart; steering semantics changed.
- waitsFor: TAB-1 (Composer.tsx), QF-M (routes.sessions.ts), NM-H3; after PCO-3 (Transcript.tsx, timeline.ts) in the PCO chain.

### PCO-10: Mention matching: exact project first, zero-padded PR numbers, full-width punctuation boundary, and the model chip mention

PLAN.md addition: the `@model` chip mention (row automation-35; lib/mentions.ts and tab/mentions.ts) moved here from PAT-13, so mentions are built once. Size is now M.

- kind: fix; size: S
- Rows: none.
- Drift keys: shared:c92561e7c7; shared:b125fd12cf; shared:328d137693 12d9101d4b a15ed59864.
- Confirmed: S/plugins/claude-code/mentionlists.ts:8-12 `projectRows` matches by substring and slices the first 6 in config order (an exact project can be cut off); S/plugins/claude-code/mentionctx.ts:17-19 `filterPrs` uses `String(p.number).startsWith(w)` so `#007` matches nothing; the `(^|\s)` triggers in P/codeCommands.ts (skillAt, skillExpandAt), tab/ComposerExtras.tsx `mentionAt` and tab/mentions.ts `prAt` do not open after full-width punctuation.
- Build: exact label or folder matches first before the slice; strip leading zeros from digit-only PR words; treat full-width and script punctuation as a boundary in the four triggers (one shared boundary class).
- Files: S/plugins/claude-code/mentionlists.ts, S/plugins/claude-code/mentionctx.ts, P/codeCommands.ts, R/plugins/claude-code/tab/ComposerExtras.tsx, R/plugins/claude-code/tab/mentions.ts, tests beside each.
- Tests (fail at bf76608f6): "an exact project name ranks first with more than six partial hits"; "#007 matches PR 7"; "$skill, :expand, @file and #pr open after a full-width comma".
- Blocking review items: a boundary class that opens pickers inside words or URLs.
- waitsFor: NM-S1 (mentions.ts); after PCO-1 and PCO-8 (ComposerExtras.tsx, codeCommands.ts) in the PCO chain.

### PCO-11: Prompt links with repo/model/pr, thread links and Copy thread chip, short owner/repo/123 PR links

- kind: fix; size: M
- Rows: composer-chat-61.
- Drift keys: shared:be5f6cb97e.
- Confirmed: D/main/links.ts:9 `parseDraftLink` carries only text and agent (8,000 character cap and invisible-character stripping exist). No repo, provider, model or pr parameters; no thread prompt links; no Copy thread chip. SessionKeys.tsx:14,32 accepts only a full PR URL, not `owner/repo/123`.
- Build: draft link parameters repo, model and pr (never provider-internal ids, never permissions or branch changes, never auto-send); thread prompt links prefill an existing thread and ask before overwriting; "Copy prompt link" (palette and sent message); "Copy thread" (revision 1, review gp-co item 8: decided as a composer-scoped field chord, Mod+Shift+C, in `shared/fieldChords.ts` only, active when a composer field has focus; it is never an app chord, so Chrome's Mod+Shift+C inspect chord in a web tab is untouched and appChords.ts is not edited; the package waits for TAB-1 which creates fieldChords.ts) that pastes into any composer as a thread chip; short PR and repo links `owner/repo/123`, with underscore owners accepted (T3 be5f6cb97e).
- Files: D/main/links.ts, R/plugins/claude-code/sessions/SessionKeys.tsx, R/components/NewTabCoding.tsx, R/plugins/claude-code/palette.ts, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), R/components/Composer.tsx, R/components/entries/reactions.tsx, D/shared/fieldChords.ts, D/test/links.test.ts, D/test/fieldChords.test.ts.
- Tests (fail at bf76608f6): "a draft link fills repo, model and pr and stays a draft"; "a thread link asks before overwriting a draft"; "owner_name/repo/12 parses as a PR"; "Copy thread pastes as a chip"; "Mod+Shift+C copies the thread only while a composer field has focus".
- Blocking review items: a link that sends, changes permissions, switches branch or creates a worktree; unvalidated model ids reaching the engine.
- waitsFor: TAB-1, BG-DD, GP-1 and GP-5 (palette.ts), GP-6a (not started; palette.ts), NM-F1 and NM-J1 (NewTabCoding.tsx), NM-H3.

### PCO-12: Markdown output fidelity: code block filename header, table and details copy

- kind: fix; size: S
- Rows: none.
- Drift keys: web-a:60ced788c2; web-b:ed50ba785b; web-b:bacacfbcb3, a32321ec40.
- Confirmed: R/components/Markdown.tsx:137 `CodeBlock` takes only `lang`; the header (:160-168) shows the language only and ignores fence meta (data-meta is already kept at :272). R/lib/mdActions.ts:111-148 `fragmentToMarkdown` has no img or details case and copies table cells via textContent, losing image alt text and flattening details.
- Build: read title, filename or path tokens from the fence meta with a Unicode-aware pattern, show them in the header, dotfiles included; serialise img alt, details and summary when copying; keep spaces between badge images in copied tables.
- Files: R/components/Markdown.tsx, R/lib/mdActions.ts, D/test/mdActions.test.ts.
- Tests (fail at bf76608f6): "```ts title=src/app.ts shows the filename"; "a fence named .env.example shows the dotfile"; "a Unicode path token shows"; "copying a table of badge images keeps alt text with spaces"; "copying a details block keeps summary and line break".
- Blocking review items: fence meta rendered as HTML; meta shown for untrusted bidi characters without the existing hidden-character marks.
- waitsFor: NM-S1 and BG-DD (Markdown.tsx), GP-4 (not started; Markdown.tsx), NM-H1 (not started; Markdown.tsx).

### PCO-13: Add a secret from the composer (owner-only file, path only) and sudo password-file reuse instruction

- kind: fix; size: M
- Rows: none.
- Drift keys: mobile:431cfeb14f; providers-forge:5db2c42f9e.
- Confirmed: only the agent-initiated `request_secret` exists (S/plugins/claude-code/secrettool.ts:14-30, policy.ts:804, prompts.ts:201); the composer's pasted-key guard (usePastedSecrets) turns a pasted key into a chip but there is no owner "Add a secret" action in either composer. No worker instruction about reusing a valid password file in the same thread.
- Build:
  1. Composer "Add a secret" action in the + menu of both composers: secure field, stored in the vault, written to an owner-only temp file by the same code path as secrettool.ts, a chip in the box, and only the file path sent to the agent (never the value).
  2. One worker instruction line, and a thread-scoped note of the supplied file, so a valid sudo password file is reused instead of asked for again.
- Files: R/components/usePastedSecrets.tsx, R/components/Composer.tsx, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), S/plugins/claude-code/secrettool.ts, S/plugins/claude-code/prompts.ts, S/plugins/claude-code/policy.ts, S/plugins/claude-code/secrettool.test.ts, D/test/usePastedSecrets.test.ts.
- Tests (fail at bf76608f6): "Add a secret writes an owner-only file and sends only its path"; "the secret never appears in the transcript, audit log or draft"; "the prompt tells the worker to reuse the supplied file"; "sendmedia refuses to share the file" (existing guard, extended to the new file).
- Blocking review items: any secret value in logs, drafts, localStorage, transcript or an IPC reply; file mode wider than 0600; the path shareable; value reachable by the Bot under Skip.
- waitsFor: TAB-1, BG-DD (Composer.tsx), QF-A (prompts.ts, policy.ts), NM-H3; after PCO-4 (prompts.ts) in the PCO chain.

### PCO-14: Dictation behaviour: Auto/Hold/Toggle shortcut modes, selection-safe insert, send while recording, annotation boxes, global indicator

PLAN.md addition: the shortcut-mode part of settings-misc-48 (Auto, Hold, Toggle in Settings) is built here; it came from PRS-12, which is removed. The microphone list and tests are PCO-19.

- kind: fix; size: M
- Rows: composer-chat-54.
- Drift keys: shared:2c63f1cce1.
- Confirmed: R/lib/dictation.ts:8-10 `dictateShortcut` is a toggle only (T3: Auto, Hold, Toggle); `insertAt` (dictation.ts:17-21) replaces the live selection, so after Cmd+A a dictated clip wipes the draft (T3 2c63f1cce1). No dictation in review-comment boxes, diff or file annotations, PR comments or browser annotations. No global indicator for a recording running in another thread. Send while recording does not finish and submit.
- Build:
  1. Modes Auto, Hold, Toggle as a select in Settings > Voice (R/plugins/voice/SettingsVoice.tsx and settings.tsx). Revision 1 (review gp-co item 8): the mod+Shift+D item is dropped; dictation.ts:8 already says "Cmd+D or Cmd+Shift+D toggles dictation", so the chord exists and PCO-14 builds only the mode logic on the existing chord (no chord file edit).
  2. Selection safety: when the selection covers the whole non-empty draft and has not changed since recording began, insert at the end and keep the draft.
  3. Send while recording finishes transcription and submits; keep typing while dictating; Esc discards.
  4. Dictation in the coding review-comment box only (ReviewChips.tsx and ReviewSelection.tsx; the mic reuses DictateButton and `dictate-insert` with a target id). Revision 1 (review gp-co item 9): the other hosts (PR comment boxes in PrDetail.tsx, image annotation, browser annotation) moved to the new PCO-24, which waits for this package.
  5. A global indicator for a recording owned by another thread.
- Files: R/lib/dictation.ts, R/components/DictateButton.tsx, R/plugins/voice/DictationHost.tsx, R/plugins/voice/index.ts, R/plugins/voice/surfaces.tsx, R/plugins/voice/SettingsVoice.tsx, R/plugins/voice/settings.tsx, (revision 2: tab/Composer.tsx struck, composerParts modules per plan.json), R/components/Composer.tsx, R/plugins/claude-code/tab/ReviewChips.tsx, R/plugins/claude-code/tab/ReviewSelection.tsx, new P/settingsKeys/pco-14.ts and S/settingsKeys/pco-14.ts (rule 10), D/test/dictation.test.ts.
- Tests (fail at bf76608f6): "insertAt keeps a fully selected draft and appends"; "hold mode records while the key is down and inserts on release"; "Send while recording submits the transcribed text"; "a recording in another thread shows the global indicator".
- Blocking review items: the BG-DD composer mic test decision not applied; transcript text in logs or status (dictationLogic.ts rule); a recording that survives a closed composer.
- waitsFor: TAB-1, BG-DD (Composer.tsx; also owns the mic-button test), NM-H3; after PCO-1 in the PCO chain.

### PCO-15: Recognition tuning and transcript cleanup: dictionaries, translate, filler and silence removal, clock times, optional cleanup model and its model override

PLAN.md addition (main session judgement 2): providers-62 speech post-processing model override is built here: a setting that picks which model runs the optional cleanup call (default: the same local model or none; never a paid model unless the owner picks one), resolved in `transcription/postprocess.ts`. It also takes settings-misc-51 (the recognition tuning page) from PRS-12, which is removed. Test: the cleanup call uses the override model; with none set it makes no model call.

- kind: fix; size: L
- Rows: composer-chat-56.
- Drift keys: server-a:ae3a66a81c fec207e353; server-b:8b5ff313ad, 86cd0d47f9, 10f21c43a8, 987b235c0f (clock-time part only; the CRF/BPE decode speed part is in the not-applicable list).
- Confirmed: registry has voice.language, voice.streaming, voice.device, voice.idle-unload (settings-registry.ts:119-124) but no dictionaries, translate, silence and filler filtering, microphone priority, Test microphone, Test model, or cleanup model. D/main/dictationLogic.ts:11 `cleanDictation` only strips control characters; S/plugins/transcription/whisper.ts inserts text as is.
- Build: personal and per-project dictionaries (100 entries combined) passed as a prompt hint and applied as replacements; Translate to English (whisper translate task on local models, an option on hosted); silence filter and filler-word removal (both on by default) in a pure rule module shared by the Apple, local and hosted paths, including dotted and military clock times (T3 ae3a66a81c, fec207e353, 8b5ff313ad, 86cd0d47f9, 10f21c43a8, 987b235c0f); optional transcript cleanup that sends the transcript, never audio, to a chosen text model, off by default with a custom correction cue and Skip.
- Files: new S/plugins/transcription/postprocess.ts, S/plugins/transcription/whisper.ts, S/plugins/transcription/transcriber.ts, S/plugins/transcription/index.ts, S/plugins/voice/speech.ts, D/main/dictationLogic.ts, R/plugins/voice/SettingsVoice.tsx, R/plugins/voice/settings.tsx, P/settings-registry.ts, new P/settingsKeys/pco-15.ts and S/settingsKeys/pco-15.ts (rule 10; revision 3: P/index.ts and S/settings.ts struck), tests beside each.
- Tests (fail at bf76608f6): "filler words and silence markers are removed"; "'3.30 p m' and '1530 hours' normalise"; "a dictionary term is applied"; "translate sends the translate task"; "cleanup never sends audio"; "settings registry lists the new voice rows".
- Blocking review items: transcript or audio text in any log or status; cleanup on by default; a cleanup model silently picked.
- waitsFor: NM-D1, NM-S1 and BG-DL (settings-registry.ts), QF-C1, QF-F1, QF-E2, QF-M, MA-3, GP-2, INT-1, INT-2 (P/index.ts), NM-I1 (not started; Settings pages).

### PCO-16: Dictation destinations: this computer, Apple, connected environment, cloud fakes, first-use cards

PLAN.md split and addition: raw audio messages (composer-chat-57, settings-misc-52, the caps.ts audio flag and attach.ts) moved to PCO-20. This package takes settings-misc-49 (transcription destinations settings, the connected-environment destination, cloud fakes, first-use cards) from PRS-13, which is removed. The extra local model families of composer-chat-55 are PCO-18. Size is now M.

- kind: fix; size: M (plan.json is authoritative; revision 2 made the section agree)
- Rows: composer-chat-55 (dictation destinations half), settings-misc-49. Revision 2 (review gp-co N4): composer-chat-57 is PCO-20's alone and is no longer listed here.
- Drift keys: none.
- Confirmed: SettingsVoice.tsx offers local whisper models (download, use existing), Apple speech (main/appleSpeech.ts) and the OpenAI key route (S/plugins/transcription/transcriber.ts). No Grok, OpenRouter, ElevenLabs or connected-environment destination; no "first use" setup card per destination. (Raw audio is PCO-20's.)
- Build:
  1. Destinations behind one select (known option set): this computer, Apple Speech, a connected environment (transcribes there, audio discarded), cloud (OpenAI, Grok, OpenRouter, ElevenLabs). The cloud ones are built against fake endpoints, off by default and labelled "unverified". A key is entered once through the existing sealed-key path; nothing is read from credential files.
  2. First-use setup card per destination.
  3. (Raw audio moved to PCO-20, Bot chat only; nothing to build here. The caps.ts, attach.ts and composer files in the list below that serve it were dropped in revision 1.)
- Files: S/plugins/transcription/transcriber.ts, S/plugins/transcription/index.ts, S/plugins/transcription/key.ts, new S/plugins/transcription/destinations.ts, R/plugins/voice/SettingsVoice.tsx, R/plugins/voice/DictationHost.tsx, P/settings-registry.ts (soft), new P/settingsKeys/pco-16.ts and S/settingsKeys/pco-16.ts. Revision 2: S/providers/caps.ts, S/plugins/claude-code/attach.ts, both Composer.tsx files and P/index.ts are struck (they served raw audio, which is PCO-20; plan.json never listed them).
- Tests (fail at bf76608f6): "each destination posts to its fake endpoint and returns text"; "a missing key refuses with the setup card"; "no test names a provider or a model" (repo rule). (The two raw audio tests moved to PCO-20 in revision 2.)
- Blocking review items: gating on provider or model name; audio sent anywhere without the owner turning it on; an API key read from a file or logged; connected-environment path sending audio to an unconfirmed machine.
- waitsFor: MA-3 (caps.ts, index.ts), NM-D1, NM-S1, BG-DL (settings-registry.ts), QF-C1, QF-F1, QF-E2, QF-M, GP-2, INT-1, INT-2 (P/index.ts), TAB-1 and BG-DD (Composer.tsx), NM-I1 and NM-H3 (not started); after PCO-15 in the PCO chain (revision 3: plan.json says PCO-15; the tool also serialises them on SettingsVoice.tsx and DictationHost.tsx).

### PCO-17: Read aloud cloud TTS providers (ElevenLabs, OpenRouter, Grok) and voice settings

PLAN.md split and addition: this package keeps the cloud providers and takes settings-misc-53 (read-aloud settings) from PRS-13. The text pipeline (click-to-read, Read from here, paragraph highlight, math as words, code skip, paths, code-host links, line breaks, iOS Talk) moved to PCO-21. Local neural voices (the local half of composer-chat-58) are PCO-18.

- kind: fix; size: L
- Rows: composer-chat-58.
- Drift keys: none.
- Confirmed: R/lib/readAloud.ts (word highlight), R/plugins/voice/ReadAloudBar.tsx (pause, seek, speed), reactions.tsx:132 button; system voices only (S/plugins/voice/speech.ts, main/sayVoice.ts). No click-any-word or "Read from here", no paragraph highlight with thread scroll, no math spoken as words, no cloud TTS destination.
- Build (revision 1, review gp-co item 10; the click-to-read, Read from here, paragraph highlight, math-as-words and code-skip items live only in PCO-21): Grok TTS, OpenRouter and ElevenLabs destinations (fakes, unverified, off by default, same key path as PCO-16); an audio-element player path in R/lib/readAloud.ts (at bf76608f6 the file is entirely `speechSynthesis`, lines 5, 24, 52-75, 114, and ReadAloudBar.tsx listens for `voiceschanged`): a `source: 'system' | 'audio'` switch, the audio source plays the returned audio and reports word timing where the provider returns it, otherwise paragraph timing; the player's speed steps 0.75, 1, 1.25, 1.5 and "back to current word" in ReadAloudBar.tsx; provider select in Settings > Voice. PCO-21 and PCO-18 build on this audio-source path.
- Files: R/lib/readAloud.ts (audio-source path only), R/plugins/voice/ReadAloudBar.tsx, S/plugins/voice/speech.ts, S/plugins/voice/index.ts, S/plugins/transcription/key.ts, S/plugins/transcription/cloud.ts, R/plugins/voice/SettingsVoice.tsx, P/settings-registry.ts (soft), new P/settingsKeys/pco-17.ts and S/settingsKeys/pco-17.ts (rule 10).
- Tests (fail at bf76608f6): "a cloud TTS fake returns audio and the player plays it through the audio source"; "the speed steps and back to current word"; "reply text goes to a cloud provider only when it is the chosen voice".
- Blocking review items: reply text sent to a cloud provider without the owner's choice; gating on provider name in shared code; scroll-follow fighting the owner's own scrolling.
- waitsFor: NM-D1, NM-S1, BG-DL (settings-registry.ts), NM-H1 (not started; entries), NM-I1, BG-DD (revision 1: the "no mic button, no read-aloud control" composer test decision, restored); after PCO-16 in the PCO chain; PRC-4.

### PCO-18: Local speech model families and local neural voices (design first)

Kind fix, size L, placed late (waits PCO-15, PCO-16, PCO-17, PCO-21). Main session judgement 4.
Rows: composer-chat-55 (extra local speech model families: Parakeet, Canary, Cohere Transcribe, Qwen3-ASR) and composer-chat-58 (local neural voices: Kokoro, Qwen3-TTS, Piper, and the word-timing model).
Step 1 (a short design note in this section, written before any code): check whether the existing local runtime can host them. Read `server/plugins/local/runtime.ts` and `server/plugins/retrieval/llama.ts` (model download, lifecycle, idle unload, GPU/CPU choice). If a runtime that runs these models can sit behind the same lifecycle, build on it. If it cannot, stop, write what is missing and report to the main session; do not add a new native runtime on your own.
Step 2 (only after step 1 passes): a model list as data (id, family, size, licence, languages), a download only when the owner turns a model on, listing in the dictation destination (PCO-16) and the read-aloud voice list (PCO-17), and idle unload.
Rules: no signing, entitlement or packaging step; nothing downloads on its own; model agnostic; labelled as an optional download; off by default.
Files: server plugins/local/runtime.ts, plugins/retrieval/llama.ts, plugins/transcription/whisper.ts and index.ts, plugins/voice/speech.ts, R/plugins/voice/SettingsVoice.tsx, plus new files named for the package.
Tests: the model list is data-checked; a turned-off model is never downloaded (fake downloader); idle unload frees the model; the destination falls back to the previous one when a model is missing.
Blocking in review: a download without an owner action; a new binary shipped in the app bundle; a family hard-coded in the picker instead of the data list.

### PCO-19: Dictation microphones: ranked list, Test microphone, Test model

Kind fix, size M. Rows: settings-misc-48 (the microphone half; PCO-14 owns the shortcut-mode half). From the removed PRS-12.
Build: ranked microphone list with priority order (MicrophoneList.tsx, lib/micOrder.ts), Test microphone with a level meter and Test model with a fixed phrase through the chosen destination (MicrophoneTest.tsx), shown on the Voice settings page.
Files: R/plugins/voice/MicrophoneList.tsx, MicrophoneTest.tsx, R/lib/micOrder.ts, R/plugins/voice/SettingsVoice.tsx, D/main/dictationPlugin.ts, new test files micOrder and the package test.
Tests: ranking and fallback to the next microphone when one disappears; Test model calls the chosen destination once and never a cloud one unless it is selected.
waitsFor: NM-I1, PCO-15.

### PCO-20: Raw audio messages gated on model capability

Revision 1 (review gp-co item 11): re-scoped to Bot chat only and made design-first, size L. Rows: composer-chat-57, settings-misc-52. Split from PCO-16.
Confirmed at bf76608f6: no provider wire builds an audio part (a search of S/providers and the loop finds only text and image parts: openai.ts:33 `input_image`, fireworks.ts:36 `image_url`); `ModelCaps` (S/providers/caps.ts:8-30) has no audio field; coding sessions run through CLI engines that take no audio part.
Step 1 (design note in this section before any code): which Bot-chat wires in S/providers (wire.ts, openai.ts, fireworks.ts, cliclient.ts) can carry an audio part. Build only for wires that can; the others keep dictation. If none can, stop and report to the main session.
Revision 2 (review gp-co N5): the attachment-to-block step is in two places that the first list missed. Images reach the Bot wire as Anthropic-format blocks built in the core file S/loop.ts (:1338 and :2168) and in `S/plugins/files/attach.ts:126` (kind image becomes an `image` block); `S/providers/wire.ts:91-95` parses blocks into Parts and openai.ts:37 and fireworks.ts:36 render them; uploads.ts stores audio as kind `other` today. An audio part therefore needs (1) a block type, (2) the attachment-to-block mapping in `S/plugins/files/attach.ts` (now in the files), (3) the wire parse in wire.ts. Rule F5: loop.ts is a core file, so the block type enters through ONE generic hook in loop.ts (a registry of attachment-to-block builders, behaviour unchanged for images) in its own first commit, and the audio builder lives outside it (files/attach.ts or a new S/providers/audioBlock.ts). Step 1's design note must say, before any code, whether a path exists that needs no loop.ts edit at all (for example the existing `claimImages`-style claim path in files/attach.ts feeding the block list); if one exists it is taken and loop.ts is not touched. loop.ts is listed in the files, so the wave tool gates PCO-20 on any in-flight package that holds it.
Step 2: a new protocol file P/audioPart.ts (part type plus one export line in index.ts), request builders in the wires that accept audio, an `audioInput` capability flag in caps.ts (data, never a model name) with per-model byte limits from the same data, the Bot composer sending a recording as an audio part with the typed text, a transcript entry with playback (R/components/entries/EntryView.tsx), and the Settings > Voice > Raw audio switch (off by default; registry row plus SettingsVoice.tsx row). Coding tabs fall back to dictation and say so; the coding composer is NOT edited (composerParts/attach.ts and CC/attach.ts are dropped).
Files: new P/audioPart.ts, S/providers/wire.ts, S/providers/openai.ts, S/providers/fireworks.ts, S/providers/caps.ts, S/plugins/files/attach.ts, S/loop.ts (one generic hook, own commit, only if step 1 finds no path without it), R/components/Composer.tsx, R/components/entries/EntryView.tsx, R/plugins/voice/SettingsVoice.tsx, P/settings-registry.ts (soft), new P/settingsKeys/pco-20.ts and S/settingsKeys/pco-20.ts, new tests.
Tests: audio-capable model gets the audio part; a model without the flag gets dictated text and a notice; a byte limit refuses an oversized clip; playback entry renders; the switch is off by default; the coding composer shows no raw audio control.
Blocking in review: a per-model name check; sending audio to a paid model without the owner turning the setting on; a recording sent anywhere before the owner turns it on.
waitsFor: PCO-16, PRC-4 (PRC-1 is no longer needed: the coding composer is not edited).

### PCO-21: Read aloud text and navigation

Kind fix, size M. Merges PBS-6 and the text items of PCO-17.
Drift keys: mobile:2f5ad6d58b, shared:75a0add4f1 88d03ce99a, web-a:1328ce0d33.
Build: what the speaker says (file paths spoken as names, code-host links spoken as the page they name, hard line breaks as pauses; iOS `Talk.swift` follows the same rules), plus click-to-read, Read from here, paragraph highlight, math to words (`voice/mathspeech.ts`, new) and skipping code blocks. One shared text pipeline in `lib/readAloudText.ts`.
Files: R/lib/readAloud.ts, R/lib/readAloudText.ts, R/plugins/voice/ReadAloudBar.tsx, R/components/entries/reactions.tsx, S/plugins/voice/mathspeech.ts, ios/BoathouseKit/Sources/BoathouseKit/Talk.swift.
Tests: readAloudText.test.ts and readAloudSpeak.test.ts cases from the old PBS-6 section plus a math sample and a code block skip.
waitsFor: NM-H1, PCO-17.

### PCO-22: Coding-tab banner stack with usage-limit recovery, suggested next prompt setting and keyboard accept

Split from PCO-5. Kind fix, size M. Row composer-chat-52. Drift keys: mobile:202d1247e8,c5a0f723eb; providers-forge:18a09fd550.
Build: items 3 and 4 of the old PCO-5 section above (banner stack with usage-limit recovery in both composers; global suggest-next-prompt setting, Tab or Space accepts the chip in an empty box, U+3000 counts as Space, suggestions only for human prompts, an idle session restarts when the option changes). Modules `composerParts/banners.ts` and `suggest.ts`.
Files: R/plugins/claude-code/tab/CcParts.tsx, R/components/ComposerBanners.tsx, R/lib/composerBanners.ts, R/components/CcStartOptions.tsx, CC/ccopts.ts, P/settings-registry.ts (new row next to related rows), new P/settingsKeys/pco-22.ts and S/settingsKeys/pco-22.ts (rule 10; revision 3: S/settings.ts struck), R/components/Composer.tsx, composerParts/banners.ts, suggest.ts.
Tests: from the old PCO-5 list (banner stack order and dismissal, Resume now, Space and U+3000 accept, no suggestion for agent-sent prompts, registry has suggest-next-prompt).
Blocking review: Tab accepting a suggestion while an approval card is pending.
waitsFor: PRC-1, NM-H2, TAB-7.

### PCO-23: Typed reply declines a pending approval; agent-raised move-thread card

Split from PCO-4. Kind fix, size M. Rows composer-chat-24 (typed-reply half), composer-chat-27 (move-thread card half).
Build: items 3 and 4 of the old PCO-4 section above (typing in the composer while an approval is pending declines it with that text as feedback, subagent approvals surface in the parent thread; the `request_move_thread` plugin tool and its card answered with the existing ContinueDialog; one optional `note` on the existing resolve call in its own commit if needed, no feature code in http.ts).
Files: R/components/entries/ApprovalCardView.tsx, tab/ElicitCard.tsx, tab/Handoff.tsx, CC/routes.sessions.ts, CC/prompts.ts, new CC/movethread.ts, composerParts/send.ts.
Tests: from the old PCO-4 list (typing while an approval waits declines with the typed words; request_move_thread shows a card and Move opens ContinueDialog).
Blocking review: an approval resolved by a stray key or by anything but the owner; the typed reply declining twice; the move-thread tool callable under Skip without a card.
waitsFor: PRC-1, NM-H3, NM-F3.

### PCO-24: Dictation in PR comment, image annotation and browser annotation boxes

Revision 1 (review gp-co item 9): split from PCO-14. Kind fix, size S. Row composer-chat-54 (the annotation-host half; PCO-14 builds the modes and the coding review-comment box).
Build: the mic button (DictateButton with a `dictate-insert` target id, as PCO-14 wires it) in the PR comment box (PrDetail.tsx), the image annotator note field (ImageAnnotator.tsx) and the browser annotation box (PickOverlay.tsx). Each host passes its own target id; transcript text never goes to logs or status.
Files: R/plugins/pulls/PrDetail.tsx, R/components/ImageAnnotator.tsx, R/components/PickOverlay.tsx, R/components/DictateButton.tsx (small), tests beside each in D/test.
Tests (fail at bf76608f6): "the PR comment box shows a mic and inserts the transcript at the caret"; "the annotation note field accepts dictation"; "a recording started in one box never inserts into another".
Blocking review: transcript text in logs; insertion into the wrong box.
waitsFor: PCO-14.

### PCO-T1: Tests for the untested transcript, media and card behaviours

- kind: test; size: M
- Rows: composer-chat-07, composer-chat-08, composer-chat-12, composer-chat-13, composer-chat-14, composer-chat-19 (open-at-last-message half only), composer-chat-25, composer-chat-32, composer-chat-44, composer-chat-47.
- Drift keys: none.
- Files: R/components/Markdown.tsx, R/components/MermaidBlock.tsx, R/components/ImageViewer.tsx, R/components/entries/EntryView.tsx, R/plugins/claude-code/tab/QuestionCard.tsx, R/components/ImageAnnotator.tsx, R/components/NewTabCoding.tsx, R/plugins/claude-code/tab/CcParts.tsx, R/lib/scrollKeep.ts, and new D/test files: codeBlock.test.tsx, mermaid.test.tsx, imageViewer.test.tsx, messageActions.test.tsx, questionCard.test.tsx, imageAnnotator.test.tsx, newTabCoding.test.tsx, suggestionChip.test.tsx, openAtLast.test.tsx.
- Tests to write, one per row, each checking the behaviour the row names:
  - 07: wrap toggle flips the class; Run appears only for shell fences and only with RunCtx; Run passes the code.
  - 08: a failed render shows an error and Retry redraws; Open larger opens the modal.
  - 12: zoom, pan, previous and next, video playback controls.
  - 13: hover footer Copy, Bot chat toolbar Copy, "(empty response)".
  - 14: Show more fold, Copy prompt, sender labels, Steer labels.
  - 19: opening a long thread lands on the last message; the red test "scroll: positions are saved by tree path and put back, even when content arrives late" stays with BG-DL.
  - 25: Previous and Next, number keys, collapse on the question card.
  - 32: draw, arrow and text tools with colours produce an annotated image.
  - 44: send variants start in the background, extras, fan-out group (fake engines).
  - 47: SuggestionChip shows, hides and accepts.
- Where a test shows the behaviour is incomplete (the notes suggest video playback and the fan-out group), this package builds the missing part and says so in its PR.
- Blocking review items: tests that only re-assert helper maths; a snapshot instead of a behaviour check; a test that needs a real engine or the owner's sign-in.
- waitsFor: NM-S1 (Markdown.tsx, ImageAnnotator.tsx), BG-DD (Markdown.tsx, EntryView.tsx, ImageAnnotator.tsx), TAB-1 (NewTabCoding.tsx), BG-DL (owns the red scroll test), NM-H1, NM-J1 and NM-F1 (not started).

---

## Not applicable, with reasons

- composer-chat-30: per-file and count caps (100 files, images 10 MiB each and 80 MiB total, other files 50 MiB each and 2 GiB local): Tabs removed caps on purpose (R/lib/uploads.ts header "no count or size limits"; uploads.test.ts "25 files of any size are accepted"). The same applies to the over-limit "insert local path in Full access" fallback. Main-session call, revision 1 (DECISIONS item 9): not applicable, no package. Evidence at bf76608f6: packages/desktop/src/renderer/src/lib/uploads.ts:3 says "There are no count or size limits: files go to the server as-is." With no limit there is nothing to go over. The resize-images toggle of the row is already fixed (lib/image.ts).
- composer-chat-27: agent feedback report card ("Send this report to the T3 team?"): Tabs has no feedback or telemetry endpoint to send it to.
- composer-chat-55: extra local speech model families run through a native GGUF audio runtime (Parakeet, Canary, Cohere Transcribe, Qwen3-ASR and others): Tabs has the whisper family and Apple Speech only and no audio-cpp runtime; building one is a separate subsystem. Flagged for the main session, because the owner asked to match T3 fully.
- composer-chat-58: local neural TTS models (Kokoro, Qwen3-TTS, Piper) and the word-timing model download: Tabs has no local TTS runtime; system voices and the cloud providers in PCO-17 cover the behaviour. Flagged for the main session for the same reason.
- composer-chat-61: hosted prompt-link landing page ("open in app, browser or download"): Tabs has no hosted website; publishing one is an outward-facing owner action (DECISIONS D2 treats public hosting the same way). The boathouse:// link opens the app directly.
- composer-chat-57: Antigravity 20 MiB and ACP agents 10 MiB WAV limits, and the "Codex over a ChatGPT sharing connection falls back to dictation" case: Tabs has no such connection type; the per-model byte limits and the fallback live in the generic capability data of PCO-16.
- web-b:35614a3276 (an edited paste is kept next to a file restored after reload): Tabs has no repeat-paste dedupe (no hit in components/Composer.tsx or usePastedSecrets.tsx), so the bug cannot occur. PCO-6's draft restore must not add one.
- server-b:8b5ff313ad, 86cd0d47f9, 10f21c43a8, 987b235c0f: faster CRF and BPE decode: Tabs has no CRF or BPE tokenizer code (no hit in packages or ios); the clock-time cleanup half is built in PCO-15.

## Already fixed at bf76608f6

- composer-chat-01: HTML, MCP-app and worktree-setup rows: R/plugins/claude-code/tab/Transcript.tsx:142 (McpAppCard), tab/model.ts:85-86.
- composer-chat-21: usage-limit row with Resume now and failed-send Retry: tab/model.ts:82, turnRail.test.ts; the "Started by session" child-side "Created thread" row: tab/model.ts:86.
- composer-chat-24: card with Allow for this chat and always allow: R/components/entries/ApprovalCardView.tsx:210 area; Esc denies (:401).
- composer-chat-27: MCP sign-in notice: tab/ElicitCard.tsx:33; request_secret card: S/plugins/claude-code/secrettool.ts:14; link-machine card: R/plugins/core/widgets.tsx:170; worktree setup card: tab/model.ts:86.
- composer-chat-29: Bot-chat half (send shortcut, 120k cap, large paste): R/components/Composer.tsx:695,702,712.
- composer-chat-30: image resize toggle: R/lib/image.ts `prepareImage(file, resize = true)`.
- composer-chat-31: Bot-chat folder drop and Attach > Folder: R/components/Composer.tsx:407,502.
- composer-chat-38: /side with /btw alias in coding tabs: P/codeCommands.ts:54,81; tab/Composer.tsx `run` action 'side'.
- composer-chat-45: effort keys: R/components/ComposerModel.tsx:194; fast mode and narrow "More composer controls" menu: tab/Composer.tsx:153-319.
- composer-chat-46: Bot-chat recall: R/components/Composer.tsx:161.
- composer-chat-53: Bot-chat redirect: R/components/Composer.tsx:423.
- composer-chat-56: language, streaming, GPU or CPU and idle unload: P/settings-registry.ts:119-124.
- composer-chat-63: window-title status prefix: R/App.tsx:94; Bot-chat announcer: R/components/Chat.tsx:501.
- composer-chat-34: pasted and quoted chips, Undo of a removed chip: R/plugins/claude-code/tab/reviewComments.ts:3,8, tab/Composer.tsx (pastedReview, undoReview imports at :30).

## Owner QA (rows with final status NEEDS_REAL_ACCOUNT in this area)

- composer-chat-60 (MCP Apps inline: McpAppCard in Transcript.tsx:142, ViewTab.tsx, appTab.ts, the Codex MCP bridge): needs a real MCP server that serves an app, and a signed-in engine.
- Added by this design, because the built behaviour needs an account or a real device: PCO-16 and PCO-17 cloud destinations (Grok, OpenRouter, ElevenLabs; labelled "unverified"), raw audio on a real audio-capable model, VoiceOver reading the coding-tab announcer (composer-chat-63), and a real microphone for dictation modes (composer-chat-54).
