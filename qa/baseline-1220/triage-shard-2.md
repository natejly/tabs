# Triage: e2e shard 2 (large-dark) at ecfb03ec1b3d687a76d368389a8e693a4723eb53

171 failures, 141 passed, 12 skipped, 1 did not run (325 tests, 1 worker, 1.4 h, Machine overloaded banner in many snapshots). Every failure is in exactly one cluster below (numbering = row order in e2e-shard-2-failures.md).

**Re-runs: none executed with Playwright.** Every `HEAVY_LOW=1` run waited behind 13-20 normal-priority jobs (load average about 67) and never obtained a slot in about 40 minutes; the queued runner was stopped. Instead I reproduced two causes on isolated servers without Electron (ports 48930-48933, fake provider, temp data root): s2-07 and s2-09. All other clusters rest on error text, page snapshots (error-context.md) and source/git history, not on lone re-runs. Clusters not re-run: all of them. Confidence is stated per cluster.

Context: the old baseline at fcaede318 (audit-1219/baseline/e2e-large-dark.log) only covers a disjoint 325-test prefix and gives no usable pass/fail comparison for these specs. No commit after ecfb03ec1 touches packages/desktop/e2e; origin/build gained b1829ef2a (NM-0), NM-A1 (tokens), NM-C (chords), P-series and QF packages. No open PR (#1767-#1784, all QF-*) fixes any of this.

| id | class | count | one line |
|---|---|---|---|
| s2-01 | already-fixed | 40 | Product regression in the coding session tab: a useEffect (code:open-view) sat after the early returns in Code... |
| s2-02 | stale-test | 8 | Specs wait for the 'Dev mode on' toast after pressing the Dev mode chord. Confirmation toasts were dropped on... |
| s2-03 | stale-test | 15 | Pinned geometry and style values changed on purpose: chrome stack 41px (was 40), 232px tabs with 6px gap (spec... |
| s2-04 | stale-test | 23 | Settings was rebuilt (T3-style modal, S1/S1b: Appearance, Chat, Keybindings, Voice, SnapShots, Tools, Safety,... |
| s2-05 | stale-test | 3 | Onboarding specs follow the old copy and flow: the Chrome-import step now says 'Optional. Import from your bro... |
| s2-06 | stale-test | 8 | Specs drive the old sidebar: `.rail-tile[aria-label=...]`, `.rail-bot[data-id]`, `[data-shortcut="new"]` (sear... |
| s2-07 | harness | 27 | The e2e fixture runs the fake provider with the shipped default loop.toolSearch ('auto'), which defers most to... |
| s2-08 | stale-test | 2 | The per-message time was put back into the message action bar (hover toolbar) as a <time> element; the spec as... |
| s2-09 | product-regression | 5 | GET /api/pulls/config answers 500 in the e2e server because the pulls plugin manifest does not declare the hos... |
| s2-10 | stale-test | 3 | Hidden-chat / new-item selectors that match two nodes: the sweep in #1768 missed them. '.cs-chat .transcript'... |
| s2-11 | stale-test | 10 | Top-rail / New tab / layout specs assume the old model: one New tab, no + button in the rail, ⌘⇧B cycle state,... |
| s2-12 | stale-test | 6 | Shortcut-audit matrix pins the old chord table (e.g. Mod+Right 'next tab' now fires with no tab strip focus, M... |
| s2-13 | product-regression | 1 | Renderer logs 'Error invoking remote method talk:setWake: No handler registered for talk:setWake' (TalkHost ca... |
| s2-14 | product-regression | 6 | Office/viewer specs: after Ctrl+S the 'Saved as a new version' status never appears (snapshot shows the edit a... |
| s2-15 | stale-test | 3 | Browser-page toolbar: the 'More' overflow button is no longer inside `.top-rail` (the page toolbar is in the S... |
| s2-16 | flake | 1 | 'TypeError: fetch failed' at fixtures.ts:73 after 0 ms, with the next test skipped: the e2e server was not rea... |
| s2-17 | stale-test | 10 | Residual, individually unverified specs, each with a visible UI/copy/markup change since the spec was written:... |

## s2-01 (already-fixed, 40)

**Root cause.** Product regression in the coding session tab: a useEffect (code:open-view) sat after the early returns in CodeSessionTab, so the first render with a session loaded changes the hook count -> React error #310 -> error boundary 'This could not be shown.' Every test that opens a coding session tab fails at getByTestId('code-session') or a child.

**Evidence.** Error-context of feat-session-rename-tool shows the Stage group 'Tabby code' with 'This could not be shown.' and renderer console error 'Minified React error #310 ... at CodeSessionTab'; 40 failing tests carry that signature. Introduced by 078cadd7e (Parity cleanup C5, code:open-view effect). Fixed by b1829ef2a 'NM-0: foundation. Coding tab hook order' (merged via dc11d0e5b, on origin/build, after ecfb03ec1); the commit message says 'React error 310 on every coding session tab'.

**Fix.** None for tests. Rebase/merge origin/build (NM-0) and re-run these 40; some may then expose their own stale assertions.

**Re-run.** not re-run (low lane never got a slot); signature identical across all 40

Failures:
- 23. feat-plan-usage-bars-details.spec.ts | usage bars: 30% normal, 80% warning, 95% danger, with resets; no token counts or sentence
- 24. feat-plan-usage-bars-details.spec.ts | usage bars: no number is an indeterminate bar with its status words, never a made-up percent
- 25. feat-plan-usage-bars-details.spec.ts | usage bars: a provider with no plan and no limit shows no bars
- 30. feat-remove-review-button.spec.ts | a finished session with changed files shows the Diff button and no Review button
- 32. feat-session-rename-tool.spec.ts | the coding agent renames its own session: tab title follows live; an owner rename is kept
- 59. feat-skip-permissions-mode.spec.ts | a bypass session shows the red Bypass badge, and with the switch on the mode menu offers it
- 77. feat-subagent-done-state.spec.ts | finishing is visible live: check avatars, "Done" lines, header counts, and the pill counts only running agents
- 78. feat-subagent-done-state.spec.ts | all finished: the header says all done with a check, and every avatar is a check
- 79. feat-subagent-model-label.spec.ts | two subagents on different models, a provisional label, an inherited one, in the card, its body and the running pill
- 80. feat-subagent-model-label.spec.ts | a subagent that names no model is labelled as the main session's
- 81. feat-t3-orchestration.spec.ts | a coding session delegates a helper: it appears in the sessions list as a child of its parent
- 82. feat-t3-orchestration.spec.ts | Details: hand to a Bot and take it back, rename the title, fork the session
- 83. feat-t3-orchestration.spec.ts | Helpers: listed in Details, linked from the helper tab, nested under the parent in Sessions; delete is confirmed
- 84. feat-t3-style-transcript.spec.ts | settled turn: folded behind Worked for, then group, subagent card, thought and failure render
- 85. feat-t3-style-transcript.spec.ts | running turn: one live row, only the shared text shimmer, no spinner on tools
- 86. feat-t3-style-transcript.spec.ts | waiting for approval: the card carries the command; the inline row would only repeat it, so it is hidden
- 90. feat-tab-icons-names.spec.ts | coding tabs wear the provider logo and a short name; a canvas tab has its own icon; no sleep note
- 91. feat-tab-plan-card.spec.ts | plan card: needs you, Accept sends the ask id and the hash of the text shown; hostile text is plain, marked and never fetched
- 92. feat-tab-plan-card.spec.ts | plan card: Edit then Accept sends the owner's text; the editor shows the marks, not the hidden character
- 93. feat-tab-plan-card.spec.ts | plan card: Reject with a reason; Cancel leaves it waiting
- 94. feat-tab-plan-card.spec.ts | plan card: a long plan is collapsed with a fade and expands
- 95. feat-tab-plan-card.spec.ts | todo checklist: one compact line above the composer that opens into the list, with the subagent label on its call
- 96. feat-tab-plan-card.spec.ts | question card: options and free text go back to the engine; dismiss closes it
- 97. feat-tab-plan-card.spec.ts | subagent ask: the card heading names the subagent
- 98. feat-tab-plan-card.spec.ts | codex plan: Accept sends a message to the session
- 99. feat-tab-plan-card.spec.ts | codex plan: the owner answers it whoever started the session
- 100. feat-tab-plan-card.spec.ts | plan card: a plan the server cut cannot be accepted as it is, only edited
- 101. feat-tab-plan-card.spec.ts | transcript: a plan nobody waits on stays, marked not answered
- 102. feat-tab-plan-card.spec.ts | keys: ⌘⇧A on a plan focuses the card; Enter and Space leave it pending; ⌘↵ on the card accepts
- 103. feat-tab-plan-card.spec.ts | keys: ⌘⇧A on a question focuses the card; Enter and Space answer nothing
- 111. feat-tool-call-toggles-per-surface.spec.ts | Coding session: tool rows hide and return live, messages and the live activity line stay
- 112. feat-tool-call-toggles-per-surface.spec.ts | Coding session: a pending approval stays when tool rows are hidden
- 130. feat-unified-composer.spec.ts | coding composer: no context dial when the session has no usage yet
- 131. feat-unified-composer.spec.ts | coding transcript: Jump to latest shows when scrolled up and returns to the bottom
- 139. fix-agents-running-count.spec.ts | agents running pill: 2 start, 1 finishes -> 1; ending the session hides it; resume shows no ghosts
- 145. fix-background-tasks-always.spec.ts | a message held behind foreground agents says so, and Send now warns it stops them
- 153. fix-bot-end-sessions.spec.ts | a Bot ends a running coding session: it moves to history and the tab says who ended it
- 161. fix-cc-background-subagents.spec.ts | two background agents show live after the turn ends, one finishes, the pill follows
- 165. fix-chat-rendering.spec.ts | a stored corrupt row no longer blanks the transcript, and a finished session shows in full
- 166. fix-chat-rendering.spec.ts | a running session keeps appending rows as it writes

## s2-02 (stale-test, 8)

**Root cause.** Specs wait for the 'Dev mode on' toast after pressing the Dev mode chord. Confirmation toasts were dropped on purpose, so the wait can never succeed.

**Evidence.** ed5976919 (2026-11-29) 'Show tool rows and the working Bot in every mode; ... drop confirmation toasts' removed the string; no 'Dev mode on' in src/ now. What replaced it: the <html data-dev> attribute (context.tsx:306 toggleAttribute('data-dev')) and the helper e2e/devMode.ts devOn(page) which presses the chord and waits for data-dev. About 52 spec files in e2e/pr still contain the string (#1768 fixed only menus/palette); these 8 are the ones in shard 2 that got to it first.

**Fix.** Replace expect(getByText('Dev mode on')) with await devOn(page) (or waitForFunction on documentElement[data-dev]); same sweep for the other ~44 files. feat-sileo-toasts needs a different info toast as its sample.

**Re-run.** not re-run (deterministic: string absent from the app)

Failures:
- 53. feat-sidebar-status-dots.spec.ts | Bench row actions: hidden at rest, shown on hover and on keyboard focus (still in the tab order)
- 54. feat-signed-plugins.spec.ts | Settings › Engines & plugins shows "Allow unsigned plugins", off by default, and the choice persists
- 55. feat-signed-plugins.spec.ts | review dialog for a Claude Code plugin shows Unsigned, Claude Code and what is not loaded
- 57. feat-sileo-toasts.spec.ts | an info toast is sentence case, matches the app surface and closes itself
- 67. feat-stage-shell.spec.ts | Details from a crew folder opens that crew's panel, not the open Bot's
- 144. fix-avatar-ring.spec.ts | crew rail tile: no tinted ring, grey avatar fills the tile
- 151. fix-bot-bubbles-default.spec.ts | Bot replies are bubbles by default: left, character on the first of a turn, cards stay full width, wide content scrolls inside
- 152. fix-bot-bubbles-default.spec.ts | crew chat keeps sender names on bubbles

## s2-03 (stale-test, 15)

**Root cause.** Pinned geometry and style values changed on purpose: chrome stack 41px (was 40), 232px tabs with 6px gap (specs pin 128/160/64 px chip widths), glass menus/popovers radius 14 and padding 4 (was 16/8), dialog radius 20 (was 16), composer and send button shapes (999px pill, radius 0 at rest, 30px height), 31.45px slash rows, text-overflow clip on pane titles.

**Evidence.** toprail.css `.top-rail {height: 41px}` from 01226cd8d (parity-p67, 2026-12-20: 'chrome stack 41px, ... 232px tabs with 6px gap'); 30405ce9e (Liquid Glass polish G1e, legacy menus as glass, composer round classes). Failures: top-rail/stage-shell/stage-browse expect 40 got 41; ui-adopt/ui-primitives expect 16px/8px got 14px/4px, dialog 16 vs 20; unified-composer expects 50%|15px got 999px; fix-bubbles-composer h 90 vs 30. NM-A1 (native Mac tokens, after the base) will change radii again, so update these pins after NM-A1 lands, not before.

**Fix.** Update the numeric pins (or better, read the token via getComputedStyle(documentElement) and assert against it).

**Re-run.** not re-run (values are deterministic; source shows them)

Failures:
- 60. feat-split-grid-picker.spec.ts | split grid polish: pane header + close, page fills the pane box, thin focus rule, tab chips
- 61. feat-stage-browse.spec.ts | page toolbar (the rail, one row): the address is the Open box (click and ⌘L), lock, Hand to <Bot> opens the sheet and its buttons are reacha
- 66. feat-stage-shell.spec.ts | Stage: hidden at first; Open box opens a page and files; switcher, beside, close and Esc
- 89. feat-tab-icons-dividers.spec.ts | typed file badges, wider chips, dividers
- 104. feat-tabstrip-chrome.spec.ts | chips stay put when another is clicked; Chrome-style chips
- 116. feat-top-rail.spec.ts | the rail: 40px, pill over the chat, tabs over the Stage, Open and layout at the right end; no segmented row
- 124. feat-ui-adopt-1.spec.ts | rail Bot menu is the new Menu: role menu, 32px rows, radius 16, Escape returns focus to the tile
- 126. feat-ui-adopt-3.spec.ts | message toolbar: emoji Popover and More Menu
- 127. feat-ui-primitives.spec.ts | menu: arrows wrap, Home/End, typeahead, submenu with Right and Left, Escape returns focus to the trigger
- 128. feat-ui-primitives.spec.ts | dialog: widths 400/520/720, radius 16, padding 24, focus trapped, background inert, scroll locked, Escape closes and returns focus
- 129. feat-unified-composer.spec.ts | both composers: no border at rest, accent border on file drag, same row order and metrics
- 160. fix-bubbles-composer.spec.ts | composer, bubbles, one column, whole-px type
- 168. fix-chat-top-bottom.spec.ts | top clearance, composer backing and slash rows
- 169. fix-chip-width.spec.ts | inactive chips show their full names while there is room, then hold a 128px floor and scroll
- 170. fix-chip-width.spec.ts | every tab kind keeps its label out of the × slot: new tab, file, subagent, code (job log), page

## s2-04 (stale-test, 23)

**Root cause.** Settings was rebuilt (T3-style modal, S1/S1b: Appearance, Chat, Keybindings, Voice, SnapShots, Tools, Safety, Archive, Serving, Connections, Advanced, Labs, About; 896px content; 'Shortcuts' became 'Keybindings'; rows moved off General; menu-bar notch setting removed). Specs still pin the old five-page nav, old headings and old row locations.

**Evidence.** 7147234d2 'Settings: Appearance, Chat, Keybindings, About and Labs pages (S1b)', DECISIONS.md lines 15 and 110-117 (item 7: 'Tests that pin pages, ids, labels and order ... are updated on purpose in the same PR' - they were not). nav.ts now lists 15 tabs (spec expects 6/7); content width 896 vs <=720; 'Panel side' is a Segmented on the Appearance page (Settings.tsx:271); 'Show tool calls in Bot chats', 'Show Bot names' switches moved; 1a52e88bb 'Cut the macOS notch' (2026-11-28) removed the 'small pill' setting (#5, should be deleted); 'Add another provider' only in settings-registry.

**Fix.** Rewrite expectations through the settingsNav helper and the registry ids (openSettingsPage('Appearance') etc.); delete feat-notch-status.

**Re-run.** not re-run (nav list and strings read from source and failure diffs)

Failures:
- 5. feat-notch-status.spec.ts | Menu bar pill settings row says who is working and who needs you
- 18. feat-one-permission-scale.spec.ts | Settings > Approvals & privacy: one 3-option level; per-area modes only in Dev mode
- 28. feat-provider-setup-routes.spec.ts | Models: Claude plan, ChatGPT plan and API keys in order, one badge each; More is trimmed
- 29. feat-provider-setup-routes.spec.ts | Dev mode adds Models on this Mac, under Engines & Macs
- 33. feat-settings-models.spec.ts | both model pickers are on Models and persist; a Bot without its own model follows Main
- 34. feat-settings-pages-split.spec.ts | plain mode lists the six pages in order
- 35. feat-settings-pages-split.spec.ts | navigate settings:voice opens Shortcuts
- 36. feat-settings-simple.spec.ts | the nav is five pages and Advanced; Dev mode adds its three
- 37. feat-settings-simple.spec.ts | every page renders its own sections
- 38. feat-settings-simple.spec.ts | search finds a moved row and lands on it, and sends a Bot setting to the Bot
- 39. feat-settings-simple.spec.ts | at 900px the page list still works as the nav, and below 760px it is a select
- 40. feat-settings-simple.spec.ts | a removed row has no control, search says where it went, and its stored value still works
- 41. feat-settings-t3-style.spec.ts | every Settings page: nav, active state, T3-style rows, no horizontal overflow
- 42. feat-settings-t3-style.spec.ts | Models > Connect: one group, each provider a flat row with no inner border or skeleton
- 43. feat-settings-t3-style.spec.ts | no page nests a bordered card or dashed empty box inside a group
- 44. feat-settings-t3-style.spec.ts | Models: Main model, Background model, Coding engine and the Connect actions keep their controls
- 45. feat-settings-t3-style.spec.ts | every page: each select, input and switch in a row is displayed and has size
- 110. feat-tool-call-toggles-per-surface.spec.ts | Bot chat: tool rows hide and return live, text and approval stay, the working line stays, and it persists
- 113. feat-tool-call-toggles-per-surface.spec.ts | Settings: the two switches are independent and an old showToolCalls value seeds both
- 120. feat-top-rail.spec.ts | Panel side: left puts the Stage between the Bot rail and the chat, the rail and the divider drag mirror, and the setting applies live
- 125. feat-ui-adopt-1.spec.ts | Settings: Theme and Text size are SegmentedControls, Notifications-style switches are inputs with role switch, Timezone is the new Combobox
- 155. fix-bot-names-in-rail.spec.ts | rail: names show under Bot icons when on, never in the chat, and not when off
- 164. fix-chat-rendering.spec.ts | main views draw: Library, Settings, coding panel

## s2-05 (stale-test, 3)

**Root cause.** Onboarding specs follow the old copy and flow: the Chrome-import step now says 'Optional. Import from your browser so you st...' with a 'Browser' select and '<name> profile' label (P55 multi-browser import); Skip setup / Add key clicks time out.

**Evidence.** 0dc8a6a4f P55 changed ChromeImportSheet (line 53 sub text, aria-label `${name} profile`); spec expects 'Optional. Import from Chrome so you stay signed in.' and label 'Chrome profile'. #14/#15 time out waiting for 'Add key' in the Setup dialog / 'Skip setup' after Run setup again; Setup dialog and Settings modal now stack (Run setup again moved with the Settings rebuild), cause not isolated.

**Fix.** Update copy/labels; re-check the Run setup again entry point in the new Settings.

**Re-run.** not re-run; #14/#15 root cause is a guess (stale step), flag for a lone re-run

Failures:
- 13. feat-onboarding.spec.ts | every screen has its own skip, and walking them all lands in the chat
- 14. feat-onboarding.spec.ts | connect a model: the Claude plan row signs in (stubbed) and shows plain status
- 15. feat-onboarding.spec.ts | Run setup again from Settings reopens Welcome on an onboarded install

## s2-06 (stale-test, 8)

**Root cause.** Specs drive the old sidebar: `.rail-tile[aria-label=...]`, `.rail-bot[data-id]`, `[data-shortcut="new"]` (search tile) and 'first rail item is a Bot'. The rail is now Messages-style rows with a search textbox and a Crews group listed first, so the clicks time out or open a crew instead of a Bot (no Model/Mode chip there).

**Evidence.** DECISIONS.md Liquid Glass sidebar (rows, time on right, search); error-context snapshot of every failing test shows nav 'Main' with textbox 'Search Bots', group 'Crews' before 'Bots'. Timeouts waiting for locator('.rail-tile[aria-label="Bot 01"]'), '[data-shortcut="new"]', '.rail-bot[data-id=...]', and the first `.rail-bot, .rail-row[data-id]` leading to no `Model:` button.

**Fix.** Use the shared open-Bot helper (openBotChat / rail row by name) instead of class selectors.

**Re-run.** not re-run (queue); #17/#26/#132 attribution is medium confidence

Failures:
- 17. feat-one-permission-scale.spec.ts | composer has one mode chip; Plan first is a checkable item in its menu
- 26. feat-plan-usage-bars.spec.ts | model picker shows a bar per plan window, with percent, tone and reset
- 65. feat-stage-browse.spec.ts | radius scale: + and the Library Upload button are 8px controls, not pills
- 68. feat-stage-shell.spec.ts | Library is a panel tab: a Bot shows its files and it comes back with the Bot; a crew shows its shared files
- 69. feat-stage-shell.spec.ts | the rail fits at the Stage minimum and at 900px, never scrolling
- 132. feat-usable-models-only.spec.ts | composer and settings model pickers hold only usable models
- 138. fix-2026-11-08-renderer-trust.spec.ts | sidebar search tooltip says Search, not More
- 143. fix-approvals.spec.ts | Settings > Autonomy: no "Needs you" roll-up and a Bot's standing permission listed and removable

## s2-07 (harness, 27)

**Root cause.** The e2e fixture runs the fake provider with the shipped default loop.toolSearch ('auto'), which defers most tools. Fake-script runs that call boathouse_browser, file_create, todo_write, box_write_file, canvas_create get 'X is not loaded yet. Call tool_search ...' and no Bot tab/plan/card appears; scripts that call the non-existent placeholder calendar_list get 'Unknown tool' and the fake provider's holdMs is skipped, so the run ends in ~10 ms ('Read your calendar 10 ms Error ... Done.') before the test looks.

**Evidence.** Reproduced without Electron on an isolated server (port 48930-48932, fake provider): sendPrompt 'ff hold calendar' -> tool_call status error 'Unknown tool "calendar_list"' then 'Done.' in 24 ms, idle at once; probing fake.ts showed the next-turn 'said' text holds the tool-error note, not the owner's prompt, so providers/fake.ts:79 finds no holdMs. 'bw open the page' with boathouse-browser enabled -> 'boathouse_browser is not loaded yet. Call tool_search {query}'; the same run with loop.toolSearch='off' reaches the real tool (goes to 'waiting' for approval). smoke.spec.ts:64 and #1768 (genui ask()) already set toolSearch off for this reason; fixtures.ts does not. Snapshots of 22/72/162/163 show exactly the 'Read your calendar ... Error' + 'Done.' shape. 'calendar_list' exists nowhere in server/src tool defs (Google tools are calendar_events etc.).

**Fix.** In e2e/fixtures.ts seed PUT /api/settings loop.toolSearch='off' for the worker (and the baseline reset), replace calendar_list in hold scripts by a tool that exists, and make fake.ts pick the owner's prompt (first non-tool user text) for holdMs.

**Re-run.** not re-run with Playwright (queue); server-level repro done, so these are expected to fail the same way alone. 135/136/141-adjacent attribution is by script content, medium confidence

Failures:
- 11. feat-omnibox-row.spec.ts | omnibox row: type a URL, type words, Esc, ⌘L, the agent menu and takeover, the New tab pill, the webview fills its slot
- 22. feat-plan-dock-cleanup.spec.ts | plan lives in the dock only; expanding it keeps the last line and the status line visible; status line is bigger
- 62. feat-stage-browse.spec.ts | a page icon dragged onto a Bot in the rail opens the hand-off sheet with that Bot preselected; Hand off hands that same tab to the Bot in pl
- 63. feat-stage-browse.spec.ts | hand-off from the toolbar to the Bot that is open: the page stays in the strip with the driving banner and a reachable Take back
- 64. feat-stage-browse.spec.ts | ⌘. stops the run in Focus page, exactly as everywhere: it never opens the drawer
- 72. feat-status-shimmer.spec.ts | the in-chat status text shimmers with a neutral band, and is static text under reduced motion
- 73. feat-steerable-plan.spec.ts | plan dock: steps with their states, updating live as the Bot completes and cancels steps, then Done and gone
- 74. feat-steerable-plan.spec.ts | plan dock: Stop takes the running step off the spinner: Stopped, Not finished
- 75. feat-steerable-plan.spec.ts | plan dock: a failed step shows as failed, with no Retry (the list is read-only)
- 76. feat-streaming-dots.spec.ts | dots show only while reply text streams (not the silent start or hidden tool calls) and go when it ends or an approval waits
- 88. feat-tab-control.spec.ts | tab control: Take over prompt, Held bar on that tab only, Done hand back
- 105. feat-task-handoff.spec.ts | a turn with open todos ends with no status card; a blocked step gives Needs you
- 106. feat-task-handoff.spec.ts | a done turn with a deliverable shows just the file, Open works; Approve and resume leads to an approval card
- 109. feat-todo-dock.spec.ts | todo dock: docked above the composer, collapsed by default, expands capped at 40% of the chat, live updates, Done then hides
- 135. feat-workbench-browser.spec.ts | Browser tab shell: Bot pages open as tabs, the always-asks card, steps
- 136. feat-workitem-band.spec.ts | This thread (details pane): a Bot file edit is a New chip, review, revert, undo revert, open
- 146. fix-bot-browser-live.spec.ts | the Browser page shows the live page the Bot is on, updating as it navigates
- 147. fix-bot-browser-live.spec.ts | with two tabs open the Browser page shows the one the Bot last acted on, not the newest
- 148. fix-bot-browser-r5.spec.ts | #1 a Bot page keeps its address and state across Settings, Bot switch, Stage layout and Stage close
- 149. fix-bot-browser-r5.spec.ts | #4 the approval card cuts an address in the middle and keeps the whole one in its tooltip; #5 the cap says what it closed
- 150. fix-bot-browser-r5.spec.ts | P3 one hand-back control while you hold a page; point mode keeps its label on screen
- 154. fix-bot-midturn-like-claude-code.spec.ts | Enter mid-turn: muted at once, no cut, read with the next tool result of the same turn, one reply
- 156. fix-bot-webview-bounds.spec.ts | Bot page stays on its pane through rail, resize, panel, focus, tab and split changes
- 157. fix-bot-webview-size.spec.ts | Bot page stays on its pane through rail, resize, panel, focus, tab and split changes
- 162. fix-chat-friction-1122.spec.ts | the send button becomes Stop while a reply runs, and typing turns it back into Send
- 163. fix-chat-friction-1122.spec.ts | a message sent while the Bot works shows with no Steered label, and a further Enter is not swallowed
- 171. fix-cmd-w-close-tab-build.spec.ts | browser (webview) tab focus

## s2-08 (stale-test, 2)

**Root cause.** The per-message time was put back into the message action bar (hover toolbar) as a <time> element; the spec asserts no <time> in the transcript.

**Evidence.** 8ed113842 'P41 rest: ... time, sender labels' added `<time className="reaction-time hint">` with the timestamp-format setting to reactions.tsx:136 (every error-context shows `toolbar "Message actions" ... time: 5:27 AM`). #1768 already moved the main-chat scope to the shown chat (Expected 0, Received 3 is now real). Memory note: #521 removed per-message times on purpose; P41 reverses it - owner call, DECISIONS.md has no line.

**Fix.** Either exclude `.reaction-bar time` from the assertion (hover-only) or, if the owner wants the old rule, remove the <time> in reactions.tsx.

**Re-run.** not re-run (deterministic)

Failures:
- 3. feat-no-msg-timestamps.spec.ts | main chat
- 4. feat-no-msg-timestamps.spec.ts | crew chat

## s2-09 (product-regression, 5)

**Root cause.** GET /api/pulls/config answers 500 in the e2e server because the pulls plugin manifest does not declare the host_shell capability but its routes/ghrun call ctx.bridge (isServerMachine/remoteExec). Scoped ctx throws PluginScopeError in test mode; the Settings pages these specs open fetch it, and the fixture's 'renderer console errors' guard fails the test.

**Evidence.** Isolated server probe: curl GET /api/pulls/config -> {"error":"Internal error"}; server log: 'plugin pulls: ctx.bridge needs the host_shell capability, which the manifest does not declare' (scope.ts:97). Only 500 among the 205 GET routes probed. Expected 0 errors, received 'Failed to load resource: ... 500' in all five. Introduced by 9ce7756a1 (Pull requests page, 2026-12-19, routing through remoteExec); not touched by anything on origin/build after ecfb03ec1 (only ghrun cliEnvFor). No open PR (list: #1767-#1784 QF packages).

**Fix.** packages/server/src/plugins/pulls/index.ts: add capabilities: ['host_shell'] to the pulls manifest (claude-code, recovery, botcomputer already do). feat-thin-coding #108 also logs two 404s that need a separate look.

**Re-run.** server-level repro done (not a Playwright re-run)

Failures:
- 21. feat-outside-agents-mcp.spec.ts | outside agents: create a token, see the ready-to-paste snippet once, see its call in Activity, revoke it
- 58. feat-skip-permissions-mode.spec.ts | the "Allow bypass-permissions coding sessions" switch is off by default and saves on
- 107. feat-thin-coding.spec.ts | Settings › Claude Code: Base branch is a select of the repo branches; the dead Merge into and QA command fields are gone
- 108. feat-thin-coding.spec.ts | Settings › Claude Code: File edits is a select that saves permissionMode
- 137. feat-worktree-settings.spec.ts | worktree controls show with today's defaults, save, refuse a bad prefix and survive a reload

## s2-10 (stale-test, 3)

**Root cause.** Hidden-chat / new-item selectors that match two nodes: the sweep in #1768 missed them. '.cs-chat .transcript' matches both kept-alive chats; getByText('Hide tools quick finished.') also matches the rail row preview; getByRole('menuitem',{name:/Split with/}) matches 'Split with previous tab' and 'Split with a copy'.

**Evidence.** Playwright strict-mode violations in the failure text: feat-top-rail:420 (two role=log transcripts with different data-agent), feat-tool-call-toggles:245 (span.rail-row-pre + p), feat-stage-tab-drag:48 (two bs-menu-items).

**Fix.** Scope to shownChat(page)/SHOWN_CHAT, to the chat region, and use exact menu item names.

**Re-run.** not re-run (strict-mode errors are deterministic)

Failures:
- 71. feat-stage-tab-drag.spec.ts | drag to reorder tabs, keyboard nudge, drag out of a split group
- 114. feat-tool-call-toggles-per-surface.spec.ts | Bot switch off does not hide coding-session rows; coding off does not hide Bot rows
- 122. feat-top-rail.spec.ts | the rail is plain frame (no blur, no fill) above the chat; the active tab joins the Stage

## s2-11 (stale-test, 10)

**Root cause.** Top-rail / New tab / layout specs assume the old model: one New tab, no + button in the rail, ⌘⇧B cycle state, '.cs-chat.drawer' removal, ⌘K 'Canvases' toggle, newtab option names, split slot attributes, Context ring button. The rail/new-tab/layout work since (P47, P53, P67, P89 floating preview, split tabs) changed them.

**Evidence.** feat-plus-open-light-glass expects 0 'New tab' buttons in .top-rail but one exists; feat-newtab-wiring finds 2 newtab items; top-rail layout cycle stays 'split' where 'hidden' is expected; '.stage-item.split' count 0 vs 2. Attribution from failure diffs and the rail changes in git log; individual causes not isolated (some may be genuine regressions in the ⌘⇧B/⌘I handling).

**Fix.** Triage each spec against the current rail; start with the layout cycle (#119) which could be a real chord regression.

**Re-run.** not re-run; lowest confidence cluster, may hide product regressions

Failures:
- 2. feat-newtab-wiring.spec.ts | New tab: one per scope from ⌘T, Open and +; a pick replaces it in place; Esc clears then closes; ⌘L on a panel focuses the composer; not res
- 12. feat-omnibox.spec.ts | ⌘K: open anything
- 20. feat-openbox-groups.spec.ts | New tab page: groups, sentence-case headings, layout, keys, pick modes, Esc
- 27. feat-plus-open-light-glass.spec.ts | + is icon-only with a name, opens a new tab; light frame and rail are translucent
- 70. feat-stage-split-tabs.spec.ts | split tabs: menu, drag, divider, focus, ⌘W, unsplit, persist, stack, page fills its pane
- 117. feat-top-rail.spec.ts | pinned panel tabs: Details, Computer and Library are icon-only, never close, and open their panel; Context is the ring, as a closable tab
- 118. feat-top-rail.spec.ts | the Computer tab: a box-only Bot, a sessions-only Bot, both stacked, none; a session opens as a tab, again switches to it, ⌘-click opens bes
- 119. feat-top-rail.spec.ts | the layout cycle: ⌘⇧B split, full, hidden; ⌘I hides and brings back the last layout; ⌘⌥B flips chat and tabs in full
- 121. feat-top-rail.spec.ts | full screen: the ⤢ button toggles full and back for a page and for Details; ⌘J opens the chat drawer, Esc closes it first and then leaves fu
- 123. feat-top-rail.spec.ts | two-up: a page and a file side by side (⌘-click a tab, ⇧↵ in the Open box), a divider between them, a toolbar each, close one for a single i

## s2-12 (stale-test, 6)

**Root cause.** Shortcut-audit matrix pins the old chord table (e.g. Mod+Right 'next tab' now fires with no tab strip focus, Mod+U Chat only, Mod+1 in palette, bare keys, ⌘⇧A/⌘Enter approval keys). Chords were reworked by P16 and are being reworked again by NM-C.

**Evidence.** Failure messages are per-chord diffs (FAIL web-plain x Mod+ArrowRight fires (wanted none); web-input-text x Mod+u none (wanted fires); palette-open x Mod+1 none (wanted fires)). NM-C (f00b4aad5 'one accelerator per chord, reserved chords', not in this base) will move the matrix again, so fix the table once after NM-C. #52 uses box_write_file (see s2-07), so it may fail for that reason.

**Fix.** Regenerate the expected matrix from the registry after NM-C lands.

**Re-run.** not re-run

Failures:
- 46. feat-shortcut-audit.spec.ts | shortcut matrix @ web-plain: every chord
- 47. feat-shortcut-audit.spec.ts | shortcut matrix @ web-input-text: every chord
- 49. feat-shortcut-audit.spec.ts | shortcut matrix @ palette-open: every chord
- 50. feat-shortcut-audit.spec.ts | bare keys: J K ? Backspace Left/Right, not while typing, Settings
- 51. feat-shortcut-audit.spec.ts | web tab: Mod+L address, Mod+F find, Mod+[ ] back and forward, none of them in other tabs
- 52. feat-shortcut-audit.spec.ts | approval keys: Mod+Shift+A focuses the waiting card, Mod+Enter approves only from the card, an empty box or the body, Esc says not now

## s2-13 (product-regression, 1)

**Root cause.** Renderer logs 'Error invoking remote method talk:setWake: No handler registered for talk:setWake' (TalkHost calls talk.setWake on mount/unmount); the main-process talk plugin registers its handlers only when its ipc() runs, which does not happen in this fixture/state.

**Evidence.** Console-error guard text in the error-context of 'shortcut matrix @ terminal'. preload/index.ts:226 and TalkHost.tsx:131-132 call it unguarded; main/talkPlugin.ts registers via h('talk:setWake'). Introduced by 8e0b094f3 (P125 Talk mode). Single test, other shortcut tests do not hit it.

**Fix.** Guard the renderer call (catch) or register the handlers unconditionally in main.

**Re-run.** not re-run; could also be a fixture ordering issue (harness)

Failures:
- 48. feat-shortcut-audit.spec.ts | shortcut matrix @ terminal: every chord

## s2-14 (product-regression, 6)

**Root cause.** Office/viewer specs: after Ctrl+S the 'Saved as a new version' status never appears (snapshot shows the edit applied, no status and no Save button), pptx slide pictures ('.slide-pic'), the 'Targets' tab and 'blank.md is empty' are not found. Suspected remount after the save creates a new version (session state savedAt lost) plus viewer-shell changes; not isolated.

**Evidence.** feat-office-viewer-editor error-context: grid shows B2=20 and D2 $50.00, head only 'updated 5:17 AM / Open in default app / More'; OfficeView.tsx:132 would show the status if the session state survived. Sibling tests in the same files pass, so the viewers load. Needs a lone run to separate regression from stale expectations.

**Fix.** Lone re-run first; if it fails alone, keep savedAt across the new-version refresh (OfficeView/session.ts).

**Re-run.** not re-run: low lane never obtained a slot

Failures:
- 6. feat-office-docx-pptx-editing.spec.ts | docx: edit a paragraph and save; the bold run elsewhere stays bold; a new version exists
- 7. feat-office-docx-pptx-editing.spec.ts | pptx: edit text and duplicate a slide, save, and it persists
- 8. feat-office-high-fidelity.spec.ts | headers, formats, merged title, hidden row and column, frozen panes, selection, status bar, formula bar, copy, sheet keys
- 9. feat-office-previews-ui.spec.ts | office files open in their own viewers
- 10. feat-office-viewer-editor.spec.ts | xlsx: edit a cell, Save makes a new version, styles part untouched, reopen shows it
- 133. feat-viewer-shell.spec.ts | code, image, pdf, empty, loading and error states wear the same header

## s2-15 (stale-test, 3)

**Root cause.** Browser-page toolbar: the 'More' overflow button is no longer inside `.top-rail` (the page toolbar is in the Stage/address row), and the find bar counter reads '1/5' instead of 'N of M'.

**Evidence.** feat-open-in-chrome and feat-web-tab time out on locator('.top-rail').getByRole('button',{name:'More'}); WebToolbar.tsx:140 renders the MenuTrigger 'More' in the page toolbar (moved by P67/P89). fix-browser-compat: expected /^\d+ of [1-9]\d*$/ received '1/5'.

**Fix.** Scope 'More' to the page toolbar (role=toolbar name Browser); accept the new find counter format.

**Re-run.** not re-run

Failures:
- 19. feat-open-in-chrome.spec.ts | Open in Chrome opens the page itself (never an extension page)
- 134. feat-web-tab.spec.ts | ⌘T opens a browser page; links with target=_blank open beside; Ask and Hand to Bot
- 158. fix-browser-compat.spec.ts | owner tab: find, user agent, zoom, fullscreen, popups, target=_blank

## s2-16 (flake, 1)

**Root cause.** 'TypeError: fetch failed' at fixtures.ts:73 after 0 ms, with the next test skipped: the e2e server was not reachable when this test started (worker/server restart around the Worker teardown timeout that hit feat-usefulness-loop and feat-viewer-shell).

**Evidence.** duration 0 ms; the JSON top-level error 'Worker teardown timeout of 60000ms exceeded' lists the 6 tests of the dying worker; tests after it pass again.

**Fix.** None; re-run alone.

**Re-run.** not re-run (queue)

Failures:
- 115. feat-toolbar-v2.spec.ts | one toolbar row: no Open, no count, the address in the active tab, icon-only Hand to the Bot, a menu, a chevron when tabs overflow; a calm N

## s2-17 (stale-test, 10)

**Root cause.** Residual, individually unverified specs, each with a visible UI/copy/markup change since the spec was written: terminal tab no longer shows .xterm-rows (1), 'Show earlier messages' (16), 'Open in Bot 02' hand-off button text gone (31), password autofill now prefills the sign-in offer fields (56, c107979e7), attach-goal predicate (87), 'Docker is not running' text gone (140), approval card scroll restore (141,142), popup OAuth postMessage result null (159), tool-group failure chip is now `.tool-group-failed` not `.badge.bad` (167, ToolGroup.tsx:49).

**Evidence.** 167: ToolGroup.tsx:49 renders span.tool-group-failed; 31/140: the strings are absent from src; 56: expected {u:'',p:0} received alice@example.test/18 chars. 1, 16, 87, 141, 142, 159 are guesses. Any of these may be real regressions.

**Fix.** Lone re-run each; fix tests where the markup moved.

**Re-run.** not re-run; lowest confidence

Failures:
- 1. feat-newtab-terminal.spec.ts | New terminal on the New tab opens a working shell
- 16. feat-one-chat-per-bot.spec.ts | one chat per Bot: Main chat, no new thread, Start fresh divider, old thread read only
- 31. feat-router-delegate-thread.spec.ts | an @Bot request in the main chat runs in that Bot's own chat, marked Delegated, with links both ways
- 56. feat-signin-offer.spec.ts | sign-in offer: bring one site from Chrome, then fill; Not now hides it; Import sign-ins opens the sheet
- 87. feat-tab-attach-goal.spec.ts | coding tab: attach by picking, pasting and dropping, thumbnails in the transcript, @file, and a pinned /goal
- 140. fix-app-page-status-first.spec.ts | System: off is gray, real faults stay red
- 141. fix-approval-card-visible.spec.ts | reopening a chat lands on the card: after leaving, after a reload, and over a scrolled-up restore
- 142. fix-approval-card-visible.spec.ts | a card taller than the visible area still shows Approve clear of the composer
- 159. fix-browser-popups.spec.ts | popups: OAuth popup posts back and closes, unsolicited popups are blocked until allowed, target=_blank is a tab
- 167. fix-chat-state-truth.spec.ts | chat state truth: no refs, neutral done dot, named failure, stable approval height

## Notes for the next triager
- Shared worker state: shard 2 ran 325 tests on one worker, so a leaked setting (layout, Dev mode, stageSide) can cascade into later specs of the same file (feat-top-rail, feat-settings-*, feat-tab-plan-card); the cluster list assumes the first failing assertion is the cause.
- The 'Dev mode on' toast wait is confirmed stale: nothing replaced it with text; the observable is `<html data-dev>` (devOn helper in e2e/devMode.ts).
- Worker teardown timeout (60 s) hit feat-usefulness-loop and feat-viewer-shell; the tests passed but the JSON has one top-level error.
