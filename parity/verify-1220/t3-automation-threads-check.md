# Independent check: automation + threads-projects, build 68a506a21 (2026-12-20)

Read-only, from git objects only. Format: id | agree | my status | evidence. "agree=no" means my status differs from the one given.

## automation

automation-01 | agree | DONE | engine.ts Engine class journaled replay; loader.ts watch() hot reload; workflows.test.ts:38 replay after restart, :165 new version beside old, :186 loader keeps last good. Labs-gated (index.ts:48).
automation-04 | agree | PARTIAL | workflows/ has no cron/webhook/schedule/trigger code (grep). Evidence is wrong on one point: the routine UI does have Weekdays (lib/routines.ts:84 FREQUENCIES). Still no issue/PR-opened trigger and no workflow-owned schedule.
automation-05 | agree | PARTIAL | engine.ts:53 ask(question, options, timeout) only; answer() takes optional reason and null withdraws (engine.ts:262). requireReason/description/answeredBy exist only for missions (missions/runner.ts:371-403), not workflows. No kind/data/links.
automation-07 | agree | DONE | pools.ts, engine.ts within + concurrency; signals-pools.test.ts:70 concurrency:1 FIFO, :89 within lock/restart/nested refusal.
automation-08 | agree | PARTIAL | missions/runner.ts:325-331 opt-in 5/20/80 ladder for missions only. No test anywhere references autoResume/ladderMs for missions (git grep over *.test.ts). Workflow engine has no auto-resume.
automation-09 | agree | PARTIAL | missions waitMerged (plan.ts:67, runner.ts:311-358) exists; no issues.*/pullRequests.* in workflow API; no test touches waitMerged/viewPr polling for missions.
automation-13 | agree | MISSING | Only Bot tools workflow_signal/store_read/store_write (workflows/tools.ts). outside.ts/outsidetools.ts tool list has no workflow tool. (tabs workflow CLI exists in daemon, but that is automation-12.)
automation-14 | agree | DONE | workflows/skill.ts, docs/skills/tabs-workflows/SKILL.md, authoring/grade.ts; authoring.test.ts:13 and :20.
automation-15 | NO | PARTIAL | routines/index.ts:24 codeSchema = repoId, engine, model, effort, destination, sessionId, send, settle. No per-task permission/interaction mode and no workspace strategy (project root vs worktree); startCodeRun passes none. Only routinerun.test.ts wantsSettle exists (settle only). Engine/model/effort/destination done.
automation-16 | agree | DONE_UNTESTED | routinerun.ts:21-37 new/continue/fresh, follows moved sessions, refuses discarded target. No test.
automation-17 | agree | DONE_UNTESTED | routinerun.ts send queue/steer, alreadyQueued skip. No test.
automation-21 | agree | DONE | hookrules.ts ops eq/ne/contains/startsWith/in/exists, coalesceSec 10-3600, DEDUPE_MS 7d, skipOlderSec up to 86400, held replay; hookrules.test.ts:14,24,49,60,77.
automation-23 | agree | DONE_UNTESTED | schedtools.ts + delegate.ts ORCH. Only cron/once (no interval or webhook), off until owner's agentSchedules switch, tainted sessions refused. outside.test.ts:90 only names. No behavioural test.
automation-24 | agree | DONE_UNTESTED | AutomationsSection.tsx has status dot, schedule, switch, Run now. T3 also has Edit; absent here. No test.
automation-25 | NO | DONE | Tests exist: routine-messages.test.ts "reminder exactly once ... 3 h old once is delivered (late)" and "missed cron reminder fires once at start()"; triggers.ts:199-208 grace for once. Difference: a non-reminder once task older than the grace is rejected, T3 runs it.
automation-26 | agree | PARTIAL | Status right, evidence wrong: plugins/recovery/service.ts (P28) installs a launchd agent for the main server with status and restart (service.test.ts). It reports unsupported inside the packaged Electron app (service.ts status()), so the owner's build cannot use it. docs/cli.md says login service not here.
automation-29 | agree | DONE | health/background.ts PROFILE_SCALE, pausedFor, 45 s leases, wired in finish/prwatch/pull/startengines; host.test.ts:36,:45.
automation-33 | NO | PARTIAL | delegate_task schema has task, title, engine, model, effort, machine, outputSchema. No role, no shared-isolation option (always new worktree), no wait mode, no runtime/interaction mode, no clientRequestId. Limits/cancel/status/send done.
automation-36 | agree | NEEDS_REAL_ACCOUNT | delegatemachine.ts + delegate_task machine arg exist; no delegate-with-machine test; needs a second paired computer.
automation-37 | agree | DONE | subagentModel.ts, SubagentTab.tsx read-only tab, tests subagentModel.test.ts, subagentTab.test.ts.
automation-38 | agree | DONE | Tasks.tsx Stop per live task (local_agent too, e2e fix-coding-tab-quieter), WorkRows cmd/middle-click opens tab. Minor: no Needs approval/input badges, no default-target setting.
automation-40 | agree | DONE_UNTESTED | outside.ts start_sessions (5/call), attachments (6). No test mentions start_sessions or attachments. Adjacent red: code tool parameter budget (baseline names).
automation-41 | NO | DONE_UNTESTED | Tools exist (search/organize/queue/edit/configure/transfer/session_events) but outsidetools.test.ts:31 covers only organize, list_queue, session_events. Not tested: search, configure, transfer. No answer-pending-question tool (deliberate, outside.test.ts:90 comment).
automation-43 | agree | DONE | bgtasks.test.ts holds session open while background agent runs, finishes once after follow-up.
automation-45 | agree | DONE_UNTESTED | wttools.ts worktree_list/status/handoff; wtlifecycle.test.ts:99 handoffRefusal only.
automation-46 | agree | DONE | outside.ts /mcp, bho_ tokens, scopes; outside.test.ts. Pairing-code tokens, not OAuth; loopback only.
automation-47 | agree | DONE_UNTESTED | OutsideAgents.tsx 3-step wizard with per-client snippet (claude, codex, cursor, other); fewer apps than T3, no palette entry or reachability gate. No test.
automation-48 | agree | DONE | OUTSIDE_LEVELS readonly/ask/auto (3 levels vs T3 5); outsidetools.test.ts:14 code works once and expires, :26 levels.
automation-49 | agree | PARTIAL | eventstream.ts is per-session subscribe only; session_events cursor poll; no cross-session stream, webhook, or workflow milestones.
automation-50 | agree | DONE | daemon tabs/thread.ts start/send/show/list/configure/stop, --wait exit codes, answers waiting question; tabs.test.ts.
automation-54 | agree | NEEDS_REAL_ACCOUNT | code-mcp agentsignin.ts, model.ts clientId/clientSecret/signInNeeded/checkedAt/muted; code-mcp.test.ts:93 uses fake redirect.
automation-55 | agree | NEEDS_REAL_ACCOUNT | gateway.ts per-session tokens; gateway.test.ts fake server only.
automation-56 | agree | DONE | model.ts projects[], projectDefaults mcp/disabledSkills; code-mcp.test.ts:52, projectdefaults tests.
automation-58 | NO | DONE_UNTESTED | Claim "not passed to the engine" is false: runner.ts denyRules() adds Skill(name) for settings.disabledSkills plus per-project skillDenyRules, used at runner.ts:1337 and :1534. Claude engine only (T3 also Codex, OpenCode). No test of the global rule (code-mcp.test.ts:86 covers per-session deny only).
automation-59 | agree | PARTIAL | Status right, reason wrong: per-session MCP and skill switches exist (code-mcp/model.ts ThreadSwitch.skills, :256 deny Skill(n), index.ts:129-138, tested code-mcp.test.ts:86). Missing: inheritance by delegated children (no copy in delegate.ts).
automation-61 | NO | PARTIAL | Session host exists (browsermcp.ts, delegate.test.ts:92 tool list) but tool_search lives only in Bot toolsearch.ts; it is not in the coding-session host list. No remembered-approvals Revoke/Reset list. Claude engine defers natively.
automation-62 | NO | PARTIAL | Host serves html_render, device_*, send_to_owner, rename_session, list_projects, request_secret. Absent: project create/clone/update/delete, theme, widget, environment, feedback, issue tools in the session host.

## threads-projects

threads-projects-04 | agree | DONE_UNTESTED | NewTabCoding.tsx:195 existing-worktree pick, :301-304 last/project model, :469 "On <branch>" entries. No test.
threads-projects-05 | agree | DONE | scratch.ts, scratchops.ts turnIntoProject; scratch.test.ts. Difference: deleteScratch can remove the folder (T3 leaves it).
threads-projects-08 | agree | DONE | SendVariants.test.ts, sendVariants.ts.
threads-projects-09 | agree | DONE | ScopeMenu.tsx projects + computers, search, Project settings, Add project; sessionScope.test.ts.
threads-projects-12 | NO | PARTIAL | palette.ts offers New session in..., no project, copy id/path/branch/link, restart, pin, settle, link PR, side chat, ports. Missing vs T3 catalog: snooze/wake, archive, project settings, pin project, show linked items/subagents, share with guest, triage. omnibox.test.ts only drill.
threads-projects-14 | agree | DONE | Finder.tsx Match case/Whole word/Regex; useCommands.ts:64; filesearch.test.ts, grepjob.test.ts.
threads-projects-16 | NO | PARTIAL | SessionsPanel menu has rename (F2), regenerate title, unread, pin, settle, snooze, never-settle, groups, copy submenu, project settings, archive, delete. No Hand off group in the menu (Move to project only by drag-drop :388, no Turn into project/Continue on another machine/Share with guest/Pop out entries). No test.
threads-projects-17 | agree | DONE_UNTESTED | menu items take (n) selections; only shift-click selection tested (codeSessionsList.test.ts:83).
threads-projects-20 | agree | DONE | lifesweep.ts 7d default 0-90, onMerge default on, keepPrs; lifecycle.test.ts:12.
threads-projects-23 | agree | DONE_UNTESTED | undoStack.ts 5 s, undoLast via keyRules.ts; undoDelete.test.ts covers delete undo only, not the stack.
threads-projects-24 | agree | DONE | ActiveSessions.tsx (different design: Active section top 5, chips); activeSessions.test.ts. Not a collapsing Working shelf.
threads-projects-25 | agree | DONE_UNTESTED | groups.ts, SessionsPanel group menu (rename/colour, settle all, ungroup, new session in group), helpers join parent group (delegate.ts:171). No icon/tint/group snooze. No behaviour test.
threads-projects-26 | agree | DONE | sessions/model.ts, Folders.tsx; codeSessionsList.test.ts:90,:100.
threads-projects-27 | agree | DONE | codeSessionsList.test.ts:90 repository/separate/override.
threads-projects-30 | agree | DONE | SideChat.tsx MoveProjectDialog (incl. no-project), FolderGone; sidechat.test.ts:31,:69. No Check again button.
threads-projects-31 | agree | NEEDS_REAL_ACCOUNT | movecode.ts, Handoff.tsx continueOnMachine; fake pack test only.
threads-projects-33 | agree | DONE | sidechat merge back, Details lineage + stopHelper; sidechat.test.ts:19.
threads-projects-35 | agree | NO_PACKAGE_BY_DESIGN | Nothing to migrate (no T3 V1 store). Citation is weak: the gap file says only "not_applicable" with no reason, and the row is not in backlog-2 section 0 or DECISIONS. Treat as owner-visible.
threads-projects-36 | agree | DONE | import.ts, importscan.ts (30 days preselect), ImportPane.tsx; import.test.ts, importscan.test.ts. No Pi.
threads-projects-38 | NO | PARTIAL | Not "not applicable": daemon tabs/misc.ts:169-176 and docs/cli.md ship `tabs triage` with a playbook (the T3 terminal fallback). Missing: palette action opening a no-project thread with the playbook and machine-facts file.
threads-projects-39 | agree | DONE_UNTESTED | routes.prs.ts linkPr/unlinkPr, palette link-pr, copy-pr(-number). No test.
threads-projects-40 | agree | DONE | Open beside in SessionsPanel, Stage split; stage.test.ts, stageGrid.test.ts.
threads-projects-42 | agree | DONE | popout.ts chat/code/web windows, chord popout; popOut.test.ts:155. Adjacent red test :142 covers viewer pop-outs (docs/deck), in baseline names.
threads-projects-46 | agree | DONE_RED | chords present; red: "every app chord has a description" and r5verify cheat sheet (baseline names).
threads-projects-47 | agree | PARTIAL | appChords agent:1-9 = Nth Bot, section:1-3, prev/next tab, session switch Alt+Arrows; no Nth coding-session jump, no hold hints.
threads-projects-48 | agree | DONE | recentTabs.ts RECENT_MAX 10, RecentSwitcher hold-Ctrl; recentTabs.test.ts.
threads-projects-49 | agree | DONE | stageHistory, back/forward/reopen chords; Stage-wide only.
threads-projects-52 | NO | DONE_UNTESTED | Claim "no project pin or archive" is false: protocol index.ts:3289 pinned/archived on CodeRepo, ReposSettings.tsx:199,:202 controls, icon/colour/iconImage. No test.
threads-projects-53 | NO | PARTIAL | ProjectDefaultsSchema (projectdefaults.ts:15-27): model, fallbackModel, workspace, autoPull, mergeMethod, submodules, engines, mcp, skills, commit style. No per-project permissions default, which T3 lists.
threads-projects-56 | agree | PARTIAL | projectfile.ts reads actions, worktreeLayout, ignoreRepositories from .tabs/project.json only. No iconPath, thread mode, submodule or sparse keys, no schema.
threads-projects-57 | agree | DONE | multirepo.ts (.code-workspace, 128 folders), per-repo diff/checkpoint (diffrepo.ts, checkpoint.ts:155,:409); multirepo.test.ts.
threads-projects-58 | agree | DONE | wtlayout.ts approval by exact string, 10 min; wtlayout.test.ts.
threads-projects-59 | agree | DONE | WorktreeSettings.tsx branch naming/prefix/instructions, cleanup rules, Delete now; wtcleanup.ts; wtlifecycle.test.ts.
threads-projects-60 | agree | DONE_UNTESTED | routinerun.ts + hookrules.ts; hookrules.test.ts covers webhook half; routinerun.test.ts covers settle only.
threads-projects-61 | agree | PARTIAL | CLI project add/rename/remove/list (daemon tabs/project.ts) but no MCP project create/clone/update/delete, no handoff/import tools; adjacent red: code tool parameter budget.
threads-projects-62 | agree | PARTIAL | per-session poll only (eventstream.ts, session_events); no webhook, cross-session or workflow/PR milestones.
threads-projects-65 | NO | PARTIAL | Not wholly N/A: desktop has hold-to-quit and double-press (events.ts:129 quitMode, windowLifecycle holdToQuit) and terminal-aware key rules (keyRules.ts). Missing: the Direct quit option. iPad and Android parts are out of scope (DECISIONS Q8 for Android). Not listed in backlog-2 section 0.
