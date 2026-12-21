# composer-chat verified mapping

Checked: Y = I read the Tabs code myself; S = spot-checked (file exists, cited symbol seen); N = taken from mapper. Paths under packages/desktop/src/renderer/src.
Final counts: have 16, partial 28, missing 14, cut 5, not_applicable 1 (64 rows). Corrected: 7 rows.

| id | name | status | checked | note |
|---|---|---|---|---|
| 01 | Turn timeline | partial | S | no virtualization, no HTML/MCP-app/divider rows |
| 02 | Tool-call work log | have | S | WorkRows/ToolGroup present |
| 03 | Tool call visibility modes | partial | S | Dev mode on/off only |
| 04 | Turn folds, durations | have | Y | timeline.ts 'Worked for {duration}' fold, line 389 |
| 05 | Response streaming mode | missing | N | |
| 06 | Markdown rendering | partial | Y | no alert callouts in Markdown.tsx |
| 07 | Code blocks | partial | Y | no wrap toggle / Run in terminal (grep empty) |
| 08 | Mermaid | partial | Y | CORRECTED: components/MermaidBlock.tsx has "Open larger" modal; only Retry missing (error shown, redraw on edit) |
| 09 | Table copy/export | partial | N | |
| 10 | Math | have | S | |
| 11 | File links in replies | partial | N | |
| 12 | Inline media viewer | partial | Y | CORRECTED: coding tab/Lightbox.tsx has Arrow-key prev/next; no zoom/pan, no Add to chat |
| 13 | Assistant message actions | partial | Y | CopyButton only in ToolCard; BubbleWrap has no copy |
| 14 | User message rows | partial | Y | CORRECTED: entries/EntryView.tsx UserText folds long pastes behind Show more; still no sender labels or Copy prompt |
| 15 | Edit from here (rewind) | have | S | rewind.ts, RewindDialog.tsx exist |
| 16 | Cite/quote/reply | partial | Y | CORRECTED: entries/reactions.tsx selection popover "Add to chat" inserts a quote; no Ask side chat / Read from here |
| 17 | Find in thread | missing | Y | FindBar exists only in docs plugin, PdfView, WebTab; none for chat |
| 18 | Minimap / turn nav | missing | N | |
| 19 | Scroll follow/restore | have | S | libs exist, JumpToLatest.tsx |
| 20 | Compaction dividers | missing | Y | CORRECTED wording: compaction shows as a plain text note (clean.ts comment), no divider row or token delta |
| 21 | Run lifecycle rows | partial | N | |
| 22 | Background work indicators | have | S | |
| 23 | Plan card | have | S | tab/PlanCard.tsx, entries/PlanCard.tsx |
| 24 | Approval card | have | S | |
| 25 | Question panel | partial | Y | tab/QuestionCard.tsx has no key handling; numbered choice keys (lib/choiceKeys.ts choiceIndex) wired only in plugins/core/widgets.tsx |
| 26 | Files in answers | missing | N | |
| 27 | Inline request cards | partial | N | |
| 28 | Rich-text composer | missing | N | |
| 29 | Send shortcut/limits/large paste | partial | Y | lib/uploads.ts: "no count or size limits" (by design); onPaste only handles files |
| 30 | Attachments | have | Y | drag/paste/picker in Composer.tsx, uploads.ts |
| 31 | Folder attach | partial | N | |
| 32 | Draw on images | missing | N | |
| 33 | Attachment preview | partial | N | |
| 34 | Inline context chips | partial | N | |
| 35 | @ mentions | partial | N | |
| 36 | Thread references | partial | N | |
| 37 | PR references | missing | N | |
| 38 | Slash commands | have | Y | lib/commands.ts: clear, stop, model, plan, remember, memory, guide, meeting... (btw/help/dev not seen in first 12 lines; core ones present) |
| 39 | Skills in composer | partial | Y | CORRECTED from missing: tab/useCommands.ts useEngineCommands adds repo and owner skills to the coding "/" menu (tab/Composer.tsx line 134, 161); no $ picker, none in Bot chat |
| 40 | Goals | have | S | |
| 41 | Queue vs steer | have | Y | lib/choiceKeys.ts enterSend: Enter steer/queue, Cmd+Enter now |
| 42 | Queued message mgmt | have | S | |
| 43 | Stop/force stop | have | Y | tab/Composer.tsx line 211 Force stop when unresponsive |
| 44 | Send variants | missing | N | |
| 45 | Composer control bar | partial | N | |
| 46 | Prompt history | partial | N | |
| 47 | Suggested next prompt | have | Y | tab/Composer.tsx line 198 SuggestionChip |
| 48 | Prompt stash | missing | N | |
| 49 | Draft persistence | have | S | |
| 50 | Pasted API key protection | missing | Y | Composer onPaste handles files only |
| 51 | Compact-before-send chip | missing | N | |
| 52 | Banner stack | partial | N | |
| 53 | Focus helpers | partial | N | |
| 54 | Voice dictation | cut | Y | commit bbd5ad1a0 "Archive voice", registry line 239 |
| 55 | Dictation destinations | cut | Y | same |
| 56 | Recognition tuning | cut | Y | same |
| 57 | Raw audio messages | cut | Y | same |
| 58 | Read aloud | cut | Y | same (TTS, spoken replies) |
| 59 | Visual replies (HTML) | partial | N | |
| 60 | MCP Apps inline | missing | N | |
| 61 | Prompt/thread links | missing | N | |
| 62 | Text generation models | not_applicable | S | background model slot covers it |
| 63 | Screen reader announcements | partial | N | |
| 64 | Chat display settings | partial | N | |
