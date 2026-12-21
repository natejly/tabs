# Git, diffs, checkpoints, review, PRs, issues, forges, worktrees: verified parity table

Tabs source: wt-graph (read-only). Verified 2026-12-19. 65 rows: have 1, partial 31, missing 32, cut 1, not_applicable 0.
No row changed status. Two rows (12, 16) got an evidence amendment. "Checked" = I read the cited code or searched again with different terms.

| id | name | status | checked by me | value | effort | owner-decision conflict | note |
|---|---|---|---|---|---|---|---|
| 01 | Diff pane with scope picker | partial | yes (CodeDiff.tsx read: Mode is plain useState 'branch', no Refresh button) | medium | S | | Confirmed. Undo/Redo turn lives in the Turn pane. |
| 02 | Per-turn diffs from checkpoints | partial | yes (checkpoint.ts NO_CHECKPOINTS: only ownWorktree/scratch) | medium | M | | Confirmed. |
| 03 | Checkpoint rewind | partial | yes (Transcript.tsx: "Rewind files to here", "Fork from here"; rewind.ts conversationProblem) | medium | M | | Confirmed. |
| 04 | Uncommitted diff | partial | yes (git.ts diffFiles merge-base to worktree; routes.sessions.ts 409 on no base) | medium | S | | Confirmed. |
| 05 | Branch comparison + base picker | partial | yes (no base query on /diff) | low | S | | Confirmed. |
| 06 | Commits view and links | partial | yes (CommitsPane; no sha link handler) | low | S | | Confirmed. |
| 07 | Tool-call diff | partial | yes (PR #1518 stat read: WorkRows/timeline only there) | low | S | | In open PR #1518, not counted. |
| 08 | Diff view options | partial | yes (no wrap/whitespace/context in CodeDiff.tsx or diff.css) | medium | M | | Confirmed. |
| 09 | File tree, hide tests | partial | yes (TreeRows; no test filter) | low | S | | Confirmed. |
| 10 | Find in diff | missing | yes (no find key in CodeDiff/keys) | medium | S | | Confirmed. |
| 11 | File actions, non-text files | partial | yes (FileDiff only folds) | low | S | | Confirmed. |
| 12 | Inline review comments | missing | yes | high | M | | Amended: the Library Viewer already has "Ask to change" that sends a line range (ViewingRef.lines, lib/fileReview.ts) for Bot files. It is not in the coding Diff or Files view, so the row stays missing, and that selection-to-send code is reusable. |
| 13 | Multi-repository diffs | missing | yes | low | L | | Confirmed. |
| 14 | Proactive panels | missing | yes (autoOpen.ts only opens a tab at start) | low | S | Coding tab header was cut to Diff and Files (c0682f00a); an auto-opening panel pushes against that | |
| 15 | Live Git status | partial | yes (?fetch=1 has no renderer caller) | medium | M | | Confirmed. |
| 16 | Git actions row | have | yes | low | S | | Amended: for Claude Code sessions /commit and /pr ask the agent (action 'prompt'); only Codex, Cursor and Grok get Tabs doing the git (gitCommit/gitPr). The Details split button and CommitSheet are owner presses for all engines. Still "have". |
| 17 | Commit dialog with file selection | partial | yes (CommitSheet has push/PR checkboxes only; route takes paths; PROTECTED refusal) | medium | S | | Confirmed. |
| 18 | AI commit, PR, branch text | partial | yes (gitCommands.ts body '') | medium | M | | Confirmed. |
| 19 | Action progress, hooks, cancel | partial | partly | low | M | | Confirmed. |
| 20 | Pull and auto-pull | missing | yes (no pull/ff-only anywhere) | medium | S | | Confirmed. |
| 21 | Branch picker | partial | yes (Details.tsx MenuTrigger, no Combobox; no sharedWorktree check in routes.details.ts) | medium | S | | Confirmed. |
| 22 | Initialize Git | partial | yes | low | S | | Confirmed. |
| 23 | Publish repository | missing | yes | low | M | | Confirmed. |
| 24 | New project, clone from host | partial | yes (only botcomputer exec.ts clones, for a Bot's own computer) | medium | M | | Confirmed. |
| 25 | Push-hook approval | partial | partly | low | S | | Confirmed. |
| 26 | Worktree threads | partial | yes (NewTabCoding WORKSPACES has two entries; /repos/:id/worktrees exists, unused by the New tab) | medium | M | | Confirmed. |
| 27 | Worktree setup progress | missing | partly | low | M | | Confirmed. |
| 28 | Worktree branch naming | partial | partly | low | S | | Confirmed. |
| 29 | Setup/settle scripts | missing | yes (no setup command in protocol or plugin) | medium | M | /scripts and owner shell are Dev-mode only; terminal is hidden outside Dev mode | |
| 30 | Submodule, sparse, location | partial | partly | low | S | | Confirmed. |
| 31 | Fast worktree checkout | missing | yes | low | M | | docs/t3-parity.md row 10 only proposes skipping it; no recorded owner decision, so not cut. |
| 32 | Automatic worktree cleanup | partial | yes (/worktrees/report has no renderer caller) | medium | M | | Confirmed. |
| 33 | Delete worktree with thread | partial | yes (SessionsPanel.tsx line 110 says folder and branch stay) | medium | S | | Confirmed. |
| 34 | Multi-repo worktree threads | missing | partly | low | L | | Confirmed. |
| 35 | Custom worktree layout commands | missing | partly | low | M | | Confirmed. |
| 36 | Agent worktree tools | partial | partly | low | M | | Confirmed. |
| 37 | Pull requests page | missing | yes (only watches BotWatches and per-session chip) | medium | L | | Confirmed. |
| 38 | Saved views | missing | yes | low | S | | Confirmed. |
| 39 | Row speed actions | missing | partly | low | S | | Confirmed. |
| 40 | PR summary tab | missing | yes | medium | L | | Confirmed. |
| 41 | PR timeline tab | missing | yes | low | M | | Confirmed. |
| 42 | PR code tab | missing | yes | medium | L | | Confirmed. |
| 43 | Submit a review | missing | partly | low | L | | Confirmed. |
| 44 | Mark files viewed | missing | yes | low | S | | Confirmed. |
| 45 | PR actions | missing | yes (Merge stays with the owner, decision 4) | medium | M | Owner-press merge is compatible with decision 4; never offer it to a Bot | |
| 46 | Remove agent credits on merge | missing | partly | low | S | | Confirmed. |
| 47 | Check out a PR into a thread | missing | yes | medium | M | | Confirmed. |
| 48 | Hand PR context to an agent | missing | partly | medium | M | | Confirmed. |
| 49 | PR references, previews | missing | partly | low | M | | Confirmed. |
| 50 | Linked PRs per thread | partial | partly | medium | M | | Confirmed. |
| 51 | PR watching | partial | yes (watches/poll.ts wakes a Bot per repo) | high | M | | Confirmed. |
| 52 | Agent PR tools | partial | partly | medium | M | | Confirmed. |
| 53 | Agent CI tools | partial | partly | medium | S | | Confirmed. |
| 54 | Stacked PRs | missing | partly | low | L | | Confirmed. |
| 55 | Review guides | cut | yes (reviewguide.ts and routes.review.ts remain server-side; renderer view gone; feat-remove-review-button.spec.ts, commit 3abf5e475) | low | S | Removal is an owner decision | Cut holds. |
| 56 | PR artifacts tab | missing | partly | low | M | | Confirmed. |
| 57 | PR sharing across environments | missing | partly | low | M | | Confirmed. |
| 58 | Mobile pull requests | missing | partly | low | L | | Confirmed. |
| 59 | Forge integrations | partial | yes (ReposSettings Git host override; no rescan UI) | medium | M | | Confirmed. |
| 60 | Multiple GitHub accounts | missing | partly | low | S | | Confirmed. |
| 61 | Issues page | missing | yes | low | L | | Confirmed. |
| 62 | Issue detail and editing | missing | partly | low | M | | Confirmed. |
| 63 | Linear and Jira | partial | yes (no jira/atlassian in recommended catalog) | low | S | | Confirmed. |
| 64 | Issues linked to threads | missing | partly | low | S | | Confirmed. |
| 65 | Agent issue tools | partial | partly | low | S | | Confirmed. |
