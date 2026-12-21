# T3 composer + thread view vs Tabs (audit 2026-12-19)
Surfaces: coding tab = packages/desktop/src/renderer/src/plugins/claude-code/tab/*; Bot chat = renderer/src/components/{Chat,Composer,Markdown}.tsx + components/entries/*.
Searches: ThreadFind/chat.find/minimap/previousTurn/stash/prompt link/readAloud/dictat/html_render/mcp-app/annotat/toolCallVisibility/sendShortcut/'#' PR trigger/Superseded/Show full message. Voice was cut by commit bbd5ad1a0 (archive/voice-2026-11-26; settings-registry.ts line 239).

| id | status | note |
|---|---|---|
| 01 timeline | partial | tab/timeline.ts buildRows typed rows; Transcript.tsx windows 300 rows, not virtualized; no HTML/MCP-app rows |
| 02 work log | have | WorkRows.tsx + timeline.ts: tone groups, status, exit, read ranges, +/- inline diff, ToolThumbs/MediaRow images |
| 03 visibility modes | partial | only Dev mode on/off (lib/visibility.ts); no hide-successful/zen |
| 04 folds/durations | have | timeline.ts "Worked for", WorkRows Thinking/Thought, live row |
| 05 streaming mode | missing | no setting |
| 06 markdown | partial | Markdown.tsx: GFM, footnotes, details, lazy KaTeX; no alerts/RTL/thread chips |
| 07 code blocks | partial | Markdown.tsx copy + highlight + Save; no wrap toggle, no run in terminal |
| 08 mermaid | partial | MermaidBlock.tsx source toggle; no expand/retry |
| 09 table copy | partial | tableCsv + Save table only |
| 10 math | have | Markdown.tsx loadMath (remark-math, rehype-katex), lib/mathBlocks.ts; always on |
| 11 file links | partial | useChatLinks.ts/QuickLook open in Stage; no line reveal or link menu verified |
| 12 media viewer | partial | tab/Lightbox.tsx, MediaRow.tsx; no zoom/pan/prev-next/video verified |
| 13 message actions | partial | reply-to, per-message time tooltip (msgTime.ts), fork via Handoff.tsx; no hover Copy message |
| 14 user rows | partial | queued/steer states, chips; no "Show full message" fold, no sender labels |
| 15 edit from here | have | tab/rewind.ts, RewindDialog.tsx, e2e feat-cc-rewind |
| 16 cite/quote | partial | Composer.tsx quote-insert "> " of reply; no chips/comments |
| 17 find in thread | missing | lib/find.ts is doc find only |
| 18 minimap | missing | |
| 19 scroll follow | have | followScroll.ts, JumpToLatest.tsx, scrollKeep.ts, "Show N earlier" |
| 20 compaction dividers | missing | claude.ts has Compact now/auto-compact menu, no divider rows |
| 21 run lifecycle rows | partial | usage-limit wait, failed-send Retry, forked/continued links, subagent cards; no interrupted-Retry row |
| 22 background work | have | AgentsRunning.tsx, Tasks.tsx, subagentModel.ts |
| 23 plan card | have | tab/PlanCard.tsx collapse/expand; no download/save menu |
| 24 approval card | have | ApprovalCard(View).tsx, tab/keys.ts approve/deny |
| 25 question panel | partial | QuestionCard.tsx; no number keys/step-by-step/auto-advance |
| 26 question files | missing | |
| 27 request cards | partial | ElicitCard, Handoff cards, ctxpanel/request.ts; no secret-request or feedback card |
| 28 rich composer | missing | plain textarea (ComposerShell) |
| 29 send shortcut | partial | Enter/Shift+Enter, mod+Enter send now; no setting, cap or large-paste file |
| 30 attachments | have | Composer.tsx + lib/uploads.ts checkUpload, lib/image.ts prepareImage; tab/ComposerExtras.tsx useAttach |
| 31 folder attach | partial | library folder drag (lib/filetree.ts); no OS folder-path insert |
| 32 draw on images | missing | |
| 33 attachment preview | partial | QuickLook/Viewer; no ZIP/unlock |
| 34 context chips | partial | PageChip, mention chips, coding refs |
| 35 @ mentions | partial | Bots/crew/@everyone; coding files + sessions; no models/projects/machines |
| 36 thread refs | partial | coding @session mentions only |
| 37 PR refs | missing | |
| 38 slash commands | have | lib/commands.ts (+ tab/useCommands.ts) fuzzy menu, /clear /stop /model /btw /plan |
| 39 skills in composer | missing | lib/skillText.ts only renders skill cards |
| 40 goals | have | tab/GoalSection.tsx, Composer parseGoal |
| 41 queue/steer | have | tab/Composer.tsx, lib/outbox.ts |
| 42 queued mgmt | have | lib/queuedEdit.ts, onSendQueued, e2e fix-queued-edit-remove |
| 43 stop/force stop | have | tab/Composer.tsx Esc, Stop->Force stop |
| 44 send variants | missing | |
| 45 control bar | partial | ComposerModel/Mode, permission chip, ModelChip, ContextDial; no effort/fast/shortcuts |
| 46 history recall | partial | ArrowUp edits last message only |
| 47 suggested prompt | have | tab/CcParts.tsx SuggestionChip |
| 48 prompt stash | missing | |
| 49 draft persistence | have | lib/composerDrafts.ts, tab/draftKey.ts |
| 50 key paste | missing | |
| 51 compact chip | missing | |
| 52 banner stack | partial | Banner, HaltedBanner, limit/offline banners; no stack |
| 53 focus helpers | partial | not verified beyond focus on open |
| 54-57 voice | cut | bbd5ad1a0 |
| 58 read aloud | cut | bbd5ad1a0 |
| 59 HTML renders | partial | canvas CanvasCard + Preview sandbox iframes + genui; no html_preview check tool |
| 60 MCP apps | missing | |
| 61 prompt links | missing | |
| 62 text generation | not_applicable | Tabs has background-model slot |
| 63 screen reader | partial | aria-live in Chat.tsx |
| 64 display settings | partial | appearance.ts; no width/timestamp format |
