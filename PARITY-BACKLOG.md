# Tabs parity backlog (T3 Code + Chrome browser)

Generated 2026-12-19 from audit-1219/t3/*.verified.md and audit-1219/chrome/*.verified.md. Source tree: wt-graph (read-only). Open pull requests #1512, #1513, #1517, #1518, #1519 are not counted as present.

## 1. Totals per area

| area | inventoried | have | partial | missing | cut | not applicable |
|---|---|---|---|---|---|---|
| providers | 67 | 21 | 22 | 11 | 8 | 5 |
| composer-chat | 64 | 16 | 28 | 14 | 5 | 1 |
| threads-projects | 65 | 9 | 34 | 19 | 0 | 3 |
| git-review | 65 | 1 | 31 | 32 | 1 | 0 |
| browser-preview | 55 | 19 | 19 | 17 | 0 | 0 |
| terminal-files | 62 | 15 | 22 | 20 | 0 | 5 |
| automation | 62 | 11 | 29 | 21 | 0 | 1 |
| remote-devices | 59 | 17 | 20 | 14 | 1 | 7 |
| settings-misc | 56 | 6 | 24 | 15 | 5 | 6 |
| desktop-shell | 52 | 18 | 24 | 9 | 0 | 1 |
| chrome-visual | 118 | 18 | 54 | 35 | 0 | 11 |
| chrome-behavior | 120 | 11 | 72 | 31 | 0 | 6 |
| **total** | **845** | **162** | **379** | **238** | **20** | **46** |

Open rows (partial + missing): 617. In work packages: 509. Recommended not building: 108. Every open row is in exactly one of the two lists.

Rule reminder (CLAUDE.md): new features go in a plugin under packages/server/src/plugins/<id>/ behind manifest hooks; add a generic hook to core only when a plugin cannot do it. Desktop UI paths below are under packages/desktop/src/renderer/src unless stated.

## 2. Work packages (build order)

Order: value (high, medium, low), then core importance, then smaller effort, then live-verifiable before mixed, fake-only, needs-account. Dependencies can pull a package later than its sort position. Packages touch mostly distinct files; shared hot files (BrowserStrip.tsx, CodeDiff.tsx, Transcript.tsx, composer, appChords.ts, settings registry) are noted so two engineers do not work in them at once: serialise tabstrip -> tabanim -> toolbar; diffview -> review -> prreview; keybind -> palette.

Effort: S under 1 day, M 1-2 days, L 2-3 days (XL means split into sub-PRs of L). Verify: live = real app/real tools in a worktree; fake_only = fake CLI/server only; needs_account = needs a real account or device; mixed.

### P01 Keep the Mac awake while work runs

- Rows (3): automation-30, remote-devices-50, settings-misc-40
- Build: Hold an Electron powerSaveBlocker (prevent-app-suspension) while any Bot run, coding session, routine or mission is active; release on idle. Settings toggle (default on) plus a Power profile choice (Balanced / Battery saver) that also gates the existing battery-aware retrieval indexing. Server emits a run-activity count over the existing events SSE; desktop main subscribes.
- Touches: packages/desktop/src/main (power), packages/server/src/plugins/activity (active-run count event), settings registry page "General/Advanced" in packages/protocol + desktop settings pages
- Effort S | verify live | value high | core yes | depends on: none
- Owner-decision conflict: none

### P02 Inline review comments from diff and files to the agent

- Rows (4): git-review-12, terminal-files-37, composer-chat-34, composer-chat-16
- Build: Line-range selection in the coding Diff (CodeDiff.tsx) and Files viewer shows a floating Comment/Quote button; comments become composer chips (diff-comment chip, quoted-lines chip) and a "Send N comments" action posts them to the session agent with file:line context. Reuse the composer chip model; extend chips above the box to carry diff-comment type.
- Touches: packages/desktop/src/renderer/src/components (CodeDiff.tsx, Files.tsx, composer chips, Transcript.tsx selection menu), packages/protocol chip types, packages/server/src/plugins/code (message context)
- Effort M | verify live | value high | core yes | depends on: P08
- Owner-decision conflict: none

### P03 Richer picked-element context for the agent

- Rows (1): browser-preview-37
- Build: Extend the in-app browser element pick payload with computed styles (key set), React component name and _debugSource file:line (dev builds), accessibility name/role and an outerHTML excerpt; attach as a chip and in the tool result. Keep payload bounded.
- Touches: packages/server/src/plugins/boathouse-browser (pick tool + inject script), desktop renderer browser tab pick overlay, composer chip type
- Effort M | verify live | value high | core yes | depends on: none
- Owner-decision conflict: none

### P04 PR watching, agent PR/CI tools and forge status

- Rows (6): git-review-51, git-review-52, git-review-53, git-review-50, git-review-59, git-review-60
- Build: Per-PR watch that wakes the session agent on failed check, new review comment, conflict or merge-queue drop (webhook-less polling via gh/glab with backoff); Bot-level pr_read/pr_comment/pr_review/ci_logs/ci_rerun tools with head-moved check and log trimming; multiple linked PRs per session with manual link/unlink; forge provider list with sign-in status and Rescan. Fake-CLI tests only until a real repo is used.
- Touches: packages/server/src/plugins/code (pr watcher, tools), plugins/watches, protocol PR types, Details panel row in desktop CodeSessionTab
- Effort L | verify fake_only | value high | core yes | depends on: none
- Owner-decision conflict: none

### P05 iOS app: coding transcript, diff, approvals, browser, PR views

- Rows (2): remote-devices-33, git-review-58
- Build: Bring the iOS client to coding parity: session transcript, per-call approval cards, diff and file review, browser tab view (read-only stream), PR list. Android is out of scope unless the owner asks. Largest item; build on the existing protocol surface, one screen per sub-PR.
- Touches: ios/ (SwiftUI app), packages/protocol (shared types only; no server change expected)
- Effort XL | verify needs_account | value high | core yes | depends on: P30
- Owner-decision conflict: none

### P06 Chat settings: send shortcut, tool visibility, streaming mode, large paste

- Rows (9): composer-chat-29, composer-chat-03, composer-chat-05, composer-chat-46, composer-chat-53, settings-misc-22, composer-chat-45, composer-chat-52, composer-chat-51
- Build: Settings for send shortcut (Enter vs Cmd+Enter), tool-call visibility (all / failures only / hidden), response streaming mode (paragraph vs full), default steer-vs-queue; large paste becomes a text attachment; prompt history across older prompts; folder-path drop; composer focus redirect.
- Touches: desktop Composer + settings Chat page, protocol settings registry
- Effort S | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P07 Desktop lifecycle: window restore, quit confirm, recovery

- Rows (5): desktop-shell-01, desktop-shell-02, desktop-shell-06, desktop-shell-44, chrome-behavior-025
- Build: Restore window size/position/maximized; hold-Cmd+Q or confirm quit when Bots are running; main page crash auto-reload with backoff; DB-upgrade splash and server-failure window with Open logs and Quit; OS window title follows open Bot/tab; Windows/Linux overlay title bar.
- Touches: packages/desktop/src/main (window state, quit, startup), renderer title sync
- Effort S | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P08 Diff scopes, options and navigation

- Rows (11): git-review-01, git-review-04, git-review-05, git-review-06, git-review-07, git-review-08, git-review-09, git-review-10, git-review-11, git-review-44, settings-misc-24
- Build: Add Uncommitted scope and Refresh to the Diff scope picker, base-ref picker incl. remote refs, line-wrap / hide-whitespace / expand-context / colour-blind options persisted in settings, Find in diff (Cmd+F), Mark-as-viewed checkbox, Hide test files, tree expand/collapse-all and resizable tree, open-file/copy-path/image preview actions, sha links opening Commits, tool-call diff linked to Diff view. Fix 409 on no base and the silent 200 KB cut marker.
- Touches: packages/desktop/src/renderer/src/components/CodeDiff.tsx, CommitsPane, packages/server/src/plugins/code (git.ts diffFiles, routes.sessions.ts), settings page Diffs
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P09 Checkpoint coverage and rewind to a chosen message

- Rows (2): git-review-02, git-review-03
- Build: Make checkpoints cover current-checkout, plain-folder and remote sessions (shadow-ref snapshot), turn-range diffs with ignore-whitespace, separate pull/merge changes from turn edits; "Edit from here" rewinds to before a chosen message, puts the message back in the composer, offers keep-files; mark cut patches.
- Touches: packages/server/src/checkpoint.ts, rewind.ts, plugins/code, Transcript.tsx
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P10 Live git status, pull, branch picker

- Rows (3): git-review-15, git-review-20, git-review-21
- Build: Poll status in the background (not only while Details is open) with periodic fetch so ahead/behind is fresh and per-file +/- counts; Pull action and auto fast-forward setting; searchable branch picker with remote branches, create/copy, PR checkout, refusal when another session shares the checkout.
- Touches: packages/server/src/plugins/code/git.ts, desktop Details panel and branch chip in CodeSessionTab
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P11 Commit dialog, AI-written commit/PR/branch text, action progress

- Rows (4): git-review-17, git-review-18, git-review-19, git-review-28
- Build: Per-file checkbox commit dialog, commit on a new branch (offer a feature branch instead of refusing), AI-written commit message, PR title+body (fill the empty body of Tabs-opened PRs, repo PR template), model-chosen branch names, writer-model and style settings, push progress phases, hook output, cancel and Open PR follow-up.
- Touches: packages/server/src/plugins/code (git actions, helper model call via low model), desktop commit dialog, settings Source control page
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P12 Project actions, project file and setup/settle scripts

- Rows (5): threads-projects-55, threads-projects-56, git-review-29, terminal-files-23, browser-preview-09
- Build: Per-project named shell actions (run on demand, on worktree create, on settle) with a checked-in project file (.tabs/project.json) read at session start; run through a non-terminal runner with output in the session so it works without Dev mode; script preview URL auto-opens the in-app browser when the action prints a port. Dependency install on new worktrees falls out of this.
- Touches: packages/server/src/plugins/code (project config + runner), shell.ts, desktop project settings page, plugins/boathouse-browser (auto-open)
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: Terminal and scripts are Dev-mode only; this package must use a non-terminal runner or stay Dev-gated (owner question Q3).

### P13 Start-thread options and thread lineage

- Rows (5): threads-projects-04, threads-projects-09, threads-projects-30, threads-projects-33, threads-projects-41
- Build: New-thread box: start on an existing worktree or branch, inherit last model, background draft, project/machine filter chip, move a session to another project / recover a missing folder (Check again, Change folder, Continue without project), side chat seeded from a coding session, merge-back and running counts in lineage.
- Touches: desktop NewTabCoding.tsx, packages/server/src/plugins/code (session create, move), plugins/botthreads
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P14 Sidebar rows: pills, unread, drafts, notifications

- Rows (5): threads-projects-02, threads-projects-03, threads-projects-06, threads-projects-29, settings-misc-07
- Build: Row pills for Plan ready, Completed-unread, Woke, Connecting; hover card; unread/mark-unread for coding sessions with window title and dock badge mirroring unread; unsent-draft list with jump/discard; coding-session notification modes incl. sound-only and in-app toast; owner-chosen row contents.
- Touches: desktop sidebar (Rail/TopRail components), main (badge, window title), plugins/notify, composerDrafts store
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P15 Snooze, auto-settle, archive and settled sections

- Rows (7): threads-projects-01, threads-projects-19, threads-projects-20, threads-projects-21, threads-projects-22, settings-misc-26, settings-misc-56
- Build: Snoozed section with hide-until time and early wake; auto-settle after N idle days or on PR merge/close; settle advance-to-next and close idle terminals; Archive that blocks new messages with a searchable Archived list; server paging for Settled and created-time sort toggle; snooze presets setting.
- Touches: plugins/code session state + routes, plugins/botthreads, desktop sidebar sections, settings Threads page
- Effort M | verify live | value medium | core yes | depends on: P14
- Owner-decision conflict: none

### P16 Command palette, quick open and recent-thread switcher

- Rows (4): threads-projects-11, threads-projects-12, threads-projects-47, threads-projects-48
- Build: Palette gets coding-session full-text, project rows, searchable submenus and number shortcuts; action catalog (new session in project, copy link/ID, restart agent, pin/settle open session, link PR, ports, theme); MRU Ctrl+Tab switcher with hold overlay; Cmd+1..9 jump hold hints.
- Touches: desktop palette component and shared/appChords.ts, protocol shortcuts.ts
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P17 Go to file and project content search

- Rows (4): threads-projects-14, terminal-files-31, terminal-files-32, terminal-files-59
- Build: Cmd+P fuzzy file picker that opens a worktree file in Files view, Cmd+Shift+F content search with case/word/regex (ripgrep on the server), watched file index and .ignore support.
- Touches: plugins/code (search routes), plugins/files index, desktop Files.tsx + palette
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P18 Keybinding rules, rebinding page and default set

- Rows (6): threads-projects-44, threads-projects-45, threads-projects-46, threads-projects-50, desktop-shell-22, settings-misc-25
- Build: User keybinding file with when-contexts, Settings page for per-command rebinding with conflict detection and reset; add default chords (thread find, send-and-next, stash draft, F6 area cycling, F2 rename, Shift+F10 menu).
- Touches: packages/protocol shortcuts.ts, desktop shared/appChords.ts, lib/shortcuts.ts, settings Keybindings page, main menuLogic.ts
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P19 Find in thread

- Rows (2): composer-chat-17, threads-projects-15
- Build: Cmd+F find bar over a Bot chat or coding transcript that searches the full history (server-side for rows beyond the 300-row window), with next/previous and highlight.
- Touches: desktop Transcript.tsx and chat view, server rows search route
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P20 Pasted API key protection

- Rows (2): composer-chat-50, settings-misc-33
- Build: Detect secret-shaped pastes in the composer (provider key regexes), offer Save to vault and insert a reference instead of the text; never send to model or history. Same guard for Settings credential fields referencing vault entries.
- Touches: desktop Composer paste handler, plugins/secrets (vault), plugins/vault, server message sanitiser
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P21 Question panel and secret-request cards for coding sessions

- Rows (4): composer-chat-25, composer-chat-26, composer-chat-27, automation-44
- Build: Coding QuestionCard gets number-key answers, step-through with Previous, Markdown question text, attachments in answers; request_secret tool available to coding sessions (private secret card), MCP sign-in notice card.
- Touches: desktop QuestionCard in coding transcript, plugins/code tool set (delegate.ts ORCH), plugins/secrets
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P22 Scheduled task fields and destinations

- Rows (7): automation-15, automation-16, automation-17, automation-19, automation-23, automation-24, threads-projects-60
- Build: First-class engine/model/repo/worktree/runtime-mode fields on a routine, destination mode (new thread each run / continue / fresh session), queue-vs-steer, per-routine gate script, agent-created schedules from coding sessions, Automations panel on a coding session, routines targeting a thread.
- Touches: plugins/routines, plugins/code delegate.ts, desktop Routines page and session Details
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P23 Model picker, options and fallback

- Rows (7): providers-28, providers-29, providers-30, providers-31, providers-33, providers-58, providers-18
- Build: Searchable ModelChip in coding sessions, global shortcut and mod+1..9 jump, hide/reorder/sync favorites, saved custom models, Fast/service tier and context-window/variant options, effort shortcuts, fallback model on plan exhaustion with Using-fallback chip, snooze/resume choices and backoff, idle/background compaction.
- Touches: plugins/providers, desktop ModelChip, plugins/code engines, protocol model options
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P24 Usage, limits and prices

- Rows (5): providers-52, providers-54, settings-misc-34, settings-misc-36, settings-misc-37
- Build: Usage page gets cache-hit/savings split, speed-tier split, hourly buckets and CLI-history import; Cursor/Grok limits and pooled Limits view; price/alias/filter override UI and retention.
- Touches: plugins/usage, desktop Usage page
- Effort M | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P25 Add a project: clone, create, publish, init, folder drop

- Rows (7): threads-projects-13, threads-projects-37, git-review-22, git-review-23, git-review-24, desktop-shell-31, composer-chat-31
- Build: Add-project flow gets Clone from URL (gh/git), New project with README/first commit, Initialize Git on a plain folder, Publish repository (gh repo create, private), OS folder drop onto the window and composer (path insert), first-run Welcome steps per coding agent (install/sign-in/Set up all).
- Touches: packages/server/src/plugins/code (projects routes), desktop NewTabCoding and Welcome pages, main drag-drop handler
- Effort M | verify mixed | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P26 Open in editor and file links in replies

- Rows (5): terminal-files-55, composer-chat-11, desktop-shell-26, remote-devices-25, terminal-files-56
- Build: Editor picker with remembered choice, line:column goto, worktree button in the session header; reply file links with #L reveal and Open/Reveal/Download menu; SSH editor deep links for sessions on another computer.
- Touches: desktop main ipc.ts (editor arg), Files.tsx, markdown link component, Session header
- Effort M | verify mixed | value medium | core yes | depends on: none
- Owner-decision conflict: none

### P27 MCP server management for coding sessions

- Rows (6): automation-51, automation-52, automation-53, automation-54, automation-59, providers-65
- Build: Gated way for Bot coding sessions to receive selected user MCP servers beyond boathouse (per-session/per-project switches), ${VAR} secret references, import servers found in agent configs, per-server OAuth sign-in state and refresh, per-thread switches.
- Touches: plugins/mcp, plugins/claude-code browsermcp.ts (strictMcpConfig), desktop Settings Tools page
- Effort M | verify needs_account | value medium | core yes | depends on: none
- Owner-decision conflict: strictMcpConfig was a deliberate security-review-1120 decision: widen only behind a gate (Q5).

### P28 Background service and run survival

- Rows (5): automation-26, remote-devices-48, remote-devices-55, remote-devices-20, terminal-files-06
- Build: launchd user service hosting the server so quitting the app and server restarts keep runs, auto-resume coding sessions after reboot, desktop as thin remote client, shells and scrollback persisted to disk, start-at-login and status/restart in Settings.
- Touches: packages/daemon (service), packages/desktop/src/main (server spawn), plugins/code resume, shell.ts
- Effort L | verify live | value medium | core yes | depends on: none
- Owner-decision conflict: Open owner call from run-survival-1117 (Q1); do not start before answered.

### P29 Pull requests page, summary and PR actions

- Rows (8): git-review-37, git-review-38, git-review-39, git-review-40, git-review-41, git-review-45, git-review-49, git-review-57
- Build: Cross-repo PR list with saved views and row actions, PR detail (description, labels, reviewers, checks, comments, timeline), merge/auto-merge/ready/close/update-branch actions, PR link previews and # references, route reads through a paired machine.
- Touches: new plugin plugins/pulls (gh/glab adapters), desktop PR page and Stage tab
- Effort L | verify fake_only | value medium | core yes | depends on: P04
- Owner-decision conflict: none

### P30 PR code review and agent hand-off

- Rows (4): git-review-42, git-review-43, git-review-47, git-review-48
- Build: Read a non-Tabs PR as a diff with review threads, submit review (approve/request changes/comment), check out a PR into a session, one-click hand a review comment, failing check or conflict to an agent.
- Touches: plugins/pulls, CodeDiff.tsx reuse, plugins/code session create
- Effort L | verify fake_only | value medium | core yes | depends on: P29, P08
- Owner-decision conflict: none

### P31 Files tree

- Rows (5): terminal-files-27, terminal-files-28, terminal-files-29, terminal-files-30, terminal-files-34
- Build: Persisted expansion, single-child folder flattening, type icons, resizable tree column, tree search and expand/collapse-all, right-click menu (reveal, copy path, open in editor), breadcrumbs, drag to composer or out to the OS.
- Touches: desktop Files.tsx and tree component, plugins/code file RPC
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P32 Tab hover card

- Rows (6): chrome-visual-055, chrome-visual-056, chrome-visual-057, chrome-visual-058, chrome-visual-118, chrome-behavior-048
- Build: Chrome-style hover card (title, domain, memory/state) with 0.5 s show delay, instant after first, and slide/fade; replaces native title tooltip.
- Touches: desktop BrowserStrip.tsx, ui tooltip component
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P33 Find bar

- Rows (8): chrome-visual-096, chrome-visual-097, chrome-visual-098, chrome-visual-099, chrome-behavior-018, chrome-behavior-084, chrome-behavior-085, chrome-behavior-028
- Build: Floating rounded find bar with prev/next buttons, Cmd+G / Cmd+Shift+G / Cmd+E, shared query across tabs, Esc keeps selection, animation and dodge.
- Touches: desktop browser find bar component, main menu
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P34 Zoom steps, indicator and persistence

- Rows (6): browser-preview-11, chrome-behavior-019, chrome-behavior-086, chrome-behavior-087, chrome-behavior-088, chrome-behavior-089
- Build: Chrome zoom list (25..500, 110/125/150/175), percent chip in the omnibox, per-host persistence across restarts, Ctrl+scroll/pinch zoom, menu items and default zoom setting.
- Touches: desktop browser zoom handler and settings, lib/browserTabs.ts
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P35 Link status bubble, infobar and toast

- Rows (7): chrome-visual-103, chrome-visual-104, chrome-visual-105, chrome-visual-106, chrome-visual-107, chrome-visual-108, chrome-behavior-083
- Build: Bottom-left link destination bubble on hover with delay/fade and move-away dodge, generic infobar row under toolbar, toast style.
- Touches: desktop browser tab component (webview events), ui toast
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P36 Page, link, image, selection and field context menus

- Rows (10): chrome-behavior-054, chrome-behavior-055, chrome-behavior-056, chrome-behavior-057, chrome-behavior-058, chrome-behavior-059, chrome-behavior-117, desktop-shell-25, desktop-shell-27, desktop-shell-50
- Build: Chrome-parity right-click menus in web tabs: Save Link/Image As, Copy link to highlight, Lens off, Print, Translate off, Go to URL, Save As/View source on page, media menu, Add to dictionary, writing direction, plus the app-wide text field menu (Cut/Copy/Paste, spelling suggestions, Paste as Text) and main-process fetch for cross-origin image save/copy.
- Touches: packages/desktop/src/main (context-menu), plugins/boathouse-browser, renderer text field menu
- Effort S | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P37 Worktree lifecycle, setup progress and cleanup

- Rows (8): git-review-32, git-review-33, git-review-27, git-review-30, git-review-36, threads-projects-59, settings-misc-41, git-review-26
- Build: Delete-with-thread offers worktree removal (and an auto setting); inactivity-days cleanup rule, per-repo override, Clean up now with report; staged worktree-create progress with cancel; submodule init, sparse checkout and nested-repo refusal; per-session base choice; agent worktree move for Codex/Cursor/Grok and a worktree list tool; storage retention for logs/captures.
- Touches: packages/server/src/plugins/code (worktrees, cleanup rule), health/backup plugins for storage, desktop settings Worktrees page
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P38 Send variants: send-and-next and same prompt to several models

- Rows (3): threads-projects-07, threads-projects-08, composer-chat-44
- Build: Cmd+Shift+Enter style submit-and-open-blank-composer; fan the same prompt out to N engines/models as separate sessions (each in its own worktree) from the start box and the composer; shown as a group in the sidebar.
- Touches: desktop composer + NewTabCoding.tsx, plugins/code session create (batch), sidebar group row
- Effort M | verify live | value medium | core no | depends on: P39
- Owner-decision conflict: none

### P39 Project grouping, scoping and bulk actions

- Rows (9): threads-projects-16, threads-projects-17, threads-projects-18, threads-projects-23, threads-projects-25, threads-projects-26, threads-projects-27, threads-projects-39, threads-projects-52
- Build: Collapsible project folders in the sidebar, project/machine scope menu, same repo across machines grouped, named coloured session groups, multi-select bulk actions on all lists, drag-to-reorder pins, undo (Cmd+Z) for pin/delete, combined right-click thread menu with regenerate title / copy branch/path, link-PR manual / copy chord.
- Touches: desktop sidebar components and context menu, plugins/code projects, settings project page (icon/pin/archive)
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P40 Per-project defaults and settings inheritance

- Rows (7): threads-projects-53, threads-projects-54, settings-misc-03, settings-misc-04, settings-misc-27, providers-09, automation-56
- Build: Project settings layer: default model, fallback, workspace mode, auto-pull, PR merge method, commit/PR style, per-project engine enable, per-project MCP/skill overrides; settings rows show scope and override hint with Reset-to-default per row and Restore defaults; settings chain view.
- Touches: packages/protocol settings registry, plugins/code project store, desktop Settings rows (ui), plugins/mcp for overrides
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P41 Reply rendering and message actions

- Rows (7): composer-chat-06, composer-chat-07, composer-chat-08, composer-chat-09, composer-chat-12, composer-chat-13, composer-chat-14
- Build: Code-block wrap toggle and rendered/source toggle for markdown fences, Mermaid Retry, table copy menu (Markdown/CSV/HTML/text/PNG), GitHub alert callouts and heading anchors, hover footer with Copy message and fork, sender labels (Agent/Automation) and Copy prompt, image viewer zoom/pan/save/copy/Add to chat, video retry.
- Touches: desktop renderer markdown components (Markdown.tsx, code block, table, mermaid), Transcript.tsx message footer, media viewer
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P42 Timeline dividers, run lifecycle rows and turn navigation

- Rows (4): composer-chat-01, composer-chat-18, composer-chat-20, composer-chat-21
- Build: Compaction, /clear and handoff dividers with before/after tokens; Run interrupted row with Retry; Created-thread row; per-turn rail with previous/next turn keys; windowed/virtualized rows; worktree-setup rows.
- Touches: desktop Transcript.tsx, plugins/code event rows, protocol event types
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: Coding timeline is being reworked in open PR #1518; land that first.

### P43 Skills in the composer and Bot chat

- Rows (3): composer-chat-39, providers-64, automation-58
- Build: Show skill list in Bot chat and for non-Claude engines, "$" picker and skill-expansion chips, skill hide list.
- Touches: desktop composer, plugins/packages (skills), plugins/code slash command source
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P44 Visual replies: html_preview self-check

- Rows (2): composer-chat-59, browser-preview-53
- Build: Server tool that renders agent HTML headlessly and returns PNG, height and console errors before publishing; inline raw HTML render above the reply, theme following and zoom.
- Touches: plugins/genui, plugins/boathouse-browser (offscreen render), desktop reply renderer
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P45 Terminal usability and management

- Rows (14): terminal-files-03, terminal-files-04, terminal-files-09, terminal-files-11, terminal-files-12, terminal-files-14, terminal-files-15, terminal-files-16, terminal-files-17, terminal-files-19, terminal-files-20, terminal-files-25, terminal-files-26, providers-67
- Build: Right-click menu, find bar, prompt-editing shortcuts, clickable URLs and file paths/stack frames, selection-to-composer excerpt chip, new/close/cycle shortcuts, command-derived tab labels and running indicator, confirm-close, split panes, font size, screen-reader mode, restore on deleted worktree. All Dev-mode gated.
- Touches: desktop Terminal.tsx, dock.ts, keys.ts, plugins/code shell.ts
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: Terminal is hidden outside Dev mode; value only for Dev-mode owners.

### P46 File viewer and editing

- Rows (8): terminal-files-35, terminal-files-36, terminal-files-38, terminal-files-41, terminal-files-42, terminal-files-43, terminal-files-48, terminal-files-52
- Build: Word-wrap toggle, copy contents, :line reveal, autosave and live reload on agent changes, Markdown preview toggle with checkbox write-back, Mermaid and ipynb preview, image zoom/copy, audio/video preview, ranged reads and save for large or binary worktree files.
- Touches: desktop FileViewer, plugins/files viewers, plugins/code file RPC
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P47 Browser tab management and per-tab utilities

- Rows (17): browser-preview-22, browser-preview-14, desktop-shell-16, chrome-behavior-049, chrome-behavior-008, chrome-behavior-009, chrome-behavior-033, chrome-behavior-012, chrome-behavior-013, chrome-behavior-053, chrome-behavior-045, chrome-behavior-052, chrome-behavior-061, chrome-behavior-079, chrome-behavior-118, chrome-behavior-006, chrome-visual-038
- Build: Tab context menu: Reload, Hard reload, Duplicate, Mute, Close others, Close to the right, New tab to the right, Clear cookies/cache, confirm-close for agent-used tabs; Tab menu in the menu bar; Cmd+Shift+R hard reload and Esc stop; Home button and chord; drag a link or file onto the strip; multi-select tabs; recently-closed persisted across restarts; split tab opens a copy of the page; Cmd+Ctrl link modifiers (shift opens a window).
- Touches: desktop BrowserStrip.tsx, lib/browserTabs.ts, Stage.tsx, main menuLogic.ts
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P48 Tab loading, audio, crash and alert indicators

- Rows (12): chrome-visual-030, chrome-visual-031, chrome-visual-032, chrome-visual-033, chrome-visual-034, chrome-behavior-046, chrome-behavior-047, chrome-behavior-082, chrome-behavior-107, browser-preview-23, browser-preview-30, desktop-shell-45
- Build: Per-tab spinner and favicon states (loading, discarded, crashed sad-tab), audio-playing speaker with mute toggle, recording indicator, attention dot timing, favicon load-in; crashed guest shows reload page with auto-reload backoff.
- Touches: desktop BrowserStrip.tsx chips, plugins/boathouse-browser webContents events, main (render-process-gone)
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P49 Tab strip behaviour and animation

- Rows (9): chrome-visual-015, chrome-visual-042, chrome-visual-043, chrome-visual-044, chrome-visual-045, chrome-visual-115, chrome-behavior-042, chrome-behavior-043, chrome-behavior-044
- Build: Closing mode (hold widths while closing with the mouse), open/close/reorder animations, displacement during drag, drag thresholds and detach, press-select, strip timings.
- Touches: desktop BrowserStrip.tsx, motion.css
- Effort M | verify live | value medium | core no | depends on: P67
- Owner-decision conflict: none

### P50 Omnibox behaviour

- Rows (9): browser-preview-03, chrome-behavior-062, chrome-behavior-065, chrome-behavior-067, chrome-behavior-068, chrome-behavior-069, chrome-behavior-070, chrome-behavior-072, chrome-behavior-077
- Build: Search engine choice and custom %s template, keyword search mode, Paste and Go, Cmd/Opt/Shift+Enter variants and Ctrl+Enter .com, leading ? forced search, remote search suggestions, URL elision with Always show full URLs, drag URL out, *.localhost as http.
- Touches: desktop omnibox component, plugins/boathouse-browser search resolution
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P51 Site info bubble, security label and permissions UI

- Rows (9): chrome-visual-078, chrome-visual-079, chrome-visual-081, chrome-behavior-074, chrome-behavior-075, chrome-behavior-095, chrome-behavior-096, chrome-behavior-097, chrome-behavior-098
- Build: Clickable site-info icon opening a bubble (connection, cookies, permissions, site settings with per-site Clear data), Not secure label for HTTP, permission prompt anchored to lock with Allow this time, blocked-permission icons, zoom/permission page-action icons.
- Touches: desktop BrowserToolbar, plugins/boathouse-browser permission handler (#931 prompts)
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P52 Page dialogs, auth, beforeunload and error pages

- Rows (7): browser-preview-26, browser-preview-25, chrome-behavior-099, chrome-behavior-100, chrome-behavior-101, chrome-behavior-102, chrome-behavior-104
- Build: beforeunload Leave/Stay on owner tabs, origin-labelled JS dialogs with prevent-more, HTTP Basic auth prompt (also agent-visible state), Chrome-style network error pages (ERR_ code, domain, details), quit/close confirm while downloads run, passkey/WebAuthn status.
- Touches: plugins/boathouse-browser (webContents events), main login handler, desktop error page component
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: Certificate interstitial excluded (Electron #55799); do not add certificate-error listener.

### P53 Back/forward history, swipe and history page

- Rows (10): chrome-visual-073, chrome-behavior-080, chrome-behavior-081, chrome-behavior-114, chrome-behavior-030, chrome-behavior-020, chrome-behavior-116, desktop-shell-23, threads-projects-49, browser-preview-05
- Build: Long-press Back/Forward history list, two-finger swipe and mouse back/forward buttons, app-wide page history, History page with search and delete, History menu and Cmd+Y, New tab page most-visited tiles, per-project browsing history.
- Touches: desktop browser toolbar, lib/browserTabs.ts, plugins/favicon/history store, main menu
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P54 App menus, chords and context menus

- Rows (17): chrome-behavior-015, chrome-behavior-016, chrome-behavior-021, chrome-behavior-022, chrome-behavior-026, chrome-behavior-027, chrome-behavior-029, chrome-behavior-034, chrome-behavior-035, chrome-behavior-036, chrome-behavior-109, chrome-behavior-110, chrome-behavior-111, chrome-behavior-112, chrome-behavior-108, desktop-shell-03, desktop-shell-24
- Build: Fill File/Edit/View/History/Tab/Window/Help menus (New Tab, Reopen, Open Location, Save/Print, Find submenu, Stop, Hard Reload, Full URLs, Developer submenu, Report an Issue), Chrome-style three-dot menu items, F12/Cmd+Opt+J/U DevTools and view-source, Print/Save as PDF, link/image/selection/page/editable/media context menus (Save As, Translate off, Add to dictionary, Paste as Text, spelling suggestions), PDF viewer check, PiP, fullscreen toolbar reveal.
- Touches: packages/desktop/src/main (menu, context-menu, menuLogic.ts), plugins/boathouse-browser, renderer menus
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P55 Import signed-in sessions from other browsers

- Rows (1): browser-preview-17
- Build: Extend chromeimport to Brave, Edge, Arc, Vivaldi (Chromium family) with the same Keychain handling; Firefox/Safari only if feasible; import into the owner jar with per-profile choice.
- Touches: packages/server/src/plugins/chromeimport
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P56 Device toolbar and capture

- Rows (4): browser-preview-13, browser-preview-12, browser-preview-34, browser-preview-55
- Build: Owner device bar with presets, rotate and drag handles, per-tab appearance (light/dark) override, screenshot button with Copy path and Reveal, capture retention.
- Touches: desktop browser tab component, plugins/boathouse-browser (emulation, capture)
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P57 Dev servers list and remote localhost

- Rows (3): browser-preview-07, browser-preview-08, remote-devices-27
- Build: List all listening local servers (not just agent-started), attribute to a session, show on New tab, Stop button; discovery and port forwarding of a remote machine port to the desktop browser.
- Touches: plugins/code (servers), desktop browser Servers popover, plugins/devices tunnel
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: New tab page dropped Recent by decision; a Servers block there needs sign-off (Q6).

### P58 SnapShots: capture any window into the draft

- Rows (4): desktop-shell-36, desktop-shell-37, desktop-shell-38, desktop-shell-40
- Build: Global shortcut captures the frontmost window of another app into the active draft, optionally with its text (AX), settings for shortcut/sound/flash, permission helper window.
- Touches: packages/desktop/src/main (capture), plugins/capture, macOS helper in clients/macos
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P59 Agent tools for threads, typed results and outside-agent access

- Rows (12): threads-projects-61, threads-projects-62, automation-13, automation-40, automation-41, automation-42, automation-45, automation-47, automation-48, automation-49, automation-62, remote-devices-15
- Build: Outside-agent MCP tools for thread search/organize/queue/configure/transfer, batch create with attachments, typed turn results (JSON schema return), mission/routine tool for outside clients, runtime-mode cap and pairing-code sign-in for outside agents, per-area client scopes, setup wizard for connecting other apps, milestone event stream.
- Touches: plugins/mcp, plugins/code delegate.ts, auth scopes, packages/protocol
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P60 Connection diagnostics and environments page

- Rows (4): remote-devices-07, remote-devices-12, remote-devices-16, settings-misc-28
- Build: Staged tailnet/health/token/daemon checks with copyable report and trace id, multiple routes per machine with latency race, Environments page with per-machine MCP URL, Connections settings pages.
- Touches: plugins/devices, daemon mesh.ts, desktop Settings Connections page
- Effort M | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P61 Default browser, link routing and deep links

- Rows (6): browser-preview-18, browser-preview-19, desktop-shell-29, desktop-shell-28, chrome-behavior-103, composer-chat-61
- Build: Register as an http(s) handler (macOS default browser), "Open links in" setting for chat links, prompt-as-draft deep links (tabs://draft?text=), sign-in handoff link, mailto/external-protocol prompt with allowlist.
- Touches: main (protocol client, open-url), electron-builder config, desktop link router
- Effort M | verify mixed | value medium | core no | depends on: none
- Owner-decision conflict: External-scheme allowlist is deliberate (main/external.ts): prompt must extend it, not bypass it.

### P62 Annotation editor for browser tabs

- Rows (1): browser-preview-36
- Build: Region and freehand marks, erase, multi-target comment, cropped screenshot, PDF support; builds on the single-element pick.
- Touches: desktop browser annotation overlay, plugins/boathouse-browser
- Effort L | verify live | value medium | core no | depends on: P03
- Owner-decision conflict: none

### P63 Pop-out windows for chats, sessions and tabs

- Rows (4): threads-projects-42, desktop-shell-09, desktop-shell-10, browser-preview-33
- Build: Pop-out for Bot chat and coding session with header and right panel, shared drafts, zoom mirroring, dock a web tab back; extend popout.ts beyond meetings.
- Touches: packages/desktop/src/main popout.ts and renderer entry
- Effort L | verify live | value medium | core no | depends on: none
- Owner-decision conflict: popout.ts deliberately excludes meetings and code sessions; single-window by design for browser (cb-001).

### P64 Command line: serve, thread, project, usage, doctor

- Rows (13): desktop-shell-30, desktop-shell-32, remote-devices-44, remote-devices-45, remote-devices-46, remote-devices-47, remote-devices-51, automation-12, automation-50, automation-32, settings-misc-42, providers-61, settings-misc-39
- Build: Bundled `tabs`/`boathouse` CLI: open a folder (`tabs .`), serve/up/status, start/send/show a coding session, projects, usage, doctor/trace/reclaim, theme; installer for PATH shim; brew/curl install paths.
- Touches: packages/daemon (cli.ts), packages/desktop/src/main (shim install), packages/server routes (reuse HTTP API)
- Effort L | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P65 Simulator/phone panel and agent device tools

- Rows (2): remote-devices-41, remote-devices-42
- Build: Live device panel beside a coding thread (iOS Simulator first) with agent device_* tools (open, screenshot, tap).
- Touches: new plugin plugins/devicepanel, desktop panel view
- Effort L | verify live | value medium | core no | depends on: none
- Owner-decision conflict: none

### P66 iOS Live Activities, widgets and OS entry points

- Rows (4): remote-devices-35, remote-devices-36, remote-devices-37, remote-devices-39
- Build: Lock-screen Live Activity for running agents, Agent Activity and usage widgets, share extension, quick actions, universal links.
- Touches: ios/ (ActivityKit, WidgetKit, extensions), server push events
- Effort L | verify needs_account | value medium | core no | depends on: P05
- Owner-decision conflict: none

### P67 Tab strip metrics and shape (after PR #1519)

- Rows (24): chrome-visual-001, chrome-visual-002, chrome-visual-003, chrome-visual-004, chrome-visual-009, chrome-visual-010, chrome-visual-011, chrome-visual-012, chrome-visual-014, chrome-visual-017, chrome-visual-018, chrome-visual-019, chrome-visual-020, chrome-visual-021, chrome-visual-022, chrome-visual-026, chrome-visual-027, chrome-visual-028, chrome-visual-039, chrome-behavior-037, chrome-behavior-119, chrome-behavior-041, chrome-behavior-039, chrome-behavior-040
- Build: Re-measure after PR #1519 lands, then adjust tab width/height, overlap and flare, min widths by active/inactive, width distribution, separators and hide rules, insets, close-button hit area and visibility on wide tabs, new-tab button, narrow-tab content priority, traffic-light box position, chrome stack height, text colours, corner radius. Constants only.
- Touches: desktop BrowserStrip.tsx + stage.css/styles.css (do not delete shared selectors), main window config
- Effort M | verify live | value low | core yes | depends on: none
- Owner-decision conflict: Open PR #1519 reworks the title bar and tabs; build after merge.

### P68 Display and accessibility settings

- Rows (6): composer-chat-63, composer-chat-64, settings-misc-23, settings-misc-08, settings-misc-17, settings-misc-18
- Build: Screen-reader announcement level and window-title status prefix, width presets, timestamp/12-24h format, separate prompt/code fonts, typography and word-wrap defaults, contrast/glass controls.
- Touches: desktop settings Appearance page, styles.css tokens
- Effort S | verify live | value low | core no | depends on: none
- Owner-decision conflict: Chat-width and corner-radius controls were deleted on purpose; timestamps removed in #521 (tooltip only).

### P69 Browser toolbar and omnibox polish

- Rows (23): chrome-visual-059, chrome-visual-060, chrome-visual-061, chrome-visual-062, chrome-visual-063, chrome-visual-067, chrome-visual-068, chrome-visual-071, chrome-visual-072, chrome-visual-074, chrome-visual-080, chrome-visual-082, chrome-visual-083, chrome-visual-084, chrome-visual-085, chrome-visual-086, chrome-visual-087, chrome-visual-088, chrome-visual-089, chrome-visual-090, chrome-visual-116, chrome-behavior-073, chrome-behavior-078
- Build: Toolbar height/margins/button size/spacing/hover circle, Reload/Stop glyph morph, menu glyph, Home, address bar shape, editing indent, chip animation and position, uncommitted-text border, suggestion popup frame/rows/selection/text/open fade/action chips, omnibox height and chip metrics.
- Touches: desktop BrowserToolbar/Omnibox components and styles
- Effort M | verify live | value low | core no | depends on: P67
- Owner-decision conflict: none

### P70 Downloads bubble, row and page

- Rows (7): chrome-visual-100, chrome-visual-101, chrome-visual-102, chrome-behavior-090, chrome-behavior-091, chrome-behavior-093, chrome-behavior-094
- Build: Bubble opens when a download starts, toolbar button hidden when empty, pause/resume, Always open this type, ask-where-to-save option, Downloads page with search and Clear all and chord, row visual match.
- Touches: plugins/boathouse-browser downloads, desktop downloads popover and page
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: none

### P71 Mission step contracts and resume

- Rows (4): automation-03, automation-05, automation-08, automation-09
- Build: Typed returns for mission steps, per-step workspace and runtime mode, generic multiple-choice question with timeout/withdraw, auto-resume ladder (5/20/80 min), wait-until-merged step.
- Touches: plugins/missions
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: none

### P72 Provider accounts, env and subagent approvals

- Rows (3): providers-02, providers-03, providers-42
- Build: Per-engine owner-editable env list with secret refs and launch options, account colour/badge and API-key/endpoint instances, subagent approval labelled with its name.
- Touches: plugins/providers, plugins/claude-code and codex-cli, desktop Settings Providers page
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: none

### P73 Host pressure, background profiles and diagnostics

- Rows (5): remote-devices-23, automation-28, automation-29, threads-projects-64, settings-misc-43
- Build: Pressure pill with heaviest-agent list and Force stop (CPU/mem/disk) in Details and sidebar, background activity profiles (Balanced/Performance/Battery saver) gating poll intervals, child-process list with Stop and Open logs in Diagnostics.
- Touches: plugins/health, plugins/activity, desktop Details panel and Settings Diagnostics (Dev-gated)
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: Diagnostics stays Dev-mode only; coding tab not extended.

### P74 @ mentions, model chips, thread and PR references

- Rows (5): composer-chat-35, composer-chat-36, composer-chat-37, providers-37, automation-35
- Build: Composer @ list gains files, models (@model steers delegation/model for the turn), projects and machines; Bot chat threads referenceable by drag or pasted link; # picker for PRs.
- Touches: desktop composer mention extension, protocol mention types, plugins/code delegate_task args
- Effort M | verify mixed | value low | core no | depends on: none
- Owner-decision conflict: none

### P75 Updates, About and provider CLI maintenance

- Rows (8): providers-05, providers-07, providers-08, remote-devices-56, remote-devices-52, remote-devices-54, desktop-shell-48, settings-misc-55
- Build: About page with version, Check for updates, channel switch (Stable/Nightly) and licenses; update menu item with per-outcome dialogs; sidebar Update button; provider CLI Update now with outdated notice, tested-version advisory and one-click installer.
- Touches: packages/desktop/src/main (updater), plugins/providers CLI probes, desktop Settings About page
- Effort M | verify mixed | value low | core no | depends on: none
- Owner-decision conflict: none

### P76 Webhook hardening

- Rows (4): automation-20, automation-21, automation-22, remote-devices-08
- Build: Body templating into the prompt ({{body.x}}), HMAC signature check, filters, dedupe key, coalescing, delivery log with headers/body/outcome; offline hold/replay relay is deferred.
- Touches: plugins/routines (webhook route), plugins/watches
- Effort M | verify fake_only | value low | core no | depends on: none
- Owner-decision conflict: none

### P77 Streamed browser tabs for phone/other desktops

- Rows (3): browser-preview-01, browser-preview-50, remote-devices-26
- Build: Headless/server-side browser with streamed owner tabs so web/mobile clients and coding sessions on other machines can see and share tabs.
- Touches: plugins/boathouse-browser (screencast), protocol, ios client
- Effort L | verify live | value low | core no | depends on: P05
- Owner-decision conflict: none

### P78 SSH-managed environments and remote server update

- Rows (3): remote-devices-18, remote-devices-53, desktop-shell-52
- Build: Add host by SSH alias with automatic runtime upload/start, update a remote server from the client, SSH/WSL discovery in the desktop.
- Touches: plugins/devices, packages/daemon
- Effort L | verify fake_only | value low | core no | depends on: none
- Owner-decision conflict: none

### P79 Issues page and session links

- Rows (5): git-review-61, git-review-62, git-review-63, git-review-64, git-review-65
- Build: Issues list and detail with editing, Jira alongside Linear, session linked to its issue, built-in issue tools and link_issue.
- Touches: plugins/pulls or new plugins/issues, plugins/mcp connectors
- Effort L | verify fake_only | value low | core no | depends on: none
- Owner-decision conflict: none

### P80 MCP Apps inline

- Rows (3): composer-chat-60, browser-preview-54, automation-60
- Build: Render MCP server UIs (ui:// resources) in a sandboxed iframe in the thread with host bridge.
- Touches: desktop renderer sandbox iframe, plugins/mcp
- Effort L | verify fake_only | value low | core no | depends on: none
- Owner-decision conflict: none

### P81 Multi-machine delegation and load balancing

- Rows (3): threads-projects-31, automation-36, remote-devices-21
- Build: Continue a coding session on another machine carrying unpushed commits and uncommitted edits, machine target on delegate_task, load-aware Auto placement.
- Touches: plugins/devices, plugins/code delegate.ts, bridgePlacement.ts
- Effort L | verify needs_account | value low | core no | depends on: none
- Owner-decision conflict: none

## 3. Recommended NOT building

| row | name | reason |
|---|---|---|
| automation-01 | Durable TypeScript workflows (Labs) | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-02 | Workflow body primitives | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-06 | Workflow signals and durable store | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-07 | Workflow concurrency pools | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-10 | Workflows page (Needs you / All runs) | Needs-you / All runs page reverses the Inbox removal (chat only). |
| automation-11 | In-app workflow Definitions editor | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-14 | Workflow authoring skill | Durable code workflows, signals, pools, definitions editor, authoring skill: missions cover the need; large and low value. |
| automation-39 | Claude native workflow display and stop | Claude native workflow grouping: niche. |
| automation-55 | MCP gateway (Labs, off by default) | MCP gateway not needed; agents adding MCP servers is deliberately owner-only. |
| automation-57 | Agents add MCP servers themselves | MCP gateway not needed; agents adding MCP servers is deliberately owner-only. |
| browser-preview-16 | Browser profiles | Browser profiles/Incognito/second window: single app window by design; Cmd+Opt+Left/Right are coding chords. |
| browser-preview-20 | Terminal-opened pages | Pages opened by terminal commands: only matters for remote Linux; terminal Dev-only. |
| browser-preview-32 | Floating preview | Floating preview over chat cuts across the chat + Stage shell redesign. |
| browser-preview-35 | Screen recording | Screen/agent recordings: L, low value. |
| browser-preview-38 | Live style tweaks | Live style panel and annotation voice dictation: low value; voice was cut 2026-11-26. |
| browser-preview-39 | Voice in annotations | Live style panel and annotation voice dictation: low value; voice was cut 2026-11-26. |
| browser-preview-44 | Agent dialogs/pickers/downloads | Bot downloads are cancelled by design; changing it needs owner sign-off (Q4). |
| browser-preview-46 | Agent recordings | Screen/agent recordings: L, low value. |
| browser-preview-51 | Preview tunnel | Preview tunnel and port forwarding for remote hosts: needs accounts, niche; devservers package covers discovery. |
| browser-preview-52 | Port forwarding | Preview tunnel and port forwarding for remote hosts: needs accounts, niche; devservers package covers discovery. |
| chrome-behavior-001 | New tab / window / incognito | Browser profiles/Incognito/second window: single app window by design; Cmd+Opt+Left/Right are coding chords. |
| chrome-behavior-002 | Close tab / window | Chrome chords that collide with owner chords (Cmd+W chat, Cmd+1-9 Bots, Cmd+Shift+A approvals, Cmd+Left/Right tabs). |
| chrome-behavior-004 | Next/previous tab chords | Browser profiles/Incognito/second window: single app window by design; Cmd+Opt+Left/Right are coding chords. |
| chrome-behavior-005 | Jump to tab N | Chrome chords that collide with owner chords (Cmd+W chat, Cmd+1-9 Bots, Cmd+Shift+A approvals, Cmd+Left/Right tabs). |
| chrome-behavior-007 | Tab search | Chrome chords that collide with owner chords (Cmd+W chat, Cmd+1-9 Bots, Cmd+Shift+A approvals, Cmd+Left/Right tabs). |
| chrome-behavior-011 | Back / forward | Chrome chords that collide with owner chords (Cmd+W chat, Cmd+1-9 Bots, Cmd+Shift+A approvals, Cmd+Left/Right tabs). |
| chrome-behavior-031 | Bookmarks menu | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-behavior-038 | Pinned tab width | Pinned tabs in the strip: pinned sites live in the sidebar rail by owner design. |
| chrome-behavior-050 | Tab groups | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-behavior-076 | Star bookmark dialog | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-behavior-105 | Certificate interstitial | Certificate interstitial: no certificate-error listener on purpose (electron#55799). |
| chrome-behavior-113 | Bookmark bar | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-visual-013 | Pinned tab width | Pinned tabs in the strip: pinned sites live in the sidebar rail by owner design. |
| chrome-visual-029 | Pinned tab contents | Pinned tabs in the strip: pinned sites live in the sidebar rail by owner design. |
| chrome-visual-047 | Group header chip | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-048 | Untitled group chip | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-049 | Group colours | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-050 | Group underline | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-051 | Active tab in a group | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-052 | Group spacing | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-053 | Collapsed group | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-054 | Group editor bubble | User tab groups: strip groups by Bot automatically; user groups are not a recorded decision (Q7). |
| chrome-visual-091 | Bookmarks bar | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-visual-092 | Bookmark button | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-visual-093 | Bookmarks bar spacing | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-visual-094 | Bookmarks bar separator | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| chrome-visual-095 | Bookmark hover and text | Bookmarks bar/star/menu: Favorites deliberately kept separate from bookmarks (Q7). |
| composer-chat-28 | Rich-text composer | Rich-text Markdown composer: large (L), low value, risk to the plain composer behaviour. |
| composer-chat-32 | Draw on images | Draw on images: niche, covered by annotation work in the browser package. |
| composer-chat-33 | Attachment preview | ZIP browsing/password unlock for attachments: niche. |
| composer-chat-48 | Prompt stash | Prompt stash beyond one draft per chat: S but low; revisit with keybinding package if wanted. |
| desktop-shell-11 | Right panel tabbed surfaces | Generic right-panel tab host with PR/Issue/Workflow tabs reverses the reduced coding tab; PR surfaces land in prlist/prreview instead. |
| desktop-shell-17 | Preview vs kept tabs | Multiple open files / preview-vs-kept tabs: coding tab deliberately reduced to Diff and Files. |
| desktop-shell-19 | Proactive panels | Proactive panels: auto-opening Diff/PR cuts against reduced coding tab and background-open decision. |
| desktop-shell-20 | Sidebar collapse/resize | Sidebar resize/drag-to-collapse was removed on purpose (fix-sidebar-no-resize). |
| desktop-shell-21 | Panel animation setting | Panel animation duration setting: niche. |
| desktop-shell-49 | Apple Speech bridge | Apple on-device dictation: voice cut. |
| git-review-13 | Multi-repository diffs | Multi-repository projects/sessions: L, low value, changes the one-session-one-repo model. |
| git-review-14 | Proactive panels | Proactive panels: auto-opening Diff/PR cuts against reduced coding tab and background-open decision. |
| git-review-25 | Push-hook approval | Hooks are disabled by design; a push-hook prompt has nothing to prompt about. |
| git-review-31 | Fast worktree checkout | Custom worktree layout commands and fast macOS checkout: niche. |
| git-review-34 | Multi-repo worktree threads | Multi-repository projects/sessions: L, low value, changes the one-session-one-repo model. |
| git-review-35 | Custom worktree layout commands | Custom worktree layout commands and fast macOS checkout: niche. |
| git-review-46 | Remove agent credits on merge | Remove agent credits on merge, stacked PRs, CI artifacts: niche, fake-only. |
| git-review-54 | Stacked PRs | Remove agent credits on merge, stacked PRs, CI artifacts: niche, fake-only. |
| git-review-56 | PR artifacts tab | Remove agent credits on merge, stacked PRs, CI artifacts: niche, fake-only. |
| providers-01 |  | OpenCode/ACP/Cursor SDK engines were cut by the owner; cutengines.test.ts guards it. |
| providers-21 |  | Cursor SDK engine cut by the owner; CLI wrapper stays. |
| providers-22 |  | Antigravity/Pi/Kiro/Muse/fx engines: need accounts, niche, no owner demand, high build cost. |
| providers-24 |  | Antigravity/Pi/Kiro/Muse/fx engines: need accounts, niche, no owner demand, high build cost. |
| providers-25 |  | Antigravity/Pi/Kiro/Muse/fx engines: need accounts, niche, no owner demand, high build cost. |
| providers-26 |  | Antigravity/Pi/Kiro/Muse/fx engines: need accounts, niche, no owner demand, high build cost. |
| providers-27 |  | Antigravity/Pi/Kiro/Muse/fx engines: need accounts, niche, no owner demand, high build cost. |
| providers-44 |  | Hooks are disabled by design; a push-hook prompt has nothing to prompt about. |
| providers-50 |  | Child-thread tabs and click-through widen the deliberately reduced coding tab; grouped rows stay. |
| providers-51 |  | Child-thread tabs and click-through widen the deliberately reduced coding tab; grouped rows stay. |
| providers-56 |  | Reset-credit redemption and external quota hubs: no source API, niche, fake-only. |
| providers-60 |  | Reset-credit redemption and external quota hubs: no source API, niche, fake-only. |
| remote-devices-38 | Agent-made Home Screen widgets | Agent-made widgets, remote device sources, Linux OOM guard: niche, needs accounts or other OS. |
| remote-devices-43 | Remote device sources | Agent-made widgets, remote device sources, Linux OOM guard: niche, needs accounts or other OS. |
| remote-devices-49 | Linux memory-pressure protection | Agent-made widgets, remote device sources, Linux OOM guard: niche, needs accounts or other OS. |
| settings-misc-09 | Interface language | Interface language (i18n): L, English-only owner. |
| settings-misc-10 | Theme and mode | Theme follow-OS, editor, import and Open VSX: theme set deliberately cut down (b6f7b575e). |
| settings-misc-11 | Custom theme editor | Theme follow-OS, editor, import and Open VSX: theme set deliberately cut down (b6f7b575e). |
| settings-misc-12 | Theme import | Theme follow-OS, editor, import and Open VSX: theme set deliberately cut down (b6f7b575e). |
| settings-misc-13 | Open VSX themes | Theme follow-OS, editor, import and Open VSX: theme set deliberately cut down (b6f7b575e). |
| settings-misc-14 | Custom CSS | Custom CSS, environment themes, agent restyle: niche. |
| settings-misc-15 | Environment themes + CLI | Custom CSS, environment themes, agent restyle: niche. |
| settings-misc-16 | Agent restyles app | Custom CSS, environment themes, agent restyle: niche. |
| settings-misc-30 | Secret providers (1Password) | 1Password/secret references in credential fields: needs account, vault already exists. |
| settings-misc-31 | Secret references in credential fields | 1Password/secret references in credential fields: needs account, vault already exists. |
| settings-misc-38 | External quota sources | Reset-credit redemption and external quota hubs: no source API, niche, fake-only. |
| settings-misc-44 | Resource monitor | Resource monitor and OTLP export: niche. |
| settings-misc-45 | OpenTelemetry export | Resource monitor and OTLP export: niche. |
| settings-misc-50 | Local speech model management | Voice was cut 2026-11-26. |
| settings-misc-54 | Labs page | Labs page: Dev mode is the recorded gate for advanced pages. |
| terminal-files-22 | Shared terminals | Owner shells are home-device only on purpose. |
| terminal-files-33 | File tabs | Multiple open files / preview-vs-kept tabs: coding tab deliberately reduced to Diff and Files. |
| terminal-files-46 | (niche viewer) | Encrypted docs, EPUB, archives, SQLite, fonts previews: niche. |
| terminal-files-47 | (niche viewer) | Encrypted docs, EPUB, archives, SQLite, fonts previews: niche. |
| terminal-files-49 | (niche viewer) | Encrypted docs, EPUB, archives, SQLite, fonts previews: niche. |
| terminal-files-50 | (niche viewer) | Encrypted docs, EPUB, archives, SQLite, fonts previews: niche. |
| terminal-files-51 | (niche viewer) | Encrypted docs, EPUB, archives, SQLite, fonts previews: niche. |
| terminal-files-60 | Multi-repo | Multi-repository projects/sessions: L, low value, changes the one-session-one-repo model. |
| threads-projects-51 | Sidebar chrome | Sidebar resize/drag-to-collapse was removed on purpose (fix-sidebar-no-resize). |
| threads-projects-57 | Multi-repository projects | Multi-repository projects/sessions: L, low value, changes the one-session-one-repo model. |
| threads-projects-58 | Custom worktree layout commands | Custom worktree layout commands and fast macOS checkout: niche. |
| threads-projects-63 | Thread tags | Thread tags: niche. |

## 4. Owner questions
Only decisions that change what gets built and that ARCHITECTURE.md/CLAUDE.md/docs do not already answer.

1. Run survival and launchd (rows au-26, rd-48, rd-55, rd-20, tf-06): build the background user service so quit/restart/reboot keep and resume runs, or keep the recorded 'server restart stops runs' behaviour? Package bgservice waits on this.
2. Pull requests: build a Tabs-native PR/Issues surface (prlist, prreview, issues: three L packages, fake-CLI-tested only) or keep PRs in the session chip plus agent tools (prwatch only)? The docs say nothing; ds-11 tab host is excluded either way.
3. Terminal-dependent work (project actions, worktree scripts, terminal UX): is a non-terminal script runner acceptable so these features work outside Dev mode, or should they stay Dev-gated?
4. Bot browser downloads are cancelled by design (bp-44): allow a completed-downloads list and file-chooser state for the agent, with owner-visible approval?
5. Coding sessions only get the boathouse MCP server (strictMcpConfig): allow selected user MCP servers per session/project behind an approval gate (package mcpmgmt)?
6. New tab page dropped Recent by decision: may it show a Local servers block (devservers, bp-07)?
7. Bookmarks and user tab groups (cv-091..095, cb-076, cb-113, cv-047..054, cb-050): keep the decision 'Favorites separate, groups by Bot only', or reopen it? Currently listed as not building.
8. iOS: is full coding parity (iosremote, XL) wanted now, and is Android in scope (rd-33)? Defaults assumed: iOS only, after desktop packages.
9. Chrome pixel parity (tabstrip, tabanim, toolbar, ~60 rows): build only after PR #1519 lands, and is matching Chrome numbers (e.g. 232 px tabs, 34 px toolbar) wanted over the current Tabs sizing?
10. CLI: ship a bundled `tabs` command (package cli) with installer, or keep the daemon cli as is?
