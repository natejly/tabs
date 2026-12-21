# QA plan for the pre-install round (2026-12-20)

Planned only; nothing was built, merged, run or edited to produce this file. Sources: DECISIONS.md (Design decisions, QA back on, Native Mac look, QA skip, Build every row), MERGED-DURING-SKIP.md (173 unique PRs, #1538 is listed twice, list read at 175 lines), audit-1219/parity/*.md, audit-1219/baseline/, audit-1219/{tabs,tabs2,fixes}/, the six paused workflows' journals, and the test layout of wt.noindex/nm-shots (HEAD 7bc2d5f89, merge of #1686).

Reading limits, said plainly: I read DECISIONS.md and MERGED-DURING-SKIP.md in full; the parity reports' Left out and QA later sections, the baseline triage files, the audit backlog summary and the journals' result entries. I did not read every body line of every parity report or the 36 fixes reports; their QA lines were already copied into MERGED-DURING-SKIP.md.

## 0. What the round has to cover, in numbers

- 173 PRs merged during the skip, 14 areas below. No parity PR shipped an e2e/pr spec (the skip forbade it), so every area needs new specs; the list of new specs below is the work.
- MERGED-DURING-SKIP.md is still being appended by merge agents: it had 172 lines when I started and 175 when I generated this file (#1683 P114 tags, #1687 P102 rest, #1688 P123 dictation arrived meanwhile and are included). Not merged yet, so not in it: P115 (sidebar resize), P87 (browser profiles), P64 (the `tabs` CLI), P107, P68 and the NM-* native-Mac packages; P98 (certificate interstitial) was a spike with no code. The QA round starts by regenerating the PR list from `git log origin/build` since fcaede318 and adding any late arrival to its area; the area tables list the specs to re-run for each.
- Baseline is old: audit-1219/baseline/ was taken at fcaede318, about 170 merges ago. The first QA step is a new baseline on the QA commit; Section 2 lists the old one.
- Open audit highs that no merged PR fixes (found by audit-round2, in audit-1219/tabs2/): content-01 Library HTML opened as a web page can read the Bot's other Library files and reach the internet (desktop/src/main/htmlPages.ts); agent-internals-01 destructive.ts unwrap loses the real command behind long-form wrapper flags (`timeout --signal KILL 5 git push --force`); mcp-packages-01 macOS MCP sandbox leaves signals, LaunchServices and cfprefsd open. They belong to the security pass; they are findings to confirm and hand to builders, not QA fixes.

## 1. Areas

Heavy run = one `heavy.sh` job: typecheck, a package test suite, a build, or one Playwright project/spec batch. New specs are named `packages/desktop/e2e/pr/<name>` (slug rule, see Section 2) unless marked unit. Every spec cited below was found by grep in wt.noindex/nm-shots; "red on baseline" means it is in audit-1219/baseline.

### Coding sessions and providers

**PRs (36)**

- #1512 feat/local-models-picker: every running local model server (llama.cpp etc.) shows in the model picker.
- #1518 coding-tab-borrow-smooth-e2dd: coding tab smoother timeline (desktop).
- #1530 feat/parity-p13: start a session in an existing worktree from the start box; lineage running count.
- #1535 feat/parity-p09: Edit from here under owner messages rewinds to before that message, puts it back in the composer, optional keep-files.
- #1536 fix/audit-a06-claude-code-approvals: restart card shows whole one-line command, web leak check without taint plus WebFetch taint, git operand path rules, checkout edits carded.
- #1540 fix/audit-a02-claude-plan-client: claude-plan client fixes: fold reminder tagged <ctx-nudge/> and skipped by fp() so it no longer forces a respawn each round,...
- #1548 fix/audit-a01-grok-cursor-cli-isolation: grok/cursor chat fails on non-Tabs MCP calls, strict review JSON, 8 MB line cap.
- #1549 feat/parity-p42: dividers for compaction, /clear and handoff, Run interrupted + Retry, previous/next turn buttons in the coding transcript.
- #1550 feat/parity-p21: step-through coding question panel (number keys, Previous, Markdown) and request_secret private card for coding sessions.
- #1551 fix/audit-a16-claude-code-sessions: owner Claude Code sessions load folder-local and enabled-plugin MCP servers from the session's profile, session delete removes its clean worktree,...
- #1568 feat/parity-p85: Claude Workflow tasks show as one row with nested agents and Stop entire workflow.
- #1586 fix/audit-a17-engines-stop-races: Stop before spawn/turn-start honoured for Cursor, Grok, Codex; Codex attended check uses the session's own account; list_engines marks...
- #1595 feat/parity-p74: @model chips (steer delegation) and #PR references in the coding composer.
- #1597 fix/audit-a19-approval-routes: code-scoped tokens limited to claude_code approvals, wrapper programs never always-rememberable, boot recovery and revived-card fixes, no iOS rule...
- #1615 feat/parity-p14: coding notification delivery modes + in-app toast, customizable session rows, row hover card, Bot drafts in Unsent drafts.
- #1616 feat/parity-p12: project actions from .tabs/project.json with setup/settle runner, owner run routes, per-repo switch (default off).
- #1621 feat/parity-p23: coding model picker (search, Cmd+1..9, favorites reorder, hide, custom names), speed/1M/Ultrathink options, effort keys, fallback model, limit...
- #1622 feat/parity-p24: Usage page prompt-cache hit rate and savings card (server range report + desktop).
- #1627 fix/audit-a22-providers-local-models: stream-truncation errors, local review timeout/retries, keyless ChatGPT copy and plan-limit hints, 'auto' background sentinel (Haiku pickable),...
- #1628 fix/audit-a34-coding-tab-ui: coding tab UI fixes (diff follows the agent, commit sheet seen list, Esc interrupts before unsplit, ref-counted session timers, crews-ready keep,...
- #1633 fix/typecheck-drift-1219: added the missing mcp_app case to the exhaustive oneLine switch in claude-code/tools.ts (broke after #1601).
- #1639 feat/parity-p99: ACP engine (Other agents) restored and wired, OpenCode through it, Settings card + registry browse.
- #1651 feat/parity-p12-rest: Project actions menu in coding Details, dev-server actions open the in-app preview and can be stopped.
- #1652 feat/parity-p39: Sessions list project folders, thread groups (beta), multi-select and row menu, pin drag order, Mod+Z undo, PR link/copy chords, project settings...
- #1654 feat/parity-p09-rest: checkpoints for repo checkout, any worktree and plain folders (shadow repo), turn-range and ignore-whitespace diffs, pulled/merged files marked,...
- #1656 feat/parity-p38: start box Cmd+Enter background start, session Cmd+Alt+Enter send-and-next, shift-click models fan out into a session group.
- #1658 feat/parity-p37: worktree lifecycle (delete with session, auto cleanup with 3 keep levels, staged setup with cancel and setup-actions stage,...
- #1662 feat/parity-p21-rest: files attached to coding question answers (up to 100, text inline, images/PDF by path) and a collapsible question panel.
- #1663 feat/parity-p104: subagent child-thread tabs (sub: codeview), Settings > Chat 'Opening subagents', agents pill list, Show more/less.
- #1664 feat/parity-p13-rest: side chats (/side, /btw, Details, ⌘K), merge back, move session to another project, folder-gone recovery banner, project/computer filter in...
- #1665 feat/parity-p15: snooze (presets, custom, indefinite, Woke pill), auto-settle (idle days, PR merged/closed, never per session), archive that blocks new messages...
- #1668 feat/parity-p40: per-project defaults and settings inheritance (project model/workspace/merge method/engines/MCP/skills, branch naming, submodules, agent credits,...
- #1681 feat/parity-p24-rest: Usage page limits view, price/alias/filter/retention, speed and hourly split.
- #1682 feat/parity-p103: setting 'Open panels proactively' (off by default) opens Diff, Pull request and subagent tabs in the background after a turn or subagent start.
- #1683 feat/parity-p114: free-text thread tags on coding sessions and Bot threads, plus a setting (off) that hides tagged threads with their helpers and side chats.
- #1687 feat/parity-p102-rest: coding panel '+' menu with unavailable reasons, per-file scroll memory, click opens preview tab, maximized state saved.

**Behaviours to verify**

- Thread tags and the Hide tagged threads setting (#1683); coding panel + menu, per-file scroll memory, maximize state (#1687). Start a session: start box, existing worktree (#1530), new worktree staged setup with cancel (#1658), clone/add project (#1531 in Diffs area), project defaults and scope selector (#1668), Cmd+Enter background start and shift-click model fan-out (#1656).
- Rewind: Edit from here with and without Keep files; checkpoints for the repo checkout, any worktree and plain folders, Undo/Redo/Rewind; Codex rollback is fake-only (#1535, #1654). Dividers for compaction, /clear and handoff, Run interrupted + Retry, turn arrows (#1549).
- Question panel, number keys, files attached to answers, request_secret private card (0600 file deleted at session end) (#1550, #1662).
- Approvals: restart card shows the whole command, git operand path rules, checkout edits carded (#1536); code-scoped tokens only reach claude_code approvals, wrapper programs never always-rememberable (#1597); in-checkout Bot starts always take a card, per-agent start approvals, plugin/profile MCP servers load (#1551).
- Engines: Stop right after send honoured for Claude, Codex, Cursor, Grok; Codex ChatGPT profile refused for Bot messages; list_engines text (#1586). Grok/Cursor chat fails on non-Tabs MCP calls, strict review JSON, 8 MB line cap (#1548). ACP/OpenCode engine and registry (#1639). Local model servers in the picker (#1512). Provider fixes: truncation errors, Haiku as Background model, keyless ChatGPT copy, reasoning replay (#1627). Claude plan client respawn/eviction (#1540).
- Model picker (search, Cmd+Shift+K, Cmd+1..9, favourites, hide, custom names), speed/1M/Ultrathink, fallback model, limit snooze, compaction settings (#1621); @model chips (#1595); Usage page (#1622 cache card, #1681 limits/hourly).
- Sessions list: folders, thread groups, multi-select, pin order, Mod+Z undo (#1652); snooze, auto-settle (default 7 days ON), archive refusal, Settled paging (#1665); side chats, move session, folder-gone banner, project filter (#1664); notification delivery modes and session rows (#1615); proactive panels (#1682); subagent tabs (#1663); Claude workflow rows (#1568); project actions (#1616, #1651); coding tab smoothness and UI fixes (#1518, #1628).

**Existing specs that cover them**

- e2e/pr/feat-code-tab.spec.ts
- e2e/pr/feat-code-tab-t3.spec.ts
- e2e/pr/feat-code-tab-stage.spec.ts
- e2e/pr/harden-code-tab.spec.ts
- e2e/pr/feat-cc-rewind.spec.ts
- e2e/pr/feat-cc-subagent-group.spec.ts
- e2e/pr/feat-cc-live-events.spec.ts
- e2e/pr/coding-tab-borrow-smooth-e2dd.spec.ts
- e2e/pr/feat-coding-session-wins.spec.ts
- e2e/pr/feat-coding-active-sessions.spec.ts
- e2e/pr/fix-coding-session-resume.spec.ts
- e2e/pr/feat-codex-engine.spec.ts
- e2e/pr/feat-cursor-cli-engine.spec.ts
- e2e/pr/feat-acp-engine.spec.ts
- e2e/pr/feat-remote-codex-cursor.spec.ts
- e2e/pr/feat-background-model-picker.spec.ts
- e2e/pr/feat-usable-models-only.spec.ts
- e2e/pr/feat-worktree-settings.spec.ts
- e2e/pr/fix-session-auto-move.spec.ts
- e2e/pr/plugin-p5a-claude-code.spec.ts
- e2e/pr/plugin-p5b-code-coding.spec.ts
- e2e/pr/feat-details-subagent-cards.spec.ts
- e2e/pr/feat-coding-details-usage.spec.ts
- server plugins/claude-code/*.test.ts (a06approvals, checkpoint, git, startengines, endsession, sidechat, remotespawn, ownerphone, settings, worktreesettings)
- server plugins/codex-cli/codex.test.ts, parity.test.ts
- server plugins/cursor-cli/cursor.test.ts
- server plugins/cli-chat/client.test.ts, providers.test.ts
- server plugins/acp-engine/*.test.ts
- server plugins/claude-plan/*.test.ts
- server plugins/usage/limits.test.ts, range.test.ts, thread.test.ts
- desktop src/test/codeTimeline.test.ts, codeDock.test.ts, codeStartOptions.test.ts, codeSettingsParity.test.ts

**New or updated specs needed** (6 e2e, plus unit where listed)

- qa-coding-start-rewind.spec.ts (start in worktree / existing worktree, Edit from here, Undo/Redo via the code-session stub)
- qa-coding-questions-secret.spec.ts (question panel keys, request_secret card)
- qa-coding-sessions-list.spec.ts (folders, groups, multi-select, undo, snooze/settle/archive)
- qa-coding-model-picker.spec.ts (Cmd+Shift+K, favourites, @model chip, fallback chip)
- qa-coding-side-chat-move.spec.ts (side chat, move session, folder-gone banner)
- qa-coding-usage-page.spec.ts (cache card, limits view)
- unit: engine Stop-race tests for Codex and Cursor fakes if not already present in a17 coverage

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- Throwaway repo + worktree with the real `claude` CLI: tiny prompt creates one file; Diff shows it; Edit from here (with and without Keep files) restores/keeps it; Stop immediately after send (race fix #1586); AskUserQuestion with two questions answered by keys 1-9; request_secret card and file removal; Retry after Stop.
- Same with real `codex` (tiny prompt, Stop race, Edit from here on the second message to exercise rollback, ChatGPT profile refused for Bot messages is a fake-only unit).
- claude plan client (#1540): two tiny sequential turns to see no forced respawn each round (read the cache_read figure in the usage row).
- Cursor and Grok: no live run (accounts absent); keep to the fakes.

**Security review**

- Approval routes (#1597, #1536, #1551): code-scoped token reaches only claude_code approvals; wrapper programs never always-rememberable; git operand rules.
- CLI isolation (#1548): grok/cursor tripwire and server-name match (unverified against real streams).
- request_secret (#1550/#1635): 0600 file, deleted at session end, not logged.
- Move session between projects (#1664) and session MCP loading from profile folders (#1551): no cross-profile leak.

**iOS Simulator**: Not in this area directly; phone routes (/events, /approval, /steer, /model) are in the iOS area and must keep non-iOS device tokens at 403.

**Estimated heavy runs**: 9 heavy runs: 2 unit (server claude-code subset, desktop), 6 e2e (large-dark old+new coding specs in 3 batches, small-dark for the narrow-layout rows, light only for session rows), 1 live-CLI batch (serial).

### Diffs, files, git, PRs and issues

**PRs (24)**

- #1529 fix/audit-a10-files-move-data-loss: moving/renaming a big or non-UTF-8 text file keeps its bytes, file_read errors on oversized files, readFileSafe checks ino/dev under root.
- #1531 feat/parity-p25: add a project (clone from URL, new project, Initialize Git, Publish via gh, OS folder drop).
- #1539 feat/parity-p17: Go to file (Cmd+P) and Search in files (Cmd+Shift+F) in coding sessions, with find/grep owner routes.
- #1541 feat/parity-p10: background origin fetch, Pull (ff-only) and optional auto-pull, searchable branch picker with remote branches and New branch.
- #1546 feat/parity-p26: editor picker with remembered choice, line goto, reply file links with right-click menu (Open/Reveal/Copy path).
- #1547 feat/parity-p31: Files tree (persisted expansion, folder flattening, type icons, resizable column, search, expand/collapse all, context menu, drag to composer,...
- #1560 feat/parity-p46: file viewer: autosave, live reload, md/mermaid/ipynb/image/audio/video previews, large-file slices.
- #1566 feat/parity-p102: coding file tabs as Stage tabs with a reusable italic preview tab (double-click tree row), Keep open, per-file tab.
- #1588 feat/parity-p113: archive, SQLite, EPUB, font and audio viewers in Files (server inspect routes).
- #1603 feat/parity-p04: PR watching (per-PR watch wakes Bots on failed check/comment/conflict), code_pr Bot tool (read, comment, review, ci_logs, ci_rerun, link), linked...
- #1607 feat/parity-p08: Diff view gets Uncommitted scope, refresh, base-ref picker, wrap/whitespace/context/colour-blind options, hide tests, resizable tree, find, viewed...
- #1608 feat/parity-p11: per-file commit dialog, AI PR title/description (PR template), commit style setting, action phase.
- #1618 feat/parity-p02: select lines in Diff, Files and transcript, Quote/Comment become composer chips sent to the agent with file:line.
- #1638 fix/audit-a34-open-in-editor: per-file Open in editor button in the coding diff (reuses P26 openIn, opens at first added line).
- #1641 feat/parity-p29: Pull requests page (plugins/pulls): groups, filters, sorts, saved views, PR summary and timeline, merge/close/update/revert actions, hover cards,...
- #1644 feat/parity-p08-rest: Diff view: commit sha links open Commits, "Open in Diff" from Changes card and edit rows, Open file, changed-image preview, Load full patch for...
- #1645 feat/parity-p04-rest: code_pr diff/threads/reply/resolve/create/update/merge/line comments, merge-queue drop wake, 30 s checks poll, header eye + PR state,...
- #1649 feat/parity-p30: PR 'Files changed' review tab (threads, pending line comments, submit review), PR checkout into a thread (owner start `pr`), agent hand-off menus.
- #1655 feat/parity-p10-rest: P10 rest: per-file +/- counts, pushed codegit event (Details stops polling), fetch interval setting, PR checkout by number/URL, pull/switch for...
- #1660 feat/parity-p11-rest: commit on a new branch (protected branch offers it), writer-model setting, semantic/custom branch naming, git progress (phase, hook, last line),...
- #1666 feat/parity-p17-rest: Go to file fuzzy match with highlights, watched per-worktree file index with .ignore and ripgrep narrowing, Cmd+K entries for Go to file / Search...
- #1672 feat/parity-p31-rest: Files tree rest (Open with, default-app open, Download route, Option-drag to OS, breadcrumb sibling menus, hide tree, Cmd+F search).
- #1678 feat/parity-p26-rest: P26 rest: JetBrains/Kiro/Antigravity editors, installed-editor detection, SSH remote open (vscode-remote/zed/Gateway), relative reply file links...
- #1679 feat/parity-p25-rest: P25 rest: clone jobs (stages, cancel, retry, SSH/HTTPS fallback, host folders, GitHub picker), New project colour/icon + private repo, Bot code...

**Behaviours to verify**

- Diff view: Uncommitted/Branch/Turn/Commit scopes, base picker, wrap/whitespace/context/colour-blind, hide tests, tree resize, Cmd+F, viewed ticks, sha links, Open in Diff, Open file, Load full patch over 200 KB, per-file Open in editor (#1607, #1644, #1638); line selection with Quote/Comment chips (#1618).
- Files: tree (persisted expansion, flattening, icons, search, drag to composer, breadcrumbs, Open with, Download, Option-drag) (#1547, #1672); file viewer autosave, live reload, md/mermaid/ipynb/media, 5 MB slices (#1560); archive/SQLite/EPUB/font/audio viewers (#1588); file tabs with reusable preview tab (#1566); Go to file and Search in files, watched index and .ignore (#1539, #1666); editor picker, reply file links, JetBrains/SSH open (#1546, #1678); move/rename of a big or non-UTF-8 file keeps bytes (#1529).
- Git: background fetch, Pull ff-only, auto-pull, branch picker, New branch, per-file +/- counts, codegit event, PR checkout by number/URL (#1541, #1655); per-file commit dialog, AI PR text, commit style, commit on a new branch, Stop, progress (#1608, #1660).
- PRs and issues: PR watching, code_pr tool (all actions), GitLab/Azure/Forgejo against fakes, linked PRs, header eye (#1603, #1645); Pull requests page with groups, filters, merge/close/revert, hover cards (#1641); PR Files-changed review tab, PR checkout into a thread (#1649); add a project: clone/new/init/publish and clone jobs (#1531, #1679). Issues surface: none merged yet, nothing to QA (note it).

**Existing specs that cover them**

- e2e/pr/feat-code-diff-v2.spec.ts
- e2e/pr/feat-cc-t3-diffs.spec.ts
- e2e/pr/feat-workbench-file-review.spec.ts
- e2e/pr/feat-tab-terminal-files.spec.ts
- e2e/pr/wt-files.spec.ts
- e2e/pr/qa-files-computer-1025.spec.ts
- e2e/pr/feat-viewer-shell.spec.ts
- e2e/pr/feat-md-edit-in-place.spec.ts
- e2e/pr/feat-office-viewer-editor.spec.ts
- e2e/pr/feat-code-import-search.spec.ts
- e2e/pr/feat-code-scratch.spec.ts
- server plugins/claude-code/git.test.ts, routes.git.test.ts, checkpoint.test.ts, filesearch.test.ts, remotefiles.test.ts, addproject.test.ts
- server plugins/pulls/pulls.test.ts, review.test.ts, credits.test.ts
- server plugins/files/*.test.ts (disk, editops, actions, attread)
- server a30.test.ts (needs the duplicate /prs route fixed; #1645 did that)
- desktop src/test/diffModel.test.ts, docDiff.test.ts, lineDiff.test.ts, filesTree.test.ts

**New or updated specs needed** (6 e2e, plus unit where listed)

- qa-diff-view-options.spec.ts (scopes, options, viewed, Cmd+F, sha links)
- qa-files-tree-viewers.spec.ts (tree restore, drag to composer, archive/sqlite/epub viewers)
- qa-go-to-file-search.spec.ts (Cmd+P, Cmd+Shift+F, .ignore)
- qa-git-pull-branch-commit.spec.ts (fake origin: Pull, picker, commit dialog, new-branch commit)
- qa-pulls-page.spec.ts (fake gh/glab: list, review tab, merge, hover card)
- server unit: fake-forge contract test per code_pr action

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- Throwaway repo with a local bare "origin" under $TMPDIR (no real remote): real git for fetch/pull/branch/commit/checkpoint; no live CLI needed except one tiny real-claude edit to see the Turn diff and Open in Diff.
- Real GitHub through gh is read-only probes only (DECISIONS): `gh pr list` and `gh pr view` on a public repo for the PR list shapes; no comment, merge, review or create.

**Security review**

- Path handling in Files move/rename/download/Open with (refuses scripts) and the secret-file list in Go to file and in phone reads.
- Forge CLIs: gh/glab/az/tea run through arg arrays, never a shell; PR title/body from model text not interpolated.
- Option-drag out and Download routes: path traversal and symlink escape (ino/dev check from #1529).

**iOS Simulator**: Phone diff/files reads are tested in the iOS area (phoneReview gate, secret files locked).

**Estimated heavy runs**: 10 heavy runs: 3 unit, 6 e2e (large-dark, small-dark for narrow Files, light for diff colours), 1 git fixture run (no Electron).

### Terminal

**PRs (1)**

- #1659 feat/parity-p45: terminal off Dev mode, find bar, context menu, links, prompt keys, split and list, command labels and running dot, confirm close, worktree...

**Behaviours to verify**

- Terminal works off Dev mode: Cmd+N/W/D inside it, find bar, context menu, links on wrapped lines, prompt keys, split and list, command labels and running dot, confirm close (SIGHUP), worktree restore, size and screen-reader settings (#1659).
- Related merges in other areas to cross-check here: shell scrollback on disk and launchd service (#1631), terminal .exit file and remote tmux recovery (#1620), terminal Add to chat (#1648), terminal in a pop-out session window (#1570).

**Existing specs that cover them**

- e2e/pr/feat-newtab-terminal.spec.ts (red on baseline)
- e2e/pr/feat-coding-terminal-cmdj.spec.ts
- e2e/pr/feat-tab-terminal-files.spec.ts
- e2e/pr/fix-terminal-cutoff.spec.ts
- e2e/pr/fix-terminal-tab-icon.spec.ts
- e2e/pr/fix-codex-terminal-r5.spec.ts
- e2e/pr/feat-spectate-resume-terminals-pending.spec.ts
- server plugins/claude-code/remoteshell.test.ts (red on baseline, fix in triage-server-coding.md)
- desktop src/test/codexTerminalR5.test.ts

**New or updated specs needed** (2 e2e, plus unit where listed)

- qa-terminal-chords.spec.ts (Cmd+N/W/D, find bar, context menu, confirm close, outside Dev mode)
- qa-terminal-restore.spec.ts (deleted-worktree restore, scrollback after server restart)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- None required. One tiny real `claude` run in a session terminal to see the live pty is optional (<$0.05).

**Security review**

- Terminal links open only http(s)/file with a prompt; paste and drop into the pty; confirm-close kills only the pty it owns.

**iOS Simulator**: None (iOS has no terminal).

**Estimated heavy runs**: 4 heavy runs: 1 unit, 3 e2e (large-dark, small-dark, light).

### Composer and chat

**PRs (14)**

- #1543 feat/parity-p19: Cmd+F find bar in Bot chats with server-side whole-session search and highlights.
- #1552 feat/parity-p41: code-block wrap and markdown preview toggles, Mermaid Retry, table copy menu, GitHub alert callouts.
- #1604 feat/parity-p06: Chat settings (send shortcut, Bot tool-call failures-only filter, paragraph streaming, 32 KiB large-paste attachment).
- #1609 fix/audit-a32-chat-shell-streams: chat shell reload keeps entries, no stream for read-only chats, cache writes keyed correctly, ArrowUp queued edit, raw-html check outside fences.
- #1611 fix/audit-a33-chat-shell-a11y: outbox 5-min auto-replay cap, approve-key repeat/in-view guard, image preparing send gate, model pick failure feedback, fixed Undo wording,...
- #1619 feat/parity-p20: pasted API keys in the Bot composer become chips to save to the vault (reference inserted), setting secretPasteGuard default on.
- #1635 feat/parity-p20-rest: P20 second pass: key chips in the coding composer, a lone pasted key fills an open secret request, typed-key send confirm, restored CodeComposer...
- #1637 feat/parity-p06-rest: rest of chat package (Zen/failures tool filter incl. coding, prompt history, focus redirect, folder drop, 120k cap, banner stack, compact chip,...
- #1643 feat/parity-p112: prompt stash, Mod+S in both composers stashes/restores drafts with files and chips, badge menu, 100 cap, 24h upload expiry.
- #1646 feat/parity-p16: palette lists coding sessions (full-text, projects, drill submenus, Cmd+1-9 picks), action catalog (copy ID/path/branch/link, restart, pin,...
- #1648 feat/parity-p02-rest: side chat from a reply selection, Read from here, Reply chip, editable/persistent/copyable review chips with Undo, gutter marks for waiting...
- #1653 feat/parity-p43: skills in composer and Bot chat ($ picker, :name expander, skill chips, Codex skills, Hidden skills setting).
- #1661 feat/parity-p19-rest: find in coding sessions, plan steps searched, Zen lifted while finding.
- #1688 feat/parity-p123: dictation (mic, Cmd+D) in chat, coding and Sessions composers, Settings > Voice page, local speech model management (use existing, GPU/CPU, idle...

**Behaviours to verify**

- Find in Bot chats and coding sessions: Cmd+F focus rules, match older than loaded rows, split tiles, Zen lifted (#1543, #1661).
- Chat settings: send shortcut modes with IME/slash popup/busy turn, failures-only filter, paragraph streaming, 32 KiB paste attachment, Zen, prompt history, focus redirect, folder drop, 120k cap, banners, Compact chip (#1604, #1637).
- Shell stability: reload keeps entries, thread switch shows skeleton, ArrowUp queued edit, offline outbox cap, approve-key repeat guard, image preparing gate (#1609, #1611).
- Voice (#1688): dictation mic and Cmd+D in chat, coding and Sessions composers, Settings > Voice page, local speech model management (use existing, GPU/CPU, idle unload); mic permission prompt; nothing leaves the Mac. Thread tags and Hide tagged threads (#1683) are in the Coding area.
- Chips and drafts: key-paste vault chips in both composers (#1619, #1635), prompt stash Mod+S (#1643), skills `$` and `:name` (#1653), reply/selection chips, side chat, Read from here (#1648), palette with sessions and actions, recent-tab switcher, hold hints (#1646). Markdown rendering: code wrap, preview toggle, Mermaid Retry, table copy, alerts (#1552).

**Existing specs that cover them**

- e2e/composer.spec.ts
- e2e/palette.spec.ts
- e2e/pr/feat-chat-composer-t3.spec.ts
- e2e/pr/feat-composer-modes.spec.ts
- e2e/pr/feat-unified-composer.spec.ts
- e2e/pr/fix-queued-edit-remove.spec.ts
- e2e/pr/fix-optimistic-send.spec.ts
- e2e/pr/fix-chat-rendering.spec.ts
- e2e/pr/fix-chat-state-truth.spec.ts
- e2e/pr/feat-chat-states-gallery.spec.ts
- e2e/pr/feat-keyboard-nav.spec.ts
- e2e/pr/feat-one-chat-per-bot.spec.ts
- e2e/pr/friction-2026-11-05-m1.spec.ts .. m5 (markdown)
- desktop src/test/composer.test.ts, composerDrafts.test.ts, keybindings.test.ts, palette.test.ts
- server chatprefs.test.ts, chatrules.test.ts

**New or updated specs needed** (5 e2e, plus unit where listed)

- qa-chat-find.spec.ts (Cmd+F in Bot chat and coding tab, scoped to the visible chat)
- qa-composer-send-modes.spec.ts (each mode, IME, 40 KB paste, history, stash)
- qa-composer-chips.spec.ts (vault key chips, selection chips, skills picker)
- qa-palette-sessions.spec.ts (Cmd+K sessions/actions, switcher, hold hints)
- qa-markdown-blocks.spec.ts (wrap, preview, mermaid retry, table copy, alerts)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- Tiny real `claude` coding turn to confirm skills `$`/`:name` expand and chips reach the agent (<$0.10); hide a skill and confirm the CLI no longer sees it (#1653 live-CLIs-not-run).
- Tiny real `codex` turn for the Codex skills path.

**Security review**

- Key paste guard (#1619): keys never reach the model or the transcript, vault reference resolves in a tool only; send blocked while a chip is pending.
- Large paste and folder drop: size caps, no path outside the dropped folder is read.

**iOS Simulator**: None.

**Estimated heavy runs**: 9 heavy runs: 2 unit, 6 e2e (hidden-chat selector fix must land first), 1 live.

### Agent loop, tools and orchestration

**PRs (14)**

- #1522 fix/audit-a03-loop-steer-cancel: loop steer/cancel/preempt/detached-run fixes (stuck cap, onSteer session, late-steer ordering).
- #1526 feat/parity-p44: html_preview tool renders agent HTML headlessly and returns PNG, height and console errors (inline html_render left out).
- #1563 fix/audit-a11-sandbox-runtime-stop: sandbox toolchain found under Finder PATH, Stop kills python_run/deck_build without adopting or a card, deck_build ignores stale .pptx, python...
- #1564 feat/parity-p59: typed session results (outputSchema) for outside start_session and delegate_task, plus search_sessions, rename_session, start_sessions outside tools.
- #1567 fix/audit-a20-crash-resume: crash recovery fixes (dismissed turns stay dismissed, plain resumed owner turn, taken message kept in queue until row exists, place() gated on...
- #1574 feat/parity-p71: mission typed step returns, workspace/read-only mode, mission_ask question, opt-in auto-resume ladder, wait-until-merged step (server only).
- #1578 fix/audit-a15-bot-exchanges-crew: Bot-to-Bot exchange failures reach replyTo-me senders, late routed replies return to main, wakes carry session and hop chain, crew Stop ends...
- #1580 fix/audit-a07a-missions-server: missions routes open to app clients plus an answer route, owner Stop pauses a mission, pause/stop/budget stop coding sessions and count their...
- #1596 fix/audit-a18-taint-latch: every tainted turn's sources latch the chat; memory UPDATE into labelled lines, naps and compressions in tainted turns are labelled; autorecall...
- #1598 fix/audit-a09-context-budget: model-derived fold threshold, summary-safe cli-chat trim, stricter recall/excerpts, persisted request-time clears, per-chat tool state cleanup,...
- #1605 fix/audit-a07b-missions-desktop: Mission view (app page via More) with pause/resume/stop/answer and a missions.need chat card.
- #1613 fix/audit-a28-web-fetch-search: web_fetch cut note, links/charset/entities in page text, sealed Brave key field in Settings, 20 s search timeout.
- #1626 fix/audit-a29-tool-schema-bugs: tool schema and small tool bugs (spill-sized read pages, web in Plan mode, shortened descriptions + test, write_document bad id, calendar clear...
- #1686 feat/parity-p44-rest: html_render publishes an HTML page inline (canvas, pictures embedded, 25 MiB), card zoom and full screen, Page width in chat setting.

**Behaviours to verify**

- Loop: steer then cancel/edit queued message mid-tool, owner preempts a Bot-to-Bot turn, per-tool cap on long runs (#1522); crash resume: dismissed turns stay dismissed, no duplicate or lost message (#1567); context budget, fold threshold, recall, restart keeps cleared results (#1598); taint latch: owner memory write refused after a tainted read, vault asks (#1596).
- Tools: html_preview PNG (#1526), html_render inline (#1686), python_run/deck_build under Finder PATH and Stop (#1563), web_fetch/search fixes and Brave key (#1613), schema and small tool fixes incl. Plan-mode web (#1626), start_session/delegate typed results, search_sessions, rename_session (#1564).
- Orchestration: Bot-to-Bot exchange failures reach the sender, crew Stop ends workers (#1578); missions: typed returns, auto-resume ladder, wait-for-merge, mission_ask (#1574), server routes, Stop pauses (#1580), Mission view and need card (#1605).

**Existing specs that cover them**

- server loop.test.ts, loop.detach.test.ts, loop.recover.test.ts, loop.resilience.test.ts, steer.test.ts, approvals*.test.ts, gatecore.test.ts, approvaltable.test.ts
- server plugins/missions/missions.test.ts, contracts.test.ts
- server plugins/crew/*.test.ts, plugins/agents/botmsg*.test.ts
- server plugins/steerplan/*.test.ts
- server eval/loop/loop.eval.test.ts (fake provider)
- e2e/pr/fix-bot-midturn-like-claude-code.spec.ts
- e2e/pr/fix-stop-during-send.spec.ts
- e2e/pr/feat-steerable-plan.spec.ts
- e2e/pr/feat-t3-orchestration.spec.ts
- e2e/pr/feat-router-delegate-thread.spec.ts
- e2e/pr/feat-crew-rooms.spec.ts
- e2e/pr/feat-crash-recovery.spec.ts
- desktop src/test/missionsView.test.ts, steerPlan.test.ts
- e2e/genui.spec.ts (30 tests red on baseline: tool_search setting)

**New or updated specs needed** (5 e2e, plus unit where listed)

- qa-loop-steer-cancel.spec.ts (queued edit/cancel mid-tool with the scripted model)
- qa-missions-view.spec.ts (pause/resume/stop/answer, need card)
- qa-crew-stop-worker.spec.ts
- qa-html-render-card.spec.ts (zoom, full screen, width setting)
- server unit: taint-latch regression across two turns; golden/strict snapshots reviewed on purpose (#1626 changed them)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- One tiny real `claude` turn per round of the loop eval is NOT planned; the fake provider covers loop logic. Live: a two-turn real Claude Code session delegated from a Bot is covered in the coding area.
- html_preview with real Chrome/Chromium present and absent (no-Chrome error text): no model call needed.

**Security review**

- Taint latch and memory/vault gates (#1596); destructive-command floors (open audit finding agent-internals-01: wrapper flags, see Section 3 audit-round2); delegation scope (#1564 message scope); crew authority (#1578).

**iOS Simulator**: Mission run from iOS is in the iOS area.

**Estimated heavy runs**: 9 heavy runs: 4 unit (server loop and plugins subsets in 2 runs, protocol, eval), 4 e2e, 1 chaos/eval run.

### Bots and their computers and VMs

**PRs (2)**

- #1554 fix/audit-a12-box-lifecycle: Bot computer lifecycle (image recheck, stop idle boxes on quit, per-Bot lock, 30 s docker timeouts, memory budget, snap cleanup, image pull).
- #1559 fix/audit-a23-box-security: host exec never honours ownerEnv, taint-gates xdotool in box_shell, show+vault throws, remote Stop/abort reach the host.

**Behaviours to verify**

- Box lifecycle: image recheck while a fallback box runs, stop idle boxes on quit, per-Bot lock, 30 s docker timeouts, memory budget, snap cleanup, image pull, reset leaves no -snap volumes (#1554).
- Box security: host exec never honours ownerEnv, xdotool taint-gated in box_shell, show+vault throws, remote Stop/abort reach the host, GUIDE text on a policy-only Mac (#1559).
- Pre-existing: Bot computer defaults, Computer tab, linked computers (a server test, "a Bot whose computer lives on a linked computer", is red on the baseline).

**Existing specs that cover them**

- server plugins/computer/*.test.ts (boxes, box-edit, box-chromium, handoff, jobs)
- server plugins/botcomputer/botcomputer.test.ts, remote.integration.test.ts
- server sandbox/sandbox.test.ts
- e2e/pr/feat-bot-own-computer.spec.ts
- e2e/pr/feat-computer-tab.spec.ts
- e2e/pr/box-screen-qa.spec.ts
- e2e/pr/computer-default-screen.spec.ts
- e2e/pr/feat-sandbox-output-card.spec.ts
- desktop src/test/boxes.test.ts, computerModule.test.ts, computer-settings.test.ts

**New or updated specs needed** (1 e2e, plus unit where listed)

- qa-box-lifecycle.spec.ts is not feasible without Docker; instead server unit test with a fake docker CLI for quit-stops-idle-boxes and per-Bot lock
- e2e: Computer tab states with the fake box (extend feat-computer-tab)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- None. Docker/Colima is not assumed on this Mac: check `docker info` first; if absent, the box lifecycle rows are fake-CLI unit tests and are reported as unverified, not skipped silently.

**Security review**

- Box exec: ownerEnv never reaches the host, xdotool after web content asks, vault values not shown in box_shell text; remote Stop reaches the host process (#1559). Part of the trust-boundary pass.

**iOS Simulator**: None.

**Estimated heavy runs**: 3 heavy runs: 2 unit, 1 e2e.

### Browser (owner tabs, Bot tabs, Chrome parity)

**PRs (34)**

- #1519 desktop-reliable-title-bar-9f83: title bar drag beside overflowing tab strip, Cmd+U/I at any width, Chrome-style tab strip.
- #1524 feat/parity-p03: picked element carries computed styles and React component name/source in the Bot attachment.
- #1525 feat/parity-p52: beforeunload Leave/Stay, HTTP Basic auth sheet, ERR_ code on load-failure overlay, quit-with-downloads prompt.
- #1528 fix/audit-a04-bot-browser-tabs-clicks: Bot browser closes failed tab_new tabs, hit-tests clicks, asks on destructive/consent/icon-button clicks, sends owner tabs back instead of...
- #1534 feat/parity-p36: Chrome-style Save link/image/page, media menu, Go to URL, Add to dictionary in web tabs, plus app-wide text field menu and Paste as Text.
- #1537 feat/parity-p53: long-press Back/Forward history list, swipe and mouse-button navigation, History page (Cmd+Y) and History menu.
- #1553 feat/parity-p88: Bot browser downloads (owner prompt per download, downloads action) and file chooser status.
- #1555 feat/parity-p47: web tab menu Reload/Hard reload/Duplicate/Close others/Close to the right, link drop on strip, Cmd+Shift+R.
- #1556 feat/parity-p48: page tab chips get loading spinner, audio speaker with mute, crash icon and guest auto-reload with backoff.
- #1558 fix/audit-a14-owner-browser-failures: owner browser clears fail card on navigation, shows crash/hang card, blocks loopback spellings of the server, spends popup gesture (max 5...
- #1561 feat/parity-p57: New tab lists local dev servers (lsof scan, setting serverDiscovery default On) with Stop; remote port forwarding left out.
- #1573 feat/parity-p35: link status bubble (update-target-url) at the bottom-left of browser tabs.
- #1575 feat/parity-p33: floating find bar with prev/next, Cmd+G/Shift+G/E, shared query across tabs, Edit > Find menu.
- #1576 feat/parity-p51: site info bubble on the lock (permissions, reset, clear site data), Not secure chip, Allow this time.
- #1577 feat/parity-p67: tab strip metrics after #1519 (min widths 40/56, 10px radius, 2px separator, 24px close, 8px inset, no hover recolour; CSS only).
- #1581 feat/parity-p49: tab strip closing mode (widths held on mouse close), slide animation for open/close/reorder, press-select.
- #1582 feat/parity-p69: web toolbar and omnibox metrics (46px bar, 34px round buttons, arrow glyphs, 40px suggestion rows, fades).
- #1583 feat/parity-p56: owner device toolbar, per-tab appearance override and page capture to browser-artifacts.
- #1585 feat/parity-p32: Tab hover card (title, domain, state) replacing native tooltip, via Tooltip card mode.
- #1587 feat/parity-p96: Pin tab / Unpin tab in the web tab menu: favicon-only 64 px chip first in the strip, no close button, kept across restarts, survives Close others.
- #1589 feat/parity-p62: annotation editor on Browser tabs (region, draw, erase, multi-target, comment, cropped screenshot with marks).
- #1591 fix/audit-a21-bot-browser-capabilities: Bot browser x/y click/hover (button, clickCount, modifiers), scroll by ref/point with position, back/forward/reload, F-keys and ctrl++,...
- #1600 fix/audit-a25-owner-browser-ux: popup menu and zoom, Cmd+P print, mailto/tel confirm, client-cert and screen-share pickers, Cmd+I/U/K kept in fields, html page release.
- #1614 feat/parity-p95: user tab groups in the browser strip (chip, nine colours, collapse, editor bubble, tab-menu actions, drag in/out, per Bot).
- #1640 feat/parity-p34: Chrome zoom steps, per-site zoom saved across restarts, toolbar zoom chip, Ctrl+wheel/pinch, View/page menu zoom items, Settings default zoom.
- #1647 fix/audit-a04-a21-rest: Bot browser follow-ups (A04/A21): popups as tabs, download notices, iframe reads, https and *.localhost previews.
- #1667 feat/parity-p55: import signed-in sessions from Brave, Edge, Arc, Vivaldi, Opera, Helium, Chromium, Firefox, Zen, Safari (owner jar + Bot import).
- #1669 feat/parity-p50: omnibox behaviour (Kagi/Ecosia/custom engine, keyword chip, modified Enter, ? search, suggestions (off by default), Paste and go menu, URL elision...
- #1673 feat/parity-p32-rest: hover card gains page preview, memory line, width-based delay (300-800 ms), 200 ms slide between tabs.
- #1675 feat/parity-p97: context-sensitive Chrome chords (Cmd+W/1-9/Shift+A/arrows, Ctrl+PageUp/Down, tab search).
- #1676 feat/parity-p35-rest: shared InfoBar (sign-in and Connect Google offers), Chrome-style toast pill in web tabs, link bubble widens after 1.6 s.
- #1677 feat/parity-p33-rest: find bar hops to the other side when it covers the current match.
- #1680 feat/parity-p61: default browser (http/https + .html registration, Settings button), Open links in setting, boathouse://draft and signin links, Open <app>? prompt...
- #1684 feat/parity-p36-rest: P36 rest: Open link in new window, Copy link to highlight, View page source, Lens/Translate links, spell toggle/languages, writing direction,...

**Behaviours to verify**

- Owner tab strip and chrome: title-bar drag and Cmd+U/I (#1519), metrics 40/56 widths, radius, close button (#1577), closing mode and slide animation (#1581), hover card with page preview and memory (#1585, #1673), pinned tabs (#1587), user tab groups (#1614), Tab menu (#1555), toolbar 46 px and omnibox metrics (#1582), omnibox engines/keywords/Paste and go (#1669).
- Page behaviour: beforeunload, Basic auth, ERR_ overlay, quit with downloads (#1525); site info bubble and Allow this time (#1576); find bar and Cmd+G (#1575, #1677); zoom (#1640); link status bubble, InfoBar, toast pill (#1573, #1676); history, swipe, long-press back (#1537); context menus, Save as, Copy link to highlight (#1534, #1684); page tab chips with audio/crash (#1556); device toolbar, appearance override, capture (#1583); annotation editor (#1589); picked element styles and React name (#1524); New tab local servers (#1561); default browser and deep links (#1680); import sessions from other browsers (#1667); Chrome chords that depend on web-tab focus (#1675).
- Owner-browser failure handling: fail card clears, crash/hang card, ::1 loopback block, popup cap (#1558); popups, screen share, client cert, mailto/tel, Cmd+I in fields (#1600), popup menu and zoom.
- Bot browser: failed tab_new cleanup, hit-tested clicks, consent clicks (#1528); x/y click/hover, scroll, back/forward, multi-select, snapshot size cap (#1591); popups as tabs, download notices, iframe reads, https/*.localhost previews (#1647); downloads with owner prompt and downloads list, file chooser status (#1553).

**Existing specs that cover them**

- e2e/pr/feat-browser-tabs.spec.ts
- e2e/pr/feat-browser-tab-states.spec.ts
- e2e/pr/feat-browser-menu.spec.ts
- e2e/pr/feat-browser-permissions.spec.ts
- e2e/pr/feat-browser-downloads.spec.ts
- e2e/pr/feat-browser-co-drive.spec.ts
- e2e/pr/feat-browser-tool-parity.spec.ts
- e2e/pr/feat-browser-point-at.spec.ts
- e2e/pr/feat-bot-browser-tabs.spec.ts
- e2e/pr/feat-bot-tabs-handoff.spec.ts (4 red on baseline)
- e2e/pr/feat-chrome-tabs.spec.ts
- e2e/pr/feat-tabstrip-chrome.spec.ts
- e2e/pr/feat-omnibox.spec.ts
- e2e/pr/feat-omnibox-row.spec.ts
- e2e/pr/feat-web-tab.spec.ts
- e2e/pr/feat-internal-browser-only.spec.ts
- e2e/pr/fix-browser-popups.spec.ts
- e2e/pr/fix-browser-compat.spec.ts
- e2e/pr/fix-browser-leftovers.spec.ts
- e2e/pr/fix-handoff-live-tab.spec.ts
- e2e/pr/fix-bot-browser-live.spec.ts
- e2e/pr/fix-cmd-w-close-tab-build.spec.ts
- e2e/pr/feat-strip-grouping.spec.ts
- e2e/chromeimport.spec.ts
- server plugins/boathouse-browser/*.test.ts (relay, control, permission, policy, phonegate, loginoffer, internal-only)
- server plugins/chromeimport/*.test.ts
- desktop src/test/omnibox.test.ts, browserHandoff.test.ts, chromeimport.test.ts, appChords tests (keybindings.test.ts)

**New or updated specs needed** (9 e2e, plus unit where listed)

- qa-browser-strip-metrics.spec.ts (Chrome numbers: 232-style widths, 46/34 toolbar, pinned 64 px, groups)
- qa-browser-page-prompts.spec.ts (beforeunload, Basic auth, ERR_ overlay, quit with downloads)
- qa-browser-find-zoom.spec.ts
- qa-browser-site-info.spec.ts
- qa-browser-chords.spec.ts (page-focused vs chat meaning, Cmd+W/1-9)
- qa-botbrowser-clicks-downloads.spec.ts (x/y click, popup tab, download card, file chooser)
- qa-browser-annotate-capture.spec.ts
- qa-browser-history-newtab.spec.ts (History page, local servers block)
- fix-unfocused-render.spec.ts for #1513 (review found the probe was never committed)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- No model call. Real network sites only for 3 fixed checks (basic-auth is served by a local node server; ERR_NAME_NOT_RESOLVED uses a .invalid host; popups from a local page). Never sign in to a real site; Google sign-in remains known-broken (browser-compat-1117).

**Security review**

- Trust-boundary pass: Bot browser relay and phone watch (#1647, #1553, #1657), site lock and consent clicks (#1528), owner-tab takeover, loopback/::1 server block (#1558), mailto/tel and screen-share pickers (#1600), import sessions from other browsers and Keychain use (#1667), default browser and boathouse:// draft links (#1680: must never send), Library HTML page exfiltration finding content-01 (open).

**iOS Simulator**: Phone browser watch is in the iOS area.

**Estimated heavy runs**: 16 heavy runs: 4 unit, 12 e2e (large-dark twice because glass-on and strip metrics, small-dark, light).

### Plugins, MCP and hooks

**PRs (8)**

- #1521 fix/audit-a31-mcp-bridge: session-map identity check, public-host and no-redirect for package MCP servers, scope guard on agents.setMode/grantTool/create.
- #1523 feat/mcp-oauth: OAuth sign-in (RFC 9728, PKCE, iss, DCR, sealed tokens, refresh, sign out) for hosted MCP servers.
- #1532 feat/mcp-apps: MCP Apps host, renders a server's ui:// view in a sandboxed chat frame with a gated postMessage bridge.
- #1538 feat/mcp-elicitation: MCP servers can ask the owner a form or link question as a chat card; answer goes to the server only.
- #1584 feat/parity-p65: Simulator device panel tab and agent device_* tools (plugin devicepanel, off by default).
- #1601 feat/parity-p110: MCP Apps views from a Claude Code session's own MCP servers render in the transcript; app-initiated calls go through the session approval card...
- #1636 feat/mcp-oauth-cimd: MCP OAuth client ID metadata documents (CIMD) for MCP server sign-in, marked unverified.
- #1650 feat/parity-p27: code-mcp plugin and Settings > Tools: owner-approved MCP servers for Claude Code and Codex sessions (${VAR}, secrets, import from agent configs,...

**Behaviours to verify**

- MCP OAuth sign-in with PKCE/iss/DCR, refresh, sign out (#1523), CIMD with DCR fallback marked unverified (#1636); MCP Apps host: ui:// view in a sandboxed frame, gated postMessage, undeclared domain blocked (#1532), views from a Claude Code session (#1601); MCP elicitation form/link cards (#1538, listed twice); package MCP servers: public-host, no redirect, session identity (#1521).
- code-mcp plugin and Settings > Tools: owner-approved MCP servers in Claude Code and Codex sessions (#1650); Simulator device panel plugin off by default (#1584).
- Known baseline failures in the area: mcp.test.ts "approve stores the server" (OAuth merge), prompt budget, plugin ratchets (core imports no plugin id, no raw WeakMap<Ctx>), scopeCtx test (see baseline).

**Existing specs that cover them**

- server mcp.test.ts, mcp-apps.test.ts, mcphooks.test.ts, plugins/mcp/{bridge,elicit,oauth,stdio,present}.test.ts, plugins/code-mcp/code-mcp.test.ts, plugins/claude-code/{mcpapps,browsermcp}.test.ts, plugins/devicepanel/sim.test.ts, hooks.test.ts, hookroute.test.ts
- e2e/pr/feat-mcp-stdio.spec.ts
- e2e/pr/feat-outside-agents-mcp.spec.ts
- e2e/pr/feat-signed-plugins.spec.ts
- e2e/pr/chore-plugin-upload-tray.spec.ts
- desktop src/test/mcpHost.test.ts, mcpjson.test.ts, pluginHost.test.ts, pluginModules.test.ts

**New or updated specs needed** (4 e2e, plus unit where listed)

- qa-mcp-oauth-dialog.spec.ts (local fake OAuth AS: DCR and CIMD paths, refresh, sign out)
- qa-mcp-apps-frame.spec.ts (fixture plugins/mcp/testdata/app-fixture.mjs: render, resize, approval card, blocked domain, theme)
- qa-mcp-elicit-cards.spec.ts
- qa-code-mcp-settings.spec.ts (Settings > Tools, per-project switch)
- server unit: coreimports ratchet updates as plugin lists grow

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- Real `claude` and real `codex` each with one local stdio MCP server fixture (echo tool) via code-mcp: tool listed, call approved, secret var from `${VAR}`; codex `mcp list --json` field names; no remote servers, no real OAuth providers (a local fake AS only).
- Hooks: Claude Code hooks stay off; verify the setting is off in the live run.

**Security review**

- Trust boundary: MCP OAuth token sealing and iss check, CIMD fetch SSRF (loopback/private metadata URLs refused), MCP Apps sandbox (CSP, postMessage origin, tool-call gate), elicitation answers go only to the asking server, package MCP sandbox (open audit finding mcp-packages-01: macOS sandbox leaves signals/LaunchServices/cfprefsd open), shared-session close on any error (mcp-probe-01), code-mcp agent-added servers off by default.

**iOS Simulator**: None.

**Estimated heavy runs**: 8 heavy runs: 3 unit, 4 e2e, 1 live pair.

### Settings

**PRs (4)**

- #1545 feat/settings-t3-shell: Settings becomes a T3-style modal with grouped nav, per-row reset, Restore defaults, metric tokens and search pulse.
- #1579 fix/audit-a08-skip-consent-copy: Skip dialog copy (desktop, iOS, extension) and protocol/permission comments now say Skip covers routines, background runs and browser...
- #1590 feat/settings-t3-pages: Settings gets Appearance (theme incl. new System, Liquid Glass), Chat, Keybindings, About and Labs pages.
- #1624 feat/parity-p18: keybinding rules with when expressions, Keybindings page (search, Unassign, JSON), F2 rename, send-and-next, F6/Shift+F10, rebinds reach pages and...

**Behaviours to verify**

- T3-style modal route /settings/<page>#<row-id>: focus trap, Esc, deep links, grouped nav, per-row reset on nested keys, Restore defaults confirm, search pulse, narrow width (#1545); new pages Appearance (theme incl. System, Liquid Glass), Chat, Keybindings, About (licenses), Labs (Dev mode warning) (#1590).
- Keybindings: when-expressions, search, Unassign, JSON, F2 rename, rebinds reach pages and the menu (#1624). Skip dialog copy on desktop, side panel, iOS (#1579).
- Registry and tests changed on purpose: settingsFreeze, settingsRegistry, settingsPages, codeSettingsParity counts were re-set by several merges; one snapshot file e2e/pr/settings-registry.snapshot.json.

**Existing specs that cover them**

- desktop src/test/settingsRegistry.test.ts, settingsPages.test.ts, settingsFreeze.test.ts, codeSettingsParity.test.ts, keybindings.test.ts
- server settings.test.ts, settings-registry.test.ts (protocol), settingslinks.test.ts
- e2e/pr/settings-registry.spec.ts
- e2e/pr/feat-settings-t3-style.spec.ts
- e2e/pr/feat-settings-pages-split.spec.ts
- e2e/pr/feat-settings-simple.spec.ts
- e2e/pr/feat-settings-models.spec.ts
- e2e/pr/refactor-settings-by-task.spec.ts
- e2e/pr/qa-ux-settings.spec.ts
- e2e/pr/qa-1026b-ui-settings.spec.ts
- e2e/pr/fix-settings-clean.spec.ts
- e2e/pr/fix-settings-spacing.spec.ts

**New or updated specs needed** (2 e2e, plus unit where listed)

- qa-settings-modal.spec.ts (route, deep link, Esc, reset, restore, search)
- qa-settings-pages.spec.ts (Appearance, Chat, Keybindings, About, Labs)
- update the e2e settings helper (settingsNav.ts) once for the modal if the old specs fail on page-level assumptions

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- None.

**Security review**

- Settings writes: owner-only keys cannot be set by scoped plugins (open audit plugins-core-01); restore defaults must not clear secrets.

**iOS Simulator**: Skip-dialog copy check on iOS (static read).

**Estimated heavy runs**: 5 heavy runs: 2 unit, 3 e2e (settings specs are many; run all settings specs in large-dark, then light for Appearance).

### Liquid Glass and themes

**PRs (5)**

- #1562 feat/liquid-glass-foundation: Liquid Glass setting + opacity slider, tokens, live vibrancy/accent plumbing, quick-entry vibrancy, glass primitives, Materials docs.
- #1571 feat/liquid-glass-sidebar: Liquid Glass sidebar (edge-to-edge, Messages-style Bot rows, capsule search, round New Bot button).
- #1594 feat/liquid-glass-chat: Liquid Glass chat: floating composer (Messages layout), accent owner bubbles, scroll-edge strips, glass header bar.
- #1599 feat/liquid-glass-overlays: glass menus, popovers, palette, dialogs, toasts, quick entry, omnibox capsule and round toolbar buttons (G1d).
- #1630 feat/liquid-glass-polish: Liquid Glass polish (pill contrast, composer round classes, focused-chat blur, last-message snippets, legacy menus glass, quick-entry rebuild,...

**Behaviours to verify**

- Foundation: Liquid Glass switch + opacity slider, live Reduce Transparency / Increase Contrast, accent colour changes, vibrancy, quick-entry window shape (#1562, #1630).
- Sidebar edge-to-edge with Messages-style Bot rows, capsule search, accent selection contrast, off-state unchanged (#1571); chat floating composer, accent bubbles, scroll-edge strips, glass header (#1594); overlays: menus, popovers, palette, dialogs, toasts, omnibox capsule (#1599).
- Rules: at most 3 CSS blur layers on screen, none animating idle; glass off looks exactly as before; light/dark/midnight contrast 4.5:1; design-tokens test now names the blur allowlist.
- Selector scan: shared stylesheets (stage.css, styles.css, glass.css, toprail.css) for removed selectors still used by class names (the #1119 failure mode).

**Existing specs that cover them**

- desktop src/test/design-tokens.test.ts, design-qa.test.ts, uiRatchet.test.ts, glassAccent.test.ts, glassFrame.test.ts, theme-contrast.test.ts
- e2e/pr/feat-frame-vibrancy.spec.ts
- e2e/pr/fix-light-frame-glass.spec.ts
- e2e/pr/feat-plus-open-light-glass.spec.ts
- e2e/pr/feat-midnight-theme.spec.ts
- e2e/pr/themes-accent-fix.spec.ts
- e2e/pr/scroll-edge-fade.spec.ts
- e2e/pr/feat-ui-primitives.spec.ts
- e2e/uireg.spec.ts (projects uireg-900x600, uireg-1920x1200)
- e2e/qa-ui.spec.ts
- e2e/pr/fix-design-qa.spec.ts

**New or updated specs needed** (3 e2e, plus unit where listed)

- qa-glass-matrix.spec.ts: glass on/off x light/dark/midnight screenshot grid per surface (sidebar, chat, composer, menus, palette, toasts, quick entry, omnibox), counts getComputedStyle backdrop-filter layers
- qa-glass-accessibility.spec.ts: emulate reduced transparency and increased contrast via nativeTheme in main
- qa-selector-scan.test.ts (unit): every class used in tsx has a rule in the shared sheets listed in review-shared-css-deletions memory; fail on removed-but-used

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- None.

**Security review**

- None (visual). Reduce Transparency must force the solid look.

**iOS Simulator**: None.

**Estimated heavy runs**: 8 heavy runs: 2 unit, 6 e2e (4 screenshot batches because of the theme x glass matrix; run screenshots at 1600x1000 only plus one 900x600).

### iOS

**PRs (7)**

- #1533 feat/parity-p05a: iOS coding session screen gets a transcript, per-call approval cards and a composer; server lets a paired iPhone read /events and /approval.
- #1544 feat/parity-p05b: iOS session screen gets Review changes (scope picker, patches, inline comments sent to the session) and read-only Files; paired phone may GET...
- #1572 feat/parity-p66: iOS widgets (Agent Activity, Usage), Live Activity, share extension, quick actions, universal-link handler; all off/unverified without a paid team.
- #1612 feat/parity-p122: agent-made Home Screen widgets (homewidgets plugin off by default, iOS Custom Widget).
- #1629 feat/parity-p05b-rest: new claude-code setting phoneReview (default off) gates paired-phone diff/commits/files reads.
- #1642 feat/parity-p05a-rest: iOS coding session gets live stream, steer, model switcher, queued edit/remove, tool pictures and sent files, subagent nesting, linked-server...
- #1657 feat/parity-p05c: iOS PR list/detail, Work on PR, read-only Bot browser watch (phoneWatch setting, PR reads gated by phoneReview).

**Behaviours to verify**

- Coding sessions on a paired iPhone: transcript, per-call approvals, composer (#1533); live stream, steer, model switch, queued edit/remove, tool pictures, linked-server sessions (#1642); Review changes and read-only Files (#1544, gated by phoneReview default off #1629); PR list/detail, Work on PR, read-only Bot browser watch (phoneWatch) (#1657).
- Widgets, Live Activity, share extension, quick actions, universal links (#1572) and agent-made Home Screen widgets (#1612): unverified without a paid team; QA is "free-ID build still installs and launches" plus the Kit tests.
- Server side: non-iOS device tokens keep 403 on /events, /approval, steer, model, interrupt, send-held, queued, diff, files, PR routes.

**Existing specs that cover them**

- server plugins/claude-code/ownerphone.test.ts
- server plugins/boathouse-browser/phonegate.test.ts
- server routeclass.test.ts (needs the /prs duplicate fixed, done in #1645)
- ios BoathouseKit tests (CodeTranscriptTests, PullRequestsTests, EventStreamTests which is load-flaky) via `swift test`
- ios BoathouseUITests (ScreenUITests, IPadLayoutUITests)
- e2e/pr/feat-crews-4-iphone-parity.spec.ts
- e2e/pr/qa-layout-ios-1025.spec.ts

**New or updated specs needed** (2 e2e, plus unit where listed)

- ios UI test: coding session screen against a stub server (stream, approve, queue)
- server unit: route-class table row per new phone route with token-class assertions

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- No live CLI on the phone. A stub/fake-provider server with a fake code session is the data source; one tiny real `claude` session on the Mac side optional (reuse the coding live run).

**Security review**

- Phone read gates (phoneReview, phoneWatch default off, secret files locked, review guide owner-only); code-scoped vs iOS device token separation; non-iOS 403 pins.

**iOS Simulator**: Yes. Build the app for a Simulator (generic simulator build exists), pair it to an isolated server (PORT >= 46000, throwaway root), run: session list, open a stub running session, approve/deny, steer, queue edit/remove, Review changes, Files, PR list, Browser watch with the toggles on/off; screenshots of each; widgets only compile-checked. One Simulator at a time, via the Simulator MCP, after `attach`.

**Estimated heavy runs**: 5 heavy runs: 1 swift test, 1 xcodebuild, 1 UI test, 1 server unit, 1 Simulator session (all serial).

### Remote and daemon

**PRs (7)**

- #1520 fix/base-green-daemon-protocol: daemon and protocol tests made green on macOS (identity/session pins, regenerated extension display.js, test-scoped tweak).
- #1565 fix/audit-a13-remote-join-consent: join dialog names command/file access and origin with a serve opt-in, sanitised unique computer labels, frame ownership check, per-source pairing...
- #1593 feat/parity-p119: daemon children niced + OOM-first on Linux; `service protect` sudo drop-ins.
- #1617 fix/audit-a24-daemon-backoff: daemon backs off to minutes after a refused credential, machine auth_failure audit limited to 1/min, tailnet extra listener retried on backoff.
- #1625 fix/audit-a30-http-sse-db: SSE cleanup in finally, loopback Host/Origin guard, JSON-only pairing, JSON body cap, durable updatedSeq, numeric backup pruning, async .part...
- #1631 feat/parity-p28: launchd server service (node-run only), remote-only thin client setting, shell scrollback on disk.
- #1674 feat/parity-p60: Check connection report, per-server extra addresses with latency race, Environments section (map, pin, MCP URL).

**Behaviours to verify**

- Daemon/protocol test fixes (#1520), daemon backoff after refused credential and tailnet listener retry (#1617), join-consent dialog with serve opt-in, sanitised labels, per-source pairing lockout (#1565), HTTP/SSE hardening: SSE cleanup, loopback Host/Origin guard, JSON-only pairing, body cap, durable updatedSeq (#1625), launchd server service, remote-only thin client, shell scrollback (#1631), Check connection, extra addresses, Environments (#1674).
- Baseline reds owned here: spawnreg, watchdog, displayWeb (all fixed by #1520).

**Existing specs that cover them**

- daemon: all src/*.test.ts (spawnreg, watchdog...)
- protocol: src/displayWeb.test.ts and the rest
- server a30.test.ts, sessions-auth.test.ts, plugins/devices/pairflow.test.ts, webhooks.test.ts
- server plugins/claude-code/remote*.test.ts
- e2e/pr/better-daemon-pairing-for-adc0.spec.ts
- e2e/pr/fix-pair-join-link.spec.ts
- e2e/pr/fix-remote-followups.spec.ts
- e2e/pr/fix-remote-machine-reliability.spec.ts
- e2e/pr/fix-remote-session-control-plane.spec.ts
- e2e/pr/fix-remote-sessions-always-on.spec.ts
- e2e/pr/fix-desktop-connection-reliability.spec.ts

**New or updated specs needed** (2 e2e, plus unit where listed)

- qa-remote-join-consent.spec.ts (dialog default, serve opt-in)
- qa-remote-check-connection.spec.ts (up and down fake server)
- server unit: launchd plist generation on a throwaway root (never load it into launchd)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- No model call. Daemon pairing uses two local processes on ports >= 46000. launchd install is never run for real (only plist content is checked); never touch the running Tabs service.

**Security review**

- Pairing, join consent, tokens and Host/Origin guard (#1565, #1625); tailnet listener; remote Stop/abort; daemon credential backoff. Part of the trust-boundary pass (remote access).

**iOS Simulator**: Pairing from the iOS Simulator is in the iOS area.

**Estimated heavy runs**: 5 heavy runs: 3 unit, 2 e2e.

### Scheduler and jobs

**PRs (7)**

- #1542 fix/audit-a05-routine-scope-watch-gate: routine/outcome/vault tools use the real Bot id in routine and heartbeat runs, watch_create schedule asks like routine_create, paused Watch...
- #1569 feat/parity-p22: routines can target coding sessions (engine/model/destination new|continue|fresh, queue|steer), gate scripts, agent schedule tools, session...
- #1592 feat/parity-p76: webhook hardening (templating, HMAC, filters, dedupe, coalescing, delivery log; API only).
- #1602 fix/audit-a26-scheduler-routines: coalesces queued cron fires, per-run abort for the 30 min cap, boot-safe scheduler start, once-routine retry, push counts only successes (+1...
- #1620 fix/audit-a27-jobs-terminal-backups: sleep-gap stall fix, terminal session .exit file and remote tmux recovery, backup skips bad files/prunes damaged snapshots/stale-backup health...
- #1623 fix/audit-a36-webhook-limiter: webhook limiter keys on clientKey, rejected-webhook audit rows bounded (no 'disabled', rate_limited once/min) with 30-day retention.
- #1670 feat/parity-p22-rest: P22 rest: code routine create/edit form, Queued run status and skip-if-queued, moved/discarded session targets, settle quiet runs.

**Behaviours to verify**

- Routines: coalesced queued cron fires, per-run abort for 30 min cap, boot-safe start, once-routine retry, push counts, owner-only create/delete, digest fallback (#1602); routine/outcome/vault tools use the real Bot id, watch gates, Stop all/Resume (#1542); routines targeting coding sessions: new/continue/fresh, gate scripts, agent schedule tools, Automations panel (#1569, #1670).
- Webhooks: templating, HMAC, filters, dedupe, coalescing, delivery log (#1592); limiter keyed on clientKey, audit rows bounded (#1623).
- Jobs: sleep-gap stall fix, terminal .exit file and tmux recovery, backup skips bad files and prunes damaged snapshots, journal cleanup (#1620).

**Existing specs that cover them**

- server a26-routines.test.ts, plugins/routines/*.test.ts (gate, runs, watch, failures, outcomes, planlimit, hookrules), plugins/claude-code/routinerun.test.ts, webhooks.test.ts, jobs.test.ts, plugins/jobs.test.ts, plugins/backup/*
- e2e/pr/feat-agent-details-routines.spec.ts
- e2e/pr/feat-brief-as-routine.spec.ts
- e2e/pr/fix-r6-waiting-routines.spec.ts
- e2e/pr/fix-routines-waiting-r3.spec.ts
- e2e/pr/fix-routine-no-reask.spec.ts
- desktop src/test/routines.test.ts, waitingRoutines.test.ts, routineText.test.ts

**New or updated specs needed** (2 e2e, plus unit where listed)

- qa-code-routine-form.spec.ts (create/edit, Run now, queue vs skip)
- server unit: sleep-gap test with an injected clock
- server unit: webhook delivery log has no secrets

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- One real `claude` code routine run (Run now, new session, tiny prompt) in a throwaway repo; gate script exit 0 and 1 with no model call.

**Security review**

- Webhook auth/HMAC and the limiter (#1592, #1623), routine owner-only create/delete and scope (#1542, #1602); scheduler cannot be used to bypass approvals.

**iOS Simulator**: None.

**Estimated heavy runs**: 5 heavy runs: 3 unit, 1 e2e, 1 live.

### Anything else

**PRs (10)**

- #1513 fix/unfocused-render: BotWebHost and motion.css render fixes so new chats and newly shown tabs are not blank while the window is unfocused.
- #1517 fix/adhoc-sign-fallback: ad-hoc sign packaged app only when package.mjs chose unsigned (no identity found); sign hook test added.
- #1527 feat/parity-p07: window size/position restore, quit confirm while Bots run, renderer crash auto-reload, window title follows Bot.
- #1557 feat/parity-p54: Chrome-style File/View/Help/app menu items, F12/Cmd+Opt+J/U dev chords, view source, print and hard reload.
- #1570 feat/parity-p63: Bot chats, coding sessions and web tabs open in their own app window (sidebar/tab right-click 'Open in new window', Return to main window).
- #1606 feat/parity-p01: holds a macOS keep-awake blocker while Bot runs are active, plus keepAwake and Power profile settings (Battery saver pauses indexing on battery).
- #1610 fix/audit-a35-desktop-stop-log: Stop all retries and reports failure (tray shows 'Stop failed'); server.log capped by size while the server runs.
- #1632 feat/parity-p01-rest: coding-session turns and headless caffeinate keep the Mac awake; Performance power profile plus pause-when-locked and pause-in-Low-Power-Mode for...
- #1634 feat/parity-p07-rest: hold-to-quit (Cmd+Q hint, double press or hold; Settings switch), startup splash and server-failure dialog, Windows/Linux title bar overlay.
- #1671 feat/parity-p58: SnapShots (global shortcut captures another app window into the draft, optional AX text, sound/flash/animation settings, permission helper window).

**Behaviours to verify**

- Packaging: ad-hoc sign only when package.mjs chose unsigned (#1517); verify by reading the hook test and (heavy) one `pnpm package` dry check is forbidden here, so QA is the unit test builderConfig.test.ts only; real package and install stay out of scope until the install step.
- Rendering when unfocused: BotWebHost/motion fixes (#1513). Window size restore, quit confirm, renderer crash reload (#1527), hold-to-quit and splash (#1634), pop-out windows (#1570), Chrome-style File/View/Help menus and F12/Cmd+Opt+J chords (#1557), keep-awake and power profile (#1606, #1632), Stop all retries and server.log cap (#1610), SnapShots capture (#1671).

**Existing specs that cover them**

- desktop src/test/builderConfig.test.ts (+ sign hook test from #1517)
- e2e/pr/fix-popout.spec.ts
- e2e/pr/fix-global-shortcuts.spec.ts
- e2e/pr/fix-fullscreen-back-arrow.spec.ts
- e2e/pr/feat-onboarding.spec.ts
- e2e/smoke.spec.ts
- desktop src/main/activation.test.ts
- e2e/pr/feat-shortcut-audit.spec.ts
- e2e/pr/feat-shortcuts-guide.spec.ts

**New or updated specs needed** (3 e2e, plus unit where listed)

- fix-unfocused-render.spec.ts (see browser)
- qa-window-lifecycle.spec.ts (size restore, quit confirm, hold-to-quit, crash reload)
- qa-menus-chords.spec.ts (File/View/Help items act on the front tab only)
- qa-popout.spec.ts (chat, session, tab windows)

**Live run with the real claude or codex CLI** (throwaway repo under $TMPDIR/qa-live/<area>/, `git init` with no remote, tiny prompt, the CLI's own config and auth files are never read or changed)

- None.

**Security review**

- SnapShots (#1671) screen/AX capture permission flow and the boathouse-snap binary: no capture of other windows during QA (owner rule); review the code path only.

**iOS Simulator**: None.

**Estimated heavy runs**: 4 heavy runs: 1 unit, 3 e2e (window and menu specs run last, they take focus-sensitive actions; BOATHOUSE_NO_FOCUS=1).

Total estimate: about 100 heavy runs, plus the shared gates in Section 4 (about 12). Measured pace from the baseline: 314 e2e tests took about 45 minutes of test time on one worker, so about 8 s per test; one complete project is 1265 tests, roughly 3 hours, and four size and theme projects would be 12 hours. The round therefore never runs the full suite per project; it runs the specs named here plus whatever the changed files select with `pnpm test:scoped`-style mapping.

## 2. Running one e2e spec in isolation

Everything runs in a QA worktree under wt.noindex (for example wt.noindex/qa-1220, detached at the QA commit; never edit tracked files in nm-shots or the app checkout). Node 22 only.

```
export PATH="$HOME/.nvm/versions/node/v22.23.5/bin:$PATH"
export TMPDIR=/Users/natejly/Desktop/personal-agent/wt.noindex/qa-tmp   # one place to delete afterwards
H="HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh"
cd <qa-worktree>
env HEAVY_SLOTS=3 sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh pnpm install --frozen-lockfile
env HEAVY_SLOTS=3 sh .../heavy.sh pnpm --filter @boathouse/desktop exec electron-vite build     # builds the app the specs launch (smoke does this too)
cd packages/desktop && node scripts/build-canvas-kit.mjs                                        # pnpm e2e does this before electron-vite build
BOATHOUSE_NO_FOCUS=1 env HEAVY_SLOTS=3 sh .../heavy.sh ./node_modules/.bin/playwright test -c e2e/playwright.config.ts \
  --project large-dark --output "$TMPDIR/pw-<spec>" e2e/pr/<spec>.spec.ts
```

What the fixture (packages/desktop/e2e/fixtures.ts) does by itself, so nothing else is needed:
- starts a throwaway server (`node --import tsx src/main.ts` in packages/server) with `PORT` = a free port picked in 48000-48989 (above 46000; never 4000), `BOATHOUSE_DATA_ROOT=<mkdtemp under $TMPDIR>/data`, `BOATHOUSE_FAKE_PROVIDER=1`, `BOATHOUSE_FAKE_SCRIPT`, `BOATHOUSE_BROWSER_TEST_LOOPBACK=1`, provider keys blanked when a project sets `keys:false`;
- launches Electron with `--user-data-dir=<root>/user`, `BOATHOUSE_NO_DAEMON=1`, `BOATHOUSE_E2E=1`, `BOATHOUSE_CHROME_ROOT` pointing at e2e/chrome-fixture, scripted fake Codex/Cursor binaries and an isolated `CODEX_HOME`/`CLAUDE_CONFIG_DIR`, so the owner's `~/.claude`, `~/.codex`, `~/.cursor` are never read;
- seeds 24 Bots plus Throwaway and a Crew, one server and one app per worker (`workers: 1`), and removes the root at the end.
Projects: `small-light`, `small-dark` (900x600), `large-light`, `large-dark` (1600x1000), `uireg-900x600`, `uireg-1920x1200`, `smoke`. Use `large-dark` for the first pass of any spec; add the others only where the area table says so. `--grep` narrows to one test. `DIAG_LEAKS=1` prints state a file left behind. A test titled with `@quarantine` is skipped unless `QUARANTINE=1`.
Unit tests: `cd packages/<pkg> && pnpm exec tsx --test <file>` (desktop adds `--tsconfig tsconfig.web.json`); single test files and `git`/`grep` do not need heavy.sh, suites and Electron do. `pnpm test:scoped --dry-run` lists what a branch would run; it needs a branch name, so set `SCOPED_SLUG` and `SCOPED_BASE` in a detached worktree.

### Gotchas (all observed in this repo)
- A test count of 1 can mean the server or the desktop never ran: the harness bails and still prints one pass or fail (memory: harden-test-bails). Always read the test names, the spec count and the server log, not the summary line.
- `test:scoped` selects an e2e spec only if it is named with the full branch slug (`feat/parity-p08-rest` becomes `feat-parity-p08-rest.spec.ts`); a spec named by topic is silently skipped. QA specs are run by explicit path, not by test:scoped.
- A hidden chat stays mounted (keep-alive, last 8 Bots, plus Main after boot), so `.composer`, `.composer textarea`, `.transcript`, `getByLabel('Message')` and `getByPlaceholder(/^Message/)` match two elements and fail strict mode. Scope every chat selector to the visible chat: `.cs-chat .chat:not([hidden] *)`; `getByRole` already ignores hidden nodes. Triage and the proposed `shownChat.ts` helper are in baseline/triage-e2e-two-chats.md. The same keep-alive has 5 product defects (hidden-chat Cmd+Enter approves a card the user cannot see; Alt+Up/Down flashes the hidden chat; a stuck slash popup; ViewActive missing for layout-hidden chats; refresh-chat reloads every kept chat); they are QA findings for the Composer and chat area.
- genui.spec.ts fails 30 of 30 because the fake model calls `ui_render` before `tool_search` loads it; set `loop.toolSearch: 'off'` in `ask()` as smoke.spec.ts does (baseline/triage-e2e-genui-tool.md).
- Fixture state is shared per worker; the first test of each file resets settings and Bots to the seed, so inside one file tests may build on each other. Playwright cannot remove an init script: a spec that stubs fetch affects later specs in the same worker unless it uses the fixture's `page.addInitScript` wrapper.
- Server integration tests that boot the app (routeclass.test.ts, a30.test.ts) failed on the old base because two routes both declared `GET /api/claude-code/sessions/:id/prs`; #1645 fixed it, so re-run them first.
- Load flakes: speed/perf specs, `EventStreamTests` (swift), and anything with fixed waits fail under three concurrent heavy jobs; re-run a failure alone before calling it a regression.
- Stray OS pointer can flake hover/drag specs; keep the machine idle of manual input while Electron specs run. Never take a full-screen screenshot or capture any window but the test window.
- Dev mode lives in Electron local settings and the fixture resets it per test; Settings is now a modal route, so older specs that assumed Settings was a full view may need the helper updated (do that once in settingsNav.ts).

### Baseline failures to expect (audit-1219/baseline/, commit fcaede318, before the skip)
- typecheck: desktop `ModelSelect.tsx(45,27)` TS2345; server `plugins/cli-chat/client.test.ts` 17 TS2345 (stale test types). Now fixed by #1633 only for the unrelated mcp_app switch; re-check.
- protocol 1 fail (displayWeb generated file), daemon 2 (spawnreg, watchdog): fixed by #1520.
- desktop unit: 24 failures of 2173 (12 design-rule/ratchet tests in design-qa and design-tokens and uiRatchet, 12 registry/logic tests: botcards, codeDock, codeSettingsParity, codeTimeline, crewmateWeb, pluginModules x2, popOut, settingsPages, settingsRegistry, others). Triage with fixes in triage-desktop-design.md and triage-desktop-logic.md. Some of them were changed on purpose again by merges (registry counts), so expect a different set.
- server unit: 44 failures of 5852. Named: sendmedia.test.ts and codex-cli/profile.live.test.ts (import cycle, TDZ), settings.test.ts manifest keys, remotespawn, remoteshell, remoteengine (Cursor tripwire), phrases, migrate, handoff strict budget, claude-plan/status.test.ts #13 (flaky), cursor.test.ts buildArgs/parseHelp, backgroundModel, prompt budget x2 (claude-cli and openai), snapshot golden, approval table golden, routeclass, "no raw WeakMap<Ctx>", plugin scope/imports/ratchets, mcp OAuth client tests (711, 714), calendar verify, pdf/docx Quick Look (macOS only), "the guide mentions every slash command", migration adds files/canvas once, iMessage skipApproval, box_shell verbatim, host_shell Mac set to never. Triage: triage-server-coding.md, triage-server-engines.md; server-core and server-plugins were never triaged.
- smoke: 3 of 3 pass.
- e2e large-dark: interrupted at test 325 of 1265 (137 failed, 177 passed, 11 skipped by the count in the log): 30 genui, 4 feat-bot-tabs-handoff, the two-chats selector failures (composer, canvas, chromeimport, menus, palette...), plus spec-specific reds. Treat any red spec as "baseline" only if it is in e2e-large-dark.log, and only if it fails on the same step.

## 3. The paused runs

All six can restart from cache; none is resumed blindly. Decision rule: resume what produces signal the QA round needs; fold the rest.

### base-green wf_8af69817-c85 (partly supersede, partly resume)
- Did: triaged the old base failures in seven slices (server-coding, server-engines, server-core, server-plugins, desktop-design, desktop-logic, daemon-protocol), three attempts each; fixed daemon-protocol (#1520, review approve, merged) and kept triage reports for server-coding, server-engines, desktop-design, desktop-logic, daemon-protocol in baseline/.
- Left: no triage came back for server-core and server-plugins; the fix agents for desktop-design, desktop-logic, server-engines and server-coding started with no result; no review of those.
- Decision: do not resume the workflow as it stands (its base is 170 merges old and its rule "do not fix unless your package is about it" is the skip-era rule). The QA round re-baselines first, then a new base-green pass takes only failures that are still red, using the five triage files as the recipe. The reds that matter for QA signal go first: the import-cycle fixes (sendmedia, profile.live), the stale settings/registry pins and the design-token pins, because they hide real regressions.

### review-open-prs wf_cedf7822-537 (supersede)
- Did: reviewed #1512 (ready), #1517 (changes requested, fixed the fail-closed hole, second review ready), #1518 (ready after removing an untracked probe), #1513 (changes_requested: review not performed because a leftover untracked spec was in the worktree; fix agent did not push); #1519 got reviews started with no result.
- Left: independent reviews of #1513 and #1519; none of the five had an e2e run.
- Decision: superseded. All five merged during the skip; the QA round reviews them as part of the Browser (#1519), Coding (#1512, #1518) and Other (#1513, #1517) areas, with batched reviewers. One concrete item to carry: #1513 needs its fix-unfocused-render.spec.ts, which only existed untracked in a worktree and is not in the repo.

### e2e-roots wf_d71783de-c00 (resume first)
- Did: triaged the two causes of most e2e noise: page-level chat selectors matching two kept-alive chats (class both: stale tests plus 5 product defects) and genui `ui_render` refused before `tool_search` (class both). Fix agents started for each, no result.
- Left: the `shownChat.ts` helper and the selector sweep across about 80 specs, the genui `ask()` setting, the P1 approval-shortcut fix and the other four hidden-chat defects, and re-running the rest of the e2e baseline after the fix to triage what remains.
- Decision: RESUME as step 1 of the QA round, on the QA commit. Without it every chat e2e result is noise (137 of 325 red on the baseline). The fix branch is test-side plus the P1 product fix; P1 is a security-flavoured bug (approves a card the user cannot see) and goes through the batched review. The old origin/e2e/fix-* branches are from November and are not related.

### design-direction wf_3b4036d5-f6e (mostly superseded, finish the screenshots)
- Did: four research briefs (apple-glass.md, electron-glass.md, tabs-visual.md, t3-settings.md) and a fact-check, the design-shots capture spec (wt-design-shots, 37 chat-state ids and more, audit-1219/design/shots/INDEX.md) and card/surface reviews for browser and coding (design/review-browser.*, review-coding.*).
- Left: reviews for chat-cards, shell, settings and overlays-states. The liquid-glass spec and the glass/settings packages have since merged, so those reviews of the pre-glass look would be stale.
- Decision: the card UI review moved to the native-Mac audit (DECISIONS, "QA back on"). Do not resume the old reviews. Reuse design-shots.spec.ts as the screenshot driver for the Liquid Glass and Settings areas in this round and run the remaining review passes on the new screenshots only if the native-Mac audit has not already covered the surface.

### live-probes wf_31e78a09-5b2 (supersede)
- Did: one setup agent that was building wt-live and a harness doc; the owner interrupted its tool use. No HARNESS.md and no audit-1219/live folder exist; the eleven probes never started. No model or CLI call was made.
- Decision: superseded by the live runs in this plan. Keep its ideas: per-run port blocks (this plan uses 46100 + 20 x n) and temp roots under $TMPDIR/qa-live/<area>/. The QA round writes its own short harness note in audit-1219/qa/ at the start; wt-live (a worktree under personal-agent, outside wt.noindex) is not reused.

### audit-round2 wf_1249af79-3b0 (resume the read-only tail)
- Did: ten audits started. Finished and verified: plugins-core, agent-internals, content, integrations, memory-usage, ship (reports in tabs2/ and the journal). Finished but not verified: mcp-packages, mcp-probe. No result: ios, cli-drift.
- Left: verification of mcp-packages (it holds the high sandbox finding) and mcp-probe, and the ios and cli-drift audits.
- Decision: resume those four read-only agents, they cost no spend and feed the security pass (Plugins/MCP and iOS areas). The findings it already has (content-01, agent-internals-01 highs) are not fixed by any merged PR; the QA round confirms them and writes them up for the builders.

## 4. Order and concurrency

Machine: 10 cores, 16 GB, HEAVY_SLOTS=3. An Electron spec holds one Electron plus one server (about 2 GB); xcodebuild and Swift test are heavy too. Rule of thumb: at most 2 Electron/Playwright jobs plus 1 other heavy job at a time; live CLI runs and the iOS Simulator each count as a heavy slot and run alone in their kind (one live CLI process at a time, one Simulator at a time). Read-only reviewers, greps and reports do not need slots, but keep them to about 6 at once. Everything heavy runs in the background through heavy.sh and is waited on; none is assumed done.

Phase 0, prepare (serial, 1 slot, about 30 min): fetch, regenerate the PR list since fcaede318, create the QA worktree under wt.noindex, pnpm install, typecheck, build desktop, write audit-1219/qa/HARNESS.md with the isolated server and Electron recipes of Section 2 (ports from 46100, roots under $TMPDIR/qa-live/).
Phase 1, signal (3 slots, about 1.5 h): new baseline run (typecheck, four package suites, smoke) on the QA commit while the e2e-roots fix lands; compare against Section 2. In parallel, read-only: finish audit-round2 tail, selector-removal scan of stage.css/styles.css/glass.css, and the security pass starts as reviewers (they read code only).
Phase 2, area waves (bulk, about 8-10 h wall clock): run areas in this order, unit then e2e then screenshots, 2 Electron jobs at a time:
1. Composer and chat, Settings, Loop (they share the hidden-chat fix and the settings helper; they unblock everything else).
2. Coding sessions, Diffs/files/git, Terminal (heaviest; the live CLI batch for these three runs in one serial block at the end of the wave).
3. Browser, Plugins/MCP (the longest e2e set; the Browser area is run last in the wave because its specs take focus-sensitive actions).
4. Liquid Glass and themes (screenshot matrix; after Settings and Composer are green so glass is judged on a stable tree), Scheduler, Bots, Remote, Other.
5. iOS Simulator (serial, after the server area for phone routes is green).
After each area: one batched independent review (one reviewer per area reading the diff list, the QA results and the screenshots), findings listed with PR numbers in audit-1219/qa/<area>.md; no fixing inside QA except test-side repairs and the e2e-roots fix; real bugs go to builders as packages.
Phase 3, close (1 slot): re-run smoke and the areas' reds after fixes, then write the install go/no-go. No `pnpm package` or install-local here; the install step is separate.

Native-Mac and any parity PR that merges while QA runs: add it to its area and re-run only that area's specs (the area tables list them), then rerun smoke.

### Live-spend budget (cap about $10 for the whole effort)
- Spent so far according to the reports: nothing is stated anywhere in the parity, fixes, audit or baseline reports, and the journals show no live call. The base-green, review, e2e-roots, design and audit runs all used the fake provider or read code (A06 even records that real CLI calls were not allowed); the live-probes run died in setup. Treat the ledger as $0.00, with the caveat that the parity builders may have run fake-only checks I cannot price. The QA round creates audit-1219/qa/SPEND.md and each live agent appends one line (what, tokens, cost from the CLI's own result event or the throwaway server's usage table) after every live run.
- Allocation: real `claude` CLI $4 (about 40 turns at roughly $0.05-0.10 with the cheapest model the CLI offers; the Edit-from-here, Stop-race, question and secret runs are 2-3 tiny turns each), real `codex` CLI $2.5, local MCP + routine + skills live checks $1, reserve $2.5. A live agent stops and reports when its area line is used up. No prompt over a few lines, no tool use beyond a one-file edit, `--max-turns` or the session cap at 3, and a hard stop after each run (Stop button or kill of only the PIDs it started).
- Rules for every live run: throwaway repo under $TMPDIR/qa-live/<area>/, `git init`, no remote, no push; never read, print or change the CLIs' own auth or config files (~/.claude, ~/.codex, ~/.cursor, keychains); ChatGPT/Claude sign-in state is used as it is, never re-done; ports >= 46000; BOATHOUSE_NO_FOCUS=1; real GitHub only through read-only `gh` probes.

## 5. Order of the security review (trust-boundary merges)

One pass, read-only, run in Phase 1 in parallel with the baseline and finished before the browser and plugin e2e results are judged. Reviewers get the merged diffs by PR number and write to audit-1219/qa/security.md.
1. Browser relay and owner-tab takeover: #1528, #1553, #1591, #1647, #1558, #1600, #1657 (phone watch), #1667, #1680, and the open content-01 finding.
2. MCP: #1523 OAuth, #1636 CIMD, #1532/#1601 MCP Apps frame, #1538 elicitation, #1521 package servers, #1650 code-mcp, and the open mcp-packages-01 and mcp-probe-01 findings.
3. Plugins and scope: scope guard (plugins-core-01), #1584 device panel, #1592 webhooks, #1623 limiter.
4. Remote access: #1565 join consent, #1625 transport, #1617 daemon backoff, #1631 service, #1674 environments, phone routes #1533 #1544 #1642 #1629 #1657.
5. Bot computers: #1554, #1559.
6. Approvals and taint: #1536, #1597, #1596, #1551, and the open destructive.ts finding.
7. Capture and secrets: #1671 SnapShots, #1550/#1635/#1619 secret handling.

## 6. Dates and decisions this plan relies on
- Fake provider only for e2e; real CLIs only in the live blocks above. Settings, Liquid Glass and native-Mac rules from DECISIONS.md are binding; tests that pin old pages, ids, blur allowlists or registry counts are changed on purpose in the same PR (they were, by the merges).
- The Issues surface and Terminal-off-Dev-mode have no separate PRs besides #1659; the native-Mac rows (NM-*) arrive later and get their own screenshots and design review in their own packages.
