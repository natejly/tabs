# ui-coding-stage audit (wt-graph @ fcaede318)

Paths are relative to the Tabs checkout. Read-only static audit; nothing was run.

## Findings

- ui-coding-stage-01 (high, bug) packages/desktop/src/renderer/src/plugins/claude-code/CodeDiff.tsx:150,260. Diff and Turn lists never refresh. View uses usePoll(load, null, k) and k only changes on commit. CodeDiff does not listen to code:update or session props. Fix: key View and the checkpoints poll on session.turns/state/updatedAt (ViewTab already re-reads the session on code:update), keep scroll and collapsed state.
- ui-coding-stage-02 (medium, bug) server git.ts:176-190 and desktop diffModel.ts:10. Patches are sliced to 200 KB mid-line with no flag; client shows only 2,000 lines. +/- counts under-report beyond 200 KB; a minified-line file shows no note; no way to see the rest. Fix: add `cut` to CodeDiffFile, show "Diff cut, open in editor", fetch a single file on demand.
- ui-coding-stage-03 (medium, bug) CommitSheet.tsx:41 + gitCommands.ts:22-31. Sheet shows N files from gitDraft but gitCommit re-reads the view and commits that fresh list, with seen = the same fresh list (guard vacuous). Files the agent writes while the sheet is open go into the commit unseen. No per-file list or selection. Fix: pass the draft's paths/seen, list files with checkboxes.
- ui-coding-stage-04 (medium, bug, plausible) components/Stage.tsx:242 vs plugins/claude-code/tab/CodeSessionTab.tsx:197. Stage's window Esc handler (registered first) un-splits when the current tab is in a split and the target is not a dialog; Esc-interrupts-turn in the coding tab (registered later, checks defaultPrevented) then never runs. Diff/Files beside a session is the main coding layout. e2e fix-coding-esc-anywhere.spec.ts has no split case. Fix: Stage handler skips when target is inside .ct or the front tab is a running code session.
- ui-coding-stage-05 (medium, perf) CodeSessionTab.tsx:219,282,287,300-304,317; Transcript.tsx:50-78; PlainMarkdown.tsx. Server sends partial frames every 80 ms (runner.ts:472). Each frame re-renders CodeSessionTab, which recomputes buildRows, todosOf, runningAgents, reportedModels and two Set/filter passes over all events, and re-renders every Rows item (up to 300) re-parsing every ReactMarkdown block. Fix: memoize derived values on events, React.memo Rows/PlainMarkdown, isolate partial in its own component with its own state.
- ui-coding-stage-06 (medium, perf+reliability) lib/codingSessions.ts:28-45. Per-Bot 4 s timer is never cleared on unmount, each tick GETs the full /api/claude-code/sessions list and filters client-side; N visited Bots poll forever. A failed GET is swallowed to [] and clears the Coding list and the active count. Fix: ref-count timers, keep previous list on error, scope the request.
- ui-coding-stage-07 (medium, reliability) context.tsx:240 and Stage.tsx:195. api.crews().catch(() => null) leaves crews empty on a transient failure; Stage's keep effect then closes every crew-owned tab (known = agents only), persisted, bypassing dirty confirm. Fix: skip keep until crews loaded successfully.
- ui-coding-stage-08 (low, bug) CodeSessionTab.tsx:245-259. A stream gap while a GET pull is running sets force but the effect returns on pulling.current; no retrigger when the pull ends. Rows missed until the 30 s safety tick. Fix: re-run after finally when force.current is set.
- ui-coding-stage-09 (low-medium, bug) plugins/claude-code/tab/Files.tsx:38-91. Edit draft lives only in component state; reload or quit drops it with no beforeunload guard (dirty is stripped on save, stage.ts saveState). Fix: beforeunload guard or persist draft by path.
- ui-coding-stage-10 (low, reliability, plausible) CodeSessionTab.tsx:318-329 + tab/api.ts:32. Send has no idempotency key; the 30 s default timeout (lib/net.ts:18) on a slow wake shows "Not sent... Retry" though the server accepted it; Retry duplicates. Fix: client message id deduped server-side.
- ui-coding-stage-11 (low, bug) components/CodeTab.tsx:36 with plugins/coding/TermView.tsx ws.onclose. After the WS drops, Take over sends one fire-and-forget POST per keystroke chunk; parallel requests can reorder input. Fix: serialize through a promise chain.
- ui-coding-stage-12 (medium, perf) CodeDiff.tsx:107-143. Every changed file is parsed up front; up to 3 files open by default, Expand all renders up to 2,000 DOM lines per file with per-line tokenising. T3 loads 4 patches first and the rest on demand (useReviewFilePatches). Fix: render closed files' bodies lazily, window long bodies.
- ui-coding-stage-13 (low-medium, missing_capability) CodeDiff.tsx. No copy patch/path, no open file in editor, no wrap toggle, no ignore-whitespace, no way to send a line comment back to the agent (T3: DiffCommentAnnotation, ignoreWhitespace, useCodeViewScrollRestore, useHideTestFiles). Fix order: open in editor + copy first.
- ui-coding-stage-14 (low, ux) status.ts:11 + server runner.ts:1054. Limit wait shows only "Resumes at HH:MM" with no day; a weekly limit reads as today. Fix: carry date when not today.
- ui-coding-stage-15 (low, ux) Transcript.tsx:64 capped(b.text) cuts assistant text at 20,000 chars with a note and no Show more, unlike owner messages (Clipped). Fix: reuse Clipped.

## Checked and sound
- Stream ingest/dedupe/gap logic (liveEvents.ts ingest, backoff, stall timer) and keep-alive of events across tab switches.
- Stage reducer: close/focus fallback, split collapse, sanitizeState on restore, persistence key migration.
- Plan card (hash of full plan on Accept, cut plans cannot be accepted unedited), question card, inline approval single-answer id.
- PlainMarkdown hostile-content handling, bidi marks (visible()).
- Tool output: server tails at 2 KB so the client 8 KB cap never hides the tail.
- Settings registry is test-pinned (every id renders once); Esc and nav handling.
- Files save uses a version check so a concurrent agent write is refused.

## Not covered
Stage.tsx lines 260-499 (pane rendering, drag/drop wiring), StagePanels, SessionSwitcher, Handoff, ContextBar, Details panel, timeline.ts/WorkRows internals, New tab page beyond start(), most Settings pages, iOS, e2e pass/fail status, #1513/#1518/#1519 diffs.
