# T3 parity: Projects, threads and navigation (audit 2026-12-19)

Source checked: /Users/natejly/Desktop/personal-agent/wt-graph (origin/build checkout). No open PR (#1512/#1513/#1517/#1518/#1519) touches this area.
Frame: in Tabs a "thread" is either a Bot's single chat (rail) or a coding session (Stage tab, list in `plugins/claude-code/sessions/SessionsPanel.tsx`). T3's sidebar maps mostly onto the Sessions panel.
Searches run for "missing" rows: snooze/snoozed, archiv, tag/hiddenThreadTags, milestone, triage, t3.json/t3project/.code-workspace/worktreeLayout/sparse, setupScript/runOnWorktreeCreate/postCreate, clone/cloneRepo, fan-out/several models, F6, keybindings.json, webhook, pop-out, unread, mergeBack.

| id | name | status | value | effort | verify |
|---|---|---|---|---|---|
| threads-projects-01 | Sidebar lifecycle sections | partial | medium | S | live |
| threads-projects-02 | Thread row status pills | partial | medium | S | live |
| threads-projects-03 | Customizable thread rows | missing | low | M | live |
| threads-projects-04 | Start a thread | partial | medium | M | live |
| threads-projects-05 | No-project scratch threads | have | low | S | live |
| threads-projects-06 | Unsent drafts in the sidebar | partial | low | S | live |
| threads-projects-07 | Background start and send-and-next | missing | medium | S | live |
| threads-projects-08 | Same prompt, several models | missing | medium | M | live |
| threads-projects-09 | Project and environment filter | partial | medium | S | live |
| threads-projects-10 | Thread search in the sidebar | have | low | S | live |
| threads-projects-11 | Command palette | partial | medium | M | live |
| threads-projects-12 | Palette action catalog | partial | medium | M | live |
| threads-projects-13 | Add a project | partial | medium | M | live |
| threads-projects-14 | Go to file and project content search | partial | medium | M | live |
| threads-projects-15 | Find in the current thread | missing | medium | S | live |
| threads-projects-16 | Thread menu | partial | medium | M | live |
| threads-projects-17 | Multi-select and bulk actions | partial | low | S | live |
| threads-projects-18 | Pin and drag to reorder | partial | low | S | live |
| threads-projects-19 | Settle a thread | partial | low | S | live |
| threads-projects-20 | Automatic settlement | missing | medium | S | live |
| threads-projects-21 | Snooze | missing | low | M | live |
| threads-projects-22 | Archive | partial | low | S | live |
| threads-projects-23 | Undo sidebar actions | partial | low | S | live |
| threads-projects-24 | Working section | have | low | S | live |
| threads-projects-25 | Thread groups (Labs, per machine) | missing | low | M | live |
| threads-projects-26 | Group by project ('boring sidebar', Labs) | missing | medium | M | live |
| threads-projects-27 | Project grouping across checkouts | missing | low | M | live |
| threads-projects-28 | Thread titles | have | low | S | live |
| threads-projects-29 | Read / unread state | partial | medium | S | live |
| threads-projects-30 | Move a thread to another project and recover a missing folder | partial | low | M | live |
| threads-projects-31 | Continue a thread on another machine | partial | low | L | needs_account |
| threads-projects-32 | Fork a thread | have | low | S | live |
| threads-projects-33 | Lineage and merge back | partial | low | S | live |
| threads-projects-34 | Portable handoff context | have | low | S | live |
| threads-projects-35 | Migration of older (V1) threads | not_applicable | low | S | live |
| threads-projects-36 | Import projects and conversations from other agents | have | low | S | live |
| threads-projects-37 | Welcome page (first run) | partial | low | S | live |
| threads-projects-38 | Triage an issue | not_applicable | low | S | live |
| threads-projects-39 | Link a pull request and copy references | partial | low | S | live |
| threads-projects-40 | Open a thread beside the current one | have | low | S | live |
| threads-projects-41 | Side chats | partial | low | M | live |
| threads-projects-42 | Thread pop-out windows | missing | low | M | live |
| threads-projects-43 | Usage-limit recovery on a thread | have | low | S | live |
| threads-projects-44 | Keybinding rules and file | missing | medium | M | live |
| threads-projects-45 | Keybindings settings page | partial | low | M | live |
| threads-projects-46 | Default shortcut set | partial | medium | S | live |
| threads-projects-47 | Jump between threads and turns | partial | low | S | live |
| threads-projects-48 | Recent-thread switcher | missing | medium | S | live |
| threads-projects-49 | Back / forward and reopen closed tab | partial | low | M | live |
| threads-projects-50 | Full keyboard navigation | partial | low | S | live |
| threads-projects-51 | Sidebar chrome | partial | low | S | live |
| threads-projects-52 | Project settings | partial | low | M | live |
| threads-projects-53 | Per-project defaults | partial | medium | M | live |
| threads-projects-54 | Settings scope and inheritance | missing | low | M | live |
| threads-projects-55 | Project actions (scripts) | missing | medium | M | live |
| threads-projects-56 | t3.json project file | missing | medium | M | live |
| threads-projects-57 | Multi-repository projects | missing | low | L | live |
| threads-projects-58 | Custom worktree layout commands | missing | low | M | live |
| threads-projects-59 | Worktree settings and storage cleanup | partial | low | M | live |
| threads-projects-60 | Scheduled tasks and webhook automations | partial | medium | M | fake_only |
| threads-projects-61 | Agent and CLI control of threads and projects | partial | medium | M | live |
| threads-projects-62 | Milestone event stream | missing | low | M | live |
| threads-projects-63 | Thread tags and hiding tagged threads | missing | low | S | live |
| threads-projects-64 | Machine load warning in the sidebar | partial | low | S | live |
| threads-projects-65 | Platform keyboard extras | not_applicable | low | S | live |

## Evidence and gaps

Paths below are relative to wt-graph/packages. D = desktop/src/renderer/src, CC = server/src/plugins/claude-code, DCC = D/plugins/claude-code.

01 partial. DCC/sessions/SessionsPanel.tsx + sessions/model.ts (`recent`, `byDate`): Active section (ActiveSessions.tsx), pinned-first Recent with Today/Yesterday/This week/Earlier headers, collapsed Settled. Missing: Snoozed section, paged Settled from server, sort by created time. Proposal: add sort + paging to `GET /api/claude-code/sessions`; S.

02 partial. DCC/status.ts `statusOf` (running, idle, needs-you, waiting "until HH:MM" or "for <computer>", failed, ready, done) drawn as dots and words in SessionsPanel/ActiveSessions; dock badge = pending approvals (desktop/src/main/logic.ts badgeLabel). Missing: Plan Ready, Completed-unread, Woke, Connecting pills, hover card, window title mirroring the open session, unread count in the badge. Proposal: extend statusOf + tray badge; S.

03 missing. Rows are fixed (title, state, project, branch, engine). Searched "rowLayout", "sidebarRow". Proposal: not worth it; a per-device pref in SessionsPanel if wanted.

04 partial. D/components/NewTabCoding.tsx: project picker, engine/model, "Current checkout / New worktree", machine, scratch; ⌘T then `/c` (e2e feat-newtab-slash). Missing: start on an existing worktree or branch ("New thread on <branch>"), inherit last model, background new-draft. Routes `/repos/:id/worktrees` and `/branches` exist (CC/routes.sessions.ts), so UI only. M.

05 have. CC/scratch.ts, scratchops.ts (`turnIntoProject`), routes.scratch.ts, NewTabCoding scratch, DCC/scratch.ts + tab/ScratchActions.tsx. Folder is git-init'd. No ⌘⌥N chord (minor).

06 partial. D/lib/composerDrafts.ts keeps per-chat unsent text in localStorage; not listed anywhere. Add a "Drafts" section in SessionsPanel; S.

07 missing. Searched "sendBackground", "send and next", composer ⌘Enter variants in DCC/tab/Composer.tsx. Proposal: ⌘Enter in the start composer starts and reopens a blank composer; S. Useful for batch starts by a Bot owner.

08 missing. docs/t3-orchestration.md G5 "no fan-out"; searched fan-out, several models, multi-engine in NewTabCoding. Proposal: multi-select engines/models in start box, one session per pick (server loop over start in CC/ownerstart.ts); M. Valuable for comparing Claude/Codex/Cursor/Grok runs. Can be proven with fake engines (CC/fakeprovider.ts).

09 partial. Sessions list spans all repos with a project label and machine; no Projects menu to scope it. Add a multi-select repo/machine filter in SessionsPanel header; S.

10 have. CC/search.ts (FTS5 over title, prompt, files, owner and assistant text; snippets; ranked), routes.import.ts `/search`, SessionsPanel hits. Differences: no remembered recent searches, no explicit quoted phrase, 30 hits cap. e2e feat-code-import-search.

11 partial. D/components/Omnibox.tsx + lib/omnibox.ts (⌘K): Bots, old threads, files, canvases, `>` commands, `@bot`, `#thread`, typed server search (chats, files, library, memory, tasks, routines), Ask. Coding sessions appear only as 3 recent CLI tasks; no coding-session full-text search or project rows, no number shortcuts, no searchable submenus. Proposal: add `codeApi.search` hits and repos as rows; M.

12 partial. D/lib/useCommands.ts: New bot/crew/routine/note, Start a task, layout, sidebar, panel side, Settings pages, Serving settings, shortcuts, Stop all, plugin palette actions (lib/pluginActions.ts), preview, Bot browser, Bot restore. Missing: new coding session in project X, copy session link/ID, restart agent, pin/settle open session, link PR, ports, theme toggle. Proposal: register claude-code palette actions through the existing plugin path; S-M.

13 partial. DCC/FolderBrowser.tsx, ReposSettings.tsx, CC/candidates.ts (recent projects found from Claude Code history), routes `/repos`, `/repos/candidates`, machine choice. Missing: clone from URL or provider, "new project" (scratch is the substitute), drop a folder on the rail, WSL, `boathouse project add` CLI. Searched clone/cloneRepo (no UI). M.

14 partial. Composer `@` file mentions via CC/routes.attach.ts `/mentions`; Files view tree + preview (DCC/tab/Files.tsx, CC/worktreefiles.ts). Missing: ⌘P file picker, content search with case/word/regex toggles. Proposal: server `rg` route confined like worktreefiles.ts; M.

15 missing. ⌘F is "Find in page (web tabs only)" (protocol/src/shortcuts.ts); D/lib/find.ts is for editors. Proposal: client-side find bar over the transcript model (tab/timeline.ts); S.

16 partial. Session row: pin, settle, delete (SessionsPanel); tab header rename (tab/RenameTitle.tsx), Fork/Continue (tab/Handoff.tsx), Hand to Bot. Rail Bot menu: Rename, Start fresh, Copy link, Copy ID, Archive, Delete, Mark unread (Sidebar.tsx). Missing a right-click menu on session rows combining these, regenerate title, copy branch/path. M.

17 partial. ActiveSessions.tsx Shift/Cmd-click multi-select with "End selected (n)" and Delete key (sessions/active.ts `endConfirm`). Not on the Recent list, no bulk settle/pin/mark unread. S.

18 partial. Pin: CC/flags.ts, `POST /sessions/:id/pin`, `pinnedAt` sort first. No drag reorder or custom order, not cross-device order. S.

19 partial. CC/flags.ts settle (refused while live), toast with Undo (SessionsPanel `flag`). Missing: closing idle terminals, advance to next session, drag sweep, offline queue. S.

20 missing. pollPrs (CC/finish.ts:68) sets phase done on merge but never sets `settledAt`; searched autoSettle, inactiv, 7 days. Proposal: a sweep in finish.ts that settles non-live sessions after N days or on PR merge/close, with a setting in WorktreeSettings-style card; S.

21 missing. Searched snooze in server, protocol, desktop (only the unrelated update banner in lib/recovery.ts). Proposal: `snoozedUntil` on the record, hide from lists, wake on needs-you; M. Low value for a Bot-driven flow.

22 partial. Bots have Archive (Sidebar "Archive Bot…", Bench.tsx, `api.archiveAgent`); coding sessions have settle and delete only. No Archive that blocks new messages. S.

23 partial. Settle shows a 6 s Undo toast (SessionsPanel); Bot delete/archive undo in lib/undoDelete.ts. No ⌘Z, no undo for pin or delete of sessions. S.

24 have. DCC/sessions/ActiveSessions.tsx + active.ts: separate Active section, chips Working / Needs you / Idle / Sleeping, needs-you first, top 5 with Show all. Running helper sessions nest under parent (model.ts `nestHelpers`). e2e feat-coding-active-sessions.

25 missing. Crews are group chats of Bots (CrewView.tsx), not groups of sessions. Delegated helpers nest under their parent (model.ts), but there are no user groups with icon/colour. Searched group in sessions UI. M, low value.

26 missing. Recent list is date-bucketed, one project label per row. No project folders. Proposal: a "By project" toggle in SessionsPanel built from `label(repoId)`; M.

27 missing. Repos are per approved path (CodeRepo, protocol/src/index.ts:2514) and per machine; no grouping of the same remote across machines. Low value.

28 have. CC/autotitle.ts (model names the task in 2-6 words after start), DCC/tab/RenameTitle.tsx inline rename, CC/renametool.ts (agent rename). Missing regenerate-title and title instructions (minor).

29 partial. Bot chats: `markedUnread` (protocol/src/index.ts:567), rail unread state (lib/rowStatus.ts). Coding sessions: no read/unread. Proposal: `seenAt` on the record + Needs-you dot; S.

30 partial. CC/facts.ts / details report `worktreeGone` and `folderGone`; scratch has Turn into project. No Check again / Change folder / Move to project actions. M.

31 partial. CC/move.ts + routes.peers.ts `/sessions/:id/move`, machines.ts, peers.ts: hands a session to the Tabs server on the computer it runs on, with transcript. Not T3's behaviour (carry unpushed commits and uncommitted edits into a new worktree on another machine, local copy becomes read-only). L; testing needs a second paired computer.

32 have. CC/handoff.ts `fork()` (new worktree from a session or a checkpoint turn, deterministic digest), routes.handoff.ts `/sessions/:id/fork`, tab/Handoff.tsx, `forkedFrom` link; also "continue on another engine". Tests in handoff.test.ts.

33 partial. CC/routes.details.ts `/lineage` (started by, delegated by, continued, forked, helpers, imported) shown by tab HandoffLinks. No merge-back, no running counts, no stop-subagents from the list. S.

34 have. CC/handoff.ts digest with fenced prior-transcript, hygiene, caps; used by continue and fork. docs/t3-parity.md rows 7 and 15.

35 not_applicable. Tabs has no earlier T3 V1 database to migrate.

36 have. DCC/sessions/ImportPane.tsx, CC/import.ts, nativesessions.ts, routes.import.ts (`/import`, `/import/all`, `/import/adopt`): Claude Code and Codex transcripts, preview, adopt, approve folder. No Pi, no auto-preselect by recency, not reachable from a first-run page.

37 partial. D/components/onboarding/ (Welcome, Connect, MeetBot, PhoneAccess, SetupChecklist), DCC/ClaudeSetupCard.tsx, CC/profiles.ts login flow. Setup is about Bots/accounts/phone, not per-coding-agent install and sign-in steps with "Set up all". S.

38 not_applicable. T3's own support flow (clones T3 source, drafts a GitHub issue for T3). Tabs has docs/QA tooling instead.

39 partial. `CodeSession.pr` (protocol/src/index.ts:2594) polled by CC/finish.ts pollPrs; PR create in routes.git.ts `/pr`; ship card. No manual link/unlink, no PR-number copy chord, no thread chip in the composer. S.

40 have. ⌘-click opens beside (SessionsPanel `openCode`, `beside`), Stage split/grid (feat-stage-split-tabs), subagent tabs (components/SubagentTab.tsx).

41 partial. `/btw` in Bot chat (lib/commands.ts) sends a side note or runs a side turn; helper sessions via delegate_task (CC/delegate.ts). No side conversation seeded from a coding session with Add-to-chat. M.

42 missing. lib/popout.ts POP_TYPES excludes code sessions (docs, canvases, files only). Searched pop out/popout. Low value; M.

43 have. CC/runner.ts `pauseUntilReset` (holds as waiting, resumes at the lift time), tab banner "resumes at HH:MM" with Resume now (CodeSessionTab.tsx, `resume-now` route). Auto by default; no separate snooze option.

44 missing. Shortcuts are the fixed registry desktop/src/shared/appChords.ts (APP_CHORDS) and protocol/src/shortcuts.ts. No rules file, no when clauses. Searched keybindings.json, "when:" contexts. Proposal: a user override map for APP_CHORDS in settings + main/appKeys; M.

45 partial. D/pages/SettingsShortcuts.tsx + components/ShortcutList.tsx list every shortcut (one source: protocol/src/shortcuts.ts); only the quick-entry hotkey is recordable (ShortcutField.tsx). No conflict warnings or reset per command.

46 partial. Present: ⌘K, ⌘B sidebar, ⌘T/⌘N, ⌘J terminal, ⌘⇧D diff, ⌘⇧O files, ⌘⇧. stop, ⌘⇧M modes, ⌘⇧P plan, ⌘⌥1-3 layouts, ⌘⇧T reopen tab. Missing ⌘P, ⌘⇧F, thread find, send-and-next, stash draft, per-composer pickers. About 45 chords vs about 100.

47 partial. ⌘1-9 opens Nth Bot or pinned site (lib/shortcuts.ts `agentForDigit`), ⌘⌥↑/↓ Bots, ⌘⌥←/→ session tabs (tab/keys.ts), ⌥↑/↓ previous/next message (lib/keynav.ts). No Nth coding-session jump, no hold-to-show number hints on sessions.

48 missing. Ctrl+Tab steps in strip order (appChords `ctrltab`), not by visit history. DCC/tab/SessionSwitcher.tsx is a menu of 12 recents. Proposal: MRU list in lib/stage.ts with hold-Ctrl overlay; S.

49 partial. ⌘⇧T reopens the last closed tab (lib/stage.ts `reopen`); ⌘[ / ⌘] go back/forward inside a web tab only. No app-wide page history or sidebar Back/Forward buttons. M.

50 partial. components/KeyNav.tsx + lib/keynav.ts: region moves (Left/Right), J/K lists, Enter, Backspace, Home/End. No F6 region cycle, no F2 rename, no Shift+F10 menu, no screen-reader announcements for background status changes found. S.

51 partial. ⌘B toggles the rail (lib/railHidden.ts), rail resize removed (e2e comment in feat-sidebar-status-dots), Settings entry, Bot tiles accept drops (Sidebar.tsx `dropOn`, hooks useFileDrop). No Pull requests/Issues/Usage footer links with hide toggles. S.

52 partial. DCC/ReposSettings.tsx: label, path, base branch, permission mode, trusted, forge, git hooks, worktree dir, remove. No icon, pin or archive of a project. M.

53 partial. Per repo: `permissionMode`, `trusted`, `worktreeDir`, `base`; global default engine and model (routes.handoff.ts default-engine, coding.model setting). No per-project default model, fallback model, workspace mode, auto-pull, PR merge method, or provider allow-list. M.

54 missing. Settings resolve global then per-Bot (SettingsRegistry); no project layer, no Mixed state. Low value for Tabs's single-owner model.

55 missing. Searched setupScript, runOnWorktreeCreate, postCreate, project scripts. No named actions per project. Proposal: `scripts[]` on CodeRepo, run in the session terminal (DCC/tab/Terminal.tsx), plus a run-on-worktree-create hook in CC/git.ts addWorktree; M. Useful for dependency install in new worktrees.

56 missing. Searched t3.json, t3project, .code-workspace, worktreeLayout. Proposal: read a checked-in `.boathouse.json` (icon, worktree mode, setup scripts) when a repo is approved, behind the claude-code plugin; M.

57 missing. A CodeRepo is one path; no tracked extra folders, no per-repo worktrees. L; low for this owner.

58 missing. Searched worktreeLayout. Tabs worktree creation is fixed (CC/git.ts addWorktree, worktreeLocation setting). Low value.

59 partial. DCC/WorktreeSettings.tsx + CC/worktreesettings.test.ts: branch prefix, location (repo/folder/per repo), auto cleanup after merge/close, `/worktrees/report`. No sparse checkout, submodule mode, inactive-days cleanup, fast APFS checkout.

60 partial. plugins/routines: scheduled routines and a webhook trigger (server/src/plugins/routines/triggers.ts, `allowWebhooks`). Routines run a Bot, not a target thread; no payload placeholders, HMAC, filters, dedupe, deliveries log, thread-target modes. A webhook needs an external sender, so fake_only.

61 partial. Outside MCP (CC/outside.ts: list_repos, list_sessions, session_status, start_session, send_message, finish_session, stop_session), the Bot `code` tool (CC/tools.ts: start, message, finish, end, join, import) and delegate_task. No wait/configure/organize/handoff tools, no `boathouse thread` CLI (only bin/boathouse-daemon). M.

62 missing. Searched milestone (no product hits). Per-session SSE exists (routes.sessions.ts `/events/stream`) and ntfy notify (CC/codenotify.ts). Low value.

63 missing. Searched thread tag, hiddenThreadTags. T3 has no UI for it either. Not needed.

64 partial. CC/runner.ts `LOW_MEMORY_PCT` refuses/asks before starting when free memory is under 20% (needsConfirmation). No sidebar warning, no heaviest-agent list, no Move/Force stop. S.

65 not_applicable. No Android client; iPad keyboard is an iOS question; Ctrl letters already go to the shell in Tabs terminals off the Mac (shortcuts doc), so there is no tmux clash. Hold-to-quit is a minor desktop nicety.
