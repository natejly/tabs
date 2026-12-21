# Tabs design screenshots

Captured by `packages/desktop/e2e/pr/design-shots.spec.ts` (worktree wt-design-shots, origin/build). Projects: small-light, small-dark, large-light, large-dark (small = 900x600, large = 1600x1000). Files are `<project>/<id>.png` next to this file. Re-run with the same spec into another DESIGN_SHOTS_DIR for before/after.

146 surfaces captured, 3 unreachable in every project, 0 captured in only some projects.

## chat-cards

| id | what it shows | how it was reached | files |
|---|---|---|---|
| chat-states-message-user | Chat states gallery: User message | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-message-user.png`) |
| chat-states-message-assistant | Chat states gallery: Assistant message | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-message-assistant.png`) |
| chat-states-message-assistant-long | Chat states gallery: Assistant message, long Markdown with code and table | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-message-assistant-long.png`) |
| chat-states-message-assistant-streaming | Chat states gallery: Assistant message, streaming (caret on) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-message-assistant-streaming.png`) |
| chat-states-thinking-streaming | Chat states gallery: Thinking, streaming | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-thinking-streaming.png`) |
| chat-states-thinking-done | Chat states gallery: Thinking, done | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-thinking-done.png`) |
| chat-states-tool-group-running | Chat states gallery: Tool group, running | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-group-running.png`) |
| chat-states-tool-group-done | Chat states gallery: Tool group, all done | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-group-done.png`) |
| chat-states-tool-group-failed | Chat states gallery: Tool group, one failed | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-group-failed.png`) |
| chat-states-tool-card-long-command | Chat states gallery: Single tool card, long command | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-card-long-command.png`) |
| chat-states-tool-group-failed-many | Chat states gallery: Tool group, two failed | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-group-failed-many.png`) |
| chat-states-tool-group-red-bot | Chat states gallery: Red Bot: done group, then a failed group (the dots differ) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-tool-group-red-bot.png`) |
| chat-states-approval-pending | Chat states gallery: Approval, pending | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-pending.png`) |
| chat-states-approval-approved | Chat states gallery: Approval, approved | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-approved.png`) |
| chat-states-approval-denied | Chat states gallery: Approval, denied | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-denied.png`) |
| chat-states-approval-expired | Chat states gallery: Approval, expired | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-expired.png`) |
| chat-states-approval-browser-named | Chat states gallery: Approval, approved browser click (server form) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-browser-named.png`) |
| chat-states-approval-browser-legacy | Chat states gallery: Approval, approved browser click (saved row with a ref) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-browser-legacy.png`) |
| chat-states-approval-browser-legacy-chrome | Chat states gallery: Approval, approved Chrome click (saved row with a bare number ref) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-browser-legacy-chrome.png`) |
| chat-states-approval-placeholder | Chat states gallery: Approval, placeholder while the card loads | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-placeholder.png`) |
| chat-states-approval-placeholder-resolved | Chat states gallery: Approval, placeholder (resolved one-liner) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-placeholder-resolved.png`) |
| chat-states-approval-browser | Chat states gallery: Approval, browser step | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-approval-browser.png`) |
| chat-states-plan-record | Chat states gallery: Plan card in the transcript | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-plan-record.png`) |
| chat-states-dock-collapsed | Chat states gallery: Todo dock, collapsed | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-collapsed.png`) |
| chat-states-dock-expanded | Chat states gallery: Todo dock, expanded | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-expanded.png`) |
| chat-states-dock-running | Chat states gallery: Todo dock, running (first step) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-running.png`) |
| chat-states-dock-done | Chat states gallery: Todo dock, done (shows for 4 seconds) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-done.png`) |
| chat-states-dock-needs-you | Chat states gallery: Todo dock, needs you | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-needs-you.png`) |
| chat-states-dock-stopped | Chat states gallery: Todo dock, stopped | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-dock-stopped.png`) |
| chat-states-status-thinking | Chat states gallery: Bot status, thinking | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-thinking.png`) |
| chat-states-status-working | Chat states gallery: Bot status, working (shimmer) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-working.png`) |
| chat-states-status-typing | Chat states gallery: Bot status, typing | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-typing.png`) |
| chat-states-status-presence | Chat states gallery: Bot presence (Dev mode), working | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-presence.png`) |
| chat-states-status-watching | Chat states gallery: Bot presence, watching a coding session (no shimmer, eyes scan) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-watching.png`) |
| chat-states-status-children | Chat states gallery: Bot status, turn over while its work runs (calm, links to tasks) | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-children.png`) |
| chat-states-status-idle | Chat states gallery: Bot status, idle | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-status-idle.png`) |
| chat-states-card-digest | Chat states gallery: Digest card | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-card-digest.png`) |
| chat-states-card-suggestion | Chat states gallery: Suggestion card | dev #chat-states gallery (ChatStatesGallery, fixtures through the real chat components) | small-light, small-dark, large-light, large-dark (`<project>/chat-states-card-suggestion.png`) |
| approvals-gallery-a | Approval cards gallery (#approvals-a): email archive, calendar event, file edit | dev #approvals-a gallery (ApprovalGallery) | small-light, small-dark, large-light, large-dark (`<project>/approvals-gallery-a.png`) |
| approvals-gallery-b | Approval cards gallery (#approvals-b): shell command, outbound tool, delete event, fallback | dev #approvals-b gallery (ApprovalGallery) | small-light, small-dark, large-light, large-dark (`<project>/approvals-gallery-b.png`) |
| approvals-gallery-b-dev | Approval cards gallery (#approvals-b-dev): shell command, outbound tool, delete event, fallback, Dev mode technical details | dev #approvals-b-dev gallery (ApprovalGallery) | small-light, small-dark, large-light, large-dark (`<project>/approvals-gallery-b-dev.png`) |
| calendar-cal-day | Calendar day grid widget | dev #calendar gallery (CalendarGallery) | small-light, small-dark, large-light, large-dark (`<project>/calendar-cal-day.png`) |
| calendar-cal-week | Calendar week grid widget | dev #calendar gallery (CalendarGallery) | small-light, small-dark, large-light, large-dark (`<project>/calendar-cal-week.png`) |
| calendar-cal-approval | Calendar write approval card | dev #calendar gallery (CalendarGallery) | small-light, small-dark, large-light, large-dark (`<project>/calendar-cal-approval.png`) |
| imessage-threads | iMessage widget: threads | dev #mock-imessage-threads gallery (ImsgGallery) | small-light, small-dark, large-light, large-dark (`<project>/imessage-threads.png`) |
| imessage-thread | iMessage widget: thread | dev #mock-imessage-thread gallery (ImsgGallery) | small-light, small-dark, large-light, large-dark (`<project>/imessage-thread.png`) |
| imessage-permissions | iMessage widget: permissions | dev #mock-imessage-permissions gallery (ImsgGallery) | small-light, small-dark, large-light, large-dark (`<project>/imessage-permissions.png`) |
| card-approval-pending | Approval card raised by a real tool call (file write), pending | Shots Bot (genui, computer, canvas on); send "ds approval please" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-approval-pending.png`) |
| card-approval-denied | The same approval after it was denied and the turn finished (resolved one-liner) | Shots Bot (genui, computer, canvas on); send "ds approval again" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-approval-denied.png`) |
| card-plan-dock | Plan card in the transcript and the todo dock above the composer | Shots Bot (genui, computer, canvas on); send "ds plan now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-plan-dock.png`) |
| card-typed-reply | Typed reply card (ask_owner with options) | Shots Bot (genui, computer, canvas on); send "ds ask now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-typed-reply.png`) |
| card-connect-suggestion | Connect card (suggest integration) | Shots Bot (genui, computer, canvas on); send "ds connect now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-connect-suggestion.png`) |
| card-tool-error | Tool row / error footer from a tool that fails (calendar with no account) | Shots Bot (genui, computer, canvas on); send "ds calendar now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-tool-error.png`) |
| card-subagent | Subagent card (spawn_subagent) | Shots Bot (genui, computer, canvas on); send "ds subagent now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-subagent.png`) |
| card-file-created | File-created card (file_create) | Shots Bot (genui, computer, canvas on); send "ds file now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-file-created.png`) |
| card-routine-created | Routine card (routine_create), usually behind an approval | Shots Bot (genui, computer, canvas on); send "ds routine now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-routine-created.png`) |
| card-canvas | Canvas created by the Bot: card in chat (the artifact opens on the Stage) | Shots Bot (genui, computer, canvas on); send "ds canvas now" to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/card-canvas.png`) |
| card-genui-flight-comparison | Generative UI card: Flights to Lisbon | Shots Bot (genui, computer, canvas on); send "Compare these six flights from Boston to Lisbon and let me pick one" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-flight-comparison.png`) |
| card-genui-budget-calculator | Generative UI card: Lisbon trip budget | Shots Bot (genui, computer, canvas on); send "Build me a trip budget calculator for Lisbon with hotel, food and transport" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-budget-calculator.png`) |
| card-genui-sales-bar-chart | Generative UI card: Sales by region | Shots Bot (genui, computer, canvas on); send "Chart our monthly sales by region as a bar chart" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-sales-bar-chart.png`) |
| card-genui-feedback-form | Generative UI card: Send feedback | Shots Bot (genui, computer, canvas on); send "Give me a feedback form for the app that sends my answers to you" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-feedback-form.png`) |
| card-genui-big-table | Generative UI card: Inventory | Shots Bot (genui, computer, canvas on); send "Show the whole inventory in one table" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-big-table.png`) |
| card-genui-bad-data | Generative UI card: Account summary | Shots Bot (genui, computer, canvas on); send "Summarize my account from this data, some of it may be missing" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-bad-data.png`) |
| card-genui-code-snippet | Generative UI card: Dedupe script | Shots Bot (genui, computer, canvas on); send "Show me a Python script that removes duplicate lines from a file" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-code-snippet.png`) |
| card-genui-deploy-diagram | Generative UI card: Deploy pipeline | Shots Bot (genui, computer, canvas on); send "Draw a diagram of our deployment pipeline" to the scripted fake model (genui golden prompt through ui_render) | small-light, small-dark, large-light, large-dark (`<project>/card-genui-deploy-diagram.png`) |

## shell

| id | what it shows | how it was reached | files |
|---|---|---|---|
| crew-gallery | Crewmate characters gallery (Bot avatars in every state) | dev #crew gallery (CrewGallery) | small-light, small-dark, large-light, large-dark (`<project>/crew-gallery.png`) |
| botid-gallery | Bot identity pieces (picker, pills, ids) from fixtures | dev #botid gallery (BotIdGallery) | small-light, small-dark, large-light, large-dark (`<project>/botid-gallery.png`) |
| marks-gallery | Rail mark and Crewmate in every status plus animation frame strips | dev #marks gallery (MarkGallery) | small-light, small-dark, large-light, large-dark (`<project>/marks-gallery.png`) |
| shell-main-chat-empty | Main chat right after boot: empty transcript, composer, rail, top rail | default window after boot (Main chat opens by itself) | small-light, small-dark, large-light, large-dark (`<project>/shell-main-chat-empty.png`) |
| chat-conversation | Bot chat with a user message and a streamed reply | Bot 02, send a message to the scripted fake model | small-light, small-dark, large-light, large-dark (`<project>/chat-conversation.png`) |
| composer-focused-draft | Composer with a multi-line draft | fill the composer textarea | small-light, small-dark, large-light, large-dark (`<project>/composer-focused-draft.png`) |
| stage-canvas-artifact | Canvas artifact open as a Stage tab | left open by the previous canvas card | small-light, small-dark, large-light, large-dark (`<project>/stage-canvas-artifact.png`) |
| shell-rail | Sidebar / rail: Bot tiles, crew, library, settings entries | crop of .rail | small-light, small-dark, large-light, large-dark (`<project>/shell-rail.png`) |
| shell-top-rail | Top rail: Bot pill, tab strip, layout buttons | crop of .top-rail | small-light, small-dark, large-light, large-dark (`<project>/shell-top-rail.png`) |
| stage-panel-details | Stage panel: Details | ⌘⇧I | small-light, small-dark, large-light, large-dark (`<project>/stage-panel-details.png`) |
| stage-panel-library | Stage panel: Library | New tab (⌘T), Show library | small-light, small-dark, large-light, large-dark (`<project>/stage-panel-library.png`) |
| stage-panel-computer | Stage panel: Computer | New tab (⌘T), Bot's computer | small-light, small-dark, large-light, large-dark (`<project>/stage-panel-computer.png`) |
| stage-panel-context | Stage panel: Context (Dev mode) | Dev mode on, click the context ring | small-light, small-dark, large-light, large-dark (`<project>/stage-panel-context.png`) |
| layout-full | Layout: full with the New tab showing | top rail layout button (full) | small-light, small-dark, large-light, large-dark (`<project>/layout-full.png`) |
| layout-hidden | Layout: hidden with the New tab showing | top rail layout button (hidden) | small-light, small-dark, large-light, large-dark (`<project>/layout-hidden.png`) |
| layout-split | Layout: split with the New tab showing | top rail layout button (split) | small-light, small-dark, large-light, large-dark (`<project>/layout-split.png`) |
| shell-crew-chat | Crew (group chat) | rail crew tile | small-light, small-dark, large-light, large-dark (`<project>/shell-crew-chat.png`) |

## browser

| id | what it shows | how it was reached | files |
|---|---|---|---|
| stage-new-tab-page | New tab page (in the Stage) with its rows: start coding, library, computer, search field | ⌘T | small-light, small-dark, large-light, large-dark (`<project>/stage-new-tab-page.png`) |
| browser-new-tab-typing | New tab page with a query typed: omnibox suggestions list | ⌘T, type "tabs" in the address field | small-light, small-dark, large-light, large-dark (`<project>/browser-new-tab-typing.png`) |
| browser-web-tab | A web tab with the address bar, toolbar and page | New tab field, type a local URL, Enter | small-light, small-dark, large-light, large-dark (`<project>/browser-web-tab.png`) |
| browser-address-focused | Address bar focused with the URL selected | click the omnibox in the web toolbar | small-light, small-dark, large-light, large-dark (`<project>/browser-address-focused.png`) |
| browser-address-suggestions | Address bar with a typed query and suggestions dropdown | type "sample" in the web toolbar omnibox | small-light, small-dark, large-light, large-dark (`<project>/browser-address-suggestions.png`) |
| browser-tab-strip-multi | Tab strip with several tabs (web, Library, New tab) | open a Library tab and a New tab beside the web tab | small-light, small-dark, large-light, large-dark (`<project>/browser-tab-strip-multi.png`) |
| browser-tab-strip-window | Whole window with several tabs open | same as browser-tab-strip-multi | small-light, small-dark, large-light, large-dark (`<project>/browser-tab-strip-window.png`) |
| browser-layout-full | Web tab in the full layout | layout button (full) | small-light, small-dark, large-light, large-dark (`<project>/browser-layout-full.png`) |
| browser-layout-hidden | Web tab in the hidden layout | layout button (hidden) | small-light, small-dark, large-light, large-dark (`<project>/browser-layout-hidden.png`) |
| browser-layout-split | Web tab in the split layout | layout button (split) | small-light, small-dark, large-light, large-dark (`<project>/browser-layout-split.png`) |

## coding

| id | what it shows | how it was reached | files |
|---|---|---|---|
| coding-sessions-panel | Sessions panel listing the stubbed session | New tab, Start coding session (fetch stub for session s1; no engine) | small-light, small-dark, large-light, large-dark (`<project>/coding-sessions-panel.png`) |
| coding-session-tab | Coding session tab (header, timeline, composer, statusline) | click the session row in the Sessions panel (stubbed idle session: empty event list) | small-light, small-dark, large-light, large-dark (`<project>/coding-session-tab.png`) |
| coding-panes | Timeline / diff / files panes inside the coding session | role=tab inside code-session | none ; NOT CAPTURED in small-light, small-dark, large-light, large-dark |
| coding-terminal-dock | Docked terminal in the coding tab | ⌘J (stubbed shell answers with a prompt) | small-light, small-dark, large-light, large-dark (`<project>/coding-terminal-dock.png`) |
| coding-details | Session details (machine, branch, changes) | details toggle in the coding tab | small-light, small-dark, large-light, large-dark (`<project>/coding-details.png`) |

## settings

| id | what it shows | how it was reached | files |
|---|---|---|---|
| shell-bot-editor-general | Bot editor, General tab | rail Bot menu, Bot settings | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-editor-general.png`) |
| shell-bot-editor-proactivity | Bot editor, Proactivity tab | Bot editor tab | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-editor-proactivity.png`) |
| shell-bot-editor-memory | Bot editor, Memory tab | Bot editor tab | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-editor-memory.png`) |
| shell-bot-editor-routines | Bot editor, Routines tab | Bot editor tab | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-editor-routines.png`) |
| shell-bot-editor-spending | Bot editor, Spending tab | Bot editor tab | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-editor-spending.png`) |
| settings-general | Settings page: General | Settings nav, General | small-light, small-dark, large-light, large-dark (`<project>/settings-general.png`) |
| settings-backends | Settings page: Serving | Settings nav, Serving | small-light, small-dark, large-light, large-dark (`<project>/settings-backends.png`) |
| settings-models | Settings page: Models | Settings nav, Models | small-light, small-dark, large-light, large-dark (`<project>/settings-models.png`) |
| settings-safety | Settings page: Safety | Settings nav, Safety | small-light, small-dark, large-light, large-dark (`<project>/settings-safety.png`) |
| settings-connections | Settings page: Connections | Settings nav, Connections | small-light, small-dark, large-light, large-dark (`<project>/settings-connections.png`) |
| settings-shortcuts | Settings page: Shortcuts | Settings nav, Shortcuts | small-light, small-dark, large-light, large-dark (`<project>/settings-shortcuts.png`) |
| settings-advanced | Settings page: Advanced | Settings nav, Advanced | small-light, small-dark, large-light, large-dark (`<project>/settings-advanced.png`) |
| settings-models-coding-agents | Settings > Models with Coding agents expanded | Models, open Coding agents | small-light, small-dark, large-light, large-dark (`<project>/settings-models-coding-agents.png`) |
| settings-models-usage | Settings > Models usage view | Models, See usage | small-light, small-dark, large-light, large-dark (`<project>/settings-models-usage.png`) |
| settings-advanced-tuning | Settings page (Dev mode): Agent tuning | Dev mode on, Settings nav, Agent tuning | small-light, small-dark, large-light, large-dark (`<project>/settings-advanced-tuning.png`) |
| settings-advanced-engines | Settings page (Dev mode): Engines & Macs | Dev mode on, Settings nav, Engines & Macs | small-light, small-dark, large-light, large-dark (`<project>/settings-advanced-engines.png`) |
| settings-advanced-server | Settings page (Dev mode): Server & logs | Dev mode on, Settings nav, Server & logs | small-light, small-dark, large-light, large-dark (`<project>/settings-advanced-server.png`) |
| settings-general-dev | Settings > General with Dev mode on (extra rows) | Dev mode on, General | small-light, small-dark, large-light, large-dark (`<project>/settings-general-dev.png`) |

## overlays-states

| id | what it shows | how it was reached | files |
|---|---|---|---|
| botid-overlap-dialog | Overlap dialog: a Bot with this job already exists | dev #botid-dialog gallery (OverlapDialog) | small-light, small-dark, large-light, large-dark (`<project>/botid-overlap-dialog.png`) |
| primitives-all | Shared primitives: buttons, selects, tabs, segmented controls, switches | dev #primitives gallery (PrimitivesGallery) | small-light, small-dark, large-light, large-dark (`<project>/primitives-all.png`) |
| primitives-menu | Menu opened from a button | dev #primitives gallery, click [data-testid=p-menu-btn] | small-light, small-dark, large-light, large-dark (`<project>/primitives-menu.png`) |
| primitives-menutrigger | Menu trigger (icon button menu) | dev #primitives gallery, click [data-testid=p-menutrigger] | small-light, small-dark, large-light, large-dark (`<project>/primitives-menutrigger.png`) |
| primitives-popover | Popover | dev #primitives gallery, click [data-testid=p-pop-btn] | small-light, small-dark, large-light, large-dark (`<project>/primitives-popover.png`) |
| primitives-confirm-danger | Destructive confirm dialog | dev #primitives gallery, click [data-testid=p-confirm-danger] | small-light, small-dark, large-light, large-dark (`<project>/primitives-confirm-danger.png`) |
| primitives-confirm | Confirm dialog | dev #primitives gallery, click [data-testid=p-confirm] | small-light, small-dark, large-light, large-dark (`<project>/primitives-confirm.png`) |
| primitives-dialog-bare | Bare dialog | dev #primitives gallery, click [data-testid=p-dlg-bare] | small-light, small-dark, large-light, large-dark (`<project>/primitives-dialog-bare.png`) |
| primitives-toast | Toast with Undo | dev #primitives gallery, click [data-testid=p-toast] | small-light, small-dark, large-light, large-dark (`<project>/primitives-toast.png`) |
| primitives-toast-error | Error toast | dev #primitives gallery, click [data-testid=p-toast-err] | small-light, small-dark, large-light, large-dark (`<project>/primitives-toast-error.png`) |
| primitives-toast-long | Long toast | dev #primitives gallery, click [data-testid=p-toast-long] | small-light, small-dark, large-light, large-dark (`<project>/primitives-toast-long.png`) |
| primitives-toast-long-error | Long error toast | dev #primitives gallery, click [data-testid=p-toast-long-err] | small-light, small-dark, large-light, large-dark (`<project>/primitives-toast-long-error.png`) |
| primitives-tooltip | Tooltip with shortcut badge | dev #primitives gallery, hover [data-testid=p-tip-btn] | small-light, small-dark, large-light, large-dark (`<project>/primitives-tooltip.png`) |
| primitives-context-menu | Context menu at the pointer | dev #primitives gallery, right-click the context area | small-light, small-dark, large-light, large-dark (`<project>/primitives-context-menu.png`) |
| chat-empty-bot | A Bot chat with no messages | palette: open Bot 10 | small-light, small-dark, large-light, large-dark (`<project>/chat-empty-bot.png`) |
| chat-streaming | A reply mid-stream: typing row and the stop control | send a message and capture straight away | none ; NOT CAPTURED in small-light, small-dark, large-light, large-dark |
| composer-slash-menu | Slash command menu | type / in the composer | small-light, small-dark, large-light, large-dark (`<project>/composer-slash-menu.png`) |
| composer-attach-menu | Composer Attach menu | click Attach | none ; NOT CAPTURED in small-light, small-dark, large-light, large-dark |
| composer-mode-menu | Composer mode menu (Auto / Plan / Skip permissions / Normal) | click the mode button in the composer | small-light, small-dark, large-light, large-dark (`<project>/composer-mode-menu.png`) |
| composer-model-picker | Model picker popover | click the model button in the composer | small-light, small-dark, large-light, large-dark (`<project>/composer-model-picker.png`) |
| composer-context-ring | Context ring tooltip/popover | click the Context ring in the composer | small-light, small-dark, large-light, large-dark (`<project>/composer-context-ring.png`) |
| chat-message-actions | Hover state of a message (actions, per-message tooltip) | hover the last assistant message | small-light, small-dark, large-light, large-dark (`<project>/chat-message-actions.png`) |
| shell-bot-context-menu | Rail Bot context menu | right-click a rail Bot | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-context-menu.png`) |
| shell-bot-pill-menu | Bot pill menu in the top rail | right-click the Bot pill | small-light, small-dark, large-light, large-dark (`<project>/shell-bot-pill-menu.png`) |
| overlay-palette-empty | Command palette (⌘K), empty query | ⌘K | small-light, small-dark, large-light, large-dark (`<project>/overlay-palette-empty.png`) |
| overlay-palette-query | Command palette with a query and results | ⌘K then type "Bot 0" | small-light, small-dark, large-light, large-dark (`<project>/overlay-palette-query.png`) |
| overlay-palette-nomatch | Command palette with no match | ⌘K then type gibberish | small-light, small-dark, large-light, large-dark (`<project>/overlay-palette-nomatch.png`) |
| stage-library-empty | Library panel for a Bot with no files (empty state) | Bot 11, Library panel | small-light, small-dark, large-light, large-dark (`<project>/stage-library-empty.png`) |
| settings-search | Settings search results | type in the Search settings box | small-light, small-dark, large-light, large-dark (`<project>/settings-search.png`) |
| settings-search-empty | Settings search with no results | type nonsense in the Search settings box | small-light, small-dark, large-light, large-dark (`<project>/settings-search-empty.png`) |
| onboarding-step-1 | First-run setup wizard, step 1 | Settings > General > Run setup again, then the primary button each step | small-light, small-dark, large-light, large-dark (`<project>/onboarding-step-1.png`) |
| onboarding-step-2 | First-run setup wizard, step 2 | Settings > General > Run setup again, then the primary button each step | small-light, small-dark, large-light, large-dark (`<project>/onboarding-step-2.png`) |
| browser-load-error | Web tab that cannot load (connection refused) | navigate to 127.0.0.1:9 in a new tab | small-light, small-dark, large-light, large-dark (`<project>/browser-load-error.png`) |
| browser-tab-menu | Tab context menu | right-click a tab chip | small-light, small-dark, large-light, large-dark (`<project>/browser-tab-menu.png`) |

## Not reached

- chat-streaming: small-light: TimeoutError: locator.waitFor: Timeout 5000ms exceeded.
- composer-attach-menu: small-light: TimeoutError: locator.click: Timeout 30000ms exceeded.
- coding-panes: small-light: the stubbed session exposes no role=tab control
